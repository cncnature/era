import { generateMap, moveWithCollision, type GameMap, type ZoneDef } from '../shared/mapgen';
import { T, PLAYER_SPEED, PLAYER_RADIUS, TICK_MS, INV_SLOTS } from '../shared/constants';
import { hash2 } from '../shared/rng';
import type { S2C, C2S, Me, WireEnt, ItemStack, EraInfo, Ev } from '../shared/protocol';
import type { ItemDef, MonsterDef, NpcDef, NodeDef, QuestDef, RecipeDef, SkillDef, EraDef } from '../shared/content';

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const TS = 40; // 화면 타일 크기(px)

// ---------- 에셋: AI 생성물(assets/ai) → Reldens(MIT) → 이모지 순 ----------
const imgCache = new Map<string, HTMLImageElement | null>();
function img(path: string): HTMLImageElement | null {
  if (imgCache.has(path)) { const i = imgCache.get(path)!; return i && i.complete && i.naturalWidth ? i : null; }
  imgCache.set(path, null);
  const i = new Image(); i.onload = () => imgCache.set(path, i); i.onerror = () => imgCache.set(path, null); i.src = path;
  return null;
}
const R = '/assets/third_party/reldens';
const ITEM_PNG: Record<string, string> = { stone_pick: 'axe', wood: 'branch', copper_ore: 'ore', iron_ore: 'ore', tin_ore: 'ore', flint_spear: 'spear', hide_armor: 'wooden_shield', poultice: 'heal_potion_20' };
function itemImg(id: string) { return img(`/assets/ai/images/${id}.png`) ?? (ITEM_PNG[id] ? img(`${R}/items/${ITEM_PNG[id]}.png`) : null); }

// ---------- 상태 ----------
interface CEnt extends WireEnt { buf: { t: number; x: number; y: number }[]; rx: number; ry: number; face: number; moving: number }
let C: { items: Map<string, ItemDef>; monsters: Map<string, MonsterDef>; npcs: Map<string, NpcDef>; nodes: Map<string, NodeDef>; quests: Map<string, QuestDef>; recipes: RecipeDef[]; skills: SkillDef[]; eras: EraDef[]; zones: ZoneDef[] };
let ws: WebSocket | null = null;
let me: Me | null = null, myId = 0, map: GameMap | null = null, zoneName = '';
let px = 0, py = 0;                                // 예측 위치
let inv: (ItemStack | null)[] = [], eq = { weapon: null as string | null, armor: null as string | null, tool: null as string | null };
let quests: { id: string; state: string; prog: number }[] = [];
let era: EraInfo | null = null;
const ents = new Map<number, CEnt>();
const floaters: { x: number; y: number; t: number; s: string; c: string }[] = [];
let target = 0, seq = 0, mx = 0, my = 0, rtt = 50, myFace = 0, myMoving = 0;
const keys = new Set<string>();
const joy = { x: 0, y: 0 };
const cds = new Map<string, number>();
let dialogNpc: any = null;

const send = (m: C2S) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const iname = (id: string) => C.items.get(id)?.name ?? id;
const iicon = (id: string, size = 32) => { const i = itemImg(id); return i ? `<img src="${i.src}" width="${size}" height="${size}" style="image-rendering:pixelated">` : (C.items.get(id)?.icon ?? '?'); };

async function loadContent() {
  const j = async (f: string) => (await fetch(`/content/${f}.json`)).json();
  const [items, monsters, npcs, nodes, quests, recipes, skills, eras, zones] = await Promise.all(['items', 'monsters', 'npcs', 'nodes', 'quests', 'recipes', 'skills', 'eras', 'zones'].map(j));
  const mk = <T extends { id: string }>(a: T[]) => new Map(a.map((x) => [x.id, x]));
  C = { items: mk(items), monsters: mk(monsters), npcs: mk(npcs), nodes: mk(nodes.defs), quests: mk(quests), recipes, skills, eras, zones };
}

