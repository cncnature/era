import { EQUIP_SLOTS } from '../shared/content';
import type { Content, MonsterDef, SkillDef, Stats, Stat } from '../shared/content';
import type { Ev, Me, WireEnt, S2C } from '../shared/protocol';
import { generateMap, canStand, moveWithCollision } from '../shared/mapgen';
import { findPath, nearestFree } from '../shared/path';
import { rng } from '../shared/rng';
import { TICK_MS, SNAP_EVERY, VIEW_R, PLAYER_RADIUS, MELEE_RANGE, INV_SLOTS, ADENA, MAX_LEVEL } from '../shared/constants';
import { classStats, expToNext, physDamage, magicDamage, hitChance, expMul } from '../shared/formulas';
import { Zone, Player, Monster, Npc, Drop, type CharData, type Ent } from './entities';
import type { Db } from './db';

export const MAX_PLAYERS = Number(process.env.MAX_PLAYERS ?? 5);
const R = rng(Date.now() & 0xffffff);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const AGGRO_R = 7, LEASH = 22, PICK_R = 1.6, TALK_R = 3.2, DROP_LOCK = 15000, DROP_LIFE = 90000;

const START_ADENA = Number(process.env.START_ADENA ?? 10_000_000);

export class Game {
  zones = new Map<string, Zone>();
  players = new Map<number, Player>();
  byName = new Map<string, Player>();
  tick = 0; now = Date.now();

  constructor(public c: Content, public db: Db) {
    for (const def of c.zones) this.zones.set(def.id, new Zone(def, generateMap(def)));
    for (const s of c.npcSpots) {
      const z = this.zones.get(s.zone)!; const n = new Npc(c.npcById.get(s.npc)!);
      const p = nearestFree(z.map, s.x, s.y, 0.4) ?? s; n.x = p.x; n.y = p.y; n.r = s.rot; z.add(n);
    }
    for (const s of c.spawns) {
      const z = this.zones.get(s.zone)!, def = c.monsterById.get(s.monster)!;
      for (let i = 0; i < s.n; i++) { const m = new Monster(def, s); this.place(z, m); z.add(m); z.monsters.push(m); }
    }
  }

  // ---------- 접속 ----------
  newChar(name: string, cls: string): CharData {
    const k = this.c.classById.get(cls) ?? this.c.classes[0];
    const st = classStats(k, 1); const town = this.c.zones[0];
    const c: CharData = { name, cls: k.id, lv: 1, exp: 0, hp: st.maxHp, mp: st.maxMp, cp: st.maxCp, zone: town.id, x: town.spawn.x, y: town.spawn.y, adena: START_ADENA,
      inv: [{ id: 'hp_potion', n: 30 }, { id: 'mp_potion', n: 10 }, { id: 'escape_scroll', n: 3 }, ...Array(INV_SLOTS - 3).fill(null)] };
    this.starterGear(c); return c;
  }
  /** 직업별 기본 무기·방어구를 입힌다 */
  starterGear(c: CharData) {
    const mystic = this.c.classById.get(c.cls)?.base === 'mystic';
    const set = mystic ? ['n_staff', 'n_robe', 'n_legs', 'n_boots'] : ['n_sword', 'n_chest', 'n_legs', 'n_gloves', 'n_boots', 'n_helm'];
    c.equip = Object.fromEntries(EQUIP_SLOTS.map((s) => [s, null]));
    for (const id of set) { const it = this.c.itemById.get(id); if (it?.slot) c.equip[it.slot] = id; }
  }
  addPlayer(c: CharData): Player {
    if (!this.c.classById.has(c.cls)) c.cls = this.c.classes[0].id;
    while (c.inv.length < INV_SLOTS) c.inv.push(null);
    if (!c.equip) { this.starterGear(c); c.adena = Math.max(c.adena, START_ADENA); }   // 예전 캐릭터: 기본 장비 + 시작 아데나
    for (const s of EQUIP_SLOTS) if (c.equip![s] && !this.c.itemById.has(c.equip![s]!)) c.equip![s] = null;
    const p = new Player(c); const z = this.zones.get(c.zone) ?? this.zones.get(this.c.zones[0].id)!;
    const pos = nearestFree(z.map, c.x, c.y, PLAYER_RADIUS) ?? z.def.spawn; p.x = pos.x; p.y = pos.y;
    const st = this.stats(p); p.hp = Math.min(c.hp || st.maxHp, st.maxHp); p.mp = Math.min(c.mp, st.maxMp); p.cp = Math.min(c.cp, st.maxCp);
    if (p.hp <= 0) { p.hp = st.maxHp; }
    z.add(p); this.players.set(p.id, p); this.byName.set(c.name.toLowerCase(), p);
    return p;
  }
  removePlayer(p: Player) { this.savePlayer(p); p.zone?.remove(p); this.players.delete(p.id); this.byName.delete(p.c.name.toLowerCase());
    for (const z of this.zones.values()) for (const m of z.monsters) { m.hate.delete(p.id); if (m.tg === p.id) m.tg = 0; } }
  savePlayer(p: Player) { Object.assign(p.c, { hp: Math.max(1, Math.round(p.hp)), mp: Math.round(p.mp), cp: Math.round(p.cp), x: p.x, y: p.y, zone: p.zone?.def.id ?? p.c.zone }); this.db.saveChar(p.c.name, p.c); }
  saveAll() { for (const p of this.players.values()) this.savePlayer(p); }

