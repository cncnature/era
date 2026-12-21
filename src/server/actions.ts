import type { C2S } from '../shared/protocol';
import { INV_SLOTS } from '../shared/constants';
import { Game } from './game';
import { Monster, ResNode, Npc, Drop, Player } from './entities';

const INTERACT_R = 2.8;
const clampInt = (v: unknown, lo: number, hi: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };
const isStr = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** 클라이언트 메시지 처리. 모든 입력은 신뢰하지 않고 서버에서 다시 검증한다. */
export function handle(g: Game, p: Player, m: C2S) {
  const z = p.zone; if (!z) return;
  switch (m.t) {
    case 'in': {
      if (!Number.isInteger(m.seq) || m.seq <= p.seq) return;
      p.seq = m.seq; p.ack = m.seq;
      p.mx = clampInt(m.mx, -1, 1); p.my = clampInt(m.my, -1, 1);
      return;
    }
    case 'ping': p.send({ t: 'pong', c: Number(m.c) || 0, tick: g.tick }); return;
    case 'target': {
      if (m.id === null) { p.target = null; return; }
      const e = z.ents.get(Number(m.id)); p.target = e instanceof Monster ? e : null; return;
    }
    case 'respawn': g.respawn(p); return;
  }
  if (p.dead) return;
  switch (m.t) {
    case 'skill': return skill(g, p, m);
    case 'interact': return interact(g, p, m.id);
    case 'use': {
      const s = p.c.inv[clampInt(m.slot, 0, INV_SLOTS - 1)]; if (!s) return;
      const it = g.item(s.id); if (!it) return;
      if (it.type === 'food') {
        if (p.hp >= p.mh) return g.log(p, '체력이 가득합니다.');
        p.hp = Math.min(p.mh, p.hp + (it.heal ?? 0)); p.touch(); g.take(p, s.id, 1);
      } else if (['weapon', 'armor', 'tool'].includes(it.type)) equip(g, p, clampInt(m.slot, 0, INV_SLOTS - 1));
      return;
    }
    case 'equip': return equip(g, p, clampInt(m.slot, 0, INV_SLOTS - 1));
    case 'unequip': {
      const k = m.slot; if (k !== 'weapon' && k !== 'armor' && k !== 'tool') return;
      const id = p.c.eq[k]; if (!id) return;
      if (g.give(p, id, 1) < 1) return g.log(p, '가방이 가득 찼습니다.');
      p.c.eq[k] = null; p.dirtyInv = true; return;
    }
    case 'drop': {
      const i = clampInt(m.slot, 0, INV_SLOTS - 1), s = p.c.inv[i]; if (!s) return;
      p.c.inv[i] = null; p.dirtyInv = true;
      z.add(new Drop(s, p.x, p.y, p.id, g.now + 30, g.now + 90)); return;
    }
    case 'chat': return chat(g, p, m);
    case 'accept': return acceptQuest(g, p, String(m.quest));
    case 'turnin': return turnIn(g, p, String(m.quest));
    case 'craft': return craft(g, p, String(m.recipe));
    case 'donate': return donate(g, p, clampInt(m.slot, 0, INV_SLOTS - 1), clampInt(m.qty, 1, 99));
    case 'buy': return buy(g, p, String(m.item), clampInt(m.qty, 1, 99));
    case 'sell': return sell(g, p, clampInt(m.slot, 0, INV_SLOTS - 1), clampInt(m.qty, 1, 99));
  }
}

function near(p: Player, e: { x: number; y: number }, r = INTERACT_R) { return Math.hypot(p.x - e.x, p.y - e.y) <= r; }

function equip(g: Game, p: Player, slot: number) {
  const s = p.c.inv[slot]; if (!s) return;
  const it = g.item(s.id); if (!it || !['weapon', 'armor', 'tool'].includes(it.type)) return;
  if ((it.reqLv ?? 0) > p.lv) return g.log(p, `레벨 ${it.reqLv} 이상 필요합니다.`);
  const k = it.type as 'weapon' | 'armor' | 'tool', old = p.c.eq[k];
  p.c.inv[slot] = old ? { id: old, q: 1 } : null;
  if (s.q > 1) { p.c.inv[slot] = old ? { id: old, q: 1 } : { id: s.id, q: s.q - 1 }; if (old) { if (g.give(p, s.id, s.q - 1) < s.q - 1) g.log(p, '가방이 가득 찼습니다.'); } }
  p.c.eq[k] = s.id; p.dirtyInv = true;
}

