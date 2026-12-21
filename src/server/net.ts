import * as social from './social';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { Game, MAX_PLAYERS } from './game';
import { handle } from './actions';
import type { C2S } from '../shared/protocol';
import type { Player } from './entities';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.css': 'text/css', '.md': 'text/plain; charset=utf-8' };
const NAME_RE = /^[A-Za-z0-9가-힣_]{2,12}$/;

class Bucket {            // 토큰 버킷: 초당 rate, 순간 burst
  private t: number; private last = Date.now();
  constructor(private rate: number, private burst: number) { this.t = burst; }
  take() { const n = Date.now(); this.t = Math.min(this.burst, this.t + ((n - this.last) / 1000) * this.rate); this.last = n; if (this.t < 1) return false; this.t -= 1; return true; }
}

export interface NetOpts { port: number; host: string; root: string; maxPlayers?: number; allowCreate?: boolean; loginPerMin?: number }

export function startNet(g: Game, o: NetOpts): { server: Server; close: () => void } {
  const roots = [join(o.root, 'dist', 'client'), join(o.root, 'assets'), join(o.root, 'content')];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x'); let path = decodeURIComponent(url.pathname);
      if (path === '/') path = '/index.html';
      let base: string, rel: string;
      if (path.startsWith('/assets/')) { base = roots[1]; rel = path.slice(8); }
      else if (path.startsWith('/content/')) { base = roots[2]; rel = path.slice(9); }
      else { base = roots[0]; rel = path.slice(1); }
      const full = normalize(join(base, rel));
      if (full !== base && !full.startsWith(base + sep)) { res.writeHead(403).end(); return; }
      const buf = await readFile(full);
      res.writeHead(200, { 'Content-Type': MIME[extname(full)] ?? 'application/octet-stream', 'Cache-Control': extname(full) === '.glb' ? 'max-age=3600' : 'no-cache' }).end(buf);
    } catch {
      // 선택적 AI 에셋(assets/ai)은 없으면 조용히 무시(204) — 클라이언트가 대체 에셋을 쓴다
      if ((req.url ?? '').startsWith('/assets/ai/') || req.url === '/favicon.ico') res.writeHead(204).end(); else res.writeHead(404).end('not found');
    }
  });
  const wss = new WebSocketServer({ server, maxPayload: 4096 });
  const ipTries = new Map<string, number[]>();
  const max = o.maxPlayers ?? MAX_PLAYERS;

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const ip = req.socket.remoteAddress ?? '?';
    const bucket = new Bucket(60, 120);
    let player: Player | null = null, alive = true, logged = false;
    const err = (msg: string) => { ws.send(JSON.stringify({ t: 'err', msg })); };
    const killTimer = setTimeout(() => { if (!logged) ws.close(); }, 10000);
    ws.on('pong', () => { alive = true; });

    ws.on('message', (raw) => {
      if (!bucket.take()) { ws.close(1008, 'rate'); return; }
      let m: any; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      if (!logged) {
        if (m.t !== 'login') return;
        const now = Date.now(); const arr = (ipTries.get(ip) ?? []).filter((x) => now - x < 60000);
        if (arr.length >= (o.loginPerMin ?? 12)) return err('로그인 시도가 너무 많습니다. 잠시 후 다시 하세요.');
        arr.push(now); ipTries.set(ip, arr);
        const name = String(m.name ?? ''), pass = String(m.pass ?? '');
        if (!NAME_RE.test(name)) return err('이름은 2~12자의 한글·영문·숫자·_ 만 가능합니다.');
        if (pass.length < 4 || pass.length > 64) return err('비밀번호는 4자 이상이어야 합니다.');
        let data: any;
        if (m.create) {
          if (o.allowCreate === false) return err('새 계정 생성이 꺼져 있습니다.');
          data = g.newChar(name, String(m.cls ?? ''));
          if (!g.db.createAccount(name, pass, data)) return err('이미 있는 이름입니다.');
        } else {
          data = g.db.login(name, pass);
          if (data === undefined) return err('없는 계정입니다. "새 캐릭터"로 만드세요.');
          if (data === null) return err('비밀번호가 틀렸습니다.');
        }
        const dup = g.byName.get(name.toLowerCase());
        if (!dup && g.players.size >= max) return err(`서버가 가득 찼습니다. (최대 ${max}명)`);
        if (dup) { dup.send({ t: 'err', msg: '다른 곳에서 접속했습니다.' }); dup.ws?.close(); g.removePlayer(dup); }
        logged = true; clearTimeout(killTimer);
        player = g.addPlayer(data); player.ws = ws;
        const z = player.zone!;
        player.send({ t: 'welcome', id: player.id, me: g.me(player), zone: { id: z.def.id, name: z.def.name }, tick: g.tick }); g.sendInv(player); social.onJoin(g, player);
        for (const o2 of g.players.values()) if (o2 !== player) o2.send({ t: 'chat', ch: 'sys', from: '시스템', msg: `${name} 님이 접속했습니다.` });
        return;
      }
      handle(g, player!, m as C2S);
    });
    ws.on('close', () => {
      clearTimeout(killTimer);
      if (player && g.players.get(player.id) === player) {
        const n = player.c.name; g.removePlayer(player);
        for (const o2 of g.players.values()) o2.send({ t: 'chat', ch: 'sys', from: '시스템', msg: `${n} 님이 나갔습니다.` });
      }
    });
    ws.on('error', () => {});
    const hb = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 20000);
    ws.on('close', () => clearInterval(hb));
  });
  server.listen(o.port, o.host);
  return { server, close: () => { wss.clients.forEach((c) => c.terminate()); wss.close(); server.close(); } };
}
