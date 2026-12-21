import { T, BLOCKED } from './constants';
import { hash2, rng } from './rng';

export interface ZoneDef {
  id: string; name: string; w: number; h: number; seed: number;
  water: number;            // 0..1 물 비율
  rocks: number;            // 0..1 바위 비율
  safe?: boolean;           // 몬스터 비출현
  spawn: { x: number; y: number };
  portals: { x: number; y: number; to: string; tx: number; ty: number; minEra?: number; label: string }[];
  clear: { x: number; y: number; r: number }[];   // 반드시 비워둘 원(NPC·포털·스폰)
}
export interface GameMap { w: number; h: number; tiles: Uint8Array }

function vnoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  const u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x: number, y: number, seed: number) =>
  vnoise(x / 9, y / 9, seed) * 0.6 + vnoise(x / 4, y / 4, seed + 7) * 0.3 + vnoise(x / 2, y / 2, seed + 13) * 0.1;

export function generateMap(z: ZoneDef): GameMap {
  const { w, h } = z;
  const tiles = new Uint8Array(w * h);
  const r = rng(z.seed);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = fbm(x, y, z.seed);
    let t: number = T.GRASS;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) t = T.WALL;
    else if (n < z.water) t = T.WATER;
    else if (n < z.water + 0.04) t = T.SAND;
    else if (fbm(x + 400, y + 400, z.seed + 3) > 1 - z.rocks) t = T.ROCK;
    else if (r() < 0.04) t = T.DIRT;
    tiles[y * w + x] = t;
  }
  // 비워둘 영역과 스폰→포털 길 확보
  const carve = (cx: number, cy: number, rad: number, to: number) => {
    for (let y = Math.max(1, Math.floor(cy - rad)); y <= Math.min(h - 2, Math.ceil(cy + rad)); y++)
      for (let x = Math.max(1, Math.floor(cx - rad)); x <= Math.min(w - 2, Math.ceil(cx + rad)); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) tiles[y * w + x] = to;
  };
  for (const c of z.clear) carve(c.x, c.y, c.r, T.GRASS);
  const road = (x0: number, y0: number, x1: number, y1: number) => {
    let x = Math.floor(x0), y = Math.floor(y0);
    const tx = Math.floor(x1), ty = Math.floor(y1);
    while (x !== tx || y !== ty) {
      if (x !== tx && (y === ty || r() < 0.5)) x += Math.sign(tx - x); else y += Math.sign(ty - y);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const px = x + dx, py = y + dy;
        if (px > 0 && py > 0 && px < w - 1 && py < h - 1) tiles[py * w + px] = T.DIRT;
      }
    }
  };
  for (const p of z.portals) road(z.spawn.x, z.spawn.y, p.x, p.y);
  for (const p of z.portals) { carve(p.x, p.y, 1.5, T.GRASS); tiles[Math.floor(p.y) * w + Math.floor(p.x)] = T.PORTAL; }
  return { w, h, tiles };
}

export const tileAt = (m: GameMap, x: number, y: number) => {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return T.WALL;
  return m.tiles[ty * m.w + tx];
};
export const isBlockedTile = (m: GameMap, tx: number, ty: number) =>
  tx < 0 || ty < 0 || tx >= m.w || ty >= m.h || BLOCKED.has(m.tiles[ty * m.w + tx]);

/** 반지름 rad 원이 서 있을 수 있는가(네 모서리 검사). */
export function canStand(m: GameMap, x: number, y: number, rad: number) {
  return !isBlockedTile(m, Math.floor(x - rad), Math.floor(y - rad)) &&
         !isBlockedTile(m, Math.floor(x + rad), Math.floor(y - rad)) &&
         !isBlockedTile(m, Math.floor(x - rad), Math.floor(y + rad)) &&
         !isBlockedTile(m, Math.floor(x + rad), Math.floor(y + rad));
}
/** 축 분리 이동: 벽을 따라 미끄러진다. 서버와 클라이언트 예측이 동일하게 사용. */
export function moveWithCollision(m: GameMap, x: number, y: number, dx: number, dy: number, rad: number) {
  let nx = x, ny = y;
  if (canStand(m, x + dx, y, rad)) nx = x + dx;
  if (canStand(m, nx, y + dy, rad)) ny = y + dy;
  return { x: nx, y: ny };
}
/** 걸어서 도달 가능한가(BFS). 맵 검증용. */
export function reachable(m: GameMap, sx: number, sy: number, tx: number, ty: number) {
  const seen = new Uint8Array(m.w * m.h), q = [Math.floor(sy) * m.w + Math.floor(sx)];
  const goal = Math.floor(ty) * m.w + Math.floor(tx);
  seen[q[0]] = 1;
  for (let i = 0; i < q.length; i++) {
    const c = q[i]; if (c === goal) return true;
    const cx = c % m.w, cy = (c / m.w) | 0;
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + ax, ny = cy + ay;
      if (isBlockedTile(m, nx, ny)) continue;
      const k = ny * m.w + nx; if (seen[k]) continue; seen[k] = 1; q.push(k);
    }
  }
  return false;
}