  // ---------- 능력치 ----------
  stats(p: Player): Stats {
    const s = classStats(this.c.classById.get(p.c.cls)!, p.c.lv);
    for (const id of Object.values(p.c.equip ?? {})) { const st = id ? this.c.itemById.get(id)?.stats : undefined; if (st) for (const [k, v] of Object.entries(st) as [Stat, number][]) s[k] += v; }
    for (const b of p.buffs) if (b.until > this.now) s[b.stat] *= b.mul;
    return s;
  }
  me(p: Player): Me {
    const s = this.stats(p), k = this.c.classById.get(p.c.cls)!;
    const cd: Record<string, number> = {}; for (const [k2, t] of p.cd) if (t > this.now) cd[k2] = t - this.now;
    return { id: p.id, name: p.c.name, cls: k.id, clsName: k.name, lv: p.c.lv, exp: p.c.exp, next: expToNext(p.c.lv),
      hp: Math.round(p.hp), mp: Math.round(p.mp), cp: Math.round(p.cp), maxHp: Math.round(s.maxHp), maxMp: Math.round(s.maxMp), maxCp: Math.round(s.maxCp),
      pAtk: Math.round(s.pAtk), mAtk: Math.round(s.mAtk), pDef: Math.round(s.pDef), mDef: Math.round(s.mDef), atkSpd: +s.atkSpd.toFixed(2), castSpd: +s.castSpd.toFixed(2),
      crit: +s.crit.toFixed(1), speed: +s.speed.toFixed(1), adena: p.c.adena, target: p.tg, auto: !!p.auto,
      cast: p.cast ? { skill: p.cast.skill, end: p.cast.end - this.now, total: p.cast.total } : undefined,
      cd, buffs: p.buffs.filter((b) => b.until > this.now).map((b) => ({ name: b.name, left: b.until - this.now })),
      skills: k.skills.filter((id) => this.c.skillById.get(id)!.lv <= p.c.lv) };
  }

  // ---------- 인벤토리 ----------
  count(p: Player, id: string) { if (id === ADENA) return p.c.adena; return p.c.inv.reduce((a, s) => a + (s && s.id === id ? s.n : 0), 0); }
  give(p: Player, id: string, n: number): boolean {
    if (id === ADENA) { p.c.adena += n; p.invDirty = true; return true; }
    if (this.c.itemById.get(id)?.stack === false) {              // 장비는 한 칸에 하나씩
      if (p.c.inv.filter((s) => !s).length < n) return false;
      for (let k = 0; k < n; k++) p.c.inv[p.c.inv.indexOf(null)] = { id, n: 1 };
      p.invDirty = true; return true;
    }
    const st = p.c.inv.find((s) => s && s.id === id && s.n + n <= 9999);
    if (st) st.n += n; else { const i = p.c.inv.indexOf(null); if (i < 0) return false; p.c.inv[i] = { id, n }; }
    p.invDirty = true; return true;
  }
  equip(p: Player, i: number) {
    const s = p.c.inv[i]; const it = s && this.c.itemById.get(s.id); if (!it?.slot) return;
    const eq = p.c.equip!; const prev = eq[it.slot]; eq[it.slot] = it.id; p.c.inv[i] = prev ? { id: prev, n: 1 } : null;
    this.clampVitals(p); p.invDirty = true; p.touch();
    p.send({ t: 'chat', ch: 'sys', from: '', msg: `${it.name}을(를) 장착했습니다.` });
  }
  unequip(p: Player, slot: string) {
    const eq = p.c.equip!; const id = eq[slot]; if (!id) return; const i = p.c.inv.indexOf(null);
    if (i < 0) return p.send({ t: 'chat', ch: 'sys', from: '', msg: '가방이 가득 찼습니다.' });
    eq[slot] = null; p.c.inv[i] = { id, n: 1 }; this.clampVitals(p); p.invDirty = true; p.touch();
  }
  clampVitals(p: Player) { const s = this.stats(p); p.hp = Math.min(p.hp, s.maxHp); p.mp = Math.min(p.mp, s.maxMp); p.cp = Math.min(p.cp, s.maxCp); }
  take(p: Player, id: string, n: number): boolean {
    if (this.count(p, id) < n) return false;
    if (id === ADENA) { p.c.adena -= n; p.invDirty = true; return true; }
    for (let i = 0; i < p.c.inv.length && n > 0; i++) { const s = p.c.inv[i]; if (!s || s.id !== id) continue; const k = Math.min(s.n, n); s.n -= k; n -= k; if (s.n <= 0) p.c.inv[i] = null; }
    p.invDirty = true; return true;
  }