function skill(g: Game, p: Player, m: Extract<C2S, { t: 'skill' }>) {
  const sk = g.c.skills.get(String(m.id)); if (!sk || p.lv < sk.lv) return;
  if (g.now < (p.skillCd.get(sk.id) ?? 0)) return;
  const z = p.zone!;
  if (sk.type === 'heal') {
    if (p.hp >= p.mh) return;
    p.hp = Math.min(p.mh, p.hp + Math.ceil(p.mh * (sk.heal ?? 0.3))); p.touch();
    z.events.push({ k: 'heal', id: p.id, x: p.x, y: p.y });
  } else if (sk.type === 'hit') {
    const t = z.ents.get(Number(m.target ?? p.target?.id)); if (!(t instanceof Monster) || t.state === 'dead') return g.log(p, '대상이 없습니다.');
    if (Math.hypot(t.x - p.x, t.y - p.y) > (sk.range ?? 2)) return g.log(p, '너무 멉니다.');
    g.hitMonster(p, t, sk.mult ?? 2, z);
  } else {
    let hit = 0;
    for (const mo of [...z.monsters]) if (mo.state !== 'dead' && Math.hypot(mo.x - p.x, mo.y - p.y) <= (sk.radius ?? 2.5)) { g.hitMonster(p, mo, sk.mult ?? 1, z); hit++; }
    if (!hit) return;
  }
  p.skillCd.set(sk.id, g.now + sk.cd);
}

function interact(g: Game, p: Player, id: number) {
  const z = p.zone!, e = z.ents.get(Number(id)); if (!e || !near(p, e)) return;
  if (e instanceof Drop) {
    if (e.ownerId !== p.id && g.now < e.ownerUntil) return g.log(p, '다른 사람의 전리품입니다.');
    const n = g.give(p, e.stack.id, e.stack.q);
    if (n === 0) return g.log(p, '가방이 가득 찼습니다.');
    if (n < e.stack.q) { e.stack.q -= n; return; }
    z.remove(e); g.log(p, `${g.item(e.stack.id)?.name} 획득`);
  } else if (e instanceof ResNode) gather(g, p, e);
  else if (e instanceof Npc) talk(g, p, e);
}

function gather(g: Game, p: Player, n: ResNode) {
  if (g.now < p.gatherAt) return;
  if (!n.avail(g.now, g.era)) return g.log(p, '아직 채집할 수 없습니다.');
  if (n.def.tier >= 0) {
    const tool = g.item(p.c.eq.tool);
    if (!tool || (tool.tier ?? -1) < n.def.tier) return g.log(p, '더 좋은 도구가 필요합니다. (도구 칸에 장착)');
  }
  p.gatherAt = g.now + 1;
  const q = n.def.q[0] + Math.floor(Math.random() * (n.def.q[1] - n.def.q[0] + 1));
  let got = g.give(p, n.def.item, q);
  for (const x of n.def.extra ?? []) if (Math.random() < x.p) got += g.give(p, x.item, 1);
  if (!got) return g.log(p, '가방이 가득 찼습니다.');
  n.respawnAt = g.now + n.def.respawn; n.locked = true; n.f = 4; n.touch();
  // collect 퀘스트 진행도 갱신
  syncCollect(g, p);
  g.log(p, `${g.item(n.def.item)?.name} +${q}`);
}

export function syncCollect(g: Game, p: Player) {
  for (const [qid, qs] of Object.entries(p.c.quests)) {
    const q = g.c.quests.get(qid)!; if (q.type !== 'collect' || qs.state === 'done') continue;
    const have = Math.min(q.count, g.count(p, q.target)); const st = have >= q.count ? 'ready' : 'active';
    if (qs.prog !== have || qs.state !== st) { qs.prog = have; qs.state = st; p.dirtyQuests = true; }
  }
}

function talk(g: Game, p: Player, n: Npc) {
  const quests = n.def.quests.flatMap((qid) => {
    const q = g.c.quests.get(qid)!; const st = p.c.quests[qid];
    if (st?.state === 'done') return [];
    if (!st && q.req && p.c.quests[q.req]?.state !== 'done') return [];
    return [{ id: qid, title: q.title, desc: q.desc, state: st?.state ?? 'new' }];
  });
  syncCollect(g, p);
  p.send({ t: 'dialog', npc: n.def.id, name: n.def.name, text: n.def.text, quests, shop: n.def.shop, monument: !!n.def.monument });
}

function acceptQuest(g: Game, p: Player, qid: string) {
  const q = g.c.quests.get(qid); if (!q || p.c.quests[qid]) return;
  const npc = [...p.zone!.ents.values()].find((e) => e instanceof Npc && e.def.id === q.npc) as Npc | undefined;
  if (!npc || !near(p, npc, 4)) return g.log(p, '의뢰인 근처에서 수락하세요.');
  if (q.req && p.c.quests[q.req]?.state !== 'done') return;
  p.c.quests[qid] = { state: 'active', prog: 0 };
  if (q.type === 'collect') syncCollect(g, p);
  if (q.type === 'donate') { p.c.quests[qid].prog = 0; }
  p.dirtyQuests = true; g.log(p, `퀘스트 수락: ${q.title}`);
}

function turnIn(g: Game, p: Player, qid: string) {
  const q = g.c.quests.get(qid), st = p.c.quests[qid]; if (!q || !st) return;
  const npc = [...p.zone!.ents.values()].find((e) => e instanceof Npc && e.def.id === q.npc) as Npc | undefined;
  if (!npc || !near(p, npc, 4)) return g.log(p, '의뢰인 근처에서 완료하세요.');
  if (q.type === 'collect') syncCollect(g, p);
  if (st.state !== 'ready') return g.log(p, '아직 조건을 채우지 못했습니다.');
  if (q.type === 'collect' && !g.take(p, q.target, q.count)) return;
  const free = p.c.inv.filter((s) => !s).length;
  if (free < q.items.length) return g.log(p, '가방 공간이 부족합니다.');
  for (const r of q.items) g.give(p, r.item, r.q);
  p.c.shells += q.shells; g.gainXp(p, q.xp); st.state = 'done'; p.dirtyQuests = true;
  g.log(p, `퀘스트 완료: ${q.title} (경험치 ${q.xp}, 조개 ${q.shells})`);
}

