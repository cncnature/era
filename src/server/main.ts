import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { loadContent } from './content';
import { Db } from './db';
import { Game, MAX_PLAYERS } from './game';
import { startNet } from './net';
import { TICK_MS } from '../shared/constants';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';   // 같은 공유기(LAN)의 가족 기기에서 접속하려면 0.0.0.0
const db = new Db(process.env.DB ?? join(root, 'data', 'era.db'));
const game = new Game(loadContent(), db);
const net = startNet(game, { port, host, root, allowCreate: process.env.ALLOW_CREATE !== '0', loginPerMin: Number(process.env.LOGIN_PER_MIN ?? 12) });

let next = performance.now() + TICK_MS, worst = 0;
function loop() {
  const t0 = performance.now();
  let n = 0;
  while (performance.now() >= next && n++ < 5) { game.step(); next += TICK_MS; }
  if (n > 5) next = performance.now() + TICK_MS;   // 너무 밀리면 따라잡기 포기
  worst = Math.max(worst, performance.now() - t0);
  setTimeout(loop, Math.max(1, next - performance.now()));
}
loop();
setInterval(() => { if (process.env.STATS) console.log(`players=${game.players.size} tick=${game.tick} worst=${worst.toFixed(1)}ms era=${game.era}`); worst = 0; }, 10000);

const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
console.log(`Era Online 시작 — 최대 동시접속 ${MAX_PLAYERS}명`);
console.log(`  내 PC:   http://localhost:${port}`);
for (const ip of ips) console.log(`  같은 공유기: http://${ip}:${port}`);

const stop = () => { console.log('저장 후 종료…'); game.saveAll(); net.close(); db.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