  // ---------- 이동·경로 ----------
  place(z: Zone, m: Monster) {
    for (let i = 0; i < 40; i++) {
      const a = R() * Math.PI * 2, r = Math.sqrt(R()) * m.spawn.r; const x = m.spawn.x + Math.cos(a) * r, y = m.spawn.y + Math.sin(a) * r;
      if (canStand(z.map, x, y, 0.45)) { m.x = x; m.y = y; m.home = { x, y }; return; }
    }
    const p = nearestFree(z.map, m.spawn.x, m.spawn.y, 0.45) ?? z.def.spawn; m.x = p.x; m.y = p.y; m.home = { ...p };
  }
  setPath(p: Player | Monster, tx: number, ty: number, rad: number) {
    const z = p.zone!; const goal = nearestFree(z.map, tx, ty, rad); if (!goal) { p.path = []; return false; }
    const path = findPath(z.map, p.x, p.y, goal.x, goal.y, rad, 12000); p.path = path ?? []; return !!path;
  }
  /** 경로를 따라 dt 만큼 걷는다. 도착하면 true */
  walk(e: Player | Monster, speed: number, dt: number, rad: number): boolean {
    let left = speed * dt;
    while (left > 0 && e.path.length) {
      const w = e.path[0]; const d = dist(e, w);
      if (d <= left) { e.x = w.x; e.y = w.y; e.path.shift(); left -= d; continue; }
      const dx = (w.x - e.x) / d * left, dy = (w.y - e.y) / d * left;
      const n = moveWithCollision(e.zone!.map, e.x, e.y, dx, dy, rad);
      if (Math.abs(n.x - e.x) + Math.abs(n.y - e.y) < 1e-4) { e.path = []; break; }
      e.r = Math.atan2(w.x - e.x, w.y - e.y); e.x = n.x; e.y = n.y; left = 0;
    }
    e.zone!.moved(e); e.touch();
    return e.path.length === 0;
  }
  face(e: Ent, t: { x: number; y: number }) { const r = Math.atan2(t.x - e.x, t.y - e.y); if (Math.abs(r - e.r) > 0.01) { e.r = r; e.touch(); } }

  // ---------- 메인 루프 ----------
  step() {
    this.tick++; this.now = Date.now(); const dt = TICK_MS / 1000;
    for (const p of this.players.values()) this.updatePlayer(p, dt);
    for (const z of this.zones.values()) {
      if (![...this.players.values()].some((p) => p.zone === z)) { for (const m of z.monsters) if (m.state === 'dead' && this.now >= m.respawnAt) this.respawnMonster(m); continue; }
      for (const m of z.monsters) this.updateMonster(m, dt);
      for (const e of [...z.ents.values()]) if (e instanceof Drop && this.now > e.expire) { z.remove(e); }
    }
    if (this.tick % SNAP_EVERY === 0) this.snapshots();
    for (const z of this.zones.values()) z.events.length = 0;
    if (this.tick % (TICK_MS ? Math.round(30000 / TICK_MS) : 600) === 0) this.saveAll();
  }

  updatePlayer(p: Player, dt: number) {
    const s = this.stats(p); const z = p.zone!;
    if (p.st === 'dead') return;
    p.buffs = p.buffs.filter((b) => b.until > this.now);
    // 회복: 전투 중이 아니면 빨리, 앉으면 3배
    const calm = this.now - p.lastHurt > 6000, sit = p.st === 'sit' ? 3 : 1;
    p.hp = Math.min(s.maxHp, p.hp + s.maxHp * (calm ? 0.012 : 0.003) * sit * dt);
    p.mp = Math.min(s.maxMp, p.mp + s.maxMp * (calm ? 0.015 : 0.004) * sit * dt);
    p.cp = Math.min(s.maxCp, p.cp + s.maxCp * 0.02 * dt);
    if (p.auto && this.now >= p.auto.next) { p.auto.next = this.now + 250; this.autoHunt(p, s); }
    if (p.tick++ % 10 === 0) p.touch();

    // 시전 중
    if (p.cast) {
      if (this.now >= p.cast.end) { const c = p.cast; p.cast = null; this.finishSkill(p, c.skill, c.target); p.st = 'idle'; p.touch(); }
      return;
    }
    const pend = p.pending;
    if (pend) {
      const t = z.ents.get(pend.id);
      const gone = !t || (t instanceof Monster && t.state === 'dead');
      if (gone) { p.pending = null; p.path = []; p.st = 'idle'; p.touch(); return; }
      let range = 1;
      if (pend.type === 'attack') range = MELEE_RANGE + (t instanceof Monster ? (t.def.scale ?? 1) * 0.35 : 0);
      else if (pend.type === 'skill') { const sk = this.c.skillById.get(pend.skill)!; range = sk.range + (t instanceof Monster ? (t.def.scale ?? 1) * 0.35 : 0); }
      else if (pend.type === 'pickup') range = PICK_R * 0.7; else if (pend.type === 'talk') range = TALK_R * 0.8;
      const d = dist(p, t);
      if (d > range) {
        if (!p.path.length || this.now - p.pathFor.at > 400 && dist(p.pathFor, t) > 0.8) { this.setPath(p, t.x, t.y, PLAYER_RADIUS); p.pathFor = { x: t.x, y: t.y, at: this.now }; }
        p.st = 'run'; this.walk(p, s.speed, dt, PLAYER_RADIUS); return;
      }
      p.path = []; this.face(p, t);
      if (pend.type === 'attack') {
        if (p.st === 'run') { p.st = 'idle'; p.touch(); }
        if (this.now >= p.nextAtk) { p.nextAtk = this.now + 1000 / s.atkSpd; p.st = 'atk'; p.touch(); z.emit(p.x, p.y, { k: 'swing', a: p.id, t: t.id }); this.hitMonster(p, t as Monster, 0, 'phys', undefined, 330); }
        else if (this.now > p.nextAtk - 1000 / s.atkSpd + 500 && p.st === 'atk') { p.st = 'idle'; p.touch(); }
      } else if (pend.type === 'skill') { p.pending = null; this.startSkill(p, pend.skill, t.id); }
      else if (pend.type === 'pickup') { p.pending = null; p.st = 'idle'; this.pickup(p, t as Drop); }
      else if (pend.type === 'talk') { p.pending = null; p.st = 'idle'; this.talk(p, t as Npc); }
      return;
    }
    if (p.path.length) { p.st = 'run'; if (this.walk(p, s.speed, dt, PLAYER_RADIUS)) { p.st = 'idle'; p.touch(); } this.checkPortal(p); }
    else if (p.st === 'run' || p.st === 'atk') { p.st = 'idle'; p.touch(); }
  }

