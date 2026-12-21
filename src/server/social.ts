// 사람 사이의 일: 묻기(수락/거절), 파티, 혈맹, 거래
import type { Game } from './game';
import { Player, Party, Trade } from './entities';
import { ADENA } from '../shared/constants';

const sys = (p: Player, msg: string) => p.send({ t: 'chat', ch: 'sys', from: '', msg });
const dist = (a: Player, b: Player) => (a.zone === b.zone ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity);
let askSeq = 1;
const PARTY_MAX = 5, CLAN_MAX = 30, CLAN_COST = 100_000, TRADE_R = 8;

// ---------- 묻기 ----------
export function ask(p: Player, text: string, fn: (yes: boolean) => void) {
  const id = askSeq++; p.asks.set(id, { fn, until: Date.now() + 20000 }); p.send({ t: 'ask', id, text });
}
export function answer(p: Player, id: number, yes: boolean) { const a = p.asks.get(id); if (!a) return; p.asks.delete(id); a.fn(yes); }

// ---------- 파티 ----------
export function partyInfo(p: Player) {
  const pt = p.party;
  p.send({ t: 'party', members: pt ? pt.members.map((q) => ({ id: q.id, name: q.c.name, lv: q.c.lv, hp: Math.round(100 * q.hp / Math.max(1, q.hpMax)), mp: Math.round(100 * q.mp / Math.max(1, q.mpMax)), cls: q.c.cls, leader: q === pt.leader })) : [] });
}
function partyChanged(pt: Party | null) { if (pt) for (const q of pt.members) partyInfo(q); }
export function partyInvite(g: Game, p: Player, t: Player | undefined) {
  if (!t || t === p) return sys(p, '초대할 사람을 선택하세요.');
  if (t.party) return sys(p, `${t.c.name} 님은 이미 파티 중입니다.`);
  if (p.party && p.party.leader !== p) return sys(p, '파티장만 초대할 수 있습니다.');
  if (p.party && p.party.members.length >= PARTY_MAX) return sys(p, '파티가 가득 찼습니다.');
  sys(p, `${t.c.name} 님에게 파티를 신청했습니다.`);
  ask(t, `${p.c.name} 님이 파티에 초대했습니다. 함께하시겠습니까?`, (yes) => {
    if (!yes) return sys(p, `${t.c.name} 님이 파티 초대를 거절했습니다.`);
    if (t.party || !g.players.has(p.id) || (p.party && p.party.members.length >= PARTY_MAX)) return;
    if (!p.party) p.party = new Party(p);
    p.party.members.push(t); t.party = p.party;
    for (const q of p.party.members) sys(q, `${t.c.name} 님이 파티에 들어왔습니다. (경험치는 근처 파티원끼리 나눕니다)`);
    partyChanged(p.party); for (const q of p.party.members) q.touch();
  });
}
export function partyLeave(p: Player, kicked = false) {
  const pt = p.party; if (!pt) return; pt.members = pt.members.filter((q) => q !== p); p.party = null; partyInfo(p);
  sys(p, kicked ? '파티에서 추방되었습니다.' : '파티를 떠났습니다.');
  for (const q of pt.members) sys(q, `${p.c.name} 님이 파티를 떠났습니다.`);
  if (pt.members.length <= 1) { for (const q of pt.members) { q.party = null; sys(q, '파티가 해산되었습니다.'); partyInfo(q); } return; }
  if (pt.leader === p) { pt.leader = pt.members[0]; for (const q of pt.members) sys(q, `${pt.leader.c.name} 님이 파티장이 되었습니다.`); }
  partyChanged(pt);
}
export function partyKick(g: Game, p: Player, id: number) {
  const t = g.players.get(id); if (!p.party || p.party.leader !== p || !t || t.party !== p.party || t === p) return; partyLeave(t, true);
}

