import { BotClient, hunterTick } from './client';
/** 사용법: MAX_PLAYERS=50 npm start (서버)  →  npm run bots -- 40 30   (봇 수, 초) */
const n = Number(process.argv[2] ?? 20), secs = Number(process.argv[3] ?? 30), url = process.env.URL ?? 'ws://localhost:8080';
const bots: BotClient[] = [];
for (let i = 0; i < n; i++) { const b = new BotClient(url, `Bot${i}_${Date.now() % 10000}`); try { await b.connect(true); bots.push(b); } catch (e) { console.log(`봇 ${i} 접속 실패: ${(e as Error).message}`); } }
console.log(`접속 ${bots.length}/${n}`);
const t = setInterval(() => bots.forEach((b) => hunterTick(b)), 200);
await new Promise((r) => setTimeout(r, secs * 1000)); clearInterval(t);
const lv = bots.map((b) => b.me?.lv ?? 0), snaps = bots.map((b) => b.snaps);
console.log(`스냅샷 평균 ${(snaps.reduce((a, c) => a + c, 0) / bots.length / secs).toFixed(1)}/초 · 평균 레벨 ${(lv.reduce((a, c) => a + c, 0) / bots.length).toFixed(2)} · 오류 ${bots.filter((b) => b.err).length}`);
bots.forEach((b) => b.close()); process.exit(0);
