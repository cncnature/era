import WebSocket from 'ws';
import type { C2S, S2C, Me, WireEnt, ItemStack } from '../shared/protocol';

/** 사람 클라이언트와 같은 프로토콜만 쓰는 봇 SDK (특권 API 없음). */
export class BotClient {
  ws!: WebSocket; me: Me | null = null; id = 0; ents = new Map<number, WireEnt>();
  inv: (ItemStack | null)[] = []; seq = 0; zone = ''; logs: string[] = []; err: string | null = null; snaps = 0;
  quests: { id: string; state: string; prog: number }[] = [];
  chat: { from: string; msg: string }[] = [];
  constructor(public url: string, public name: string, public pass = 'botpass1') {}
  connect(create = true): Promise<void> {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(this.url);
      this.ws.on('open', () => this.send({ t: 'login', name: this.name, pass: this.pass, create }));
      this.ws.on('message', (raw) => { const m = JSON.parse(raw.toString()) as S2C; this.onMsg(m); if (m.t === 'welcome') res(); if (m.t === 'err' && !this.me) rej(new Error(m.msg)); });
      this.ws.on('error', rej);
      this.ws.on('close', () => { if (!this.me) rej(new Error('closed')); });
    });
  }
  private onMsg(m: S2C) {
    switch (m.t) {
      case 'welcome': this.id = m.id; this.me = m.me; this.zone = m.zone.id; break;
      case 'zone': this.zone = m.zone.id; this.me = m.me; this.ents.clear(); break;
      case 'snap': this.snaps++; this.me = m.me; for (const e of m.add) this.ents.set(e.id, e); for (const id of m.rm) this.ents.delete(id); break;
      case 'inv': this.inv = m.items; break;
      case 'quests': this.quests = m.list; break;
      case 'log': this.logs.push(m.msg); if (this.logs.length > 50) this.logs.shift(); break;
      case 'chat': this.chat.push({ from: m.from, msg: m.msg }); break;
      case 'err': this.err = m.msg; break;
    }
  }
  send(m: C2S) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  move(mx: number, my: number) { this.send({ t: 'in', seq: ++this.seq, mx, my }); }
  close() { this.ws.close(); }
  nearest(kind: WireEnt['k'], pred: (e: WireEnt) => boolean = () => true) {
    if (!this.me) return null; let best: WireEnt | null = null, bd = 1e9;
    for (const e of this.ents.values()) if (e.k === kind && pred(e)) { const d = Math.hypot(e.x - this.me.x, e.y - this.me.y); if (d < bd) { bd = d; best = e; } }
    return best ? { e: best, d: bd } : null;
  }
}

/** 사냥꾼 봇: 가까운 몬스터를 쫓아 싸우고, 전리품을 줍고, 체력이 낮으면 먹는다. */
export function hunterTick(b: BotClient) {
  if (!b.me) return;
  if (b.me.hp <= 0) { b.send({ t: 'respawn' }); return; }
  if (b.me.hp < b.me.mh * 0.4) { const i = b.inv.findIndex((s) => s && (s.id === 'berry' || s.id === 'cooked_meat')); if (i >= 0) b.send({ t: 'use', slot: i }); }
  if (b.zone === 'hearth') { b.move(1, 0); return; }           // 마을 동쪽 포털로
  const loot = b.nearest('i');
  if (loot && loot.d < 8) { if (loot.d < 2) b.send({ t: 'interact', id: loot.e.id }); else go(b, loot.e); return; }
  const m = b.nearest('m');
  if (!m) { b.move(Math.random() < 0.5 ? 1 : -1, Math.random() < 0.5 ? 1 : -1); return; }
  b.send({ t: 'target', id: m.e.id });
  if (m.d > 1.3) go(b, m.e); else b.move(0, 0);
}
function go(b: BotClient, e: { x: number; y: number }) {
  const dx = e.x - b.me!.x, dy = e.y - b.me!.y;
  b.move(Math.abs(dx) > 0.3 ? Math.sign(dx) : 0, Math.abs(dy) > 0.3 ? Math.sign(dy) : 0);
}