// ---------- 혈맹 ----------
type Clan = { leader: string; members: string[] };
function clans(g: Game): Record<string, Clan> { return g.db.getWorld<Record<string, Clan>>('clans') ?? {}; }
function saveClans(g: Game, c: Record<string, Clan>) { g.db.setWorld('clans', c); }
export function clanInfo(g: Game, p: Player) {
  const name = p.c.clan; const c = name ? clans(g)[name] : undefined;
  if (!c) { if (name) p.c.clan = undefined; return p.send({ t: 'clan', name: null }); }
  p.send({ t: 'clan', name: name!, leader: c.leader, members: c.members.map((n) => { const q = g.byName.get(n.toLowerCase()); return { name: n, lv: q?.c.lv ?? 0, on: !!q }; }) });
}
function clanBroadcast(g: Game, name: string, msg?: string) {
  for (const q of g.players.values()) if (q.c.clan === name) { if (msg) sys(q, msg); clanInfo(g, q); q.touch(); }
}
export function clanCreate(g: Game, p: Player, raw: string) {
  const name = String(raw ?? '').trim();
  if (p.c.clan) return sys(p, '이미 혈맹에 속해 있습니다.');
  if (!/^[가-힣A-Za-z0-9]{2,8}$/.test(name)) return sys(p, '혈맹 이름은 한글·영문·숫자 2~8자입니다.');
  const all = clans(g); if (all[name]) return sys(p, '이미 있는 혈맹 이름입니다.');
  if (!g.take(p, ADENA, CLAN_COST)) return sys(p, `혈맹을 만들려면 ${CLAN_COST.toLocaleString()} 아데나가 필요합니다.`);
  all[name] = { leader: p.c.name, members: [p.c.name] }; saveClans(g, all); p.c.clan = name; g.savePlayer(p);
  for (const q of g.players.values()) sys(q, `🛡 ${p.c.name} 님이 혈맹 [${name}]을(를) 세웠습니다!`);
  clanInfo(g, p); p.touch();
}
export function clanInvite(g: Game, p: Player, t: Player | undefined) {
  const name = p.c.clan; const c = name ? clans(g)[name] : undefined;
  if (!c) return sys(p, '혈맹이 없습니다. 먼저 혈맹을 만드세요.');
  if (c.leader !== p.c.name) return sys(p, '혈맹 군주만 초대할 수 있습니다.');
  if (!t || t === p) return sys(p, '초대할 사람을 선택하세요.');
  if (t.c.clan) return sys(p, `${t.c.name} 님은 이미 혈맹에 속해 있습니다.`);
  if (c.members.length >= CLAN_MAX) return sys(p, '혈맹이 가득 찼습니다.');
  sys(p, `${t.c.name} 님에게 혈맹 가입을 권했습니다.`);
  ask(t, `${p.c.name} 님이 혈맹 [${name}]에 초대했습니다. 가입하시겠습니까?`, (yes) => {
    if (!yes) return sys(p, `${t.c.name} 님이 혈맹 초대를 거절했습니다.`);
    const all = clans(g); const cc = all[name!]; if (!cc || t.c.clan) return;
    cc.members.push(t.c.name); saveClans(g, all); t.c.clan = name; g.savePlayer(t); clanBroadcast(g, name!, `${t.c.name} 님이 혈맹에 가입했습니다.`);
  });
}
export function clanLeave(g: Game, p: Player) {
  const name = p.c.clan; if (!name) return; const all = clans(g); const c = all[name];
  if (c?.leader === p.c.name) return sys(p, '군주는 탈퇴할 수 없습니다. 해산하세요.');
  if (c) { c.members = c.members.filter((n) => n !== p.c.name); saveClans(g, all); }
  p.c.clan = undefined; g.savePlayer(p); clanInfo(g, p); p.touch(); sys(p, '혈맹을 탈퇴했습니다.'); clanBroadcast(g, name, `${p.c.name} 님이 혈맹을 떠났습니다.`);
}
export function clanKick(g: Game, p: Player, target: string) {
  const name = p.c.clan; if (!name) return; const all = clans(g); const c = all[name];
  if (!c || c.leader !== p.c.name || target === p.c.name || !c.members.includes(target)) return;
  c.members = c.members.filter((n) => n !== target); saveClans(g, all);
  const q = g.byName.get(target.toLowerCase()); if (q) { q.c.clan = undefined; g.savePlayer(q); clanInfo(g, q); q.touch(); sys(q, '혈맹에서 추방되었습니다.'); }
  else g.db.updateChar?.(target, (d: any) => { d.clan = undefined; });
  clanBroadcast(g, name, `${target} 님이 혈맹에서 추방되었습니다.`);
}
export function clanDisband(g: Game, p: Player) {
  const name = p.c.clan; if (!name) return; const all = clans(g); const c = all[name];
  if (!c || c.leader !== p.c.name) return sys(p, '군주만 해산할 수 있습니다.');
  delete all[name]; saveClans(g, all);
  for (const n of c.members) { const q = g.byName.get(n.toLowerCase()); if (q) { q.c.clan = undefined; g.savePlayer(q); clanInfo(g, q); q.touch(); sys(q, `혈맹 [${name}]이(가) 해산되었습니다.`); } else g.db.updateChar?.(n, (d: any) => { d.clan = undefined; }); }
}

