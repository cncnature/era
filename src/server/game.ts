import { TICK_MS, TICK_HZ, SNAP_EVERY, VIEW_R, PLAYER_SPEED, PLAYER_RADIUS, INV_SLOTS, xpForLevel, MAX_LEVEL, T } from '../shared/constants';
import { moveWithCollision, canStand, tileAt } from '../shared/mapgen';
import type { Content, ItemDef } from '../shared/content';
import type { EraInfo, Me, WireEnt, ItemStack, C2S } from '../shared/protocol';
import { rng } from '../shared/rng';
import { Ent, Monster, ResNode, Npc, Drop, Player, Zone, type CharData } from './entities';
import type { Db } from './db';

export const MAX_PLAYERS = Number(process.env.MAX_PLAYERS ?? 5);
const MONSTER_RADIUS = 0.35, LEASH = 14, INTERACT_R = 2.6;

export class Game {
  zones = new Map<string, Zone>();
  players = new Map<number, Player>();
  byName = new Map<string, Player>();
  tick = 0;
  eraPoints = 0; contrib: Record<string, number> = {};
  private rnd = Math.random;
  now = 0;                       // 게임 시간(초). 시험에서 직접 구동 가능.
  constructor(public c: Content, public db: Db, seed = 0) {
    if (seed) this.rnd = rng(seed);
    const w = db.getWorld<{ points: number; contrib: Record<string, number> }>('era');
    if (w) { this.eraPoints = w.points; this.contrib = w.contrib; }
    for (const zd of c.zones) this.zones.set(zd.id, new Zone(zd));
    this.populate();
  }

