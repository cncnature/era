import * as THREE from 'three';

/** 등급별 색: [칼날, 손잡이 장식, 발광색, 발광 세기] */
const LOOK: Record<string, [number, number, number, number]> = {
  N: [0x8a9098, 0x5a4a38, 0x000000, 0],
  D: [0xc4ccd6, 0x8a8a90, 0x203040, 0.15],
  C: [0xd8e8e0, 0xc8c8d0, 0x30ff90, 0.35],
  B: [0xc8d0ff, 0xb8a0ff, 0x8a4aff, 0.6],
  A: [0xffe0c0, 0xffb040, 0xff6a1a, 0.9],
  S: [0xfff0f0, 0xffd34a, 0xff2a2a, 1.4],
};
const LEN: Record<string, number> = { N: 0.72, D: 0.8, C: 0.86, B: 0.92, A: 1.0, S: 1.1 };

/** 손에 쥐는 점이 원점, 칼끝·지팡이 머리가 +Y 쪽인 무기 모형(단위 m) */
export function buildWeapon(kind: 'sword' | 'staff', grade = 'N', ench = 0): THREE.Group {
  let [blade, trim, glow, gi] = LOOK[grade] ?? LOOK.N; const g = new THREE.Group();
  // 강화 +4 부터 빛이 나기 시작해 +16 에서 가장 밝다(+7 이상은 붉은 기운이 섞인다)
  if (ench >= 4) { gi += (ench - 3) * 0.12; if (!glow) glow = 0x4a8aff; if (ench >= 7) glow = new THREE.Color(glow).lerp(new THREE.Color(0xff3a6a), Math.min(1, (ench - 6) / 8)).getHex(); }
  const metal = new THREE.MeshStandardMaterial({ color: blade, metalness: 0.95, roughness: 0.22, emissive: glow, emissiveIntensity: gi });
  const gold = new THREE.MeshStandardMaterial({ color: trim, metalness: 0.9, roughness: 0.3, emissive: glow, emissiveIntensity: gi * 0.4 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x3a2416, roughness: 0.85 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, rx = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.rotation.set(rx, 0, rz); m.castShadow = true; g.add(m); return m; };
  if (kind === 'sword') {
    const L = LEN[grade] ?? 0.8;
    add(new THREE.CylinderGeometry(0.018, 0.02, 0.2, 10), leather, 0);                       // 손잡이
    add(new THREE.SphereGeometry(0.03, 12, 10), gold, -0.115);                                // 폼멜
    add(new THREE.BoxGeometry(grade === 'N' ? 0.18 : 0.26, 0.032, 0.05), gold, 0.115);        // 가드
    // 칼날: 가운데가 두꺼운 마름모 단면, 끝이 뾰족
    const shape = new THREE.Shape(); const w = 0.032 + (grade === 'S' ? 0.01 : 0);
    shape.moveTo(-w, 0); shape.lineTo(-w * 0.85, L * 0.86); shape.lineTo(0, L); shape.lineTo(w * 0.85, L * 0.86); shape.lineTo(w, 0); shape.closePath();
    const bg = new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.006, bevelSegments: 1 }); bg.translate(0, 0, -0.004);
    add(bg, metal, 0.13);
    g.userData = { base: 0.15, tip: 0.13 + L, glow: glow || 0xcfe2ff, grade };
    if (gi > 0.3) add(new THREE.BoxGeometry(0.008, L * 0.7, 0.02), new THREE.MeshBasicMaterial({ color: glow }), 0.13 + L * 0.4);   // 빛나는 홈
  } else {
    add(new THREE.CylinderGeometry(0.017, 0.022, 1.55, 10), new THREE.MeshStandardMaterial({ color: grade === 'N' ? 0x6a4a2a : 0x2a1a30, roughness: 0.6, metalness: grade === 'N' ? 0 : 0.4 }), 0.25);
    add(new THREE.TorusGeometry(0.075, 0.012, 8, 24), gold, 1.06, Math.PI / 2);
    add(new THREE.ConeGeometry(0.03, 0.14, 8), gold, 0.96, Math.PI);
    const orb = add(new THREE.IcosahedronGeometry(0.055 + (gi * 0.012), 2), new THREE.MeshStandardMaterial({ color: glow || 0x7ab8ff, emissive: glow || 0x2a5aff, emissiveIntensity: 0.8 + gi, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.92 }), 1.08);
    orb.name = 'orb'; g.userData = { base: 0.85, tip: 1.12, glow: glow || 0x7ab8ff, grade, orb };
    if (gi > 0.3) { const l = new THREE.PointLight(glow, gi * 1.2, 2.5, 2); l.position.y = 1.08; g.add(l); }
  }
  return g;
}

/** 오른손 뼈 찾기: 'R Hand', 'Hand.R', 'hand_r', 'RightHand' … (IK 조종 뼈 제외) */
export function findRightHand(root: THREE.Object3D): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  root.traverse((o) => { const b = o as THREE.Bone; if (!b.isBone || found) return; const n = b.name.toLowerCase().replace(/[^a-z]/g, '');
    if (n.includes('ik')) return; if (/^(r|right)hand|^handr$|^handright/.test(n) || /^hand(r|right)\d*$/.test(n)) found = b; });
  return found;
}

/**
 * 무기를 손뼈에 붙인다. 바인드 자세에서 '팔뚝 방향에 수직인 몸 앞쪽'을 칼날 방향으로 잡고,
 * 그 관계를 손뼈 기준으로 고정하므로 이후 손목 회전을 그대로 따라간다.
 */
export function attachWeapon(model: THREE.Object3D, weapon: THREE.Object3D): boolean {
  const hand = findRightHand(model); if (!hand || !hand.parent) return false;
  model.updateMatrixWorld(true);                                    // 지금(대기 동작) 자세 기준
  const hp = hand.getWorldPosition(new THREE.Vector3()), fp = hand.parent.getWorldPosition(new THREE.Vector3());
  const arm = hp.clone().sub(fp).normalize();
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new THREE.Quaternion()));
  let dir = fwd.clone().sub(arm.clone().multiplyScalar(fwd.dot(arm))); if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0); dir.normalize();
  dir.add(new THREE.Vector3(0, 0.35, 0)).normalize();               // 살짝 위로 세워 든다
  const grip = hp.clone().add(arm.clone().multiplyScalar(0.07));
  const hq = hand.getWorldQuaternion(new THREE.Quaternion());
  weapon.quaternion.copy(hq.clone().invert().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)));
  hand.add(weapon); weapon.position.copy(hand.worldToLocal(grip.clone()));
  weapon.updateMatrixWorld(true); const ws = weapon.getWorldScale(new THREE.Vector3()); weapon.scale.set(1 / ws.x, 1 / ws.y, 1 / ws.z);
  return true;
}
