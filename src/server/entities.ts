import type { WebSocket } from 'ws';
import type { MonsterDef, NpcDef, Stat } from '../shared/content';
import type { Act, S2C } from '../shared/protocol';
import type { GameMap, ZoneDef } from '../shared/mapgen';
import { CELL } from '../shared/constants';

let nextId = 1;
export const newId = () => nextId++;

export abstract class Ent {
  readonly id = newId();
  abstract readonly k: 'p' | 'm' | 'n' | 'd' | 'e';
  zone: Zone | null = null;
  x = 0; y = 0; r = 0;
  ver = 1;                 // 바뀔 때마다 증가 → 스냅샷 델타
  st: Act = 'idle';
  tg = 0;
  cellKey = '';
  touch() { this.ver++; }
}

export interface CharData {
  name: string; cls: string; lv: number; exp: number; hp: number; mp: number; cp: number;
  zone: string; x: number; y: number; adena: number;
  inv: ({ id: string; n: number; e?: number } | null)[];
  equip?: Record<string, string | null>;
  enc?: Record<string, number>;          // 장비 칸별 강화 수치
  clan?: string;
}

export type Pending =
  | { type: 'attack'; id: number }
  | { type: 'skill'; id: number; skill: string }
  | { type: 'pickup'; id: number }
  | { type: 'talk'; id: number };

export class Player extends Ent {
  readonly k = 'p';
  ws: WebSocket | null = null;
  mp = 0; cp = 0; hp = 0;
  path: { x: number; y: number }[] = [];
  pathFor = { x: 0, y: 0, at: 0 };        // 추적 중인 대상 위치(경로 재계산 판단용)
  pending: Pending | null = null;
  cast: { skill: string; target: number; end: number; total: number } | null = null;
  nextAtk = 0;
  cd = new Map<string, number>();          // 스킬·아이템 → 재사용 가능 시각
  buffs: { stat: Stat; mul: number; until: number; name: string }[] = [];
  lastHurt = 0; lastPortal = 0; lastChat = 0; lastPortalMsg = 0;
  known = new Map<number, number>();       // id → 보낸 ver
  dialogNpc = 0;
  invDirty = true;
  auto: { x: number; y: number; next: number } | null = null;
  hpMax = 1; mpMax = 1;
  pvp = false; party: Party | null = null; pet: Pet | null = null; trade: Trade | null = null;
  asks = new Map<number, { fn: (yes: boolean) => void; until: number }>();   // 자동 사냥: 시작 위치·다음 판단 시각
  tick = 0;
  constructor(public c: CharData) { super(); }
  send(m: S2C) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
}

export class Monster extends Ent {
  readonly k = 'm';
  hp: number;
  state: 'idle' | 'chase' | 'return' | 'dead' = 'idle';
  hate = new Map<number, number>();         // 플레이어 id → 누적 피해(경험치 분배에도 사용)
  nextAtk = 0; nextSkill = 0; nextWander = 0; nextRepath = 0; nextScan = 0;
  deadAt = 0; respawnAt = 0;
  path: { x: number; y: number }[] = [];
  home = { x: 0, y: 0 };
  constructor(public def: MonsterDef, public spawn: { x: number; y: number; r: number }) { super(); this.hp = def.hp; }
}

export class Pet extends Ent {
  readonly k = 'e';
  path: { x: number; y: number }[] = []; nextAtk = 0; nextRepath = 0;
  constructor(public owner: Player, public item: string, public def: { name: string; model: string; scale: number; atk: number; spd: number }) { super(); }
}

export class Party { constructor(public leader: Player, public members: Player[] = [leader]) {} }

export class Trade {
  offer = new Map<number, { slot: number; n: number }[]>(); adena = new Map<number, number>(); ok = new Map<number, boolean>();
  constructor(public a: Player, public b: Player) { for (const p of [a, b]) { this.offer.set(p.id, []); this.adena.set(p.id, 0); this.ok.set(p.id, false); } }
  other(p: Player) { return p === this.a ? this.b : this.a; }
}

export class Npc extends Ent {
  readonly k = 'n';
  constructor(public def: NpcDef) { super(); }
}

export class Drop extends Ent {
  readonly k = 'd';
  constructor(public item: string, public n: number, public owner: number, public ownerUntil: number, public expire: number) { super(); }
}

export class Zone {
  ents = new Map<number, Ent>();
  grid = new Map<string, Set<Ent>>();
  monsters: Monster[] = [];
  events: { x: number; y: number; ev: any }[] = [];
  constructor(public def: ZoneDef, public map: GameMap) {}
  key(x: number, y: number) { return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; }
  add(e: Ent) { e.zone = this; this.ents.set(e.id, e); e.cellKey = this.key(e.x, e.y); this.cell(e.cellKey).add(e); }
  remove(e: Ent) { this.ents.delete(e.id); this.grid.get(e.cellKey)?.delete(e); e.zone = null; }
  moved(e: Ent) { const k = this.key(e.x, e.y); if (k !== e.cellKey) { this.grid.get(e.cellKey)?.delete(e); e.cellKey = k; this.cell(k).add(e); } }
  private cell(k: string) { let s = this.grid.get(k); if (!s) { s = new Set(); this.grid.set(k, s); } return s; }
  *query(x: number, y: number, r: number): Generator<Ent> {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL), y0 = Math.floor((y - r) / CELL), y1 = Math.floor((y + r) / CELL);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const s = this.grid.get(`${cx},${cy}`); if (!s) continue;
      for (const e of s) if ((e.x - x) ** 2 + (e.y - y) ** 2 <= r * r) yield e;
    }
  }
  emit(x: number, y: number, ev: any) { this.events.push({ x, y, ev }); }
}
