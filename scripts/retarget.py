"""Quaternius Universal Animation Library(CC0) 동작을 다른 뼈대의 캐릭터에 옮겨 입힌다(Mixamo 없이).

방식: 월드 공간 회전 차이 + 기본 자세 방향 보정
  원본 뼈 b 의 (애니 회전 × 기본 회전⁻¹) 을, 대상 뼈의 기본 방향을 원본 기본 방향에 맞춘 뒤 적용한다.
  대상 뼈대의 기본 자세가 A자·T자·누운 자세여도 동작이 같은 방향으로 나온다.
  매핑에 없는 대상 뼈는 부모를 그대로 따라간다.
사용:
  python3 retarget.py --src UAL1.glb --src UAL2.glb --target char.glb --map king --out out.glb
"""
import sys, os, json, math, bpy
from mathutils import Matrix, Vector, Quaternion

A = sys.argv[1:]
def opt(k, many=False):
    v = [A[i + 1] for i, a in enumerate(A) if a == k]
    return v if many else (v[0] if v else None)

SRC, TARGET, OUT, MAPNAME = opt('--src', True), opt('--target'), opt('--out'), opt('--map')
CLIPS = json.loads(opt('--clips')) if opt('--clips') else None

SIDE = lambda d: {**{k.replace('_l', '_r'): v.replace('{L}', '{R}') for k, v in d.items() if k.endswith('_l')}, **d}
def sided(d, L, R):
    d = SIDE(d); return {k: v.replace('{L}', L if not k.endswith('_r') else R).replace('{R}', R) for k, v in d.items()}

MAPS = {
  'king': sided({'pelvis': ' Pelvis', 'spine_01': ' Spine', 'spine_03': ' Spine1', 'neck_01': ' Neck', 'Head': ' Head',
      'clavicle_l': 'Bip01 {L} Clavicle', 'upperarm_l': ' {L} UpperArm', 'lowerarm_l': ' {L} ForeArm', 'hand_l': ' {L} Hand',
      'thigh_l': ' {L} Thigh', 'calf_l': ' {L} Calf', 'foot_l': ' {L} Foot', 'ball_l': ' {L} Toe0'}, 'L', 'R'),
  'lange': sided({'pelvis': 'COG', 'spine_01': 'spine', 'spine_02': 'spine1', 'spine_03': 'spine2', 'neck_01': 'neck', 'Head': 'circle',
      'clavicle_l': '{L}.clavicle', 'upperarm_l': '{L}.shoulder', 'lowerarm_l': '{L}.forearm',
      'thigh_l': '{L}.thigh', 'calf_l': '{L}.leg', 'foot_l': '{L}.foot', 'ball_l': '{L}.toes'}, 'L', 'R'),
  'sorceress': sided({'pelvis': 'Pelvis', 'spine_01': 'Spine', 'spine_03': 'Torso', 'neck_01': 'Neck1', 'Head': 'Head',
      'clavicle_l': 'Shoulder.{L}', 'upperarm_l': 'Upper Arm.{L}', 'lowerarm_l': 'Forearm.{L}', 'hand_l': 'Hand.{L}',
      'thigh_l': 'Thigh.{L}', 'calf_l': 'LowerLeg.{L}', 'foot_l': 'Foot.{L}'}, 'L', 'R'),
  'undead': sided({'pelvis': 'Pelvis', 'spine_01': 'Spine', 'spine_03': 'Torso', 'neck_01': 'Neck', 'Head': 'Head',
      'clavicle_l': 'Shoulder.{L}', 'upperarm_l': 'Upper Arm.{L}', 'lowerarm_l': 'Forearm.{L}', 'hand_l': 'Hand.{L}',
      'thigh_l': 'Thigh.{L}', 'calf_l': 'Lower Leg.{L}', 'foot_l': 'Foot.{L}', 'ball_l': 'Toes.{L}'}, 'L', 'R'),
}
MAPS['auto'] = {k: k for k in ['pelvis','spine_01','spine_02','spine_03','neck_01','Head','clavicle_l','upperarm_l','lowerarm_l','hand_l','clavicle_r','upperarm_r','lowerarm_r','hand_r','thigh_l','calf_l','foot_l','ball_l','thigh_r','calf_r','foot_r','ball_r']}
ORDER = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
         'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.fps = 30