// ---------- 접속 ----------
function connect(create: boolean) {
  const name = ($('u') as HTMLInputElement).value.trim(), pass = ($('p') as HTMLInputElement).value;
  $('err').textContent = '';
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = () => send({ t: 'login', name, pass, create });
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data) as S2C);
  ws.onclose = () => { if (me) { me = null; $('login').classList.remove('hidden'); $('err').textContent = '연결이 끊어졌습니다.'; } };
}
function setZone(z: { id: string; name: string }) {
  const def = C.zones.find((q) => q.id === z.id)!; map = generateMap(def); zoneName = z.name; ents.clear(); target = 0;
}
function onMsg(m: S2C) {
  switch (m.t) {
    case 'err': $('err').textContent = m.msg; if (!me) ws?.close(); break;
    case 'welcome':
      myId = m.id; me = m.me; setZone(m.zone); px = me.x; py = me.y; era = m.era;
      for (const id of ['login']) $(id).classList.add('hidden');
      for (const id of ['hud', 'era', 'chat', 'help']) $(id).classList.remove('hidden');
      if (!touchDevice) $('hotbar').classList.remove('hidden');
      renderHotbar(); renderEra(); setInterval(() => send({ t: 'ping', c: performance.now() }), 2000); break;
    case 'zone': me = m.me; setZone(m.zone); px = me.x; py = me.y; break;
    case 'pong': rtt = rtt * 0.7 + (performance.now() - m.c) * 0.3; break;
    case 'snap': onSnap(m); break;
    case 'inv': inv = m.items; eq = m.eq; if (!$('inv').classList.contains('hidden')) renderInv(); if (!$('side').classList.contains('hidden')) renderSide(); break;
    case 'quests': quests = m.list; if (!$('side').classList.contains('hidden')) renderSide(); break;
    case 'chat': addChat(m.ch, `${m.ch === 'sys' ? '' : m.from + ': '}${m.msg}`); break;
    case 'log': addChat('log', m.msg); break;
    case 'era': era = m.era; renderEra(); break;
    case 'dialog': dialogNpc = m; renderDialog(); break;
  }
}
function onSnap(m: Extract<S2C, { t: 'snap' }>) {
  const now = performance.now();
  me = m.me;
  for (const e of m.add) {
    let c = ents.get(e.id);
    if (!c) { c = { ...e, buf: [], rx: e.x, ry: e.y, face: 0, moving: 0 }; ents.set(e.id, c); }
    else { const dx = e.x - c.x, dy = e.y - c.y; if (Math.hypot(dx, dy) > 0.01) { c.face = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : (dy < 0 ? 3 : 0); c.moving = now; } Object.assign(c, e); }
    c.buf.push({ t: now, x: e.x, y: e.y }); if (c.buf.length > 6) c.buf.shift();
  }
  for (const id of m.rm) ents.delete(id);
  for (const v of m.ev) {
    const colors: Record<string, string> = { dmg: v.id === myId ? '#ff6b6b' : '#ffe066', heal: '#6bff8a', lvl: '#6bd0ff', miss: '#aaa', fx: '#fff' };
    floaters.push({ x: v.x, y: v.y, t: now, s: v.k === 'lvl' ? `레벨 ${v.v}!` : v.k === 'heal' ? '+HP' : String(v.v ?? ''), c: colors[v.k] ?? '#fff' });
  }
  // 예측 보정: 서버 위치를 (왕복지연/2)만큼 앞당겨 비교해 부드럽게 맞춘다.
  const l = Math.hypot(mx, my) || 1, ahead = (rtt / 2 + 50) / 1000;
  const ax = m.me.x + (mx / l) * PLAYER_SPEED * ahead * (mx || my ? 1 : 0), ay = m.me.y + (my / l) * PLAYER_SPEED * ahead * (mx || my ? 1 : 0);
  const ex = ax - px, ey = ay - py, e = Math.hypot(ex, ey);
  if (e > 2.5 || (!mx && !my && e > 0.05)) { px = m.me.x; py = m.me.y; } else if (e > 0.02) { px += ex * 0.15; py += ey * 0.15; }
  updateHud();
}