  // ---------- 월드 구성 ----------
  get era() { let e = 0; for (const d of this.c.eras) if (this.eraPoints >= d.goal) e = d.id; return e; }
  eraInfo(): EraInfo {
    const e = this.era, nx = this.c.eras[e + 1];
    const top = Object.entries(this.contrib).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, pts]) => ({ name, pts }));
    return { id: e, name: this.c.eras[e].name, points: this.eraPoints, next: nx ? nx.goal : null, top };
  }
  private freeSpot(z: Zone, area: [number, number, number, number], rad: number) {
    for (let i = 0; i < 60; i++) {
      const x = area[0] + this.rnd() * (area[2] - area[0]), y = area[1] + this.rnd() * (area[3] - area[1]);
      if (!canStand(z.map, x, y, rad + 0.2)) continue;
      if (tileAt(z.map, x, y) === T.PORTAL || tileAt(z.map, x, y) === T.WATER) continue;
      if (Math.hypot(x - z.def.spawn.x, y - z.def.spawn.y) < 6 && z.def.safe === undefined) continue;
      return { x, y };
    }
    return null;
  }
  private populate() {
    for (const n of this.c.npcs.values()) this.zones.get(n.zone)!.add(new Npc(n));
    for (const p of this.c.placements) {
      const z = this.zones.get(p.zone)!, def = this.c.nodes.get(p.node)!;
      for (let i = 0; i < p.n; i++) { const s = this.freeSpot(z, p.area, 0.4); if (!s) continue; const n = new ResNode(def, s.x, s.y); z.nodes.push(n); z.add(n); }
    }
    this.syncEraContent();
  }
  /** 시대가 오르면 새 몬스터·자원을 연다. 여러 번 호출해도 안전(멱등). */
  syncEraContent() {
    const era = this.era;
    for (const s of this.c.spawns) {
      if ((s.minEra ?? 0) > era) continue;
      const z = this.zones.get(s.zone)!;
      if (z.def.safe) continue;
      const have = z.monsters.filter((m) => m.def.id === s.monster).length;
      const def = this.c.monsters.get(s.monster)!;
      for (let i = have; i < s.n; i++) { const p = this.freeSpot(z, s.area, MONSTER_RADIUS); if (!p) continue; const m = new Monster(def, p.x, p.y); z.monsters.push(m); z.add(m); }
    }
    for (const z of this.zones.values()) for (const n of z.nodes) { const f = n.avail(this.now, era) ? 0 : 4; if (n.f !== f) { n.f = f; n.touch(); } }
  }

  // ---------- 접속/해제 ----------
  addPlayer(c: CharData): Player {
    const p = new Player(c);
    const z = this.zones.get(c.zone) ?? this.zones.get('hearth')!;
    if (z.def.id !== c.zone) { p.c.zone = z.def.id; p.x = z.def.spawn.x; p.y = z.def.spawn.y; }
    if (!canStand(z.map, p.x, p.y, PLAYER_RADIUS)) { p.x = z.def.spawn.x; p.y = z.def.spawn.y; }
    this.recalc(p);
    if (p.hp <= 0) p.hp = p.mh;
    z.add(p); this.players.set(p.id, p); this.byName.set(p.c.name.toLowerCase(), p);
    return p;
  }
  removePlayer(p: Player) {
    this.savePlayer(p);
    p.zone?.remove(p);
    this.players.delete(p.id); this.byName.delete(p.c.name.toLowerCase());
    for (const m of this.mobsTargeting(p)) { m.target = null; m.state = 'return'; }
  }
  private mobsTargeting(p: Player) { const out: Monster[] = []; if (p.zone) for (const m of p.zone.monsters) if (m.target === p) out.push(m); return out; }
  savePlayer(p: Player) {
    p.c.zone = p.zone?.def.id ?? p.c.zone; p.c.x = p.x; p.c.y = p.y; p.c.hp = p.hp; p.c.lv = p.lv;
    this.db.saveChar(p.c.name, p.c);
  }
  saveAll() {
    for (const p of this.players.values()) this.savePlayer(p);
    this.db.setWorld('era', { points: this.eraPoints, contrib: this.contrib });
  }
  newChar(name: string): CharData {
    return { name, zone: 'hearth', x: 28, y: 28, hp: 80, lv: 1, xp: 0, shells: 10,
      inv: [{ id: 'stone_club', q: 1 }, { id: 'stone_pick', q: 1 }, { id: 'berry', q: 5 }, ...Array(INV_SLOTS - 3).fill(null)],
      eq: { weapon: null, armor: null, tool: null }, quests: {}, donated: 0 };
  }

  // ---------- 스탯 ----------
  item(id: string | null | undefined): ItemDef | null { return id ? this.c.items.get(id) ?? null : null; }
  atk(p: Player) { return 2 + p.lv * 1.6 + (this.item(p.c.eq.weapon)?.atk ?? 0); }
  def(p: Player) { return p.lv * 0.8 + (this.item(p.c.eq.armor)?.def ?? 0); }
  range(p: Player) { return this.item(p.c.eq.weapon)?.range ?? 1.3; }
  cd(p: Player) { return this.item(p.c.eq.weapon)?.cd ?? 1.1; }
  recalc(p: Player) { p.lv = p.c.lv; p.mh = 60 + p.lv * 20; if (p.hp > p.mh) p.hp = p.mh; p.touch(); }
  me(p: Player): Me {
    return { x: p.x, y: p.y, hp: p.hp, mh: p.mh, xp: p.c.xp, xn: xpForLevel(p.lv), lv: p.lv, ack: p.ack, shells: p.c.shells, zone: p.zone!.def.id };
  }

  // ---------- 인벤토리 ----------
  count(p: Player, id: string) { let n = 0; for (const s of p.c.inv) if (s?.id === id) n += s.q; return n; }
  give(p: Player, id: string, q: number): number {
    const stackMax = 99; let left = q;
    for (const s of p.c.inv) if (left > 0 && s && s.id === id && s.q < stackMax) { const a = Math.min(left, stackMax - s.q); s.q += a; left -= a; }
    for (let i = 0; i < p.c.inv.length && left > 0; i++) if (!p.c.inv[i]) { const a = Math.min(left, stackMax); p.c.inv[i] = { id, q: a }; left -= a; }
    p.dirtyInv = true; return q - left;     // 실제로 넣은 수
  }
  take(p: Player, id: string, q: number): boolean {
    if (this.count(p, id) < q) return false;
    let left = q;
    for (let i = 0; i < p.c.inv.length && left > 0; i++) { const s = p.c.inv[i]; if (s && s.id === id) { const a = Math.min(left, s.q); s.q -= a; left -= a; if (s.q <= 0) p.c.inv[i] = null; } }
    p.dirtyInv = true; return true;
  }
  log(p: Player, msg: string) { p.send({ t: 'log', msg }); }

  // ---------- 틱 ----------
  step() {
    this.tick++; this.now = this.tick / TICK_HZ;
    const dt = TICK_MS / 1000;
    for (const z of this.zones.values()) {
      for (const p of [...z.players]) this.updatePlayer(p, z, dt);
      for (const m of z.monsters) this.updateMonster(m, z, dt);
      for (const n of z.nodes) if (n.locked && this.now >= n.respawnAt) { n.locked = false; n.f = n.avail(this.now, this.era) ? 0 : 4; n.touch(); }
      for (const e of z.ents.values()) if (e instanceof Drop && this.now >= e.expireAt) z.remove(e);
    }
    if (this.tick % SNAP_EVERY === 0) this.snapshots();
    if (this.tick % (TICK_HZ * 30) === 0) this.saveAll();
  }

  private updatePlayer(p: Player, z: Zone, dt: number) {
    if (p.dead) return;
    if (p.mx || p.my) {
      const l = Math.hypot(p.mx, p.my) || 1;
      const r = moveWithCollision(z.map, p.x, p.y, (p.mx / l) * PLAYER_SPEED * dt, (p.my / l) * PLAYER_SPEED * dt, PLAYER_RADIUS);
      z.moveTo(p, r.x, r.y);
      this.checkPortal(p, z);
      if (p.zone !== z) return;
    }
    // 자동 공격
    const t = p.target;
    if (t) {
      if (!(t instanceof Monster) || t.state === 'dead' || t.zone !== z) p.target = null;
      else if (this.now >= p.atkAt && Math.hypot(t.x - p.x, t.y - p.y) <= this.range(p)) {
        p.atkAt = this.now + this.cd(p);
        this.hitMonster(p, t, 1, z);
      }
    }
    // 회복
    if (this.now >= p.regenAt) {
      p.regenAt = this.now + 2;
      if (this.now - p.lastHurt > 5 && p.hp < p.mh) { p.hp = Math.min(p.mh, p.hp + Math.ceil(p.mh * 0.02)); p.touch(); }
    }
  }

  private checkPortal(p: Player, z: Zone) {
    if (tileAt(z.map, p.x, p.y) !== T.PORTAL || this.now < p.portalAt) return;
    const po = z.def.portals.find((q) => Math.hypot(q.x + 0.5 - p.x, q.y + 0.5 - p.y) < 1.2);
    if (!po) return;
    p.portalAt = this.now + 1.5;
    if ((po.minEra ?? 0) > this.era) { this.log(p, `${this.c.eras[po.minEra!].name} 시대가 되어야 갈 수 있습니다.`); return; }
    this.teleport(p, po.to, po.tx + 0.5, po.ty + 0.5);
  }
  teleport(p: Player, zoneId: string, x: number, y: number) {
    const dz = this.zones.get(zoneId)!; const old = p.zone!;
    for (const m of this.mobsTargeting(p)) { m.target = null; m.state = 'return'; }
    old.remove(p); p.x = x; p.y = y; p.target = null; p.known.clear(); dz.add(p); p.portalAt = this.now + 1.5;
    p.send({ t: 'zone', zone: { id: dz.def.id, name: dz.def.name, w: dz.def.w, h: dz.def.h, seed: dz.def.seed }, me: this.me(p) });
    p.dirtyInv = true; p.dirtyQuests = true;
  }

  // ---------- 전투 ----------
  private rand(a: number, b: number) { return a + this.rnd() * (b - a); }
  private ev(z: Zone, k: any, e: Ent, v?: number, crit?: boolean) { z.events.push({ k, id: e.id, v, x: e.x, y: e.y, crit }); }
  hitMonster(p: Player, m: Monster, mult: number, z: Zone) {
    const crit = this.rnd() < 0.1;
    let dmg = Math.max(1, Math.round((this.atk(p) * mult * this.rand(0.85, 1.15) - m.def.def * 0.5) * (crit ? 1.6 : 1)));
    m.hp -= dmg; m.touch();
    this.ev(z, 'dmg', m, dmg, crit);
    if (m.state !== 'chase' && m.state !== 'dead') { m.state = 'chase'; }
    if (!m.target || m.target.dead) m.target = p;
    if (m.hp <= 0) this.killMonster(m, p, z);
  }
  private killMonster(m: Monster, killer: Player, z: Zone) {
    m.state = 'dead'; m.hp = 0; m.target = null; m.respawnAt = this.now + m.def.respawn;
    z.remove(m);
    for (const p of z.players) if (p.target === m) p.target = null;
    const bonus = 1 + this.era * 0.05;
    this.gainXp(killer, Math.round(m.def.xp * bonus));
    const sh = Math.round(this.rand(m.def.shells[0], m.def.shells[1])); killer.c.shells += sh;
    for (const d of m.def.drops) if (this.rnd() < d.p) {
      const drop = new Drop({ id: d.item, q: 1 }, m.x + this.rand(-0.6, 0.6), m.y + this.rand(-0.6, 0.6), killer.id, this.now + 15, this.now + 90);
      if (canStand(z.map, drop.x, drop.y, 0.1)) z.add(drop); else { drop.x = m.x; drop.y = m.y; z.add(drop); }
    }
    for (const [qid, qs] of Object.entries(killer.c.quests)) {
      const q = this.c.quests.get(qid)!;
      if (qs.state === 'active' && q.type === 'kill' && q.target === m.def.id) {
        qs.prog = Math.min(q.count, qs.prog + 1);
        if (qs.prog >= q.count) { qs.state = 'ready'; this.log(killer, `퀘스트 완료 가능: ${q.title}`); }
        killer.dirtyQuests = true;
      }
    }
  }
  gainXp(p: Player, xp: number) {
    if (p.lv >= MAX_LEVEL) return;
    p.c.xp += xp;
    while (p.lv < MAX_LEVEL && p.c.xp >= xpForLevel(p.lv)) {
      p.c.xp -= xpForLevel(p.lv); p.c.lv++; this.recalc(p); p.hp = p.mh;
      this.ev(p.zone!, 'lvl', p, p.lv); this.log(p, `레벨 ${p.lv} 달성!`);
    }
  }
  hurtPlayer(p: Player, dmg: number, z: Zone) {
    if (p.dead) return;
    p.hp -= dmg; p.lastHurt = this.now; p.touch(); this.ev(z, 'dmg', p, dmg);
    if (p.hp <= 0) {
      p.hp = 0; p.dead = true; p.f |= 2; p.target = null; p.mx = p.my = 0;
      const lost = Math.floor(p.c.shells * 0.05); p.c.shells -= lost;
      this.log(p, `쓰러졌습니다. 조개 ${lost}개를 잃었습니다.`);
      for (const m of this.mobsTargeting(p)) { m.target = null; m.state = 'return'; }
    }
  }
  respawn(p: Player) {
    if (!p.dead) return;
    p.dead = false; p.f &= ~2; p.hp = Math.ceil(p.mh * 0.5);
    const h = this.zones.get('hearth')!;
    if (p.zone !== h) this.teleport(p, 'hearth', h.def.spawn.x, h.def.spawn.y);
    else { h.moveTo(p, h.def.spawn.x, h.def.spawn.y); p.known.clear(); }
    p.touch();
  }

  private updateMonster(m: Monster, z: Zone, dt: number) {
    if (m.state === 'dead') {
      if (this.now >= m.respawnAt && (m.def.minEra ?? 0) <= this.era) {
        m.state = 'idle'; m.hp = m.mh; m.x = m.sx; m.y = m.sy; m.target = null; z.add(m);
      }
      return;
    }
    const spd = m.def.speed;
    const step = (tx: number, ty: number, s: number) => {
      const dx = tx - m.x, dy = ty - m.y, d = Math.hypot(dx, dy); if (d < 0.05) return d;
      const k = Math.min(1, (s * dt) / d);
      const r = moveWithCollision(z.map, m.x, m.y, dx * k, dy * k, MONSTER_RADIUS);
      z.moveTo(m, r.x, r.y); return d;
    };
    if (m.state === 'idle') {
      if (m.def.aggro > 0) {
        let best: Player | null = null, bd = m.def.aggro;
        for (const p of z.players) { if (p.dead) continue; const d = Math.hypot(p.x - m.x, p.y - m.y); if (d < bd) { bd = d; best = p; } }
        if (best) { m.target = best; m.state = 'chase'; return; }
      }
      if (this.now >= m.wanderT) {
        m.wanderT = this.now + this.rand(2, 6);
        const a = this.rnd() * Math.PI * 2, r = this.rnd() * 4;
        m.wx = m.sx + Math.cos(a) * r; m.wy = m.sy + Math.sin(a) * r;
        if (!canStand(z.map, m.wx, m.wy, MONSTER_RADIUS)) { m.wx = m.sx; m.wy = m.sy; }
      }
      step(m.wx, m.wy, spd * 0.4);
    } else if (m.state === 'chase') {
      const t = m.target;
      if (!t || t.dead || t.zone !== z || Math.hypot(m.x - m.sx, m.y - m.sy) > LEASH) { m.target = null; m.state = 'return'; return; }
      const d = Math.hypot(t.x - m.x, t.y - m.y);
      if (d <= m.def.range) {
        if (this.now >= m.atkAt) {
          m.atkAt = this.now + m.def.cd;
          const dmg = Math.max(1, Math.round(m.def.atk * this.rand(0.85, 1.15) - this.def(t) * 0.6));
          m.f |= 1; m.touch(); this.hurtPlayer(t, dmg, z);
        }
      } else { m.f &= ~1; step(t.x, t.y, spd); }
    } else {
      const d = step(m.sx, m.sy, spd * 1.3);
      if (d < 0.3) { m.state = 'idle'; m.hp = m.mh; m.touch(); }
    }
  }

  // ---------- 스냅샷 ----------
  snapshots() {
    for (const z of this.zones.values()) {
      for (const p of z.players) {
        if (!p.ws) continue;
        const seen = new Set<number>(), add: WireEnt[] = [];
        z.query(p.x, p.y, VIEW_R, (e) => {
          if (e === p) return;
          seen.add(e.id);
          if (p.known.get(e.id) !== e.ver) { p.known.set(e.id, e.ver); add.push(e.wire()); }
        });
        const rm: number[] = [];
        for (const id of p.known.keys()) if (!seen.has(id)) { rm.push(id); p.known.delete(id); }
        const ev = z.events.filter((v) => (v.x - p.x) ** 2 + (v.y - p.y) ** 2 <= (VIEW_R + 4) ** 2);
        p.send({ t: 'snap', tick: this.tick, me: this.me(p), add, rm, ev });
        if (p.dirtyInv) { p.dirtyInv = false; p.send({ t: 'inv', items: p.c.inv, eq: p.c.eq }); }
        if (p.dirtyQuests) { p.dirtyQuests = false; p.send({ t: 'quests', list: p.questList() }); }
      }
      z.events.length = 0;
    }
  }
}
