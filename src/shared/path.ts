import { type GameMap, isBlockedTile, canStand } from './mapgen';

/** 두 점 사이를 반지름 rad 로 막힘 없이 지나갈 수 있는가(0.25m 간격 표본) */
export function lineClear(m: GameMap, x0: number, y0: number, x1: number, y1: number, rad: number) {
  const d = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(d / 0.25));
  for (let i = 1; i <= n; i++) { const k = i / n; if (!canStand(m, x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, rad)) return false; }
  return true;
}

/** 서 있을 수 없는 목적지면 가장 가까운 빈 칸으로 옮긴다 */
export function nearestFree(m: GameMap, x: number, y: number, rad: number, maxR = 6): { x: number; y: number } | null {
  if (canStand(m, x, y, rad)) return { x, y };
  for (let r = 1; r <= maxR; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const px = Math.floor(x) + dx + 0.5, py = Math.floor(y) + dy + 0.5;
    if (canStand(m, px, py, rad)) return { x: px, y: py };
  }
  return null;
}

class Heap { a: number[] = []; f: Float64Array; constructor(n: number) { this.f = new Float64Array(n); }
  push(i: number) { const a = this.a; a.push(i); let c = a.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (this.f[a[p]] <= this.f[a[c]]) break; [a[p], a[c]] = [a[c], a[p]]; c = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop()!; if (a.length) { a[0] = last; let c = 0; for (;;) { const l = c * 2 + 1, r = l + 1; let s = c;
    if (l < a.length && this.f[a[l]] < this.f[a[s]]) s = l; if (r < a.length && this.f[a[r]] < this.f[a[s]]) s = r; if (s === c) break; [a[s], a[c]] = [a[c], a[s]]; c = s; } } return top; }
  get size() { return this.a.length; } }

/**
 * 격자 A*(8방향, 모서리 끼어가기 금지) 뒤 시야선으로 웨이포인트를 줄인다.
 * 반환: 도착점까지의 웨이포인트(시작점 제외). 길이 없으면 null.
 */
export function findPath(m: GameMap, sx: number, sy: number, tx: number, ty: number, rad: number, maxNodes = 30000): { x: number; y: number }[] | null {
  if (lineClear(m, sx, sy, tx, ty, rad)) return [{ x: tx, y: ty }];
  const W = m.w, s = Math.floor(sy) * W + Math.floor(sx), goal = Math.floor(ty) * W + Math.floor(tx);
  if (isBlockedTile(m, goal % W, (goal / W) | 0)) return null;
  const g = new Float64Array(W * m.h).fill(Infinity), from = new Int32Array(W * m.h).fill(-1), closed = new Uint8Array(W * m.h);
  const heap = new Heap(W * m.h), gx = goal % W, gy = (goal / W) | 0;
  const hfn = (i: number) => { const dx = Math.abs(i % W - gx), dy = Math.abs(((i / W) | 0) - gy); return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy); };
  g[s] = 0; heap.f[s] = hfn(s); heap.push(s);
  let expanded = 0, found = false;
  while (heap.size) {
    const c = heap.pop(); if (closed[c]) continue; closed[c] = 1;
    if (c === goal) { found = true; break; }
    if (++expanded > maxNodes) break;
    const cx = c % W, cy = (c / W) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const nx = cx + dx, ny = cy + dy;
      if (isBlockedTile(m, nx, ny)) continue;
      if (dx && dy && (isBlockedTile(m, cx + dx, cy) || isBlockedTile(m, cx, cy + dy))) continue;
      const k = ny * W + nx; if (closed[k]) continue;
      const ng = g[c] + (dx && dy ? Math.SQRT2 : 1);
      if (ng < g[k]) { g[k] = ng; from[k] = c; heap.f[k] = ng + hfn(k); heap.push(k); }
    }
  }
  if (!found) return null;
  const cells: { x: number; y: number }[] = [];
  for (let c = goal; c !== s && c !== -1; c = from[c]) cells.push({ x: (c % W) + 0.5, y: ((c / W) | 0) + 0.5 });
  cells.reverse(); cells[cells.length - 1] = { x: tx, y: ty };
  // 시야선 단축
  const out: { x: number; y: number }[] = []; let ax = sx, ay = sy, i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !lineClear(m, ax, ay, cells[j].x, cells[j].y, rad)) j--;
    out.push(cells[j]); ax = cells[j].x; ay = cells[j].y; i = j + 1;
  }
  return out;
}