function craft(g: Game, p: Player, rid: string) {
  const r = g.c.recipes.find((x) => x.id === rid); if (!r) return;
  if (r.era > g.era) return g.log(p, `${g.c.eras[r.era].name} 시대에 열립니다.`);
  for (const i of r.in) if (g.count(p, i.item) < i.q) return g.log(p, '재료가 부족합니다.');
  if (!p.c.inv.some((s) => !s) && !r.in.some((i) => g.count(p, i.item) === i.q)) return g.log(p, '가방이 가득 찼습니다.');
  for (const i of r.in) g.take(p, i.item, i.q);
  g.give(p, r.out, r.q); syncCollect(g, p);
  g.log(p, `${g.item(r.out)?.name} 제작 완료`);
}

function donate(g: Game, p: Player, slot: number, qty: number) {
  const mon = [...p.zone!.ents.values()].find((e) => e instanceof Npc && e.def.monument);
  if (!mon || !near(p, mon, 4)) return g.log(p, '시대의 석상 근처에서 바치세요.');
  const s = p.c.inv[slot]; if (!s) return;
  const it = g.item(s.id); if (!it?.eraPts) return g.log(p, '석상이 원하지 않는 물건입니다.');
  const q = Math.min(qty, s.q); if (!g.take(p, s.id, q)) return;
  const before = g.era; const pts = it.eraPts * q;
  g.eraPoints += pts; g.contrib[p.c.name] = (g.contrib[p.c.name] ?? 0) + pts; p.c.donated += pts;
  for (const [qid, qs] of Object.entries(p.c.quests)) {
    const qd = g.c.quests.get(qid)!;
    if (qd.type === 'donate' && qs.state === 'active') { qs.prog = Math.min(qd.count, qs.prog + pts); if (qs.prog >= qd.count) qs.state = 'ready'; p.dirtyQuests = true; }
  }
  syncCollect(g, p);
  g.log(p, `시대 포인트 +${pts}`);
  if (g.era > before) {
    g.syncEraContent();
    const msg = `★ 세상이 ${g.c.eras[g.era].name} 시대로 진화했습니다! 새 제작법과 지역이 열립니다.`;
    for (const pl of g.players.values()) { pl.send({ t: 'chat', ch: 'sys', from: '시스템', msg }); }
    g.db.setWorld('era', { points: g.eraPoints, contrib: g.contrib });
  }
  const info = g.eraInfo();
  for (const pl of g.players.values()) pl.send({ t: 'era', era: info });
}

function buy(g: Game, p: Player, item: string, qty: number) {
  const tr = [...p.zone!.ents.values()].find((e) => e instanceof Npc && e.def.shop && near(p, e, 4)) as Npc | undefined;
  const row = tr?.def.shop?.find((s) => s.item === item); if (!row) return;
  const cost = row.price * qty; if (p.c.shells < cost) return g.log(p, '조개가 부족합니다.');
  if (g.give(p, item, qty) < qty) return g.log(p, '가방이 가득 찼습니다.');
  p.c.shells -= cost; g.log(p, `${g.item(item)?.name} x${qty} 구매`);
}
function sell(g: Game, p: Player, slot: number, qty: number) {
  const tr = [...p.zone!.ents.values()].find((e) => e instanceof Npc && e.def.shop && near(p, e, 4));
  if (!tr) return;
  const s = p.c.inv[slot]; if (!s) return; const it = g.item(s.id); if (!it) return;
  const q = Math.min(qty, s.q); g.take(p, s.id, q); p.c.shells += it.sell * q; g.log(p, `${it.name} x${q} 판매 (+${it.sell * q})`); syncCollect(g, p);
}

function chat(g: Game, p: Player, m: Extract<C2S, { t: 'chat' }>) {
  if (typeof m.msg !== 'string') return;
  const msg = m.msg.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120); if (!msg) return;
  if (g.now < p.chatAt) return g.log(p, '채팅이 너무 빠릅니다.');
  p.chatAt = g.now + 0.8;
  const out = { t: 'chat', ch: m.ch, from: p.c.name, msg };
  if (m.ch === 'global') { for (const o of g.players.values()) o.send(out); }
  else if (m.ch === 'say') { for (const o of p.zone!.players) if (Math.hypot(o.x - p.x, o.y - p.y) <= 22) o.send(out); }
  else if (m.ch === 'whisper' && isStr(m.to, 16)) {
    const o = g.byName.get(m.to.toLowerCase()); if (!o) return g.log(p, '접속 중이 아닙니다.');
    o.send(out); p.send({ ...out, ch: 'whisper', from: `→ ${o.c.name}` });
  }
}
