"""뼈대 없는 T자/A자 사람형 모델에 뼈대를 자동으로 넣는다(Mixamo 없이).
1) 면 수를 줄이고(기본 3만) 서 있는 방향·크기를 맞춘다(키 1.8m, 발바닥 0, 정면 -Y)
2) 메시 단면을 재서 관절 위치를 추정한다(가랑이 높이, 어깨선, 팔 길이, 다리 중심)
3) UAL 과 같은 이름의 뼈대를 만들고 자동 가중치(열 확산)로 입힌다. 실패하면 거리 기반 가중치
결과 GLB 는 retarget.py --map auto 로 동작을 입힌다.
사용: python3 autorig.py in.glb out.glb [--faces 30000] [--turn]
"""
import sys, math, bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix

A = sys.argv[1:]
src, out = A[0], A[1]
FACES = int(A[A.index('--faces') + 1]) if '--faces' in A else 30000

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
for o in list(bpy.data.objects):
    if o.type not in ('MESH',): bpy.data.objects.remove(o)
for o in meshes:
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
if len(meshes) > 1:
    with bpy.context.temp_override(active_object=meshes[0], selected_editable_objects=meshes, selected_objects=meshes): bpy.ops.object.join()
ob = meshes[0]; bpy.context.view_layer.objects.active = ob; ob.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# 면 수 줄이기
nf = len(ob.data.polygons)
if nf > FACES:
    m = ob.modifiers.new('dec', 'DECIMATE'); m.ratio = FACES / nf
    with bpy.context.temp_override(object=ob, active_object=ob): bpy.ops.object.modifier_apply(modifier=m.name)

V = np.array([v.co[:] for v in ob.data.vertices])
# 서 있게: 가장 긴 축이 Z 가 아니면 돌린다(T자면 X 가 길 수 있어 Y·Z 비교만)
ext = V.max(0) - V.min(0)
if ext[1] > ext[2] * 1.3:
    ob.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X'))
if '--turn' in A: ob.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
V = np.array([v.co[:] for v in ob.data.vertices])
H = V[:, 2].max() - V[:, 2].min()
s = 1.8 / H
ob.data.transform(Matrix.Diagonal((s, s, s, 1)))
V = np.array([v.co[:] for v in ob.data.vertices])
cx, cy = (V[:, 0].max() + V[:, 0].min()) / 2, np.median(V[:, 1])
ob.data.transform(Matrix.Translation((-cx, -cy, -V[:, 2].min())))
ob.data.update()
V = np.array([v.co[:] for v in ob.data.vertices]); X, Y, Z = V[:, 0], V[:, 1], V[:, 2]
H = Z.max(); S = max(X.max(), -X.min())             # 키, 반 팔길이

def med(mask, col, default):
    return float(np.median(col[mask])) if mask.sum() > 5 else default

# 가랑이: 가운데 좁은 띠(|x|<3%S)에 점이 처음 나타나는 높이
band = (np.abs(X) < 0.03 * S) & (Y < np.median(Y))   # 앞쪽 절반만(꼬리 제외)
zs = np.sort(Z[band & (Z > 0.15 * H)])
crotch = float(zs[0]) if len(zs) else 0.47 * H
crotch = crotch if 0.38 * H <= crotch <= 0.58 * H else 0.42 * H
# 어깨선(팔 높이): 몸 바깥쪽(|x|>55%S) 점들의 높이
arm = np.abs(X) > 0.55 * S
shoulder_z = med(arm & (Z > crotch), Z, 0.80 * H)
shoulder_z = min(max(shoulder_z, crotch + 0.15 * H), 0.90 * H)
# 다리 중심
legL = (X > 0.01 * S) & (Z < crotch * 0.6) & (Z > crotch * 0.3)
leg_x = med(legL, X, 0.09 * H); leg_y = med(legL, Y, 0.0)
foot = Z < 0.04 * H
toe_y = float(np.percentile(Y[foot], 3)) if foot.sum() > 5 else -0.12   # 정면 -Y
heel_y = float(np.percentile(Y[foot], 97)) if foot.sum() > 5 else 0.05
torso = (np.abs(X) < 0.2 * S) & (Z > crotch) & (Z < shoulder_z)
tor_y = med(torso, Y, 0.0)

def armpt(fx):                                        # 팔 위 지점(x 비율)의 높이·깊이
    xx = fx * S; m = (np.abs(np.abs(X) - xx) < 0.04 * S) & (Z > crotch)
    return med(m, Z, shoulder_z), med(m, Y, tor_y)

J = {}
pz = crotch + 0.05 * H
J['root'] = (0, tor_y, 0)
J['pelvis'] = (0, tor_y, pz)
for i, n in enumerate(['spine_01', 'spine_02', 'spine_03']):
    J[n] = (0, tor_y, pz + (shoulder_z - pz) * (0.22 + 0.25 * i))
