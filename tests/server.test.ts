import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { loadContent } from '../src/server/content';
import { Db } from '../src/server/db';
import { Game } from '../src/server/game';
import { startNet } from '../src/server/net';
import { TICK_MS } from '../src/shared/constants';
import { Monster, Drop } from '../src/server/entities';

let g: Game, net: { close: () => void }, timer: NodeJS.Timeout; const PORT = 18555;
beforeAll(() => { g = new Game(loadContent(), new Db(':memory:')); net = startNet(g, { port: PORT, host: '127.0.0.1', root: process.cwd(), loginPerMin: 999, maxPlayers: 5 }); timer = setInterval(() => g.step(), TICK_MS); });
afterAll(() => { clearInterval(timer); net.close(); });

function client(name: string, cls = 'human_fighter') {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`); const msgs: any[] = []; let me: any = null; const ents = new Map<number, any>();
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); msgs.push(m); if (m.t === 'snap') { me = m.me; for (const e of m.add) ents.set(e.id, e); for (const id of m.rm) ents.delete(id); } if (m.t === 'welcome') me = m.me; });
  const send = (m: any) => ws.send(JSON.stringify(m));
  const until = async (f: () => any, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout'); };
  return { ws, msgs, send, until, get me() { return me; }, ents };
}

describe('서버 통합', () => {
  it('로그인·이동·전투·드롭·줍기·레벨업', async () => {
    const c = client('Hunter'); await c.until(() => c.ws.readyState === 1);
    c.send({ t: 'login', name: 'Hunter', pass: 'pass1', create: true, cls: 'human_fighter' });
    await c.until(() => c.me);
    expect(c.me.clsName).toBe('휴먼 파이터');
    const p = [...g.players.values()][0];
    // 사냥터로 이동해 늑대 옆에 선다
    const z = g.zones.get('plains')!; const wolf = z.monsters.find((m) => m.def.id === 'wolf')!;
    g.teleport(p, 'plains', wolf.x + 2, wolf.y);
    await c.until(() => c.ents.has(wolf.id));
    // 클릭 이동
    const x0 = p.x; c.send({ t: 'move', x: p.x - 3, y: p.y }); await new Promise((r) => setTimeout(r, 900)); expect(Math.abs(p.x - x0)).toBeGreaterThan(1);
    // 공격 → 처치
    c.send({ t: 'attack', id: wolf.id });
    await c.until(() => wolf.state === 'dead', 25000);
    expect(p.c.exp + (p.c.lv - 1) * 1000).toBeGreaterThan(0);
    // 드롭 줍기
    const drops = [...z.ents.values()].filter((e) => e instanceof Drop);
    expect(drops.length).toBeGreaterThan(0);
    const before = p.c.adena; const near = drops.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0]; c.send({ t: 'pickup', id: near.id }); await c.until(() => p.c.adena > before || p.c.inv.some((s) => s && s.id !== 'hp_potion' && s.id !== 'escape_scroll'), 12000);
    // 스킬
    const w2 = z.monsters.find((m) => m.def.id === 'wolf' && m.state !== 'dead')!; g.teleport(p, 'plains', w2.x + 1.5, w2.y);
    c.send({ t: 'target', id: w2.id }); await new Promise((r) => setTimeout(r, 200));
    const mp0 = p.mp; c.send({ t: 'skill', id: 'power_strike' }); await c.until(() => p.mp < mp0, 4000);
    c.ws.close();
  }, 40000);

  it('마을에서는 공격 불가, 5명 제한, 상점', async () => {
    const cs: ReturnType<typeof client>[] = []; for (let i = 0; i < 6; i++) { const c = client('P' + i); await c.until(() => c.ws.readyState === 1); c.send({ t: 'login', name: 'P' + i, pass: 'pass1', create: true, cls: i % 2 ? 'human_mystic' : 'human_fighter' }); cs.push(c); }
    await new Promise((r) => setTimeout(r, 600));
    expect(cs[5].msgs.some((m) => m.t === 'err' && /가득/.test(m.msg))).toBe(true);
    const p = g.byName.get('p0')!; const town = g.zones.get('town')!;
    const merchant = [...town.ents.values()].find((e: any) => e.def?.id === 'merchant')!;
    g.teleport(p, 'town', merchant.x + 1, merchant.y);
    cs[0].send({ t: 'talk', id: merchant.id }); await cs[0].until(() => cs[0].msgs.find((m) => m.t === 'dialog'));
    const ad = p.c.adena; cs[0].send({ t: 'buy', npc: merchant.id, item: 'hp_potion', n: 2 }); await cs[0].until(() => p.c.adena === ad - 80);
    for (const c of cs) c.ws.close();
    await new Promise((r) => setTimeout(r, 300));
  }, 20000);

  it('시작 장비·1000만 아데나, 보부상 S급 구매·장착, 자동 사냥', async () => {
    const c = client('Auto'); await c.until(() => c.ws.readyState === 1);
    c.send({ t: 'login', name: 'Auto', pass: 'pass1', create: true, cls: 'human_fighter' }); await c.until(() => c.me);
    const p = g.byName.get('auto')!;
    expect(p.c.adena).toBe(10_000_000); expect(p.c.equip!.weapon).toBe('n_sword');
    const town = g.zones.get('town')!; const ped = [...town.ents.values()].find((e: any) => e.def?.id === 'peddler')!;
    g.teleport(p, 'town', ped.x + 1, ped.y); await new Promise((r) => setTimeout(r, 200));
    const atk0 = g.stats(p).pAtk;
    c.send({ t: 'buy', npc: ped.id, item: 's_sword', n: 1 }); await c.until(() => p.c.inv.some((s) => s?.id === 's_sword'));
    c.send({ t: 'equip', slot: p.c.inv.findIndex((s) => s?.id === 's_sword') }); await c.until(() => p.c.equip!.weapon === 's_sword');
    expect(g.stats(p).pAtk).toBe(atk0 - 8 + 160); expect(p.c.inv.some((s) => s?.id === 'n_sword')).toBe(true);
    c.send({ t: 'auto', on: true }); await new Promise((r) => setTimeout(r, 200)); expect(p.auto).toBeNull();   // 마을에선 안 됨
    const z = g.zones.get('plains')!; const wolf = z.monsters.find((m) => m.def.id === 'wolf' && m.state !== 'dead')!;
    g.teleport(p, 'plains', wolf.x + 3, wolf.y); await new Promise((r) => setTimeout(r, 200));
    const lv0 = p.c.lv, exp0 = p.c.exp;
    c.send({ t: 'auto', on: true }); await c.until(() => p.auto && c.me?.auto);
    await c.until(() => p.c.lv > lv0 || p.c.exp > exp0, 20000);   // 아무것도 누르지 않아도 사냥해서 경험치를 얻는다
    c.send({ t: 'stop' }); await c.until(() => !p.auto);
    c.ws.close();
  }, 40000);

  it('강화·펫·PvP·파티·혈맹·거래', async () => {
    const mk = async (n: string) => { const c = client(n); await c.until(() => c.ws.readyState === 1); c.send({ t: 'login', name: n, pass: 'pass1', create: true }); await c.until(() => c.me); return c; };
    const ca = await mk('Aa'), cb = await mk('Bb'); const a = g.byName.get('aa')!, b = g.byName.get('bb')!;
    const askYes = async (c: ReturnType<typeof client>) => { const q = await c.until(() => [...c.msgs].reverse().find((m) => m.t === 'ask' && !m.done)); q.done = true; c.send({ t: 'answer', id: q.id, yes: true }); };
    // 강화: +3 까지는 반드시 성공
    g.give(a, 'enchant_weapon', 3); const atk0 = g.stats(a).pAtk;
    for (let i = 0; i < 3; i++) { const sl = a.c.inv.findIndex((x) => x?.id === 'enchant_weapon'); ca.send({ t: 'enchant', scroll: sl, eq: 'weapon' }); await ca.until(() => a.c.enc!.weapon === i + 1); }
    expect(g.stats(a).pAtk).toBeGreaterThan(atk0);
    // 펫 부르기·돌려보내기
    g.give(a, 'pet_wolf', 1); const ps = a.c.inv.findIndex((x) => x?.id === 'pet_wolf');
    ca.send({ t: 'use', slot: ps }); await ca.until(() => a.pet); expect(a.pet!.zone).toBe(a.zone);
    // 파티
    ca.send({ t: 'party', op: 'invite', id: b.id }); await askYes(cb); await ca.until(() => a.party && a.party === b.party);
    // PvP: 파티원끼리는 안 됨, 둘 다 켜야 함
    g.teleport(a, 'plains', 40, 40); g.teleport(b, 'plains', 41, 40); a.pvp = true; b.pvp = true;
    expect(g.canPvp(a, b)).toMatch(/파티/); cb.send({ t: 'party', op: 'leave' }); await ca.until(() => !a.party);
    expect(g.canPvp(a, b)).toBeNull(); const hp0 = b.hp + b.cp; ca.send({ t: 'attack', id: b.id }); await ca.until(() => b.hp + b.cp < hp0, 6000);
    ca.send({ t: 'stop' }); a.pvp = false; expect(g.canPvp(b, a)).toMatch(/켜지/);
    // 혈맹
    ca.send({ t: 'clan', op: 'create', name: '하늘바람' }); await ca.until(() => a.c.clan === '하늘바람');
    ca.send({ t: 'clan', op: 'invite', id: b.id }); await askYes(cb); await cb.until(() => b.c.clan === '하늘바람');
    // 거래: a 의 +3 무기는 장착 중이라 벗고 올린다, b 는 아데나
    ca.send({ t: 'unequip', slot: 'weapon' }); await ca.until(() => a.c.inv.some((x) => x?.id === 'n_sword' && x.e === 3));
    ca.send({ t: 'trade', op: 'req', id: b.id }); await askYes(cb); await ca.until(() => a.trade);
    ca.send({ t: 'trade', op: 'add', slot: a.c.inv.findIndex((x) => x?.id === 'n_sword' && x.e === 3) });
    cb.send({ t: 'trade', op: 'adena', n: 5000 }); await new Promise((r) => setTimeout(r, 150));
    const adA = a.c.adena; ca.send({ t: 'trade', op: 'ok' }); cb.send({ t: 'trade', op: 'ok' });
    await cb.until(() => b.c.inv.some((x) => x?.id === 'n_sword' && x.e === 3));
    expect(a.c.adena).toBe(adA + 5000); expect(a.trade).toBeNull();
    ca.ws.close(); cb.ws.close(); await new Promise((r) => setTimeout(r, 200));
  }, 40000);

  it('몬스터가 플레이어를 공격하고 죽으면 마을로 부활', async () => {
    const c = client('Victim'); await c.until(() => c.ws.readyState === 1);
    c.send({ t: 'login', name: 'Victim', pass: 'pass1', create: true }); await c.until(() => c.me);
    const p = g.byName.get('victim')!; const z = g.zones.get('ruins')!; const boss = z.monsters.find((m) => m.def.id === 'dragon')!;
    g.teleport(p, 'ruins', boss.x + 2, boss.y);
    await c.until(() => c.msgs.some((m) => m.t === 'dead'), 30000);
    c.send({ t: 'respawn' }); await c.until(() => p.zone?.def.id === 'town');
    expect(p.hp).toBeGreaterThan(0); c.ws.close();
  }, 40000);
});
