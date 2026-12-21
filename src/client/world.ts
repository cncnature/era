// 지형·물·나무·바위·건물·포털을 그린다. 논리 맵(1m 타일)에서 그대로 만든다.
import * as THREE from 'three';
import { T } from '../shared/constants';
import { generateMap, type GameMap, type ZoneDef } from '../shared/mapgen';
import { fbm, hash2 } from '../shared/rng';

export interface World { group: THREE.Group; ground: THREE.Mesh; height: (x: number, y: number) => number; map: GameMap; def: ZoneDef; update: (t: number) => void; dispose: () => void }

const texCache = new Map<string, THREE.Texture>();
function canvasTex(key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.Texture {
  if (texCache.has(key)) return texCache.get(key)!;
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d')!; draw(g, size);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  texCache.set(key, t); return t;
}
/** Magnific 등으로 만든 질감 이미지가 assets/ai/textures/ 에 있으면 그걸 쓰고, 없으면 절차 생성 */
function aiTex(name: string, fallback: THREE.Texture, repeat: number): THREE.Texture {
  const t = fallback.clone(); t.needsUpdate = true; t.repeat.set(repeat, repeat);
  const img = new Image(); img.onload = () => { t.image = img; t.needsUpdate = true; }; img.src = `/assets/ai/textures/${name}.jpg`;
  return t;
}
const grassTex = () => canvasTex('grass', 512, (g, s) => {
  g.fillStyle = '#56702f'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 30000; i++) { const x = Math.random() * s, y = Math.random() * s; g.strokeStyle = `hsl(${78 + Math.random() * 30},${30 + Math.random() * 25}%,${18 + Math.random() * 26}%)`;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 3, y - 2 - Math.random() * 6); g.stroke(); }
});
const stoneTex = () => canvasTex('stone', 512, (g, s) => {
  g.fillStyle = '#7d766a'; g.fillRect(0, 0, s, s);
  const rows = 8; for (let r = 0; r < rows; r++) { const h = s / rows; let x = (r % 2) * -32;
    while (x < s) { const w = 48 + Math.random() * 40; const l = 38 + Math.random() * 16;
      g.fillStyle = `hsl(35,${8 + Math.random() * 8}%,${l}%)`; g.fillRect(x + 2, r * h + 2, w - 4, h - 4);
      g.fillStyle = 'rgba(0,0,0,.15)'; g.fillRect(x + 2, r * h + h - 6, w - 4, 4); x += w; } }
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},.06)`; g.fillRect(Math.random() * s, Math.random() * s, 2, 2); }
});
const plasterTex = () => canvasTex('plaster', 256, (g, s) => {
  g.fillStyle = '#d8ccb0'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 6000; i++) { g.fillStyle = `rgba(90,70,40,${Math.random() * 0.06})`; g.fillRect(Math.random() * s, Math.random() * s, 3, 3); }
  g.fillStyle = '#4a3322'; g.fillRect(0, 0, s, 14); g.fillRect(0, s - 14, s, 14); g.fillRect(0, 0, 14, s); g.fillRect(s - 14, 0, 14, s);
  g.save(); g.translate(s / 2, s / 2); g.rotate(Math.PI / 4); g.fillRect(-s, -6, s * 2, 12); g.restore();
});
const roofTex = () => canvasTex('roof', 256, (g, s) => {
  g.fillStyle = '#5c2a22'; g.fillRect(0, 0, s, s);
  for (let r = 0; r < 16; r++) for (let c = 0; c < 8; c++) { const x = c * 32 + (r % 2) * 16, y = r * 16;
    g.fillStyle = `hsl(${6 + Math.random() * 8},${35 + Math.random() * 15}%,${18 + Math.random() * 10}%)`; g.beginPath(); g.ellipse(x + 16, y + 10, 15, 9, 0, 0, Math.PI); g.fill(); }
});
const dirtTex = () => canvasTex('dirt', 256, (g, s) => {
  g.fillStyle = '#7a6448'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 9000; i++) { const l = 25 + Math.random() * 25; g.fillStyle = `hsl(30,${20 + Math.random() * 15}%,${l}%)`; g.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 2, 2); }
});

export function buildWorld(def: ZoneDef, scene: THREE.Scene): World {
  const map = generateMap(def); const { w, h } = map; const group = new THREE.Group(); scene.add(group);
  const town = def.kind === 'town', dungeon = def.kind === 'dungeon';
  // ---- 높이: 이동 가능한 곳은 완만하게, 절벽은 높게, 물은 낮게 ----
  const tileH = (tx: number, ty: number) => {
    const t = tx < 0 || ty < 0 || tx >= w || ty >= h ? T.CLIFF : map.tiles[ty * w + tx];
    const base = town ? 0 : (fbm(tx, ty, def.seed + 99) - 0.5) * 1.6;
    if (t === T.WATER) return base - 0.9;
    if (t === T.CLIFF) return base + 3.5 + fbm(tx + 50, ty, def.seed) * 4;
    if (t === T.ROCK) return base + 0.25;
    if (t === T.PAVE) return town ? 0.02 : base;
    return base;
  };
  const cornerH = new Float32Array((w + 1) * (h + 1));
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
    let s = 0, n = 0, mx = -99; for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) { const v = tileH(x + dx, y + dy); s += v; n++; mx = Math.max(mx, v); }
    const avg = s / n; cornerH[y * (w + 1) + x] = mx > 2.5 && avg < 2.5 ? avg * 0.6 + mx * 0.4 : avg;
  }
  const height = (x: number, y: number) => {
    const fx = Math.min(w - 0.001, Math.max(0, x)), fy = Math.min(h - 0.001, Math.max(0, y));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0, W = w + 1;
    const a = cornerH[y0 * W + x0], b = cornerH[y0 * W + x0 + 1], c = cornerH[(y0 + 1) * W + x0], d = cornerH[(y0 + 1) * W + x0 + 1];
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
  };
  // ---- 지형 메시(타일 색 정점 혼합) ----
  const geo = new THREE.PlaneGeometry(w, h, w, h); geo.rotateX(-Math.PI / 2); geo.translate(w / 2, 0, h / 2);
  const pos = geo.attributes.position; const col = new Float32Array(pos.count * 3);
  const C = { grass: new THREE.Color(dungeon ? 0x7a8468 : 0xc8d4b0), dry: new THREE.Color(0xd8cca0), dirt: new THREE.Color(0xa08868), sand: new THREE.Color(0xd8c89c),
    rock: new THREE.Color(0x8c8880), pave: new THREE.Color(0xb8b0a2), cliff: new THREE.Color(0x857d70), moss: new THREE.Color(0x667a50) };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, cornerH[Math.round(z) * (w + 1) + Math.round(x)]);
    const tx = Math.min(w - 1, Math.max(0, Math.round(x - 0.5))), ty = Math.min(h - 1, Math.max(0, Math.round(z - 0.5))); const t = map.tiles[ty * w + tx];
    let c = C.grass.clone().lerp(C.dry, fbm(x + 300, z + 300, def.seed) * 0.8);
    if (t === T.DIRT || t === T.PAVE || t === T.BUILDING) c = new THREE.Color(0xe8e0d0); else if (t === T.SAND || t === T.WATER) c = C.sand.clone();
    else if (t === T.CLIFF) c = C.cliff.clone().lerp(C.moss, fbm(x, z, 7) * 0.5); else if (t === T.ROCK) c = C.rock.clone();
    col.set([c.r, c.g, c.b], i * 3);
  }
  // 흙(길)·돌(광장) 섞임 비율: 주변 3x3 타일 평균으로 부드럽게
  const bl = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { const x = Math.round(pos.getX(i)), z = Math.round(pos.getZ(i)); let d = 0, p2 = 0, n = 0;
    for (let dy = -2; dy <= 1; dy++) for (let dx = -2; dx <= 1; dx++) { const tx = x + dx, ty = z + dy; if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue; const t = map.tiles[ty * w + tx]; n++;
      if (t === T.DIRT || t === T.SAND) d++; if (t === T.PAVE || t === T.BUILDING) p2++; }
    bl[i * 2] = Math.min(1, (d / n) * 1.6); bl[i * 2 + 1] = Math.min(1, (p2 / n) * 1.6); }
  geo.setAttribute('blend', new THREE.BufferAttribute(bl, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const gmat = new THREE.MeshStandardMaterial({ map: aiTex('ground_grass', grassTex(), 1), vertexColors: true, roughness: 0.95 });
  const dirtT = aiTex('ground_dirt', dirtTex(), 1), paveT = aiTex('ground_pave', stoneTex(), 1);
  gmat.onBeforeCompile = (sh) => {
    sh.uniforms.dirtMap = { value: dirtT }; sh.uniforms.paveMap = { value: paveT };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 blend; varying vec2 vBlend; varying vec2 vWuv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvBlend = blend; vWuv = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D dirtMap; uniform sampler2D paveMap; varying vec2 vBlend; varying vec2 vWuv;')
      .replace('#include <map_fragment>', `
        vec4 g1 = texture2D(map, vWuv / 3.0); vec4 g2 = texture2D(map, vWuv / 11.0 + 0.37);
        vec4 grass = mix(g1, g2, 0.35);
        vec4 dirt = texture2D(dirtMap, vWuv / 2.5);
        vec4 pave = texture2D(paveMap, vWuv / 4.0);
        float n = fract(sin(dot(floor(vWuv * 1.7), vec2(12.9898, 78.233))) * 43758.5453) * 0.25;
        float db = smoothstep(0.25 - n, 0.75 - n, vBlend.x); float pb = smoothstep(0.2, 0.6, vBlend.y);
        vec4 tex = mix(mix(grass, dirt, db), pave, pb);
        diffuseColor *= tex;`);
  };
  const ground = new THREE.Mesh(geo, gmat);
  ground.receiveShadow = true; group.add(ground);
  // 길·광장: 흙/돌 질감을 따로 덮는다
  const overlay = (tileType: number, tex: THREE.Texture, yOff: number) => {
    const g2 = new THREE.BufferGeometry(); const v: number[] = [], uv: number[] = [];
    for (let ty = 0; ty < h; ty++) for (let tx = 0; tx < w; tx++) { if (map.tiles[ty * w + tx] !== tileType) continue;
      const q = [[tx, ty], [tx + 1, ty], [tx + 1, ty + 1], [tx, ty + 1]].map(([x, y]) => [x, cornerH[y * (w + 1) + x] + yOff, y]);
      for (const k of [0, 2, 1, 0, 3, 2]) { v.push(...q[k]); uv.push(q[k][0] / 3, q[k][2] / 3); } }
    if (!v.length) return;
    g2.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g2.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g2.computeVertexNormals();
    const m = new THREE.Mesh(g2, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2 })); m.receiveShadow = true; group.add(m);
  };
  void overlay;
  // ---- 물 ----
  const water = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: dungeon ? 0x1c3038 : 0x2a5872, roughness: 0.06, metalness: 0.5, transparent: true, opacity: 0.86 }));
  water.rotation.x = -Math.PI / 2; water.position.set(w / 2, town ? -0.5 : -0.55, h / 2); group.add(water);
  // ---- 나무·바위(인스턴싱) ----
  const trees: { x: number; y: number; s: number }[] = [], rocks: typeof trees = [], cliffs: typeof trees = [];
  for (let ty = 0; ty < h; ty++) for (let tx = 0; tx < w; tx++) { const t = map.tiles[ty * w + tx], r = hash2(tx, ty, def.seed);
    if (t === T.FOREST && r < 0.55) trees.push({ x: tx + 0.2 + hash2(tx, ty, 3) * 0.6, y: ty + 0.2 + hash2(tx, ty, 4) * 0.6, s: 0.8 + r * 0.9 });
    else if (t === T.ROCK && r < 0.6) rocks.push({ x: tx + 0.5, y: ty + 0.5, s: 0.5 + r * 0.9 });
    else if (t === T.CLIFF && r < 0.12) cliffs.push({ x: tx + 0.5, y: ty + 0.5, s: 1.2 + r * 2 });
    else if ((t === T.GRASS) && r < (town ? 0.004 : 0.012) && !def.safe) trees.push({ x: tx + 0.5, y: ty + 0.5, s: 0.9 + r * 30 }); }
  const inst = (g: THREE.BufferGeometry, m: THREE.Material, pts: typeof trees, yOff = 0, shadow = true) => {
    if (!pts.length) return; const im = new THREE.InstancedMesh(g, m, pts.length); const o = new THREE.Object3D();
    pts.forEach((p, i) => { o.position.set(p.x, height(p.x, p.y) + yOff, p.y); o.rotation.set(0, hash2(p.x * 7, p.y * 3, 1) * 6.28, 0); o.scale.setScalar(p.s); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.castShadow = shadow; im.receiveShadow = true; group.add(im);
  };
  const trunk = new THREE.CylinderGeometry(0.12, 0.26, 2.4, 7); trunk.translate(0, 1.2, 0);
  inst(trunk, new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 1 }), trees);
  const leafCol = dungeon ? 0x4a5a3c : 0x3a6530;
  const leafMat = new THREE.MeshStandardMaterial({ color: leafCol, roughness: 0.8 });
  for (const [yy, rr, sx] of [[2.4, 1.35, 0], [3.2, 1.05, 0.5], [3.0, 0.95, -0.55], [3.9, 0.8, 0.1]] as const) {
    const g = new THREE.IcosahedronGeometry(rr, 3); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i); const k = 1 + (fbm(vx * 9 + 50, vz * 9 + vy * 5, 11) - 0.5) * 0.7; p.setXYZ(i, vx * k, vy * k * 0.85, vz * k); }
    g.computeVertexNormals(); g.translate(sx, yy, sx * 0.4); inst(g, leafMat, trees);
  }
  const rockG = new THREE.DodecahedronGeometry(0.7, 1); { const p = rockG.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.75 + hash2(i, 3, 9) * 0.5; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.7, p.getZ(i) * k); } rockG.computeVertexNormals(); }
  const rockM = new THREE.MeshStandardMaterial({ color: 0x8a857c, roughness: 0.95, flatShading: true, map: stoneTex() });
  inst(rockG, rockM, rocks, 0.1); inst(rockG, rockM, cliffs, 0.5);
  // ---- 건물(마을) ----
  const stoneM = new THREE.MeshStandardMaterial({ map: aiTex('wall_stone', stoneTex(), 1), roughness: 0.9 });
  const plasterM = new THREE.MeshStandardMaterial({ map: aiTex('wall_plaster', plasterTex(), 1), roughness: 0.9 });
  const roofM = new THREE.MeshStandardMaterial({ map: aiTex('roof_tiles', roofTex(), 1), roughness: 0.8 });
  const woodM = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.9 });
  const glowM = new THREE.MeshStandardMaterial({ color: 0xffc070, emissive: 0xffa040, emissiveIntensity: 1.4 });
  const lights: THREE.PointLight[] = [];
  for (const b of def.buildings ?? []) {
    const bx = b.x + b.w / 2, by = b.y + b.h / 2, gy = height(bx, by); const H1 = b.style === 'hall' ? 3.6 : 2.4, H2 = b.style === 'hall' ? 3.2 : 2.3;
    const g = new THREE.Group(); g.position.set(bx, gy, by);
    const base = new THREE.Mesh(new THREE.BoxGeometry(b.w, H1, b.h), stoneM); base.position.y = H1 / 2;
    const up = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.3, H2, b.h + 0.3), plasterM); up.position.y = H1 + H2 / 2;
    const roofH = Math.min(b.w, b.h) * 0.55; const roofShape = new THREE.Shape(); const half = b.w / 2 + 0.6;
    roofShape.moveTo(-half, 0); roofShape.lineTo(0, roofH); roofShape.lineTo(half, 0); roofShape.lineTo(-half, 0);
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: b.h + 1.2, bevelEnabled: false }), roofM); roof.position.set(0, H1 + H2, -(b.h + 1.2) / 2);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.0, 0.15), woodM); door.position.set(0, 1.0, b.h / 2 + 0.05);
    g.add(base, up, roof, door);
    for (const sx of [-b.w / 3, b.w / 3]) { const win = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.8, 0.1), glowM); win.position.set(sx, H1 + H2 * 0.5, b.h / 2 + 0.2); g.add(win); }
    if (b.style === 'hall') { const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, H1 + H2 + 4, 10), stoneM); tower.position.set(b.w / 2 - 1, (H1 + H2 + 4) / 2, -b.h / 2 + 1);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.2, 10), roofM); cone.position.set(b.w / 2 - 1, H1 + H2 + 4 + 1.6, -b.h / 2 + 1); g.add(tower, cone); }
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } }); group.add(g);
  }
  // ---- 횃불(마을 광장·포털) ----
  const torch = (x: number, y: number) => {
    const gy = height(x, y); const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 2.2, 6), woodM); post.position.set(x, gy + 1.1, y); post.castShadow = true;
    const fire = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffb048 })); fire.position.set(x, gy + 2.35, y);
    const l = new THREE.PointLight(0xff9a40, 6, 9, 2); l.position.copy(fire.position); lights.push(l); group.add(post, fire, l);
  };
  if (def.plaza) for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; torch(def.plaza.x + Math.cos(a) * (def.plaza.r - 0.8), def.plaza.y + Math.sin(a) * (def.plaza.r - 0.8)); }
  // 마을 광장 분수
  if (town && def.plaza) { const fx = def.plaza.x, fy = def.plaza.y, gy = height(fx, fy);
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.6, 24), stoneM); basin.position.set(fx, gy + 0.3, fy);
    const wat = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.05, 24), new THREE.MeshStandardMaterial({ color: 0x4a88aa, roughness: 0.05, metalness: 0.4 })); wat.position.set(fx, gy + 0.55, fy);
    const col2 = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 2.2, 10), stoneM); col2.position.set(fx, gy + 1.1, fy);
    basin.castShadow = col2.castShadow = true; group.add(basin, wat, col2); }
  // ---- 포털 ----
  const portalMats: THREE.MeshBasicMaterial[] = [];
  for (const p of def.portals) {
    const gy = height(p.x, p.y);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.08, 8, 48), new THREE.MeshBasicMaterial({ color: 0x8fd0ff })); ring.position.set(p.x, gy + 1.5, p.y);
    const disk = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32), new THREE.MeshBasicMaterial({ color: 0x5aa8ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
    disk.position.copy(ring.position); ring.lookAt(def.spawn.x, gy + 1.5, def.spawn.y); disk.quaternion.copy(ring.quaternion);
    portalMats.push(disk.material as THREE.MeshBasicMaterial);
    const pl = new THREE.PointLight(0x6ab8ff, 5, 8, 2); pl.position.copy(ring.position);
    for (const sx of [-1.4, 1.4]) { const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.4, 0.4), stoneM); pillar.position.set(sx, 0, 0); pillar.position.applyQuaternion(ring.quaternion).add(new THREE.Vector3(p.x, gy + 1.7, p.y)); pillar.castShadow = true; group.add(pillar); }
    group.add(ring, disk, pl);
  }
  return { group, ground, height, map, def,
    update: (t) => { portalMats.forEach((m) => (m.opacity = 0.3 + Math.sin(t * 3) * 0.12)); lights.forEach((l, i) => (l.intensity = 5 + Math.sin(t * 13 + i * 7) * 0.8 + Math.sin(t * 7.3 + i) * 0.6)); },
    dispose: () => { scene.remove(group); group.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); } };
}
