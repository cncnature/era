import type { WebSocket } from 'ws';
import { CELL } from '../shared/constants';
import { generateMap, type GameMap, type ZoneDef } from '../shared/mapgen';
import type { ItemStack, WireEnt, Ev, QuestState } from '../shared/protocol';
import type { MonsterDef, NodeDef, NpcDef } from '../shared/content';

let nextId = 1;
export const newId = () => nextId++;

export class Ent {
  id = newId(); ver = 0;
  zone: Zone | null = null;
  constructor(public kind: WireEnt['k'], public d: string, public x: number, public y: number) {}
  hp = 0; mh = 0; lv = 0; f = 0;
  touch() { this.ver++; }
  wire(): WireEnt {
    const w: WireEnt = { id: this.id, k: this.kind, x: Math.round(this.x * 100) / 100, y: Math.round(this.y * 100) / 100, d: this.d };
    if (this.mh) { w.hp = Math.ceil(this.hp); w.mh = this.mh; }
    if (this.lv) w.lv = this.lv;
    if (this.f) w.f = this.f;
    return w;
  }
}

export class Monster extends Ent {
  state: 'idle' | 'chase' | 'return' | 'dead' = 'idle';
  target: Player | null = null; atkAt = 0; respawnAt = 0; wanderT = 0; wx = 0; wy = 0;
  constructor(public def: MonsterDef, public sx: number, public sy: number) {
    super('m', def.id, sx, sy); this.hp = this.mh = def.hp; this.lv = def.lv;
  }
}
export class ResNode extends Ent {
  respawnAt = 0; locked = false;
  constructor(public def: NodeDef, x: number, y: number) { super('r', def.id, x, y); }
  avail(now: number, era: number) { return now >= this.respawnAt && era >= (this.def.minEra ?? 0); }
}
export class Npc extends Ent { constructor(public def: NpcDef) { super('n', def.id, def.x, def.y); } }
export class Drop extends Ent {
  constructor(public stack: ItemStack, x: number, y: number, public ownerId: number, public ownerUntil: number, public expireAt: number) { super('i', stack.id, x, y); }
}

export interface CharData {
  name: string; zone: string; x: number; y: number; hp: number; lv: number; xp: number; shells: number;
  inv: (ItemStack | null)[]; eq: { weapon: string | null; armor: string | null; tool: string | null };
  quests: Record<string, { state: 'active' | 'ready' | 'done'; prog: number }>;
  donated: number;
}

export class Player extends Ent {
  ws: WebSocket | null = null;
  known = new Map<number, number>();
  seq = 0; mx = 0; my = 0; ack = 0;
  target: Ent | null = null;
  atkAt = 0; gatherAt = 0; lastHurt = 0; regenAt = 0; portalAt = 0; chatAt = 0;
  skillCd = new Map<string, number>();
  dirtyInv = true; dirtyQuests = true; dead = false;
  constructor(public c: CharData) {
    super('p', c.name, c.x, c.y); this.lv = c.lv; this.hp = c.hp;
  }
  send(o: unknown) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  questList(): QuestState[] { return Object.entries(this.c.quests).map(([id, q]) => ({ id, state: q.state, prog: q.prog })); }
}

export class Zone {
  map: GameMap;
  ents = new Map<number, Ent>();
  cells = new Map<number, Set<Ent>>();
  players = new Set<Player>();
  monsters: Monster[] = []; nodes: ResNode[] = [];
  events: (Ev)[] = [];
  constructor(public def: ZoneDef) { this.map = generateMap(def); }
  private key(x: number, y: number) { return Math.floor(y / CELL) * 1000 + Math.floor(x / CELL); }
  add(e: Ent) {
    e.zone = this; this.ents.set(e.id, e);
    const k = this.key(e.x, e.y); let s = this.cells.get(k); if (!s) this.cells.set(k, (s = new Set())); s.add(e);
    (e as any)._cell = k; e.touch();
    if (e instanceof Player) this.players.add(e);
  }
  remove(e: Ent) {
    this.ents.delete(e.id); this.cells.get((e as any)._cell)?.delete(e);
    if (e instanceof Player) this.players.delete(e);
    e.zone = null;
  }
  moveTo(e: Ent, x: number, y: number) {
    if (x === e.x && y === e.y) return;
    e.x = x; e.y = y;
    const k = this.key(x, y), o = (e as any)._cell as number;
    if (k !== o) { this.cells.get(o)?.delete(e); let s = this.cells.get(k); if (!s) this.cells.set(k, (s = new Set())); s.add(e); (e as any)._cell = k; }
    e.touch();
  }
  query(x: number, y: number, r: number, fn: (e: Ent) => void) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL), y0 = Math.floor((y - r) / CELL), y1 = Math.floor((y + r) / CELL);
    const r2 = r * r;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const s = this.cells.get(cy * 1000 + cx); if (!s) continue;
      for (const e of s) if ((e.x - x) ** 2 + (e.y - y) ** 2 <= r2) fn(e);
    }
  }
}