  checkPortal(p: Player) {
    if (this.now - p.lastPortal < 1500) return;
    for (const po of p.zone!.def.portals) {
      if (Math.hypot(p.x - po.x, p.y - po.y) > 1.6) continue;
      if (po.minLv && p.c.lv < po.minLv) { if (this.now - p.lastPortalMsg > 3000) { p.lastPortalMsg = this.now; p.send({ t: 'chat', ch: 'sys', from: '', msg: `레벨 ${po.minLv} 이상만 들어갈 수 있습니다.` }); } return; }
      this.teleport(p, po.to, po.tx, po.ty); return;
    }
  }
  teleport(p: Player, zoneId: string, x: number, y: number) {
    if (p.auto) p.auto = null;
    const z = this.zones.get(zoneId)!; p.zone?.remove(p);
    const pos = nearestFree(z.map, x, y, PLAYER_RADIUS) ?? z.def.spawn; p.x = pos.x; p.y = pos.y;
    p.path = []; p.pending = null; p.cast = null; p.tg = 0; p.st = 'idle'; p.lastPortal = this.now; p.known.clear(); z.add(p); p.touch();
    p.c.zone = z.def.id; p.send({ t: 'zone', zone: { id: z.def.id, name: z.def.name } });
  }

  // ---------- 스킬 ----------
  // ---------- 자동 사냥 ----------
  setAuto(p: Player, on: boolean) {
    const say = (msg: string) => p.send({ t: 'chat', ch: 'sys', from: '', msg });
    if (on && p.zone!.def.safe) return say('마을 안에서는 자동 사냥을 쓸 수 없습니다.');
    p.auto = on ? { x: p.x, y: p.y, next: 0 } : null; p.touch();
    say(on ? '자동 사냥을 시작합니다. (반경 22m 안의 몬스터 · 물약 자동 사용 · 아이템 자동 줍기)' : '자동 사냥을 멈췄습니다.');
  }
  /** 사람이 하는 순서 그대로: 물약 → 회복·버프 → 줍기 → 대상 고르기 → 스킬·공격 */
  autoHunt(p: Player, s: Stats) {
    const z = p.zone!; if (z.def.safe) { p.auto = null; p.touch(); return; }
    if (p.cast || p.st === 'sit') return;
    const slotOf = (id: string) => p.c.inv.findIndex((x) => x && x.id === id);
    if (p.hp < s.maxHp * 0.5) { for (const id of ['greater_hp_potion', 'hp_potion']) { const i = slotOf(id); if (i >= 0 && (p.cd.get(id) ?? 0) <= this.now) { this.useItem(p, i); break; } } }
    if (p.mp < s.maxMp * 0.3) { const i = slotOf('mp_potion'); if (i >= 0 && (p.cd.get('mp_potion') ?? 0) <= this.now) this.useItem(p, i); }
    const k = this.c.classById.get(p.c.cls)!;
    const learned = k.skills.map((id) => this.c.skillById.get(id)!).filter((sk) => !this.canUseSkill(p, sk.id));
    const heal = learned.find((sk) => sk.kind === 'heal');
    if (heal && p.hp < s.maxHp * 0.6) { this.startSkill(p, heal.id, p.id); return; }
    const buff = learned.find((sk) => sk.kind === 'buff' && sk.buff && !p.buffs.some((b) => b.name === sk.buff!.name));
    if (buff) { this.startSkill(p, buff.id, p.id); return; }
    if (p.pending?.type === 'pickup' || p.pending?.type === 'skill') return;
    let cur = z.ents.get(p.tg);
    const alive = (e: unknown): e is Monster => e instanceof Monster && e.state !== 'dead';
    if (!alive(cur)) {
      const loot = this.autoLoot(p); if (loot && dist(loot, p.auto!) < 26) { p.pending = { type: 'pickup', id: loot.id }; return; }
      let best: Monster | null = null, bd = 1e9;
      for (const e of z.query(p.x, p.y, 24)) {
        if (!alive(e) || dist(e, p.auto!) > 22) continue;
        const d = dist(e, p) - (e.tg === p.id ? 30 : 0) + (e.def.boss ? 15 : 0);   // 나를 노리는 놈 먼저, 보스는 뒤로
        if (d < bd) { bd = d; best = e; }
      }
      if (!best) { if (dist(p, p.auto!) > 4 && !p.path.length) this.setPath(p, p.auto!.x, p.auto!.y, 0.35); return; }
      cur = best; p.tg = best.id; p.touch();
    }
    const m = cur as Monster;
    const atk = learned.filter((sk) => (sk.kind === 'phys' || sk.kind === 'magic') && !sk.self).sort((a, b) => b.power - a.power)[0];
    const mystic = k.base === 'mystic';
    if (atk && (mystic || p.mp > s.maxMp * 0.25)) { p.pending = { type: 'skill', id: m.id, skill: atk.id }; return; }
    if (p.pending?.type !== 'attack' || p.pending.id !== m.id) p.pending = { type: 'attack', id: m.id };
  }
  useItem(p: Player, i: number) {
    const s = p.c.inv[i]; if (!s) return; const it = this.c.itemById.get(s.id)!; const z = p.zone!;
    if (it.slot) return this.equip(p, i); if (!it.use) return;
    if ((p.cd.get(it.id) ?? 0) > this.now) return p.send({ t: 'chat', ch: 'sys', from: '', msg: '아직 사용할 수 없습니다.' });
    p.cd.set(it.id, this.now + it.use.cd); const st = this.stats(p);
    if (it.id === 'escape_scroll') { this.take(p, it.id, 1); p.auto = null; const town = this.c.zones.find((zz) => zz.kind === 'town')!; this.teleport(p, town.id, town.spawn.x, town.spawn.y); return; }
    if (it.use.hp) { p.hp = Math.min(st.maxHp, p.hp + it.use.hp); z.emit(p.x, p.y, { k: 'heal', t: p.id, v: it.use.hp }); }
    if (it.use.mp) p.mp = Math.min(st.maxMp, p.mp + it.use.mp);
    this.take(p, it.id, 1); p.touch();
  }
  canUseSkill(p: Player, id: string): string | null {
    const k = this.c.classById.get(p.c.cls)!, sk = this.c.skillById.get(id);
    if (!sk || !k.skills.includes(id)) return '배우지 않은 스킬입니다.';
    if (sk.lv > p.c.lv) return `레벨 ${sk.lv}에 배웁니다.`;
    if ((p.cd.get(id) ?? 0) > this.now) return '아직 사용할 수 없습니다.';
    if (p.mp < sk.mp) return 'MP 가 부족합니다.';
    if (p.cast) return '시전 중입니다.';
    return null;
  }
  startSkill(p: Player, id: string, target: number) {
    const sk = this.c.skillById.get(id)!; const s = this.stats(p);
    const err = this.canUseSkill(p, id); if (err) { p.send({ t: 'chat', ch: 'sys', from: '', msg: err }); return; }
    p.mp -= sk.mp; p.cd.set(id, this.now + sk.reuse);
    const ms = Math.round(sk.cast / (sk.kind === 'phys' ? s.atkSpd / 1.2 : s.castSpd));
    p.cast = { skill: id, target, end: this.now + ms, total: ms }; p.st = 'cast'; p.path = []; p.touch();
    p.zone!.emit(p.x, p.y, { k: 'cast', a: p.id, t: target, skill: id, ms });
  }
  finishSkill(p: Player, id: string, target: number) {
    const sk = this.c.skillById.get(id)!; const z = p.zone!;
    if (sk.kind === 'buff' && sk.buff) {
      p.buffs = p.buffs.filter((b) => b.name !== sk.buff!.name); p.buffs.push({ stat: sk.buff.stat as Stat, mul: sk.buff.mul, until: this.now + sk.buff.dur, name: sk.buff.name });
      z.emit(p.x, p.y, { k: 'fx', a: p.id, t: p.id, fx: sk.fx }); return;
    }
    if (sk.kind === 'heal') {
      const t = (z.ents.get(target) instanceof Player ? z.ents.get(target) as Player : p);
      const s = this.stats(t), v = Math.round(sk.power + this.stats(p).mAtk * 0.6);
      t.hp = Math.min(s.maxHp, t.hp + v); t.touch(); z.emit(t.x, t.y, { k: 'heal', t: t.id, v }); z.emit(t.x, t.y, { k: 'fx', a: p.id, t: t.id, fx: sk.fx }); return;
    }
    const center = sk.self ? p : z.ents.get(target);
    if (!center) return;
    const targets: Monster[] = [];
    if (sk.aoe) { for (const e of z.query(center.x, center.y, sk.aoe + 1)) if (e instanceof Monster && e.state !== 'dead' && dist(e, center) <= sk.aoe + (e.def.scale ?? 1) * 0.3) targets.push(e); }
    else if (center instanceof Monster && center.state !== 'dead') targets.push(center);
    z.emit(center.x, center.y, { k: 'fx', a: p.id, t: center.id, fx: sk.fx });
    const delay = sk.anim === 'shoot' ? Math.min(600, 120 + dist(p, center) * 45) : 250;
    for (const t of targets) this.hitMonster(p, t, sk.power, sk.kind === 'magic' ? 'magic' : 'phys', sk.id, delay);
  }

