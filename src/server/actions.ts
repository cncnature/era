import type { C2S } from '../shared/protocol';
import type { Game } from './game';
import { Player, Monster, Npc, Drop } from './entities';
import { ADENA } from '../shared/constants';
import * as social from './social';

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : NaN; };
const sys = (p: Player, msg: string) => p.send({ t: 'chat', ch: 'sys', from: '', msg });

export function handle(g: Game, p: Player, m: C2S) {
  if (m.t === 'ping') return p.send({ t: 'pong', c: Number(m.c) || 0 });
  if (m.t === 'respawn') return g.respawnPlayer(p);
  if (m.t === 'answer') return social.answer(p, Number(m.id), !!m.yes);
  if (p.st === 'dead') return;
  const z = p.zone!;
  switch (m.t) {
    case 'move': {
      const x = num(m.x, 0, z.def.w), y = num(m.y, 0, z.def.h); if (Number.isNaN(x) || Number.isNaN(y)) return;
      if (p.cast) return; p.pending = null; if (p.st === 'sit') p.st = 'idle'; if (p.auto) g.setAuto(p, false);
      if (g.setPath(p, x, y, 0.35)) { p.st = 'run'; p.touch(); }
      return;
    }
    case 'target': { const e = z.ents.get(Number(m.id)); p.tg = e && !(e instanceof Drop) ? e.id : 0; p.touch(); return; }
    case 'attack': {
      const e = z.ents.get(Number(m.id));
      if (e instanceof Player) { const err = g.canPvp(p, e); if (err) return sys(p, err); p.tg = e.id; if (p.st === 'sit') p.st = 'idle'; if (!p.cast) p.pending = { type: 'attack', id: e.id }; p.touch(); return; }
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
      if (sk.kind !== 'heal' && t instanceof Player) { const err = g.canPvp(p, t); if (err) return sys(p, err); p.pending = { type: 'skill', id: t.id, skill: id }; return; }
      if (sk.kind !== 'heal' && !(t instanceof Monster && t.state !== 'dead')) return sys(p, '대상을 먼저 선택하세요.');
      if (sk.kind !== 'heal' && z.def.safe) return sys(p, '마을 안에서는 싸울 수 없습니다.');
      if (t === p) { g.startSkill(p, id, p.id); return; }
      p.pending = { type: 'skill', id: t!.id, skill: id }; return;
    }
    case 'stop': if (p.auto) g.setAuto(p, false); p.path = []; p.pending = null; if (p.st === 'run') p.st = 'idle'; p.touch(); return;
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
    case 'use': return g.useItem(p, Math.floor(num(m.slot, 0, p.c.inv.length - 1)));
    case 'auto': return g.setAuto(p, !!m.on);
    case 'enchant': return g.enchant(p, Math.floor(num(m.scroll, 0, p.c.inv.length - 1)), m.eq !== undefined ? { eq: String(m.eq) } : { inv: Math.floor(num(m.inv, 0, p.c.inv.length - 1)) });
    case 'pvp': return g.setPvp(p, !!m.on);
    case 'party': { const t = g.players.get(Number(m.id));
      if (m.op === 'invite') return social.partyInvite(g, p, t); if (m.op === 'leave') return social.partyLeave(p); if (m.op === 'kick') return social.partyKick(g, p, Number(m.id)); return; }
    case 'clan': { const t = g.players.get(Number(m.id));
      if (m.op === 'create') return social.clanCreate(g, p, String(m.name ?? '')); if (m.op === 'invite') return social.clanInvite(g, p, t);
      if (m.op === 'leave') return social.clanLeave(g, p); if (m.op === 'kick') return social.clanKick(g, p, String(m.name ?? '')); if (m.op === 'disband') return social.clanDisband(g, p); return; }
    case 'trade': return social.tradeOp(g, p, m);
    case 'equip': return g.equip(p, Math.floor(num(m.slot, 0, p.c.inv.length - 1)));
    case 'unequip': return g.unequip(p, String(m.slot));
    case 'save': g.savePlayer(p); return sys(p, '저장했습니다.');
    case 'chat': {
      const msg = String(m.msg ?? '').slice(0, 120).trim(); if (!msg || g.now - p.lastChat < 700) return; p.lastChat = g.now;
      if (msg.startsWith('/') && process.env.CHEATS === '1') return cheat(g, p, msg);
      if (social.routeChat(g, p, msg)) return;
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
  if (c === 'give' && g.c.itemById.has(a)) { g.give(p, a, Number(b) || 1); }
  if (c === 'wear' && g.c.itemById.get(a)?.slot) { g.give(p, a, 1); g.equip(p, p.c.inv.findIndex((x) => x?.id === a)); }
  sys(p, '치트: ' + msg);
}