// ---------- 거래 ----------
function tradeView(g: Game, t: Trade) {
  for (const p of [t.a, t.b]) {
    const o = t.other(p); const view = (q: Player) => t.offer.get(q.id)!.map((x) => { const s = q.c.inv[x.slot]!; return { id: s.id, n: x.n, ...(s.e ? { e: s.e } : {}) }; });
    p.send({ t: 'trade', open: true, with: o.c.name, mine: view(p), theirs: view(o), myAdena: t.adena.get(p.id), theirAdena: t.adena.get(o.id), myOk: t.ok.get(p.id), theirOk: t.ok.get(o.id) });
  }
}
export function cancelTrade(g: Game, p: Player, msg: string) {
  const t = p.trade; if (!t) return; for (const q of [t.a, t.b]) { q.trade = null; q.send({ t: 'trade', open: false }); sys(q, msg); }
}
export function tradeOp(g: Game, p: Player, m: { op: string; id?: number; slot?: number; n?: number; idx?: number }) {
  if (m.op === 'req') {
    const t = g.players.get(Number(m.id));
    if (!t || t === p) return sys(p, '거래할 사람을 선택하세요.');
    if (p.trade || t.trade) return sys(p, '이미 거래 중입니다.');
    if (dist(p, t) > TRADE_R) return sys(p, '너무 멀리 있습니다. 가까이 가서 신청하세요.');
    sys(p, `${t.c.name} 님에게 거래를 신청했습니다.`);
    return ask(t, `${p.c.name} 님이 거래를 신청했습니다. 받으시겠습니까?`, (yes) => {
      if (!yes) return sys(p, `${t.c.name} 님이 거래를 거절했습니다.`);
      if (p.trade || t.trade || !g.players.has(p.id) || dist(p, t) > TRADE_R) return sys(t, '거래를 시작할 수 없습니다.');
      const tr = new Trade(p, t); p.trade = tr; t.trade = tr; tradeView(g, tr);
    });
  }
  const t = p.trade; if (!t) return;
  if (m.op === 'cancel') return cancelTrade(g, p, '거래가 취소되었습니다.');
  const offer = t.offer.get(p.id)!;
  const reset = () => { t.ok.set(t.a.id, false); t.ok.set(t.b.id, false); };
  if (m.op === 'add') {
    const slot = Math.floor(Number(m.slot)); const s = p.c.inv[slot]; if (!s) return;
    if (offer.some((x) => x.slot === slot)) return; if (offer.length >= 12) return sys(p, '한 번에 12칸까지 올릴 수 있습니다.');
    const n = Math.max(1, Math.min(s.n, Math.floor(Number(m.n)) || s.n)); offer.push({ slot, n }); reset();
  } else if (m.op === 'remove') { offer.splice(Math.floor(Number(m.idx)), 1); reset(); }
  else if (m.op === 'adena') { t.adena.set(p.id, Math.max(0, Math.min(p.c.adena, Math.floor(Number(m.n)) || 0))); reset(); }
  else if (m.op === 'ok') {
    t.ok.set(p.id, true);
    if (t.ok.get(t.a.id) && t.ok.get(t.b.id)) return finishTrade(g, t);
  }
  tradeView(g, t);
}
function finishTrade(g: Game, t: Trade) {
  const fail = (msg: string) => { for (const q of [t.a, t.b]) { q.trade = null; q.send({ t: 'trade', open: false }); sys(q, msg); } };
  if (dist(t.a, t.b) > TRADE_R + 4) return fail('너무 멀어서 거래가 취소되었습니다.');
  // 확인: 아직 그 물건이 그대로 있나, 받을 칸이 있나
  const moving = new Map<number, { id: string; n: number; e?: number }[]>();
  for (const p of [t.a, t.b]) {
    const list: { id: string; n: number; e?: number }[] = [];
    for (const x of t.offer.get(p.id)!) { const s = p.c.inv[x.slot]; if (!s || s.n < x.n) return fail('올린 물건이 바뀌어 거래가 취소되었습니다.'); list.push({ id: s.id, n: x.n, ...(s.e ? { e: s.e } : {}) }); }
    if (p.c.adena < (t.adena.get(p.id) ?? 0)) return fail('아데나가 부족해 거래가 취소되었습니다.');
    moving.set(p.id, list);
  }
  for (const p of [t.a, t.b]) {
    const o = t.other(p); const incoming = moving.get(o.id)!; const freeAfter = p.c.inv.filter((s) => !s).length + t.offer.get(p.id)!.filter((x) => p.c.inv[x.slot]!.n === x.n).length;
    const need = incoming.filter((x) => !g.c.itemById.get(x.id)!.stack || !p.c.inv.some((s) => s && s.id === x.id)).length;
    if (need > freeAfter) return fail(`${p.c.name} 님의 가방 칸이 부족해 거래가 취소되었습니다.`);
  }
  // 실행: 먼저 양쪽에서 빼고, 그다음 넣는다
  for (const p of [t.a, t.b]) { for (const x of t.offer.get(p.id)!) { const s = p.c.inv[x.slot]!; s.n -= x.n; if (s.n <= 0) p.c.inv[x.slot] = null; } p.c.adena -= t.adena.get(p.id) ?? 0; }
  for (const p of [t.a, t.b]) {
    const o = t.other(p);
    for (const x of moving.get(o.id)!) { const def = g.c.itemById.get(x.id)!;
      if (def.stack) g.give(p, x.id, x.n); else { const i = p.c.inv.indexOf(null); p.c.inv[i] = { ...x }; } }
    p.c.adena += t.adena.get(o.id) ?? 0; p.invDirty = true;
  }
  for (const p of [t.a, t.b]) { p.trade = null; p.send({ t: 'trade', open: false }); sys(p, '거래가 끝났습니다.'); g.savePlayer(p); }
}