J['neck_01'] = (0, tor_y, shoulder_z + 0.02 * H)
J['Head'] = (0, tor_y, shoulder_z + 0.07 * H)
J['head_end'] = (0, tor_y, H)
for side, sg in (('l', 1), ('r', -1)):
    J['clavicle_' + side] = (sg * 0.04 * S, tor_y, shoulder_z - 0.01 * H)
    for n, fx in (('upperarm', 0.24), ('lowerarm', 0.55), ('hand', 0.82), ('hand_end', 0.97)):
        z, y = armpt(fx); J[n + '_' + side] = (sg * fx * S, y, z)
    J['thigh_' + side] = (sg * leg_x, leg_y, crotch)
    J['calf_' + side] = (sg * leg_x, leg_y - 0.01, crotch * 0.5)
    J['foot_' + side] = (sg * leg_x, heel_y * 0.4 + leg_y * 0.6, 0.06 * H)
    J['ball_' + side] = (sg * leg_x, toe_y * 0.6, 0.015 * H)
    J['ball_end_' + side] = (sg * leg_x, toe_y, 0.01 * H)

BONES = [  # 이름, 머리, 꼬리, 부모
    ('root', 'root', 'pelvis', None), ('pelvis', 'pelvis', 'spine_01', 'root'),
    ('spine_01', 'spine_01', 'spine_02', 'pelvis'), ('spine_02', 'spine_02', 'spine_03', 'spine_01'),
    ('spine_03', 'spine_03', 'neck_01', 'spine_02'), ('neck_01', 'neck_01', 'Head', 'spine_03'), ('Head', 'Head', 'head_end', 'neck_01')]
for sd in 'lr':
    BONES += [(f'clavicle_{sd}', f'clavicle_{sd}', f'upperarm_{sd}', 'spine_03'), (f'upperarm_{sd}', f'upperarm_{sd}', f'lowerarm_{sd}', f'clavicle_{sd}'),
              (f'lowerarm_{sd}', f'lowerarm_{sd}', f'hand_{sd}', f'upperarm_{sd}'), (f'hand_{sd}', f'hand_{sd}', f'hand_end_{sd}', f'lowerarm_{sd}'),
              (f'thigh_{sd}', f'thigh_{sd}', f'calf_{sd}', 'pelvis'), (f'calf_{sd}', f'calf_{sd}', f'foot_{sd}', f'thigh_{sd}'),
              (f'foot_{sd}', f'foot_{sd}', f'ball_{sd}', f'calf_{sd}'), (f'ball_{sd}', f'ball_{sd}', f'ball_end_{sd}', f'foot_{sd}')]

arm_data = bpy.data.armatures.new('Rig'); rig = bpy.data.objects.new('Rig', arm_data)
bpy.context.scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='EDIT')
for n, h, t, p in BONES:
    b = arm_data.edit_bones.new(n); b.head = Vector(J[h]); b.tail = Vector(J[t])
    if (b.tail - b.head).length < 1e-3: b.tail = b.head + Vector((0, 0, 0.05))
    if p: b.parent = arm_data.edit_bones[p]
    b.use_deform = n != 'root'
bpy.ops.object.mode_set(mode='OBJECT')

# 겹친 점 합치기(열 확산 가중치가 실패하는 주원인)
bm = bmesh.new(); bm.from_mesh(ob.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002); bm.to_mesh(ob.data); bm.free(); ob.data.update()
V = np.array([v.co[:] for v in ob.data.vertices])
# 자동 가중치(열 확산) → 실패하면 거리 기반
bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
ok = True
try:
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    empty = sum(1 for v in ob.data.vertices if not v.groups) / max(1, len(ob.data.vertices))
    ok = empty < 0.05
except Exception as e:
    ok = False
if not ok:
    for g in list(ob.vertex_groups): ob.vertex_groups.remove(g)
    if not ob.modifiers.get('Armature'):
        md = ob.modifiers.new('Armature', 'ARMATURE'); md.object = rig
    ob.parent = rig
    segs = [(n, np.array(J[h]), np.array(J[t])) for n, h, t, p in BONES if n != 'root']
    D = np.zeros((len(V), len(segs)))
    for i, (n, a, b) in enumerate(segs):
        ab = b - a; t = np.clip(((V - a) @ ab) / max(1e-9, ab @ ab), 0, 1); D[:, i] = np.linalg.norm(V - (a + np.outer(t, ab)), axis=1)
    W = 1 / (D + 1e-3) ** 4; idx = np.argsort(-W, axis=1)[:, :3]
    groups = [ob.vertex_groups.new(name=n) for n, _, _ in segs]
    for vi in range(len(V)):
        w = W[vi, idx[vi]]; w = w / w.sum()
        for k, gi in enumerate(idx[vi]): groups[gi].add([vi], float(w[k]), 'REPLACE')
print('WEIGHTS', 'heat' if ok else 'distance', 'faces', len(ob.data.polygons), 'crotch', round(crotch / H, 2), 'shoulder', round(shoulder_z / H, 2))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_animations=False)
print('OK', out)