# ---- 대상 캐릭터 ----
bpy.ops.import_scene.gltf(filepath=TARGET)
tgt = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
for o in list(bpy.data.objects):            # 뼈대에 안 붙은 잔여 메시 제거
    if o.type == 'MESH' and not any(m.type == 'ARMATURE' for m in o.modifiers) and o.parent is None: bpy.data.objects.remove(o)
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
tgt.animation_data_clear()
for pb in tgt.pose.bones: pb.matrix_basis = Matrix(); pb.rotation_mode = 'QUATERNION'
names = {b.name for b in tgt.data.bones}
def find(prefix):                            # glTF 가 붙인 꼬리 번호(_12) 무시하고 찾기
    c = [n for n in names if n == prefix or (n.startswith(prefix + '_') and n[len(prefix) + 1:].isdigit())]
    return c[0] if c else None
MAP = {s: find(t) for s, t in MAPS[MAPNAME].items()}
missing = [s for s, t in MAP.items() if t is None]
if missing: print('WARN 매핑 못 찾음', missing, file=sys.stderr)
MAP = {s: t for s, t in MAP.items() if t}

# ---- 원본(UAL) ----
src_actions = {}
src = None
for path in SRC:
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = [o for o in new if o.type == 'ARMATURE'][0]
    for o in new:
        if o.type == 'MESH': bpy.data.objects.remove(o)
    if src is None: src = arm
    for act in bpy.data.actions:
        if act.name not in src_actions and act.name.split('_Armature')[0] != act.name or True:
            pass
    for t in arm.animation_data.nla_tracks if arm.animation_data else []:
        for st in t.strips: src_actions.setdefault(st.action.name, st.action)
    if arm.animation_data and arm.animation_data.action: src_actions.setdefault(arm.animation_data.action.name, arm.animation_data.action)
    if arm is not src: bpy.data.objects.remove(arm)
for t in list(src.animation_data.nla_tracks): src.animation_data.nla_tracks.remove(t)
for pb in src.pose.bones: pb.matrix_basis = Matrix()

def clean(n):
    for suf in ('_Armature', '|'): n = n.split(suf)[0] if suf != '|' else n.split('|')[-1]
    return n
src_actions = {clean(k): v for k, v in src_actions.items()}
print('원본 동작', len(src_actions))

W = lambda arm, b: arm.matrix_world @ arm.pose.bones[b].matrix
WR = lambda arm, b: arm.matrix_world @ arm.data.bones[b].matrix_local
bpy.context.view_layer.update()
src_rest = {s: WR(src, s) for s in MAP}
tgt_rest = {t: WR(tgt, t) for t in MAP.values()}
# 기본 자세 방향 보정 C: 뼈마다 (관절→다음 관절 방향, 보조축) 으로 틀을 만들고 원본 틀에 맞춘다
CHILD = {'pelvis': 'spine_01', 'spine_01': 'spine_02', 'spine_02': 'spine_03', 'spine_03': 'neck_01', 'neck_01': 'Head',
         'clavicle_l': 'upperarm_l', 'upperarm_l': 'lowerarm_l', 'lowerarm_l': 'hand_l',
         'clavicle_r': 'upperarm_r', 'upperarm_r': 'lowerarm_r', 'lowerarm_r': 'hand_r',
         'thigh_l': 'calf_l', 'calf_l': 'foot_l', 'foot_l': 'ball_l', 'thigh_r': 'calf_r', 'calf_r': 'foot_r', 'foot_r': 'ball_r'}