// ---------- 주기적·접속 ----------
export function periodic(g: Game) {
  const now = Date.now();
  for (const p of g.players.values()) {
    for (const [id, a] of p.asks) if (now > a.until) { p.asks.delete(id); a.fn(false); }
    if (p.trade && dist(p.trade.a, p.trade.b) > TRADE_R + 6) cancelTrade(g, p, '멀어져서 거래가 취소되었습니다.');
    const s = g.stats(p); p.hpMax = s.maxHp; p.mpMax = s.maxMp;
    if (p.party && p.party.leader === p) partyChanged(p.party);
  }
}
export function onJoin(g: Game, p: Player) { clanInfo(g, p); partyInfo(p); if (p.c.clan) clanBroadcast(g, p.c.clan); }
export function onLeave(g: Game, p: Player) {
  cancelTrade(g, p, '상대가 나가서 거래가 취소되었습니다.'); partyLeave(p);
  const c = p.c.clan; if (c) setTimeout(() => clanBroadcast(g, c), 50);
}
/** 채팅 접두어: # 파티, @ 혈맹 */
export function routeChat(g: Game, p: Player, msg: string): boolean {
  if (msg.startsWith('#')) { if (!p.party) { sys(p, '파티가 없습니다.'); return true; } for (const q of p.party.members) q.send({ t: 'chat', ch: 'party', from: p.c.name, msg: msg.slice(1).trim() }); return true; }
  if (msg.startsWith('@')) { if (!p.c.clan) { sys(p, '혈맹이 없습니다.'); return true; } for (const q of g.players.values()) if (q.c.clan === p.c.clan) q.send({ t: 'chat', ch: 'clan', from: p.c.name, msg: msg.slice(1).trim() }); return true; }
  return false;
}
