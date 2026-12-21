"""GLB 캐릭터를 Mixamo 자동 리깅용 FBX 로 바꾼다.
- 기존 뼈대·애니메이션을 떼고 기본 자세(rest pose) 메시만 남긴다
- 메시를 하나로 합치고 텍스처를 FBX 안에 넣는다
- 키를 약 1.8m 로 맞추고 발을 바닥(0)에 둔다
사용: python3 scripts/to-mixamo.py <입력.glb...> --out <폴더>
"""
import sys, os, bpy
from mathutils import Vector, Matrix
import math

args = sys.argv[1:]
out = args[args.index('--out') + 1] if '--out' in args else '.'
files = [a for a in args if a.endswith('.glb')]
os.makedirs(out, exist_ok=True)

for f in files:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    skinned = [o for o in meshes if any(m.type == 'ARMATURE' for m in o.modifiers)]
    if skinned: meshes = skinned           # 몸에 입혀진 메시만. 무기·잔여 메시는 빼고 게임에서 따로 붙인다
    for a in bpy.data.objects:             # 뼈대를 기본 자세(rest)로
        if a.type == 'ARMATURE': a.data.pose_position = 'REST'; a.animation_data_clear()
    bpy.context.view_layer.update()
    for o in meshes:                       # 기본 자세 변형을 메시에 굳히고 뼈대와 분리
        if o.data.shape_keys: o.shape_key_clear()
        for m in list(o.modifiers):
            if m.type == 'ARMATURE':
                with bpy.context.temp_override(object=o, active_object=o): bpy.ops.object.modifier_apply(modifier=m.name)
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
        o.vertex_groups.clear()
    for o in list(bpy.data.objects):
        if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    for a in list(bpy.data.actions): bpy.data.actions.remove(a)
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        with bpy.context.temp_override(active_object=meshes[0], selected_editable_objects=meshes, selected_objects=meshes):
            bpy.ops.object.join()
    obj = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    face = [a for a in args if a.startswith('--turn=')]   # 뒤를 보는 모델은 --turn=모델이름 으로 180도 돌린다
    dims = obj.dimensions
    if dims.y > dims.z * 1.3:              # 누워 있으면 세운다(+Y 머리 → +Z)
        obj.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X'))
    if any(t[7:] in os.path.basename(f) for t in face):
        obj.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
    obj.data.update()
    pts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    s = 1.8 / max(1e-6, hi.z - lo.z)
    obj.location = Vector((-(lo.x + hi.x) / 2 * s, -(lo.y + hi.y) / 2 * s, -lo.z * s)); obj.scale = (s, s, s)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for img in bpy.data.images:            # 텍스처를 파일로 풀어 FBX 에 넣을 수 있게
        if img.packed_file: img.unpack(method='WRITE_LOCAL')
    name = os.path.splitext(os.path.basename(f))[0] + '.fbx'
    bpy.ops.export_scene.fbx(filepath=os.path.join(out, name), use_selection=False, path_mode='COPY', embed_textures=True,
                             object_types={'MESH'}, add_leaf_bones=False, bake_anim=False, apply_scale_options='FBX_SCALE_ALL')
    print('OK', name, 'verts', len(obj.data.vertices), 'height', round(hi.z - lo.z, 3), '->1.8m', 'size', os.path.getsize(os.path.join(out, name)) // 1024, 'KB')

    # 확인용 미리보기(앞·옆)
    if '--preview' in args:
        import math
        sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.color_type = 'TEXTURE'
        sc.render.resolution_x, sc.render.resolution_y = 360, 420
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
        cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.3
        for tag, loc, rot in (('front', (0, -6, 0.9), (math.pi / 2, 0, 0)), ('side', (6, 0, 0.9), (math.pi / 2, 0, math.pi / 2))):
            cam.location = loc; cam.rotation_euler = rot
            sc.render.filepath = os.path.join(out, name.replace('.fbx', f'_{tag}.png')); bpy.ops.render.render(write_still=True)
