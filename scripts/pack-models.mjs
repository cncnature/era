// 원본 glTF/GLB 모델을 게임용으로 줄여 assets/models/ 에 저장한다.
//  - 쓰지 않는 애니메이션 제거, 메시 압축(meshopt), 중복 제거
// 사용: node scripts/pack-models.mjs <원본파일...>
//   예) node scripts/pack-models.mjs ~/kaykit/**/Knight.glb
// Sketchfab 모델처럼 애니메이션 이름이 다르면 KEEP 목록과 무관하게 모두 남기려면 --all
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, meshopt, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { basename, extname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const KEEP = new Set([
  'Idle', 'Idle_Combat', 'Unarmed_Idle', 'Running_A', 'Walking_A', 'Walking_D_Skeletons',
  '1H_Melee_Attack_Chop', '1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Stab', '2H_Melee_Attack_Spin', '2H_Melee_Attack_Chop',
  'Unarmed_Melee_Attack_Punch_A', 'Spellcasting', 'Spellcast_Shoot', 'Spellcast_Long', 'Spellcast_Raise',
  'Hit_A', 'Death_A', 'Death_A_Pose', 'Sit_Floor_Down', 'Sit_Floor_Idle', 'Cheer', 'Interact', 'Taunt', 'Spawn_Ground_Skeletons',
]);
const args = process.argv.slice(2), all = args.includes('--all');
const out = join(process.cwd(), 'assets', 'models'); mkdirSync(out, { recursive: true });
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
for (const f of args.filter((a) => !a.startsWith('--'))) {
  const doc = await io.read(f);
  if (!all) for (const a of doc.getRoot().listAnimations()) if (!KEEP.has(a.getName())) a.dispose();
  await doc.transform(resample(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const name = basename(f, extname(f)) + '.glb';
  await io.write(join(out, name), doc);
  console.log('packed', name, doc.getRoot().listAnimations().map((a) => a.getName()).join(','));
}