  // ---------- 전투 ----------
  hitMonster(p: Player, m: Monster, power: number, kind: 'phys' | 'magic', skill?: string, delay = 0) {
    const s = this.stats(p);
    const apply = () => {
      if (m.state === 'dead' || !m.zone) return;
      const z = m.zone;
      if (kind === 'phys' && R() > hitChance(30 + p.c.lv, 30 + m.def.lv * 0.6, p.c.lv - m.def.lv)) { z.emit(m.x, m.y, { k: 'dmg', a: p.id, t: m.id, v: 0, miss: true, skill }); this.aggro(m, p, 1); return; }
      const crit = R() * 100 < (skill === 'mortal_blow' ? s.crit * 4 : kind === 'magic' ? 5 : s.crit);
      const v = kind === 'magic' ? magicDamage(s.mAtk, m.def.mDef, power, crit, R) : physDamage(s.pAtk, m.def.pDef, power, crit, R);
      m.hp -= v; m.touch(); z.emit(m.x, m.y, { k: 'dmg', a: p.id, t: m.id, v, crit, skill });
      this.aggro(m, p, v);
      if (m.hp <= 0) this.killMonster(m);
    };
    if (delay > 0) setTimeout(apply, delay); else apply();
  }
  aggro(m: Monster, p: Player, v: number) {
    m.hate.set(p.id, (m.hate.get(p.id) ?? 0) + v);
    if (m.state === 'idle' || m.state === 'return') { m.state = 'chase'; m.tg = p.id; m.path = []; m.touch(); }
  }
  killMonster(m: Monster) {
    const z = m.zone!; m.state = 'dead'; m.st = 'dead'; m.hp = 0; m.tg = 0; m.path = []; m.deadAt = this.now; m.touch();
    m.respawnAt = this.now + (m.def.respawn ?? 12000 + R() * 8000);
    z.emit(m.x, m.y, { k: 'die', id: m.id });
    const total = [...m.hate.values()].reduce((a, b) => a + b, 0) || 1;
    let top: Player | null = null, topV = -1;
    for (const [pid, v] of m.hate) {
      const p = this.players.get(pid); if (!p || p.zone !== z) continue;
      if (v > topV) { topV = v; top = p; }
      const exp = Math.round(m.def.exp * (v / total) * expMul(p.c.lv, m.def.lv));
      if (exp > 0) this.gainExp(p, exp);
    }
    m.hate.clear();
    const owner = top?.id ?? 0;
    const drops: [string, number][] = [[ADENA, Math.round(m.def.adena[0] + R() * (m.def.adena[1] - m.def.adena[0]))]];
    for (const d of m.def.drops) if (R() < d.chance) drops.push([d.item, d.min + Math.floor(R() * (d.max - d.min + 1))]);
    drops.forEach(([it, n], i) => {
      const a = (i / drops.length) * Math.PI * 2 + R(), r = 0.5 + R() * 0.6 * Math.sqrt(drops.length);
      const dr = new Drop(it, n, owner, this.now + DROP_LOCK, this.now + DROP_LIFE);
      const pos = nearestFree(z.map, m.x + Math.cos(a) * r, m.y + Math.sin(a) * r, 0.1) ?? { x: m.x, y: m.y }; dr.x = pos.x; dr.y = pos.y; z.add(dr);
    });
    if (m.def.boss) for (const p of this.players.values()) p.send({ t: 'chat', ch: 'sys', from: '', msg: `${top?.c.name ?? '누군가'} 님이 ${m.def.name}을(를) 쓰러뜨렸습니다!` });
  }
  gainExp(p: Player, n: number) {
    p.c.exp += n; p.send({ t: 'chat', ch: 'exp', from: '', msg: `경험치 ${n.toLocaleString()} 을(를) 얻었습니다.` });
    while (p.c.lv < MAX_LEVEL && p.c.exp >= expToNext(p.c.lv)) {
      p.c.exp -= expToNext(p.c.lv); p.c.lv++;
      const s = this.stats(p); p.hp = s.maxHp; p.mp = s.maxMp; p.cp = s.maxCp; p.touch();
      p.zone!.emit(p.x, p.y, { k: 'lvl', id: p.id, lv: p.c.lv });
      p.send({ t: 'chat', ch: 'sys', from: '', msg: `레벨이 ${p.c.lv}(으)로 올랐습니다!` });
      const k = this.c.classById.get(p.c.cls)!;
      for (const sid of k.skills) { const sk = this.c.skillById.get(sid)!; if (sk.lv === p.c.lv) p.send({ t: 'chat', ch: 'sys', from: '', msg: `새 스킬을 배웠습니다: ${sk.name}` }); }
    }
  }
  hurtPlayer(m: Monster, p: Player, raw: number, kind: 'phys' | 'magic') {
    const s = this.stats(p); const z = p.zone!;
    if (kind === 'phys' && R() > hitChance(30 + m.def.lv * 0.6, 30 + p.c.lv, m.def.lv - p.c.lv)) { z.emit(p.x, p.y, { k: 'dmg', a: m.id, t: p.id, v: 0, miss: true }); return; }
    const crit = R() < 0.05;
    let v = kind === 'magic' ? magicDamage(m.def.mAtk ?? m.def.pAtk, s.mDef, raw, crit, R) : physDamage(m.def.pAtk, s.pDef, raw, crit, R);
    p.lastHurt = this.now; if (p.st === 'sit') p.st = 'idle';
    // CP 먼저 깎인다(리니지2식). 몬스터 공격은 CP 를 절반만 쓴다
    const fromCp = Math.min(p.cp, v * 0.5); p.cp -= fromCp; p.hp -= v - fromCp; p.touch();
    z.emit(p.x, p.y, { k: 'dmg', a: m.id, t: p.id, v, crit });
    if (p.hp <= 0) this.killPlayer(p, m);
  }
  killPlayer(p: Player, m: Monster) {
    p.auto = null;
    p.hp = 0; p.st = 'dead'; p.path = []; p.pending = null; p.cast = null; p.tg = 0; p.touch();
    p.zone!.emit(p.x, p.y, { k: 'die', id: p.id });
    const lost = Math.min(p.c.exp, Math.round(expToNext(p.c.lv) * 0.03)); p.c.exp -= lost;
    p.send({ t: 'chat', ch: 'sys', from: '', msg: `${m.def.name}에게 쓰러졌습니다. 경험치 ${lost.toLocaleString()} 을(를) 잃었습니다.` });
    p.send({ t: 'dead' });
    for (const z of this.zones.values()) for (const mm of z.monsters) { mm.hate.delete(p.id); if (mm.tg === p.id) { mm.tg = 0; mm.state = 'return'; this.setPath(mm, mm.home.x, mm.home.y, 0.45); } }
  }
  respawnPlayer(p: Player) {
    if (p.st !== 'dead') return;
    const town = this.c.zones.find((z) => z.kind === 'town')!; const s = this.stats(p);
    p.hp = s.maxHp * 0.7; p.mp = s.maxMp * 0.5; p.cp = 0; p.st = 'idle';
    this.teleport(p, town.id, town.spawn.x, town.spawn.y);
  }

