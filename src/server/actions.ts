import type { C2S } from '../shared/protocol';
import type { Game } from './game';
import { Player, Monster, Npc, Drop } from './entities';
import { ADENA } from '../shared/constants';

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : NaN; };
const sys = (p: Player, msg: string) => p.send({ t: 'chat', ch: 'sys', from: '', msg });

export function handle(g: Game, p: Player, m: C2S) {
  if (m.t === 'ping') return p.send({ t: 'pong', c: Number(m.c) || 0 });
  if (m.t === 'respawn') return g.respawnPlayer(p);
  if (p.st === 'dead') return;
  const z = p.zone!;
  switch (m.t) {
    case 'move': {
      const x = num(m.x, 0, z.def.w), y = num(m.y, 0, z.def.h); if (Number.isNaN(x) || Number.isNaN(y)) return;
      if (p.cast) return; p.pending = null; if (p.st === 'sit') p.st = 'idle';
      if (g.setPath(p, x, y, 0.35)) { p.st = 'run'; p.touch(); }
      return;
    }
    case 'target': { const e = z.ents.get(Number(m.id)); p.tg = e && !(e instanceof Drop) ? e.id : 0; p.touch(); return; }
    case 'attack': {
      const e = z.ents.get(Number(m.id));
      if (!(e instanceof Monster) || e.state === 'dead') return;
      if (z.def.safe) return sys(p, '마을 안에서는 싸울 수 없습니다.');
      p.tg = e.id; if (p.st === 'sit') p.st = 'idle'; if (!p.cast) { p.pending = { type: 'attack', id: e.id }; } p.touch(); return;
    }
    case 'skill': {
      const id = String(m.id); const sk = g.c.skillById.get(id); if (!sk) return;
      const err = g.canUseSkill(p, id); if (err) return sys(p, err);
      if (sk.self || sk.range === 0) { g.startSkill(p, id, p.id); return; }
      let t = z.ents.get(p.tg);
      if (sk.kind === 'heal' && !(t instanceof Player)) t = p;
      if (sk.kind !== 'heal' && !(t instanceof Monster && t.state !== 'dead')) return sys(p, '대상을 먼저 선택하세요.');
      if (sk.kind !== 'heal' && z.def.safe) return sys(p, '마을 안에서는 싸울 수 없습니다.');
      if (t === p) { g.startSkill(p, id, p.id); return; }
      p.pending = { type: 'skill', id: t!.id, skill: id }; return;
    }
    case 'stop': p.path = []; p.pending = null; if (p.st === 'run') p.st = 'idle'; p.touch(); return;
    case 'sit': if (p.cast) return; p.path = []; p.pending = null; p.st = p.st === 'sit' ? 'idle' : 'sit'; p.touch(); return;
    case 'pickup': {
      const e = m.id ? z.ents.get(Number(m.id)) : g.autoLoot(p);
      if (e instanceof Drop) p.pending = { type: 'pickup', id: e.id }; return;
    }
    case 'talk': { const e = z.ents.get(Number(m.id)); if (e instanceof Npc) { p.tg = e.id; p.pending = { type: 'talk', id: e.id }; } return; }
    case 'buy': {
      const n = g.nearNpc(p, Number(m.npc)); if (!n || !n.def.shop?.includes(String(m.item))) return;
      const cnt = Math.floor(num(m.n, 1, 999)); if (!cnt) return; const it = g.c.itemById.get(String(m.item))!;
      const cost = it.price * cnt; if (g.count(p, ADENA) < cost) return sys(p, '아데나가 부족합니다.');
      if (!g.give(p, it.id, cnt)) return sys(p, '가방이 가득 찼습니다.');
      g.take(p, ADENA, cost); return sys(p, `${it.name} ${cnt}개를 샀습니다. (-${cost.toLocaleString()} 아데나)`);
    }
    case 'sell': {
      const n = g.nearNpc(p, Number(m.npc)); if (!n || !n.def.shop) return;
      const s = p.c.inv[Math.floor(num(m.slot, 0, p.c.inv.length - 1))]; if (!s) return;
      const it = g.c.itemById.get(s.id)!; const cnt = Math.min(s.n, Math.floor(num(m.n, 1, 9999)) || 1);
      const gain = Math.max(1, Math.floor(it.price * (it.kind === 'etc' ? 1 : 0.5))) * cnt;
      g.take(p, s.id, cnt); g.give(p, ADENA, gain); return sys(p, `${it.name} ${cnt}개를 팔았습니다. (+${gain.toLocaleString()} 아데나)`);
    }
    case 'teleport': {
      const n = g.nearNpc(p, Number(m.npc)); const t = n?.def.teleports?.[Math.floor(num(m.idx, 0, 20))]; if (!t) return;
      if (!g.take(p, ADENA, t.price)) return sys(p, '아데나가 부족합니다.');
      g.teleport(p, t.to, t.x, t.y); return;
    }
    case 'use': {
      const i = Math.floor(num(m.slot, 0, p.c.inv.length - 1)); const s = p.c.inv[i]; if (!s) return;
      const it = g.c.itemById.get(s.id)!; if (!it.use) return;
      if ((p.cd.get(it.id) ?? 0) > g.now) return sys(p, '아직 사용할 수 없습니다.');
      p.cd.set(it.id, g.now + it.use.cd); const st = g.stats(p);
      if (it.id === 'escape_scroll') { g.take(p, it.id, 1); const town = g.c.zones.find((zz) => zz.kind === 'town')!; g.teleport(p, town.id, town.spawn.x, town.spawn.y); return; }
      if (it.use.hp) { p.hp = Math.min(st.maxHp, p.hp + it.use.hp); z.emit(p.x, p.y, { k: 'heal', t: p.id, v: it.use.hp }); }
      if (it.use.mp) p.mp = Math.min(st.maxMp, p.mp + it.use.mp);
      g.take(p, it.id, 1); p.touch(); return;
    }
    case 'chat': {
      const msg = String(m.msg ?? '').slice(0, 120).trim(); if (!msg || g.now - p.lastChat < 700) return; p.lastChat = g.now;
      if (msg.startsWith('/') && process.env.CHEATS === '1') return cheat(g, p, msg);
      for (const q of g.players.values()) q.send({ t: 'chat', ch: 'all', from: p.c.name, msg });
      return;
    }
  }
}

/** 개발용(CHEATS=1): /lv 20, /go ruins 90 20, /adena 5000 */
function cheat(g: Game, p: Player, msg: string) {
  const [c, a, b, d] = msg.slice(1).split(/\s+/);
  if (c === 'lv') { p.c.lv = Math.max(1, Math.min(60, Number(a) || 1)); p.c.exp = 0; const s = g.stats(p); p.hp = s.maxHp; p.mp = s.maxMp; p.touch(); }
  if (c === 'go' && g.zones.has(a)) g.teleport(p, a, Number(b) || 10, Number(d) || 10);
  if (c === 'adena') g.give(p, ADENA, Number(a) || 1000);
  sys(p, '치트: ' + msg);
}