// ---------- 입력 ----------
function readInput() {
  const kx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
  const ky = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
  const nx = kx || joy.x, ny = ky || joy.y;
  if (nx !== mx || ny !== my) { mx = nx; my = ny; send({ t: 'in', seq: ++seq, mx, my }); }
}
const typing = () => document.activeElement?.tagName === 'INPUT';
addEventListener('keydown', (e) => {
  if (!me) return;
  const k = e.key.toLowerCase();
  if (typing()) { if (k === 'enter') submitChat(); if (k === 'escape') (document.activeElement as HTMLElement).blur(); return; }
  if (k === 'enter') { $('ci').focus(); e.preventDefault(); return; }
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (k === ' ') attackNearest();
  if (k === 'e') interactNearest();
  if (k === 'i') togglePanel('inv'); if (k === 'c') togglePanel('side', 'craft'); if (k === 'q') togglePanel('side', 'quest');
  if (k === 'escape') { $('dialog').classList.add('hidden'); }
  const si = '123'.indexOf(k); if (si >= 0) useSkill(si);
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
function submitChat() {
  const i = $('ci') as HTMLInputElement; let s = i.value.trim(); i.value = ''; i.blur(); if (!s) return;
  if (s.startsWith('/g ')) send({ t: 'chat', ch: 'global', msg: s.slice(3) });
  else if (s.startsWith('/w ')) { const r = s.slice(3); const sp = r.indexOf(' '); if (sp > 0) send({ t: 'chat', ch: 'whisper', to: r.slice(0, sp), msg: r.slice(sp + 1) }); }
  else send({ t: 'chat', ch: 'say', msg: s });
}
const cv = $('g') as HTMLCanvasElement, ctx = cv.getContext('2d')!;
function toWorld(sx: number, sy: number) { return { x: px + (sx - cv.width / 2) / TS, y: py + (sy - cv.height / 2) / TS }; }
cv.addEventListener('mousedown', (e) => {
  if (!me) return; const w = toWorld(e.offsetX * (cv.width / cv.clientWidth), e.offsetY * (cv.height / cv.clientHeight));
  let best: CEnt | null = null, bd = 1.1;
  for (const c of ents.values()) { const d = Math.hypot(c.rx - w.x, c.ry - w.y); if (d < bd && c.k !== 'p') { bd = d; best = c; } }
  if (!best) { target = 0; send({ t: 'target', id: null }); return; }
  if (best.k === 'm') { target = best.id; send({ t: 'target', id: best.id }); }
  else { const d = Math.hypot(best.x - px, best.y - py); if (d <= 2.8) send({ t: 'interact', id: best.id }); else addChat('log', '더 가까이 가세요.'); }
});
function nearest(pred: (c: CEnt) => boolean, maxD: number) {
  let best: CEnt | null = null, bd = maxD;
  for (const c of ents.values()) if (pred(c)) { const d = Math.hypot(c.x - px, c.y - py); if (d < bd) { bd = d; best = c; } }
  return best;
}
function attackNearest() { const t = nearest((c) => c.k === 'm', 8); if (t) { target = t.id; send({ t: 'target', id: t.id }); } }
function interactNearest() {
  const t = nearest((c) => c.k === 'i', 2.8) ?? nearest((c) => c.k === 'n', 2.8) ?? nearest((c) => c.k === 'r' && !((c.f ?? 0) & 4), 2.8);
  if (t) send({ t: 'interact', id: t.id }); else addChat('log', '근처에 상호작용할 대상이 없습니다.');
}
function useSkill(i: number) {
  const sk = C.skills[i]; if (!sk || !me || me.lv < sk.lv) return;
  if (performance.now() < (cds.get(sk.id) ?? 0)) return;
  cds.set(sk.id, performance.now() + sk.cd * 1000); send({ t: 'skill', id: sk.id, target: target || undefined });
}

// ---------- UI ----------
function addChat(ch: string, s: string) {
  const d = document.createElement('div'); d.className = 'c-' + ch; d.textContent = s; const l = $('clog'); l.appendChild(d);
  while (l.children.length > 80) l.firstChild!.remove(); l.scrollTop = l.scrollHeight;
}
function updateHud() {
  if (!me) return; const p = (a: number, b: number) => Math.max(0, Math.min(100, (a / b) * 100));
  $('hud').innerHTML = `<b>${esc(zoneName)}</b> · Lv.${me.lv} · 🐚 ${me.shells}
    <div class="bar"><i style="width:${p(me.hp, me.mh)}%;background:#c33"></i><span>HP ${Math.ceil(me.hp)}/${me.mh}</span></div>
    <div class="bar"><i style="width:${p(me.xp, me.xn)}%;background:#3a8"></i><span>XP ${me.xp}/${me.xn}</span></div>
    ${me.hp <= 0 ? '<button onclick="window.__respawn()">마을에서 부활</button>' : ''}`;
}
(window as any).__respawn = () => send({ t: 'respawn' });
function renderEra() {
  if (!era) return; const pct = era.next ? Math.min(100, ((era.points - C.eras[era.id].goal) / (era.next - C.eras[era.id].goal)) * 100) : 100;
  $('era').innerHTML = `<b>🌍 ${esc(era.name)} 시대</b> ${era.next ? `· 다음까지 ${era.points}/${era.next}` : '· 최고 시대'}
    <div class="bar"><i style="width:${pct}%;background:#d9a441"></i></div>
    <div style="font-size:11px;color:#bbb">${era.top.map((t) => `${esc(t.name)} ${t.pts}`).join(' · ') || '석상에 재료를 바쳐 시대를 앞당기세요'}</div>`;
}
function renderHotbar() {
  $('hotbar').innerHTML = C.skills.map((s, i) => { const left = Math.max(0, ((cds.get(s.id) ?? 0) - performance.now()) / 1000); const locked = (me?.lv ?? 1) < s.lv;
    return `<div class="slot" title="${s.name} (Lv.${s.lv}, ${s.cd}초)"><span class="k">${i + 1}</span>${s.icon}${locked ? `<div class="cd">Lv${s.lv}</div>` : left > 0 ? `<div class="cd">${left.toFixed(0)}</div>` : ''}</div>`; }).join('');
}
setInterval(() => { if (me) renderHotbar(); }, 250);
function togglePanel(id: string, tab?: string) {
  const el = $(id);
  if (id === 'side') { if (!el.classList.contains('hidden') && sideTab === tab) { el.classList.add('hidden'); return; } sideTab = tab!; el.classList.remove('hidden'); $('inv').classList.add('hidden'); renderSide(); }
  else { if (!el.classList.contains('hidden')) { el.classList.add('hidden'); return; } el.classList.remove('hidden'); $('side').classList.add('hidden'); renderInv(); }
}
let sideTab = 'craft';
function renderInv() {
  const eqRow = (k: 'weapon' | 'armor' | 'tool', label: string) => `<div class="slot" title="${label}${eq[k] ? ': ' + iname(eq[k]!) : ''}" onclick="window.__unequip('${k}')">${eq[k] ? iicon(eq[k]!, 30) : `<small style="position:static;color:#777">${label}</small>`}</div>`;
  $('inv').innerHTML = `<b>가방</b> <span style="color:#aaa">· 클릭: 사용/장착 · 우클릭: 버리기</span>
    <div style="display:flex;gap:6px;margin:8px 0">${eqRow('weapon', '무기')}${eqRow('armor', '방어구')}${eqRow('tool', '도구')}
    <div style="font-size:12px;color:#ccc;margin-left:6px">공격 ${Math.round(2 + (me?.lv ?? 1) * 1.6 + (C.items.get(eq.weapon ?? '')?.atk ?? 0))} · 방어 ${Math.round((me?.lv ?? 1) * 0.8 + (C.items.get(eq.armor ?? '')?.def ?? 0))}</div></div>
    <div id="grid">${Array.from({ length: INV_SLOTS }, (_, i) => { const s = inv[i]; return `<div class="slot" data-i="${i}" onclick="window.__use(${i})" oncontextmenu="window.__drop(${i});return false" data-tip="${s ? esc(iname(s.id)) : ''}">${s ? iicon(s.id, 30) + (s.q > 1 ? `<small>${s.q}</small>` : '') : ''}</div>`; }).join('')}</div>`;
}
(window as any).__use = (i: number) => { const s = inv[i]; if (!s) return; if ($('dialog').classList.contains('hidden') || !dialogNpc?.monument) send({ t: 'use', slot: i }); else send({ t: 'donate', slot: i, qty: 99 }); };
(window as any).__drop = (i: number) => send({ t: 'drop', slot: i });
(window as any).__unequip = (k: string) => send({ t: 'unequip', slot: k as any });
function renderSide() {
  const el = $('side');
  if (sideTab === 'craft') {
    const e = era?.id ?? 0;
    el.innerHTML = `<b>제작</b> <span style="color:#aaa">(재료는 가방에서 사용)</span>` + C.recipes.map((r) => {
      const ok = r.era <= e && r.in.every((i) => inv.reduce((n, s) => n + (s?.id === i.item ? s.q : 0), 0) >= i.q);
      return `<div class="row"><span>${iicon(r.out, 22)} ${esc(iname(r.out))}<br><small style="color:#aaa">${r.in.map((i) => `${esc(iname(i.item))}×${i.q}`).join(', ')}${r.era > e ? ` · ${esc(C.eras[r.era].name)} 시대` : ''}</small></span><button ${ok ? '' : 'disabled'} onclick="window.__craft('${r.id}')">제작</button></div>`; }).join('');
  } else {
    el.innerHTML = `<b>퀘스트</b>` + (quests.filter((q) => q.state !== 'done').map((q) => { const d = C.quests.get(q.id)!; return `<div class="row"><span><b>${esc(d.title)}</b> ${q.state === 'ready' ? '✅ 완료 가능' : ''}<br><small style="color:#aaa">${esc(d.desc)} (${q.prog}/${d.count})</small></span></div>`; }).join('') || '<div style="color:#aaa;margin-top:6px">진행 중인 퀘스트가 없습니다. 장로 우가에게 말을 걸어보세요.</div>');
  }
}
(window as any).__craft = (id: string) => send({ t: 'craft', recipe: id });
function renderDialog() {
  const d = dialogNpc; const el = $('dialog'); el.classList.remove('hidden');
  const qs = d.quests.map((q: any) => `<div class="row"><span><b>${esc(q.title)}</b><br><small style="color:#aaa">${esc(q.desc)}</small></span>
    ${q.state === 'new' ? `<button onclick="window.__q('accept','${q.id}')">수락</button>` : q.state === 'ready' ? `<button onclick="window.__q('turnin','${q.id}')">완료</button>` : '<small>진행 중</small>'}</div>`).join('');
  const shop = d.shop ? `<h4>상점</h4>${d.shop.map((s: any) => `<div class="row"><span>${iicon(s.item, 22)} ${esc(iname(s.item))} · 🐚${s.price}</span><button onclick="window.__buy('${s.item}')">구매</button></div>`).join('')}<small style="color:#aaa">판매: 가방을 열고 우클릭 대신 아래 버튼</small><div>${inv.map((s, i) => s ? `<button style="margin:2px;padding:2px 6px" onclick="window.__sell(${i})">${iicon(s.id, 16)}${s.q}</button>` : '').join('')}</div>` : '';
  const mon = d.monument ? `<h4>시대 헌납</h4><small>가방(I)에서 재료를 클릭하면 바칩니다.</small>` : '';
  el.innerHTML = `<div class="row"><b>${esc(d.name)}</b><button onclick="document.getElementById('dialog').classList.add('hidden')">닫기</button></div><p>${esc(d.text)}</p>${qs ? '<h4>퀘스트</h4>' + qs : ''}${shop}${mon}`;
  if (d.monument) { $('inv').classList.remove('hidden'); $('side').classList.add('hidden'); renderInv(); }
}
(window as any).__q = (kind: 'accept' | 'turnin', id: string) => { send({ t: kind, quest: id } as C2S); setTimeout(() => $('dialog').classList.add('hidden'), 200); };
(window as any).__buy = (item: string) => send({ t: 'buy', item, qty: 1 });
(window as any).__sell = (slot: number) => send({ t: 'sell', slot, qty: 99 });
document.addEventListener('mouseover', (e) => { const t = (e.target as HTMLElement).closest('[data-tip]') as HTMLElement | null; const tip = $('tip'); if (t?.dataset.tip) { tip.textContent = t.dataset.tip; tip.classList.remove('hidden'); } else tip.classList.add('hidden'); });
document.addEventListener('mousemove', (e) => { const tip = $('tip'); tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY + 12 + 'px'; });

// ---------- 렌더 ----------
const TILE_COL: Record<number, string> = { [T.GRASS]: '#4f8f3a', [T.DIRT]: '#8a6a3c', [T.SAND]: '#d8c27a', [T.WATER]: '#2a6f8f', [T.ROCK]: '#6e6e72', [T.FLOOR]: '#a08860', [T.WALL]: '#2a2a2e', [T.PORTAL]: '#9b59ff' };
function drawTile(t: number, x: number, y: number, sx: number, sy: number) {
  const ts = img(`${R}/tiles/forest-tileset.png`);
  if (ts && t === T.GRASS) { ctx.drawImage(ts, 200 + ((x * 7 + y * 3) % 4) * 32, 800, 32, 32, sx, sy, TS, TS); return; }
  if (ts && t === T.WATER) { ctx.drawImage(ts, 30 + (x % 3) * 32, 200, 32, 32, sx, sy, TS, TS); return; }
  ctx.fillStyle = TILE_COL[t] ?? '#f0f'; ctx.fillRect(sx, sy, TS, TS);
  if (t === T.GRASS || t === T.DIRT) { ctx.fillStyle = `rgba(0,0,0,${hash2(x, y, 5) * 0.08})`; ctx.fillRect(sx, sy, TS, TS); }
  if (t === T.ROCK) { ctx.fillStyle = '#8a8a90'; ctx.fillRect(sx + 6, sy + 8, TS - 14, TS - 18); }
  if (t === T.PORTAL) { ctx.fillStyle = '#d6b8ff'; ctx.beginPath(); ctx.arc(sx + TS / 2, sy + TS / 2, TS / 3 + Math.sin(performance.now() / 200) * 3, 0, 7); ctx.fill(); }
}
function interp(c: CEnt, now: number) {
  const b = c.buf; if (b.length === 0) return; const t = now - 110;     // 110ms 지연 보간
  let i = b.length - 1; while (i > 0 && b[i - 1].t >= t) i--;
  if (b.length === 1 || t >= b[b.length - 1].t) { c.rx += (b[b.length - 1].x - c.rx) * 0.3; c.ry += (b[b.length - 1].y - c.ry) * 0.3; return; }
  const a = b[Math.max(0, i - 1)], d = b[i]; const k = d.t === a.t ? 1 : Math.max(0, Math.min(1, (t - a.t) / (d.t - a.t)));
  c.rx = a.x + (d.x - a.x) * k; c.ry = a.y + (d.y - a.y) * k;
}
/** 몬스터 시트: AI 에셋(3열×4행, 간격 0) 우선, 없으면 Reldens(3열×9행, 프레임 간격 2px). 0행(정면)을 걷기 애니메이션으로 쓴다. */
function drawMonsterSprite(def: MonsterDef | undefined, id: string, sx: number, sy: number, now: number): boolean {
  const ai = img(`/assets/ai/images/monster-${id}.png`);
  let s: HTMLImageElement | null = ai, cols = 3, rows = 4, sp = 0;
  if (!s && def?.sprite) { s = img(`${R}/sprites/monster-${def.sprite}.png`); rows = 9; sp = 2; }
  if (!s) return false;
  const fw = (s.naturalWidth - sp * (cols - 1)) / cols, fh = (s.naturalHeight - sp * (rows - 1)) / rows;
  const fr = [1, 0, 1, 2][Math.floor(now / 200) % 4], k = Math.min(1.5, 52 / Math.max(fw, fh)) * (1 + Math.min(0.5, (def?.lv ?? 1) / 40));
  ctx.drawImage(s, fr * (fw + sp), 0, fw, fh, sx - (fw * k) / 2, sy + 14 - fh * k, fw * k, fh * k);
  return true;
}
function drawPlayerSprite(sx: number, sy: number, face: number, moving: boolean, name: string, self: boolean, hp?: number, mh?: number, dead?: boolean) {
  const s = img(`/assets/ai/images/player-sheet.png`) ?? img(`${R}/sprites/journeyman.png`);
  if (s) {
    const fw = s.naturalWidth / 3, fh = s.naturalHeight / 4, fr = moving ? [1, 0, 1, 2][Math.floor(performance.now() / 140) % 4] : 1;
    ctx.globalAlpha = dead ? 0.4 : 1; ctx.drawImage(s, fr * fw, face * fh, fw, fh, sx - fw * 0.55, sy - fh * 0.95, fw * 1.1, fh * 1.1); ctx.globalAlpha = 1;
  } else { ctx.font = '28px serif'; ctx.textAlign = 'center'; ctx.fillText('🧍', sx, sy); }
  label(sx, sy - 46, name, self ? '#9fe' : '#fff');
  if (hp !== undefined && mh) bar(sx, sy - 42, hp / mh, '#3c5');
}
function label(x: number, y: number, s: string, col = '#fff') { ctx.font = '12px system-ui'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(s, x, y); ctx.fillStyle = col; ctx.fillText(s, x, y); }
function bar(x: number, y: number, f: number, col: string) { ctx.fillStyle = '#000a'; ctx.fillRect(x - 18, y, 36, 5); ctx.fillStyle = col; ctx.fillRect(x - 17, y + 1, 34 * Math.max(0, Math.min(1, f)), 3); }
function emoji(e: string, x: number, y: number, size = 28) { ctx.font = `${size}px serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(e, x, y); ctx.textBaseline = 'alphabetic'; }

function frame() {
  requestAnimationFrame(frame);
  if (cv.width !== cv.clientWidth || cv.height !== cv.clientHeight) { cv.width = cv.clientWidth; cv.height = cv.clientHeight; }
  ctx.imageSmoothingEnabled = false; ctx.fillStyle = '#111'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!me || !map) return;
  readInput();
  const now = performance.now();
  const W = cv.width, H = cv.height, camX = px, camY = py;
  const x0 = Math.floor(camX - W / 2 / TS) - 1, x1 = Math.ceil(camX + W / 2 / TS) + 1, y0 = Math.floor(camY - H / 2 / TS) - 1, y1 = Math.ceil(camY + H / 2 / TS) + 1;
  const S = (wx: number, wy: number) => [Math.round(W / 2 + (wx - camX) * TS), Math.round(H / 2 + (wy - camY) * TS)] as const;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const t = x < 0 || y < 0 || x >= map.w || y >= map.h ? T.WALL : map.tiles[y * map.w + x]; const [sx, sy] = S(x, y); drawTile(t, x, y, sx, sy);
  }
  // 정렬해서 그리기(y 순)
  const list = [...ents.values()]; for (const c of list) interp(c, now); list.sort((a, b) => a.ry - b.ry);
  const tsheet = img(`${R}/tiles/forest-tileset.png`);
  let meDrawn = false;
  const drawMe = () => { const [sx, sy] = S(px, py); drawPlayerSprite(sx, sy, myFace, myMoving > now - 150, '나', true, me!.hp, me!.mh, me!.hp <= 0); meDrawn = true; };
  for (const c of list) {
    if (!meDrawn && c.ry > py) drawMe();
    const [sx, sy] = S(c.rx, c.ry);
    if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60) continue;
    if (c.k === 'p') drawPlayerSprite(sx, sy, c.face, c.moving > now - 250, c.d, false, c.hp, c.mh, ((c.f ?? 0) & 2) !== 0);
    else if (c.k === 'm') {
      const d = C.monsters.get(c.d); if (target === c.id) { ctx.strokeStyle = '#ff5'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(sx, sy + 8, 18, 8, 0, 0, 7); ctx.stroke(); }
      if (!drawMonsterSprite(d, c.d, sx, sy, now)) emoji(d?.icon ?? '👾', sx, sy - 4, 30); label(sx, sy - 40, `${d?.name ?? c.d} Lv.${c.lv}`, '#ffb3b3'); if (c.hp !== undefined && c.mh) bar(sx, sy - 36, c.hp / c.mh, '#e44');
    } else if (c.k === 'n') { emoji(C.npcs.get(c.d)?.icon ?? '🧑', sx, sy - 4, 32); label(sx, sy - 26, C.npcs.get(c.d)?.name ?? c.d, '#ffe9a0'); }
    else if (c.k === 'r') {
      const d = C.nodes.get(c.d); ctx.globalAlpha = (c.f ?? 0) & 4 ? 0.3 : 1;
      if (c.d === 'tree' && tsheet) ctx.drawImage(tsheet, 590, 312, 100, 100, sx - 36, sy - 60, 72, 72); else emoji(d?.icon ?? '❔', sx, sy - 4, 30);
      ctx.globalAlpha = 1;
    } else if (c.k === 'i') { const i = itemImg(c.d); const bob = Math.sin(now / 250 + c.id) * 2; if (i) ctx.drawImage(i, sx - 12, sy - 12 + bob, 24, 24); else emoji(C.items.get(c.d)?.icon ?? '❔', sx, sy + bob, 22); }
  }
  if (!meDrawn) drawMe();
  // 떠오르는 글자
  for (let i = floaters.length - 1; i >= 0; i--) { const f = floaters[i], a = (now - f.t) / 900; if (a > 1) { floaters.splice(i, 1); continue; } const [sx, sy] = S(f.x, f.y); ctx.globalAlpha = 1 - a; ctx.font = 'bold 16px system-ui'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(f.s, sx, sy - 20 - a * 30); ctx.fillStyle = f.c; ctx.fillText(f.s, sx, sy - 20 - a * 30); ctx.globalAlpha = 1; }
}

// 고정 틱 예측(서버와 같은 충돌 함수)
let acc = 0, last = performance.now();
setInterval(() => {
  const n = performance.now(); acc += n - last; last = n; if (!me || !map) return;
  while (acc >= TICK_MS) { acc -= TICK_MS; if (me.hp > 0 && (mx || my)) { const l = Math.hypot(mx, my), r = moveWithCollision(map, px, py, (mx / l) * PLAYER_SPEED * TICK_MS / 1000, (my / l) * PLAYER_SPEED * TICK_MS / 1000, PLAYER_RADIUS); px = r.x; py = r.y; myMoving = n; myFace = Math.abs(mx) >= Math.abs(my) && mx ? (mx < 0 ? 1 : 2) : (my < 0 ? 3 : 0); } }
}, 10);

// ---------- 터치 UI ----------
const touchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
function setupTouch() {
  if (!touchDevice) return;
  document.body.classList.add('touch');
  const pad = $('joypad'), knob = $('knob'); pad.classList.remove('hidden'); $('tbtns').classList.remove('hidden');
  let id = -1;
  const upd = (e: PointerEvent) => {
    const r = pad.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy; const m = Math.hypot(dx, dy), max = r.width / 2;
    if (m > max) { dx = (dx / m) * max; dy = (dy / m) * max; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    joy.x = Math.abs(dx) > max * 0.3 ? Math.sign(dx) : 0; joy.y = Math.abs(dy) > max * 0.3 ? Math.sign(dy) : 0;
  };
  pad.addEventListener('pointerdown', (e) => { id = e.pointerId; pad.setPointerCapture(id); upd(e); e.preventDefault(); });
  pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) upd(e); });
  const end = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; joy.x = joy.y = 0; knob.style.transform = ''; };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
  const bind = (bid: string, fn: () => void) => $(bid).addEventListener('pointerdown', (e) => { e.preventDefault(); if (me) fn(); });
  bind('b-atk', attackNearest); bind('b-use', interactNearest);
  bind('b-s1', () => useSkill(0)); bind('b-s2', () => useSkill(1)); bind('b-s3', () => useSkill(2));
  bind('b-inv', () => togglePanel('inv')); bind('b-craft', () => togglePanel('side', 'craft')); bind('b-quest', () => togglePanel('side', 'quest'));
  bind('b-chat', () => { const t = prompt('채팅 (/g 전체, /w 이름 귓속말)'); if (t) { ($('ci') as HTMLInputElement).value = t; submitChat(); } });
  $('hotbar').classList.add('hidden');
}
(async () => {
  await loadContent(); setupTouch();
  $('bl').onclick = () => connect(false); $('bn').onclick = () => connect(true);
  ($('p') as HTMLInputElement).addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(false); });
  frame();
})();
