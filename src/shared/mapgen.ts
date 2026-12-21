import { T, BLOCKED } from './constants';
import { rng, fbm } from './rng';

export interface Rect { x: number; y: number; w: number; h: number; style?: string; rot?: number }
export interface ZoneDef {
  id: string; name: string; w: number; h: number; seed: number;
  kind: 'town' | 'field' | 'dungeon';
  safe?: boolean;
  water: number; forest: number; rocks: number;   // 0..1 비율
  spawn: { x: number; y: number };
  portals: { x: number; y: number; to: string; tx: number; ty: number; label: string; minLv?: number }[];
  clear: { x: number; y: number; r: number }[];
  plaza?: { x: number; y: number; r: number };
  buildings?: Rect[];
  roads?: number[][][];                            // 폴리라인 목록 [[x,y],...]
  light?: { sun: number; fog: number; tint: string };  // 연출(클라이언트)
}
export interface GameMap { w: number; h: number; tiles: Uint8Array }

export function generateMap(z: ZoneDef): GameMap {
  const { w, h } = z;
  const tiles = new Uint8Array(w * h);
  const r = rng(z.seed);
  const edge = (x: number, y: number) => Math.min(x, y, w - 1 - x, h - 1 - y);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = fbm(x, y, z.seed), e = edge(x, y);
    let t: number = T.GRASS;
    if (e < 2 + fbm(x + 90, y + 90, z.seed) * 3) t = T.CLIFF;
    else if (n < z.water) t = T.WATER;
    else if (n < z.water + 0.035) t = T.SAND;
    else if (fbm(x + 300, y + 300, z.seed + 3) > 1 - z.forest) t = T.FOREST;
    else if (fbm(x + 600, y + 600, z.seed + 5) > 1 - z.rocks && r() < 0.5) t = T.ROCK;
    tiles[y * w + x] = t;
  }
  const set = (x: number, y: number, t: number) => { if (x >= 1 && y >= 1 && x < w - 1 && y < h - 1) tiles[y * w + x] = t; };
  const disc = (cx: number, cy: number, rad: number, t: number, onlyBlocked = false) => {
    for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++)
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= rad * rad && (!onlyBlocked || BLOCKED.has(tiles[y * w + x]))) set(x, y, t);
  };
  const line = (x0: number, y0: number, x1: number, y1: number, rad: number, t: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let i = 0; i <= n; i++) { const k = i / n; disc(x0 + (x1 - x0) * k + (r() - 0.5) * 0.6, y0 + (y1 - y0) * k + (r() - 0.5) * 0.6, rad, t); }
  };
  for (const c of z.clear) disc(c.x, c.y, c.r, T.GRASS, true);
  for (const p of z.portals) line(z.spawn.x, z.spawn.y, p.x, p.y, 1.6, T.DIRT);
  for (const rd of z.roads ?? []) for (let i = 1; i < rd.length; i++) line(rd[i - 1][0], rd[i - 1][1], rd[i][0], rd[i][1], 1.6, T.DIRT);
  if (z.plaza) disc(z.plaza.x, z.plaza.y, z.plaza.r, T.PAVE);
  for (const p of z.portals) disc(p.x, p.y, 2.2, T.PAVE);
  disc(z.spawn.x, z.spawn.y, 2, z.kind === 'town' ? T.PAVE : T.DIRT);
  for (const b of z.buildings ?? []) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) set(x, y, T.BUILDING);
  return { w, h, tiles };
}

export const tileAt = (m: GameMap, x: number, y: number) => {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return T.CLIFF;
  return m.tiles[ty * m.w + tx];
};
export const isBlockedTile = (m: GameMap, tx: number, ty: number) =>
  tx < 0 || ty < 0 || tx >= m.w || ty >= m.h || BLOCKED.has(m.tiles[ty * m.w + tx]);

export function canStand(m: GameMap, x: number, y: number, rad: number) {
  return !isBlockedTile(m, Math.floor(x - rad), Math.floor(y - rad)) && !isBlockedTile(m, Math.floor(x + rad), Math.floor(y - rad)) &&
         !isBlockedTile(m, Math.floor(x - rad), Math.floor(y + rad)) && !isBlockedTile(m, Math.floor(x + rad), Math.floor(y + rad));
}
/** 축 분리 이동: 벽을 따라 미끄러진다 */
export function moveWithCollision(m: GameMap, x: number, y: number, dx: number, dy: number, rad: number) {
  let nx = x, ny = y;
  if (canStand(m, x + dx, y, rad)) nx = x + dx;
  if (canStand(m, nx, y + dy, rad)) ny = y + dy;
  return { x: nx, y: ny };
}
export function reachable(m: GameMap, sx: number, sy: number, tx: number, ty: number) {
  const seen = new Uint8Array(m.w * m.h), q = [Math.floor(sy) * m.w + Math.floor(sx)];
  const goal = Math.floor(ty) * m.w + Math.floor(tx); seen[q[0]] = 1;
  for (let i = 0; i < q.length; i++) {
    const c = q[i]; if (c === goal) return true;
    const cx = c % m.w, cy = (c / m.w) | 0;
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + ax, ny = cy + ay; if (isBlockedTile(m, nx, ny)) continue;
      const k = ny * m.w + nx; if (!seen[k]) { seen[k] = 1; q.push(k); }
    }
  }
  return false;
}