FALLBACK = {'spine_01': 'spine_03', 'spine_02': 'neck_01', 'spine_03': 'Head', 'pelvis': 'spine_03'}
def head(rest, s, srcside): return (rest[s] if srcside else rest[MAP[s]]).translation
def axes(srcside):
    rest = src_rest if srcside else tgt_rest
    h = lambda s: head(rest, s, srcside)
    side = (h('thigh_r') - h('thigh_l')).normalized()
    up = (h('Head') - h('pelvis')).normalized()
    side = (side - up * side.dot(up)).normalized()
    fwd = up.cross(side).normalized()
    return h, side, up, fwd
def frames(srcside):
    h, side, up, fwd = axes(srcside); out = {}
    for s in MAP:
        c = CHILD.get(s)
        if c not in MAP: c = FALLBACK.get(s) if FALLBACK.get(s) in MAP else None
        if c and (h(c) - h(s)).length > 1e-4: prim = (h(c) - h(s)).normalized()
        elif s.startswith('hand'): prim = (h(s) - h('lowerarm' + s[4:])).normalized()
        elif s.startswith('ball'): prim = fwd.copy()
        elif s.startswith('foot'): prim = (fwd - up * 0.6).normalized()
        else: prim = up.copy()                  # Head 등 끝 뼈
        sec = up if ('arm' in s or 'clav' in s or 'hand' in s) else side
        if abs(prim.dot(sec)) > 0.95: sec = fwd
        sec = (sec - prim * prim.dot(sec)).normalized(); third = prim.cross(sec)
        out[s] = Matrix((prim, sec, third)).transposed()
    return out
FS, FT = frames(True), frames(False)
C = {s: (FS[s] @ FT[s].inverted()).to_quaternion() for s in MAP}
# 키 비율(다리 길이)
def leg(rest, th, ft): return (rest[th].translation - rest[ft].translation).length
k = leg({**{MAP[x]: tgt_rest[MAP[x]] for x in ('thigh_l', 'foot_l')}}, MAP['thigh_l'], MAP['foot_l']) / leg(src_rest, 'thigh_l', 'foot_l')
# 대상 바닥 높이: 기본 자세에서 발 높이를 원본 발 높이에 맞춘다
order = [s for s in ORDER if s in MAP]
# 위치 기준 부모: 실제 뼈대 계층이 아니라 '몸의 연결'(팔 끝 → 손, 종아리 → 발)을 쓴다.
# IK 조종 뼈 밑에 붙은 손·발도 팔다리를 따라오게 하기 위함
LOGICAL = {c: p for p, c in CHILD.items()}
LOGICAL.update({'clavicle_l': 'spine_03', 'clavicle_r': 'spine_03', 'thigh_l': 'pelvis', 'thigh_r': 'pelvis', 'neck_01': 'spine_03'})
parent_of = {}
for s in order:
    p = LOGICAL.get(s)
    while p is not None and p not in MAP: p = LOGICAL.get(p)
    parent_of[s] = p
# 매핑에 없고, 매핑된 조상도 없는 '변형 뼈'(IK 조종 뼈에 붙은 손·발 등)는 가장 가까운 매핑 뼈에 단단히 붙인다
deform = set()
for o in bpy.data.objects:
    if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers):
        used = set()
        for v in o.data.vertices:
            for g in v.groups:
                if g.weight > 0.02: used.add(g.group)
        deform |= {o.vertex_groups[i].name for i in used}
mapped_t = set(MAP.values())
def has_mapped_ancestor(b):
    p = b.parent
    while p is not None:
        if p.name in mapped_t: return True
        p = p.parent
    return False