  // ---------- 몬스터 AI ----------
  respawnMonster(m: Monster) { const z = m.zone!; m.hp = m.def.hp; m.state = 'idle'; m.st = 'idle'; m.hate.clear(); this.place(z, m); z.moved(m); m.touch(); }
  updateMonster(m: Monster, dt: number) {
    const z = m.zone!, d = m.def;
    if (m.state === 'dead') { if (this.now >= m.respawnAt) this.respawnMonster(m); return; }
    if (m.state === 'idle') {
      if (m.hp < d.hp) m.hp = Math.min(d.hp, m.hp + d.hp * 0.05 * dt);
      if (d.aggro && this.now >= m.nextScan) {
        m.nextScan = this.now + 400 + R() * 300;
        for (const e of z.query(m.x, m.y, AGGRO_R)) if (e instanceof Player && e.st !== 'dead' && !z.def.safe && e.c.lv < d.lv + 12) { this.aggro(m, e, 1); return; }
      }
      if (m.path.length) { m.st = 'run'; if (this.walk(m, d.speed * 0.45, dt, 0.4)) { m.st = 'idle'; m.touch(); } }
      else if (this.now >= m.nextWander) {
        m.nextWander = this.now + 4000 + R() * 8000;
        if (!d.boss) { const a = R() * 6.28, r = R() * 4; this.setPath(m, m.home.x + Math.cos(a) * r, m.home.y + Math.sin(a) * r, 0.4); }
      }
      return;
    }
    if (m.state === 'return') {
      m.hp = Math.min(d.hp, m.hp + d.hp * 0.2 * dt);
      m.st = 'run'; if (!m.path.length) this.setPath(m, m.home.x, m.home.y, 0.4);
      if (this.walk(m, d.speed * 1.2, dt, 0.4) || dist(m, m.home) < 1) { m.state = 'idle'; m.st = 'idle'; m.hp = d.hp; m.path = []; m.touch(); }
      return;
    }
    // chase
    let t = this.players.get(m.tg);
    if (!t || t.zone !== z || t.st === 'dead') { // 다음으로 미운 대상
      let best = 0, bv = -1; for (const [pid, v] of m.hate) { const q = this.players.get(pid); if (q && q.zone === z && q.st !== 'dead' && v > bv) { bv = v; best = pid; } }
      m.tg = best; t = this.players.get(best);
      if (!t) { m.state = 'return'; m.tg = 0; m.path = []; m.touch(); return; }
    }
    if (dist(m, m.home) > LEASH) { m.state = 'return'; m.tg = 0; m.hate.clear(); m.path = []; m.touch(); return; }
    const sc = d.scale ?? 1, reach = d.range + 0.3 * sc, dd = dist(m, t);
    // 원거리·특수 스킬
    if (d.skill && this.now >= m.nextSkill && dd <= d.skill.range) {
      m.nextSkill = this.now + d.skill.reuse; m.st = 'cast'; m.path = []; this.face(m, t); m.touch(); m.nextAtk = this.now + 1200;
      z.emit(m.x, m.y, { k: 'cast', a: m.id, t: t.id, skill: d.skill.fx, ms: 700 });
      const tt = t;
      setTimeout(() => { if (m.state !== 'chase' || tt.st === 'dead') return;
        if (d.skill!.range > 5) z.emit(m.x, m.y, { k: 'fx', a: m.id, t: tt.id, fx: d.skill!.fx });
        else z.emit(m.x, m.y, { k: 'fx', a: m.id, t: m.id, fx: d.skill!.fx });
        const victims = d.skill!.range > 5 ? [tt] : [...z.query(m.x, m.y, d.skill!.range)].filter((e) => e instanceof Player) as Player[];
        for (const v of victims) if (v.st !== 'dead') this.hurtPlayer(m, v, d.skill!.power, 'magic'); }, 700);
      return;
    }
    if (dd > reach) {
      if (this.now >= m.nextRepath || !m.path.length) { m.nextRepath = this.now + 500; this.setPath(m, t.x, t.y, 0.4); }
      m.st = 'run'; this.walk(m, d.speed, dt, 0.4); return;
    }
    m.path = []; this.face(m, t);
    if (this.now >= m.nextAtk) {
      m.nextAtk = this.now + 1000 / d.atkSpd; m.st = 'atk'; m.touch(); z.emit(m.x, m.y, { k: 'swing', a: m.id, t: t.id });
      const tt = t; setTimeout(() => { if (m.state === 'chase' && tt.st !== 'dead' && dist(m, tt) <= reach + 1.2) this.hurtPlayer(m, tt, 0, 'phys'); }, 380);
    } else if (m.st === 'atk' && this.now > m.nextAtk - 1000 / d.atkSpd + 600) { m.st = 'idle'; m.touch(); }
  }

