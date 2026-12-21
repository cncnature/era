import { describe, it, expect, afterAll } from 'vitest';
import { loadContent } from '../src/server/content';
import { Db } from '../src/server/db';
import { Game } from '../src/server/game';
import { startNet } from '../src/server/net';
import { BotClient } from '../src/bot/client';
import { TICK_MS } from '../src/shared/constants';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = new URL('..', import.meta.url).pathname;
const db = new Db(':memory:'), game = new Game(loadContent(), db, 42);
const port = 18000 + Math.floor(Math.random() * 1000);
const net = startNet(game, { port, host: '127.0.0.1', root, maxPlayers: 5, loginPerMin: 1000 });
const timer = setInterval(() => game.step(), TICK_MS);
afterAll(() => { clearInterval(timer); net.close(); });
const url = `ws://127.0.0.1:${port}`;

describe('서버 통합', () => {
  it('가입·로그인·잘못된 비밀번호·중복 이름', async () => {
    const a = new BotClient(url, 'Alice'); await a.connect(true);
    await sleep(300); expect(a.me!.zone).toBe('hearth'); expect(a.inv[0]?.id).toBe('stone_club'); a.close(); await sleep(100);
    await expect(new BotClient(url, 'Alice', 'wrongpass1').connect(false)).rejects.toThrow('비밀번호');
    await expect(new BotClient(url, 'Alice').connect(true)).rejects.toThrow('이미 있는');
    const a2 = new BotClient(url, 'Alice'); await a2.connect(false); a2.close();
  });
  it('이동은 서버가 결정하고 벽·속도 제한을 지킨다', async () => {
    const b = new BotClient(url, 'Mover'); await b.connect(true); await sleep(200);
    const x0 = b.me!.x; b.move(1, 0); await sleep(1000); b.move(0, 0); await sleep(200);
    const dx = b.me!.x - x0; expect(dx).toBeGreaterThan(2.5); expect(dx).toBeLessThan(5.2);   // 4.2타일/초, 약 1초
    // 위조된 큰 입력값도 -1..1 로 잘린다
    const x1 = b.me!.x; b.send({ t: 'in', seq: ++b.seq, mx: 999, my: 0 } as any); await sleep(500); b.move(0, 0);
    expect(b.me!.x - x1).toBeLessThan(2.6); b.close();
  });
  it('5명 초과 접속은 거절된다', async () => {
    const bots: BotClient[] = [];
    for (let i = 0; i < 5; i++) { const b = new BotClient(url, `Cap${i}`); try { await b.connect(true); bots.push(b); } catch { /* 앞 시험의 접속자가 남은 경우 */ } }
    await expect(new BotClient(url, 'Over6').connect(true)).rejects.toThrow('가득');
    bots.forEach((b) => b.close()); await sleep(200);
  });
  it('채집→제작→퀘스트→시대 기부 전체 흐름', async () => {
    const b = new BotClient(url, 'Flow'); await b.connect(true); await sleep(300);
    const p = [...game.players.values()].find((q) => q.c.name === 'Flow')!;
    // 서버 상태를 직접 세팅해 흐름만 검증(좌표는 석상 근처)
    const mon = [...game.zones.get('hearth')!.ents.values()].find((e: any) => e.def?.monument)!;
    game.zones.get('hearth')!.moveTo(p, mon.x - 1, mon.y);
    game.give(p, 'flint', 40); await sleep(100);
    const slot = p.c.inv.findIndex((s) => s?.id === 'flint');
    b.send({ t: 'donate', slot, qty: 40 }); await sleep(300);
    expect(game.eraPoints).toBe(80);
    expect(game.era).toBe(0);
    game.give(p, 'hide', 99); game.give(p, 'bone', 99); await sleep(50);
    for (let i = 0; i < 3; i++) { b.send({ t: 'donate', slot: p.c.inv.findIndex((s) => s?.id === 'hide'), qty: 99 }); await sleep(60); }
    b.send({ t: 'donate', slot: p.c.inv.findIndex((s) => s?.id === 'bone'), qty: 99 }); await sleep(300);
    expect(game.era).toBeGreaterThanOrEqual(1);
    expect(b.chat.some((c) => c.msg.includes('진화'))).toBe(true);
    const before = game.zones.get('wilds')!.monsters.length; b.close(); expect(before).toBeGreaterThan(0);
  });
  it('몬스터를 잡으면 경험치·전리품·퀘스트 진행', async () => {
    const b = new BotClient(url, 'Slayer'); await b.connect(true); await sleep(200);
    const p = [...game.players.values()].find((q) => q.c.name === 'Slayer')!;
    const wilds = game.zones.get('wilds')!; game.teleport(p, 'wilds', 6.5, 40.5); await sleep(100);
    p.c.quests['first_hunt'] = { state: 'active', prog: 0 };
    const hare = wilds.monsters.find((m) => m.def.id === 'hare')!;
    wilds.moveTo(p, hare.x + 0.8, hare.y); p.lv = 20; p.c.lv = 20; game.recalc(p); p.hp = p.mh;
    b.send({ t: 'target', id: hare.id }); await sleep(2500);
    expect(hare.state).toBe('dead');
    expect(p.c.xp).toBeGreaterThan(0); expect(p.c.quests['first_hunt'].prog).toBe(1); b.close();
  });
});