FREE = []
for b in tgt.data.bones:                       # 계층 순서(부모 먼저)
    if b.name in mapped_t or b.name not in deform or has_mapped_ancestor(b): continue
    h = WR(tgt, b.name).translation
    def segdist(s):
        a = tgt_rest[MAP[s]].translation; c = MAP.get(CHILD.get(s, ''), None)
        if not c: return (h - a).length
        bb = tgt_rest[c].translation; ab = bb - a; t = max(0, min(1, (h - a).dot(ab) / max(1e-9, ab.dot(ab)))); return (h - (a + ab * t)).length
    FREE.append((b.name, min(MAP, key=segdist), WR(tgt, b.name)))
print('따라붙는 뼈', [(n, s) for n, s, _ in FREE])

def bake(name, act, fr):
    src.animation_data_create(); src.animation_data.action = act
    if hasattr(src.animation_data, 'action_slot') and act.slots: src.animation_data.action_slot = act.slots[0]
    out = bpy.data.actions.new(name)
    tgt.animation_data_create(); tgt.animation_data.action = out
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    step = max(1, fr)
    for f in range(f0, f1 + 1, step):
        sc.frame_set(f)
        for pb in tgt.pose.bones: pb.matrix_basis = Matrix()
        bpy.context.view_layer.update()
        done = {}
        for s in order:
            t = MAP[s]
            Ws = W(src, s)
            delta = Ws.to_quaternion() @ src_rest[s].to_quaternion().inverted()
            rot = delta @ C[s] @ tgt_rest[t].to_quaternion()
            if s == 'pelvis':
                p = Ws.translation * k
            else:
                pa = parent_of[s]
                if pa is None: p = tgt_rest[t].translation
                else: p = (done[pa] @ tgt_rest[MAP[pa]].inverted() @ tgt_rest[t]).translation
            Mw = Matrix.Translation(p) @ rot.to_matrix().to_4x4() @ Matrix.Diagonal(tgt_rest[t].to_scale()).to_4x4()
            done[s] = Mw
            pb = tgt.pose.bones[t]
            pb.matrix = tgt.matrix_world.inverted() @ Mw
            bpy.context.view_layer.update()
        for bn, s, rest in FREE:
            tgt.pose.bones[bn].matrix = tgt.matrix_world.inverted() @ done[s] @ tgt_rest[MAP[s]].inverted() @ rest
            bpy.context.view_layer.update()
        for bn, s, rest in FREE:
            pb = tgt.pose.bones[bn]; pb.keyframe_insert('rotation_quaternion', frame=f - f0); pb.keyframe_insert('location', frame=f - f0); pb.keyframe_insert('scale', frame=f - f0)
        for s in order:
            pb = tgt.pose.bones[MAP[s]]
            pb.keyframe_insert('rotation_quaternion', frame=f - f0)
            pb.keyframe_insert('location', frame=f - f0)
    tgt.animation_data.action = None
    out.use_fake_user = True
    return out

want = CLIPS or {n: n for n in src_actions}
made = []
for game_name, src_name in want.items():
    if src_name not in src_actions: print('WARN 원본에 없음', src_name, file=sys.stderr); continue
    made.append(bake(game_name, src_actions[src_name], 1)); print('baked', game_name, '<-', src_name)

# 원본 뼈대 지우고, 대상만 내보내기
bpy.data.objects.remove(src)
for a in list(bpy.data.actions):
    if a not in made: bpy.data.actions.remove(a)
tgt.animation_data_create()
for a in made:                                  # NLA 로 동작 하나씩 등록 → glTF 애니메이션 여러 개
    tr = tgt.animation_data.nla_tracks.new(); tr.name = a.name; st = tr.strips.new(a.name, 0, a); st.name = a.name; tr.mute = True
for pb in tgt.pose.bones: pb.matrix_basis = Matrix()
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animation_mode='NLA_TRACKS', export_force_sampling=True,
                          export_optimize_animation_size=True, export_image_format='AUTO', export_draco_mesh_compression_enable=False)
print('OK', OUT, os.path.getsize(OUT) // 1024, 'KB', 'k=', round(k, 3))