  // ---------- 상호작용 ----------
  pickup(p: Player, d: Drop) {
    if (!d.zone) return;
    if (d.owner && d.owner !== p.id && this.now < d.ownerUntil) { p.send({ t: 'chat', ch: 'sys', from: '', msg: '다른 사람의 전리품입니다.' }); return; }
    if (!this.give(p, d.item, d.n)) { p.send({ t: 'chat', ch: 'sys', from: '', msg: '가방이 가득 찼습니다.' }); return; }
    const it = this.c.itemById.get(d.item)!;
    d.zone.emit(d.x, d.y, { k: 'pick', id: d.id, by: p.id }); d.zone.remove(d);
    p.send({ t: 'chat', ch: 'sys', from: '', msg: `${it.name} ${d.n.toLocaleString()}개를 얻었습니다.` });
  }
  talk(p: Player, n: Npc) {
    p.dialogNpc = n.id; const d = n.def;
    p.send({ t: 'dialog', npc: n.id, name: d.name, title: d.title, text: d.lines[Math.floor(R() * d.lines.length)],
      shop: d.shop?.map((id) => ({ item: id, price: this.c.itemById.get(id)!.price })), teleports: d.teleports?.map((t) => ({ label: t.label, price: t.price })) });
  }
  nearNpc(p: Player, id: number): Npc | null { const n = p.zone!.ents.get(id); return n instanceof Npc && dist(p, n) <= TALK_R + 1 ? n : null; }
  autoLoot(p: Player) { for (const e of p.zone!.query(p.x, p.y, 8)) if (e instanceof Drop && (!e.owner || e.owner === p.id || this.now > e.ownerUntil)) return e; return null; }

  // ---------- 스냅샷 ----------
  wire(e: Ent): WireEnt {
    if (e instanceof Player) {
      const s = this.stats(e);
      return { id: e.id, k: 'p', x: +e.x.toFixed(2), y: +e.y.toFixed(2), r: +e.r.toFixed(2), name: e.c.name, lv: e.c.lv, hp: Math.max(0, Math.round(100 * e.hp / s.maxHp)), model: this.c.classById.get(e.c.cls)!.model, st: e.st, tg: e.tg, cls: e.c.cls, title: this.c.classById.get(e.c.cls)!.name, wpn: e.c.equip?.weapon ?? undefined };
    }
    if (e instanceof Monster) {
      return { id: e.id, k: 'm', x: +e.x.toFixed(2), y: +e.y.toFixed(2), r: +e.r.toFixed(2), name: e.def.name, lv: e.def.lv, hp: Math.max(0, Math.round(100 * e.hp / e.def.hp)), model: e.def.model, st: e.st, tg: e.tg, boss: e.def.boss, aggro: e.def.aggro, scale: e.def.scale, tint: e.def.tint };
    }
    if (e instanceof Npc) return { id: e.id, k: 'n', x: e.x, y: e.y, r: e.r, name: e.def.name, lv: 0, hp: 100, model: e.def.model, st: 'idle', tg: 0, title: e.def.title };
    const d = e as Drop; return { id: d.id, k: 'd', x: d.x, y: d.y, r: 0, name: this.c.itemById.get(d.item)!.name, lv: 0, hp: 100, model: '', st: 'idle', tg: 0, item: d.item, n: d.n };
  }
  snapshots() {
    for (const p of this.players.values()) {
      const z = p.zone!; const add: WireEnt[] = [], seen = new Set<number>();
      for (const e of z.query(p.x, p.y, VIEW_R)) {
        seen.add(e.id); if (p.known.get(e.id) !== e.ver) { p.known.set(e.id, e.ver); add.push(this.wire(e)); }
      }
      const rm: number[] = []; for (const id of p.known.keys()) if (!seen.has(id)) { rm.push(id); p.known.delete(id); }
      const ev = z.events.filter((x) => Math.hypot(x.x - p.x, x.y - p.y) <= VIEW_R + 4).map((x) => x.ev as Ev);
      p.send({ t: 'snap', tick: this.tick, me: this.me(p), add, rm, ev });
      if (p.invDirty) { p.invDirty = false; p.send({ t: 'inv', items: p.c.inv, equip: p.c.equip ?? {} }); }
    }
  }
  broadcast(m: S2C) { for (const p of this.players.values()) p.send(m); }
}
