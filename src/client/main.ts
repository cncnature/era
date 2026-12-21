import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { S2C, C2S, Me, WireEnt, Ev } from '../shared/protocol';
import type { ModelDef, SkillDef, ItemDef, ClassDef } from '../shared/content';
import type { ZoneDef } from '../shared/mapgen';
import { buildWorld, type World } from './world';
import { Actor, Effects, loadModel, itemDefs } from './actors';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const C: { models: Record<string, ModelDef>; skills: Map<string, SkillDef>; items: Map<string, ItemDef>; zones: Map<string, ZoneDef>; classes: ClassDef[] } = { models: {}, skills: new Map(), items: new Map(), zones: new Map(), classes: [] };

// ---------- 렌더러 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.72;
$('game').prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0xa8b4c8, 0.012);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 800);
const sky = new Sky(); sky.scale.setScalar(4500); scene.add(sky);
const hemi = new THREE.HemisphereLight(0xc8dcff, 0x40342a, 0.7); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe0b8, 2.8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 140 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const pmrem = new THREE.PMREMGenerator(renderer);
const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.45, 0.88); composer.addPass(bloom); composer.addPass(new OutputPass());
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); });
function setLight(def: ZoneDef) {
  const L = def.light ?? { sun: 40, fog: 0.012, tint: '#ffe0b8' };
  const p = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - L.sun), THREE.MathUtils.degToRad(210));
  const u = sky.material.uniforms; u.turbidity.value = L.sun < 15 ? 12 : 5; u.rayleigh.value = L.sun < 15 ? 0.6 : 2; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.82; u.sunPosition.value.copy(p);
  sun.position.copy(p).multiplyScalar(80); sun.color.set(L.tint); sun.intensity = L.sun < 15 ? 1.4 : 2.4; hemi.intensity = L.sun < 15 ? 0.85 : 0.55; hemi.color.set(L.sun < 15 ? 0x8aa0d8 : 0xc8dcff);
  (scene.fog as THREE.FogExp2).density = L.fog; (scene.fog as THREE.FogExp2).color.set(L.sun < 15 ? 0x2a3040 : 0xa8b4c8);
  const env = new THREE.Scene(); env.add(sky.clone()); scene.environment = pmrem.fromScene(env).texture; scene.environmentIntensity = 0.4;
}

// ---------- 상태 ----------
let enc: Record<string, number> = {}, enchantSlot = -1, tradeOpen = false, clanState: Extract<S2C, { t: 'clan' }> = { t: 'clan', name: null }, askId = 0;
let ws: WebSocket | null = null, myId = 0, me: Me | null = null, world: World | null = null, inv: ({ id: string; n: number; e?: number } | null)[] = [], equip: Record<string, string | null> = {};
const EQ_LABEL: [string, string][] = [['weapon', '무기'], ['helm', '투구'], ['chest', '상의'], ['legs', '하의'], ['gloves', '장갑'], ['boots', '신발'], ['neck', '목'], ['ear', '귀'], ['ring', '반지']];
const actors = new Map<number, Actor>(); const fx = new Effects(scene); Actor.fx = fx; Actor.scene = scene;
let shake = 0; const lastStep = new Map<number, number>(); const aggroSeen = new Set<number>(); let lastAura = 0;
let serverDt = 0; const INTERP = 110; let dialog: Extract<S2C, { t: 'dialog' }> | null = null;
const send = (m: C2S) => ws?.readyState === 1 && ws.send(JSON.stringify(m));
const tagsEl = $('tags');

// ---------- 카메라(오른쪽 드래그 회전, 휠 확대) ----------
const cam = { yaw: Math.PI * 0.25, pitch: 0.62, dist: 12 };
let rdrag = false, lx = 0, ly = 0;
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 2) { rdrag = true; lx = e.clientX; ly = e.clientY; } });
addEventListener('pointerup', (e) => { if (e.button === 2) rdrag = false; });
addEventListener('pointermove', (e) => { if (!rdrag) return; cam.yaw -= (e.clientX - lx) * 0.006; cam.pitch = Math.min(1.35, Math.max(0.15, cam.pitch + (e.clientY - ly) * 0.005)); lx = e.clientX; ly = e.clientY; });
renderer.domElement.addEventListener('wheel', (e) => { cam.dist = Math.min(30, Math.max(4, cam.dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: true });

// ---------- 클릭: 땅 = 이동, 대상 = 선택 → 다시 클릭 = 공격/대화/줍기 ----------
const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
const marker = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.42, 32), new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, depthWrite: false })); marker.rotation.x = -Math.PI / 2; marker.visible = false; scene.add(marker); let markerT = 0;
const selRing = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.95, 48), new THREE.MeshBasicMaterial({ color: 0xff4a3a, transparent: true, opacity: 0.9, depthWrite: false })); selRing.rotation.x = -Math.PI / 2; selRing.visible = false; scene.add(selRing);
function pickActor(cx: number, cy: number): Actor | null {
  // 화면상 거리로 고른다(작은 대상도 쉽게 누르도록)
  let best: Actor | null = null, bd = 1e9; const v = new THREE.Vector3();
  for (const a of actors.values()) { if (a.data.id === myId) continue;
    const hgt = Math.max(0.5, a.height()); for (const f of [0.3, 0.7]) { v.set(a.x, a.root.position.y + hgt * f, a.y).project(camera); if (v.z > 1) continue;
      const sx = (v.x + 1) / 2 * innerWidth, sy = (1 - v.y) / 2 * innerHeight; const d = Math.hypot(sx - cx, sy - cy); const lim = 26 + hgt * 900 / Math.max(4, camera.position.distanceTo(a.root.position));
      if (d < lim && d < bd) { bd = d; best = a; } } }
  return best;
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !world || !me) return;
  const a = pickActor(e.clientX, e.clientY);
  if (a) {
    if (me.target === a.data.id || a.data.k === 'd') act(a); else { send({ t: 'target', id: a.data.id }); me.target = a.data.id; }
    return;
  }
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObject(world.ground, false)[0]; if (!hit) return;
  send({ t: 'move', x: hit.point.x, y: hit.point.z }); marker.position.copy(hit.point).setY(hit.point.y + 0.06); marker.visible = true; markerT = performance.now();
});
function act(a: Actor) {
  const k = a.data.k;
  if (k === 'm' && a.data.st !== 'dead') send({ t: 'attack', id: a.data.id });
  else if (k === 'p' && a.data.pvp && me?.pvp && a.data.id !== myId) send({ t: 'attack', id: a.data.id });
  else if (k === 'n') send({ t: 'talk', id: a.data.id });
  else if (k === 'd') send({ t: 'pickup', id: a.data.id });
}

// ---------- 단축키 ----------
let slots: { kind: 'skill' | 'item' | 'act'; id: string }[] = [];
function buildSlots() {
  const sk = me?.skills ?? [];
  slots = [{ kind: 'act', id: 'attack' }, ...sk.map((id) => ({ kind: 'skill' as const, id })), { kind: 'act', id: 'pickup' }, { kind: 'act', id: 'sit' }];
  while (slots.length < 9) slots.push({ kind: 'act', id: '' });
  slots.push({ kind: 'item', id: 'hp_potion' }, { kind: 'item', id: 'greater_hp_potion' }, { kind: 'item', id: 'mp_potion' });
  $('bar').innerHTML = slots.map((s, i) => `<div class="sl" data-i="${i}"><div class="ic"></div><div class="cd"></div><div class="k">${i < 9 ? 'F' + (i + 1) : 'F' + (i + 1)}</div><div class="n"></div></div>`).join('');
  $('bar').querySelectorAll<HTMLElement>('.sl').forEach((el) => el.onclick = () => useSlot(+el.dataset.i!));
  renderSlots();
}
const ACT_ICON: Record<string, [string, string, string]> = { attack: ['⚔', '#8a2a20', '공격 (대상에게)'], pickup: ['🖐', '#6a5a2a', '줍기 (Z)'], sit: ['🧘', '#2a4a6a', '앉기/서기 (X) — 회복 3배'] };
function renderSlots() {
  $('bar').querySelectorAll<HTMLElement>('.sl').forEach((el, i) => {
    const s = slots[i]; const ic = el.querySelector<HTMLElement>('.ic')!, n = el.querySelector<HTMLElement>('.n')!;
    if (s.kind === 'skill') { const d = C.skills.get(s.id)!; ic.textContent = d.icon; ic.style.background = `radial-gradient(circle at 35% 30%, ${d.color}, #120c08)`; el.title = `${d.name} — ${d.desc} (MP ${d.mp})`; n.textContent = ''; }
    else if (s.kind === 'item') { const d = C.items.get(s.id)!; const c = inv.reduce((a, x) => a + (x && x.id === s.id ? x.n : 0), 0); ic.textContent = d.icon; ic.style.background = 'radial-gradient(circle at 35% 30%, #4a3a2a, #120c08)'; n.textContent = c ? String(c) : ''; el.title = d.name; el.classList.toggle('empty', !c); }
    else if (ACT_ICON[s.id]) { const [i2, c2, t2] = ACT_ICON[s.id]; ic.textContent = i2; ic.style.background = `radial-gradient(circle at 35% 30%, ${c2}, #120c08)`; el.title = t2; }
    else { ic.textContent = ''; ic.style.background = 'none'; }
  });
}
function useSlot(i: number) {
  const s = slots[i]; if (!s || !me) return;
  if (s.kind === 'skill') send({ t: 'skill', id: s.id });
  else if (s.kind === 'item') { const k = inv.findIndex((x) => x && x.id === s.id); if (k >= 0) send({ t: 'use', slot: k }); }
  else if (s.id === 'attack' && me.target) { const a = actors.get(me.target); if (a) act(a); }
  else if (s.id === 'pickup') send({ t: 'pickup', id: 0 });
  else if (s.id === 'sit') send({ t: 'sit' });
}
addEventListener('keydown', (e) => {
  if (!me) return; const inChat = document.activeElement === $('chatin');
  if (e.key === 'Enter') { if (inChat) { const v = ($('chatin') as HTMLInputElement).value.trim(); if (v) send({ t: 'chat', msg: v }); ($('chatin') as HTMLInputElement).value = ''; ($('chatin') as HTMLInputElement).blur(); } else $('chatin').focus(); e.preventDefault(); return; }
  if (inChat) return;
  const f = /^F(\d{1,2})$/.exec(e.key); if (f) { e.preventDefault(); useSlot(+f[1] - 1); return; }
  if (/^[1-9]$/.test(e.key)) { useSlot(+e.key - 1); return; }
  if (e.key === '0' || e.key === '-' || e.key === '=') { useSlot({ '0': 9, '-': 10, '=': 11 }[e.key]!); return; }
  const k = e.key.toLowerCase();
  if (k === 'escape' && enchantSlot >= 0) { setEnchant(-1); return; }
  if (k === 'escape') { if (dialog || !$('inv').hidden || !$('credits').hidden) { closeDialog(); $('inv').hidden = true; $('credits').hidden = true; } else send({ t: 'target', id: 0 }); }
  if (k === 'i' || k === 'tab') { e.preventDefault(); $('inv').hidden = !$('inv').hidden; renderInv(); }
  if (k === 'x') send({ t: 'sit' }); if (k === 'z') send({ t: 'pickup', id: 0 }); if (k === 's') send({ t: 'stop' });
  if (k === 'f') useSlot(0);
  if (k === 'a') send({ t: 'auto', on: !me.auto });
  if (k === 'p') send({ t: 'pvp', on: !me.pvp });
  if (k === 'c') { $('clanw').hidden = !$('clanw').hidden; renderClan(); }
  if (k === 'q') cam.yaw += 0.25; if (k === 'e') cam.yaw -= 0.25;
});

// ---------- UI ----------
function chat(ch: string, from: string, msg: string) {
  const d = document.createElement('div'); d.className = 'c-' + ch; d.innerHTML = (from ? `<b>${esc(from)}</b>: ` : '') + esc(msg);
  const log = $('log'); log.appendChild(d); while (log.children.length > 80) log.firstChild!.remove(); log.scrollTop = 1e9;
}
function sysMsg(t: string) { const s = $('sys'); s.textContent = t; s.classList.remove('show'); void s.offsetWidth; s.classList.add('show'); }
function bar(id: string, v: number, max: number, label: string) { const el = $(id); (el.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(100, (100 * v) / Math.max(1, max)))}%`; (el.lastElementChild as HTMLElement).textContent = label; }
function renderMe() {
  if (!me) return;
  $('st-name').textContent = me.name; $('st-cls').textContent = `Lv.${me.lv} · ${me.clsName}`;
  bar('b-cp', me.cp, me.maxCp, `CP ${me.cp} / ${me.maxCp}`); bar('b-hp', me.hp, me.maxHp, `HP ${me.hp} / ${me.maxHp}`); bar('b-mp', me.mp, me.maxMp, `MP ${me.mp} / ${me.maxMp}`);
  bar('b-xp', me.exp, me.next, `${((100 * me.exp) / me.next).toFixed(2)}%`);
  $('adena').textContent = me.adena.toLocaleString();
  $('buffs').innerHTML = me.buffs.map((b) => `<span title="${esc(b.name)}">${esc(b.name)} ${Math.ceil(b.left / 1000)}s</span>`).join('');
  // 대상 창
  const t = me.target ? actors.get(me.target) : null;
  $('tg').hidden = !t;
  if (t) { $('tg-name').textContent = t.data.name; $('tg-lv').textContent = t.data.k === 'm' ? `Lv.${t.data.lv}` : t.data.k === 'n' ? t.data.title ?? '' : t.data.k === 'p' ? `Lv.${t.data.lv}` : '';
    $('tg-name').style.color = t.data.k === 'm' ? (t.data.lv > me.lv + 3 ? '#ff5a4a' : t.data.lv < me.lv - 5 ? '#9ab0c0' : '#ffd08a') : t.data.k === 'n' ? '#9ef08f' : '#8fd2ff';
    bar('b-tg', t.data.hp, 100, t.data.st === 'dead' ? '쓰러짐' : `${t.data.hp}%`);
    if (t.data.k === 'p' && t.data.pvp) $('tg-name').style.color = '#ff7aff';
    if (t.data.k === 'e') $('tg-lv').textContent = `${t.data.owner ?? ''}의 펫`; }
  $('tg-act').hidden = !(t && t.data.k === 'p' && t.data.id !== myId);
  $('btn-pvp').classList.toggle('on', !!me.pvp); $('btn-pvp').textContent = me.pvp ? '🩸 PvP 켬' : '🩸 PvP';
  // 시전 막대
  $('btn-auto').classList.toggle('on', !!me.auto); $('btn-auto').textContent = me.auto ? '⚔ 자동 중' : '⚔ 자동';
  $('castbar').hidden = !me.cast;
  if (me.cast) { const sk = C.skills.get(me.cast.skill); (($('castbar').firstElementChild) as HTMLElement).style.width = `${100 * (1 - me.cast.end / me.cast.total)}%`; ($('castbar').lastElementChild as HTMLElement).textContent = sk?.name ?? ''; }
  // 재사용 대기
  $('bar').querySelectorAll<HTMLElement>('.sl').forEach((el, i) => { const s = slots[i]; const cd = s ? me!.cd[s.id] : 0; const tot = s?.kind === 'skill' ? C.skills.get(s.id)!.reuse : s?.kind === 'item' ? (C.items.get(s.id)?.use?.cd ?? 1) : 1;
    (el.querySelector('.cd') as HTMLElement).style.setProperty('--p', cd ? `${Math.min(100, (100 * cd) / tot)}%` : '0%'); });
}
function renderInv() {
  $('inv-grid').innerHTML = inv.map((s, i) => { if (!s) return '<div class="cell"></div>'; const d = C.items.get(s.id)!;
    return `<div class="cell${d.grade && d.grade !== 'N' ? ' g-' + d.grade : ''}" data-i="${i}" title="${s.e ? '+' + s.e + ' ' : ''}${esc(d.name)} — ${esc(d.desc)}"><span>${d.icon}</span>${s.e ? `<i class="en">+${s.e}</i>` : ''}${s.n > 1 ? `<b>${s.n}</b>` : ''}</div>`; }).join('');
  $('eq').innerHTML = EQ_LABEL.map(([k, lb]) => { const id = equip[k]; const d = id ? C.items.get(id) : undefined;
    return `<div class="cell${d?.grade && d.grade !== 'N' ? ' g-' + d.grade : ''}" data-eq="${k}" title="${d ? (enc[k] ? '+' + enc[k] + ' ' : '') + esc(d.name) + ' — ' + esc(d.desc) + ' (클릭: 벗기)' : lb}"><i>${enc[k] ? '+' + enc[k] : lb}</i>${d ? d.icon : ''}</div>`; }).join('');
  $('eq').querySelectorAll<HTMLElement>('.cell[data-eq]').forEach((el) => el.onclick = () => { const k = el.dataset.eq!; if (!equip[k]) return; if (enchantSlot >= 0) { send({ t: 'enchant', scroll: enchantSlot, eq: k }); setEnchant(-1); } else send({ t: 'unequip', slot: k }); });
  if (me) $('eq-st').innerHTML = `물공 <b>${me.pAtk}</b> 마공 <b>${me.mAtk}</b> 물방 <b>${me.pDef}</b> 마방 <b>${me.mDef}</b> HP <b>${me.maxHp}</b> MP <b>${me.maxMp}</b>`;
  $('inv-grid').querySelectorAll<HTMLElement>('.cell[data-i]').forEach((el) => {
    el.ondblclick = () => { const s = inv[+el.dataset.i!]; const d = s && C.items.get(s.id); if (!d) return;
      if (d.enchant) return setEnchant(+el.dataset.i!);
      send(d.slot ? { t: 'equip', slot: +el.dataset.i! } : { t: 'use', slot: +el.dataset.i! }); };
    el.onclick = () => { if (enchantSlot < 0) return; const s = inv[+el.dataset.i!]; if (s && C.items.get(s.id)?.slot) { send({ t: 'enchant', scroll: enchantSlot, inv: +el.dataset.i! }); setEnchant(-1); } };
    el.oncontextmenu = (e) => { e.preventDefault();
      if (tradeOpen) { const s = inv[+el.dataset.i!]; if (!s) return; let n = s.n; if (s.n > 1) { const v = prompt(`몇 개 올릴까요? (최대 ${s.n})`, String(s.n)); if (!v) return; n = Math.max(1, Math.min(s.n, Math.floor(+v) || 1)); } send({ t: 'trade', op: 'add', slot: +el.dataset.i!, n }); return; }
      if (dialog?.shop) { const s = inv[+el.dataset.i!]; if (s) send({ t: 'sell', npc: dialog.npc, slot: +el.dataset.i!, n: s.n }); } };
  });
  $('inv-adena').textContent = (me?.adena ?? 0).toLocaleString();
}
function openDialog(d: Extract<S2C, { t: 'dialog' }>) {
  dialog = d; $('dlg').hidden = false; $('dlg-name').textContent = `${d.name} — ${d.title}`; $('dlg-text').textContent = d.text;
  let h = '';
  if (d.shop) h += `<div class="sub">상점 · 가방(I)의 물건을 우클릭하면 판매</div>` + d.shop.map((s) => { const it = C.items.get(s.item)!; const gr = it.grade ? `<span class="gr ${it.grade}">${it.grade === 'N' ? '무' : it.grade}</span>` : '';
    return `<div class="row" title="${esc(it.desc)}"><span>${gr}${it.icon} ${esc(it.name)}${it.stats ? `<span class="ds">${esc(it.desc.split(' · ').slice(1).join(' · '))}</span>` : ''}</span><span class="pr">${s.price.toLocaleString()} 아데나</span><button data-buy="${s.item}" data-n="1">1개</button>${it.stack ? `<button data-buy="${s.item}" data-n="10">10개</button>` : ''}</div>`; }).join('');
  if (d.teleports) h += `<div class="sub">순간이동</div>` + d.teleports.map((t, i) => `<div class="row"><span>🌀 ${esc(t.label)}</span><span class="pr">${t.price ? t.price.toLocaleString() + ' 아데나' : '무료'}</span><button data-tp="${i}">이동</button></div>`).join('');
  $('dlg-body').innerHTML = h;
  $('dlg-body').querySelectorAll<HTMLButtonElement>('button[data-buy]').forEach((b) => b.onclick = () => send({ t: 'buy', npc: d.npc, item: b.dataset.buy!, n: +b.dataset.n! }));
  $('dlg-body').querySelectorAll<HTMLButtonElement>('button[data-tp]').forEach((b) => b.onclick = () => { send({ t: 'teleport', npc: d.npc, idx: +b.dataset.tp! }); closeDialog(); });
  if (d.shop) { $('inv').hidden = false; renderInv(); }
}
function closeDialog() { dialog = null; $('dlg').hidden = true; }
$('dlg-x').onclick = closeDialog; $('inv-x').onclick = () => ($('inv').hidden = true);
$('btn-inv').onclick = () => { $('inv').hidden = !$('inv').hidden; renderInv(); };
$('btn-cred').onclick = async () => { $('credits').hidden = !$('credits').hidden; if (!$('credits').hidden) $('credits-body').textContent = await (await fetch('/assets/models/CREDITS.md')).text(); };
$('credits-x').onclick = () => ($('credits').hidden = true);
$('respawn').onclick = () => { send({ t: 'respawn' }); $('death').hidden = true; };

// ---------- 미니맵 ----------
const mm = $<HTMLCanvasElement>('mm'), mmg = mm.getContext('2d')!; let mmBase: HTMLCanvasElement | null = null;
function buildMinimap() {
  if (!world) return; const { w, h, tiles } = world.map; const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; const img = g.createImageData(w, h);
  const pal = [[70, 96, 50], [118, 98, 72], [190, 176, 130], [44, 84, 110], [34, 60, 34], [70, 66, 60], [150, 144, 132], [120, 70, 50], [100, 96, 90]];
  for (let i = 0; i < w * h; i++) { const p = pal[tiles[i]] ?? pal[0]; img.data.set([p[0], p[1], p[2], 255], i * 4); }
  g.putImageData(img, 0, 0); mmBase = c;
}
function drawMinimap() {
  if (!mmBase || !me || !world) return; const pl = actors.get(myId); if (!pl) return; const S = mm.width, zoom = 2.2, R = S / 2;
  mmg.save(); mmg.clearRect(0, 0, S, S); mmg.beginPath(); mmg.arc(R, R, R, 0, 7); mmg.clip(); mmg.fillStyle = '#111'; mmg.fillRect(0, 0, S, S);
  mmg.translate(R, R); mmg.rotate(cam.yaw + Math.PI); mmg.scale(zoom, zoom); mmg.translate(-pl.x, -pl.y); mmg.imageSmoothingEnabled = false; mmg.drawImage(mmBase, 0, 0);
  for (const a of actors.values()) { if (a.data.st === 'dead' || a === pl) continue; mmg.fillStyle = a.data.k === 'm' ? (a.data.boss ? '#ff40ff' : '#ff4a3a') : a.data.k === 'n' ? '#7cff6a' : a.data.k === 'p' ? (a.data.pvp ? '#ff7aff' : '#6ac8ff') : a.data.k === 'e' ? '#9ef08f' : '#ffd34a'; mmg.beginPath(); mmg.arc(a.x, a.y, a.data.boss ? 2 : 1.1, 0, 7); mmg.fill(); }
  for (const p of world.def.portals) { mmg.strokeStyle = '#8fd0ff'; mmg.lineWidth = 0.6; mmg.beginPath(); mmg.arc(p.x, p.y, 2, 0, 7); mmg.stroke(); }
  mmg.restore(); mmg.fillStyle = '#fff'; mmg.beginPath(); mmg.moveTo(R, R - 6); mmg.lineTo(R - 4, R + 4); mmg.lineTo(R + 4, R + 4); mmg.fill();
  $('mapn').textContent = `${world.def.name} (${pl.x.toFixed(0)}, ${pl.y.toFixed(0)})`;
}

// ---------- 떠오르는 숫자 ----------
function floatText(a: Actor | undefined, text: string, cls: string) {
  if (!a) return; const d = document.createElement('div'); d.className = 'dmg ' + cls; d.textContent = text; $('fx').appendChild(d);
  const t0 = performance.now(), ox = (Math.random() - 0.5) * 40; const v = new THREE.Vector3();
  const step = () => { const k = (performance.now() - t0) / 1100; if (k >= 1) { d.remove(); return; }
    v.set(a.x, a.root.position.y + a.height() + 0.3, a.y).project(camera); d.style.transform = `translate(${(v.x + 1) / 2 * innerWidth + ox}px, ${(1 - v.y) / 2 * innerHeight - k * 60}px) translate(-50%,-50%) scale(${k < 0.1 ? 1.6 - k * 6 : 1})`; d.style.opacity = String(1 - Math.max(0, k - 0.6) * 2.5); requestAnimationFrame(step); };
  step();
}

// ---------- 소리 ----------
const audio = { bgm: null as HTMLAudioElement | null, sfx: new Map<string, HTMLAudioElement>(), on: true };
function bgm(zone: ZoneDef) {
  const src = `/assets/ai/audio/bgm_${zone.id}.mp3`; const fallback = '/assets/third_party/reldens/audio/reldens-town.mp3';
  audio.bgm?.pause(); const a = new Audio(src); a.loop = true; a.volume = 0.35; a.onerror = () => { if (a.src.endsWith(fallback)) return; a.src = fallback; a.play().catch(() => {}); }; audio.bgm = a; if (audio.on) a.play().catch(() => {});
}
function sfx(name: string, vol = 0.5) { if (!audio.on) return; let a = audio.sfx.get(name); if (!a) { a = new Audio(`/assets/ai/audio/${name}.mp3`); audio.sfx.set(name, a); } const b = a.cloneNode() as HTMLAudioElement; b.volume = vol; b.play().catch(() => {}); }
$('btn-auto').onclick = () => send({ t: 'auto', on: !me?.auto });
$('btn-save').onclick = () => send({ t: 'save' });
$('btn-exit').onclick = () => { if (!confirm('저장하고 나갈까요?')) return; send({ t: 'save' }); setTimeout(() => { ws?.close(); location.reload(); }, 300); };
$('btn-snd').onclick = () => { audio.on = !audio.on; $('btn-snd').textContent = audio.on ? '🔊' : '🔈'; if (audio.on) audio.bgm?.play().catch(() => {}); else audio.bgm?.pause(); };

// ---------- 네트워크 ----------
function setEnchant(i: number) { enchantSlot = i; $('enchant-hint').hidden = i < 0; if (i >= 0) { $('inv').hidden = false; renderInv(); } }
function answerAsk(yes: boolean) { if (askId) send({ t: 'answer', id: askId, yes }); askId = 0; $('ask').hidden = true; }
$('ask-y').onclick = () => answerAsk(true); $('ask-n').onclick = () => answerAsk(false);
function renderParty(ms: Extract<S2C, { t: 'party' }>['members']) {
  $('party').hidden = !ms.length; const lead = ms.find((x) => x.leader)?.id === myId;
  $('party-list').innerHTML = ms.map((x) => `<div class="pm">${x.leader ? '👑 ' : ''}<b>${esc(x.name)}</b> <small>Lv.${x.lv}</small>${lead && x.id !== myId ? `<span class="k" data-k="${x.id}" title="추방">✕</span>` : ''}
    <div class="bar" style="--c:#c03030"><i style="width:${x.hp}%;background:#c83a2a"></i><b></b></div><div class="bar"><i style="width:${x.mp}%;background:#2a6ac8"></i><b></b></div></div>`).join('');
  $('party-list').querySelectorAll<HTMLElement>('[data-k]').forEach((el) => el.onclick = () => send({ t: 'party', op: 'kick', id: +el.dataset.k! }));
}
$('party-x').onclick = () => send({ t: 'party', op: 'leave' });
function renderClan() {
  const c = clanState; const b = $('clan-body');
  if (!c.name) { b.innerHTML = `<p>혈맹이 없습니다. 이름을 정해 새 혈맹을 세울 수 있습니다. (10만 아데나)</p><input id="clan-nm" maxlength="8" placeholder="혈맹 이름 2~8자"> <button class="btn" id="clan-mk">창설</button><p style="color:#9a8a6a;font-size:11px">다른 혈맹 군주가 초대하면 가입할 수 있습니다.</p>`;
    $('clan-mk').onclick = () => send({ t: 'clan', op: 'create', name: ($('clan-nm') as HTMLInputElement).value }); return; }
  const lord = c.leader === me?.name;
  b.innerHTML = `<div style="font-size:16px;color:#c8a0ff;margin-bottom:6px">🛡 ${esc(c.name)} <small style="color:#9a8a6a">군주 ${esc(c.leader ?? '')}</small></div>` +
    (c.members ?? []).map((x) => `<div class="m"><span class="${x.on ? 'on' : 'off'}">${x.on ? '●' : '○'} ${esc(x.name)}${x.on ? ` <small>Lv.${x.lv}</small>` : ''}</span>${lord && x.name !== me?.name ? `<a href="#" data-kick="${esc(x.name)}" style="color:#a88">추방</a>` : ''}</div>`).join('') +
    `<p style="font-size:11px;color:#9a8a6a">혈맹 대화: 채팅 앞에 @ · 파티 대화: # · 초대: 사람을 선택하고 '혈맹 초대'</p>` + (lord ? `<button class="btn" id="clan-del">혈맹 해산</button>` : `<button class="btn" id="clan-out">탈퇴</button>`);
  b.querySelectorAll<HTMLElement>('[data-kick]').forEach((el) => el.onclick = (e) => { e.preventDefault(); if (confirm(`${el.dataset.kick} 님을 추방할까요?`)) send({ t: 'clan', op: 'kick', name: el.dataset.kick! }); });
  const del = document.getElementById('clan-del'); if (del) del.onclick = () => { if (confirm('혈맹을 해산할까요?')) send({ t: 'clan', op: 'disband' }); };
  const out = document.getElementById('clan-out'); if (out) out.onclick = () => { if (confirm('혈맹을 탈퇴할까요?')) send({ t: 'clan', op: 'leave' }); };
}
$('btn-clan').onclick = () => { $('clanw').hidden = !$('clanw').hidden; renderClan(); }; $('clan-x').onclick = () => ($('clanw').hidden = true);
function tcell(s: { id: string; n: number; e?: number }, i: number, mine: boolean) { const d = C.items.get(s.id)!;
  return `<div class="cell${d.grade && d.grade !== 'N' ? ' g-' + d.grade : ''}" ${mine ? `data-r="${i}"` : ''} title="${s.e ? '+' + s.e + ' ' : ''}${esc(d.name)} ×${s.n}"><span>${d.icon}</span>${s.e ? `<i class="en">+${s.e}</i>` : ''}${s.n > 1 ? `<b>${s.n}</b>` : ''}</div>`; }
function renderTrade(m: Extract<S2C, { t: 'trade' }>) {
  tradeOpen = m.open; $('trade').hidden = !m.open; if (!m.open) return;
  $('inv').hidden = false; renderInv();
  $('tr-with').textContent = m.with ?? ''; $('tr-mine').innerHTML = (m.mine ?? []).map((s, i) => tcell(s, i, true)).join(''); $('tr-theirs').innerHTML = (m.theirs ?? []).map((s, i) => tcell(s, i, false)).join('');
  $('tr-mine').querySelectorAll<HTMLElement>('[data-r]').forEach((el) => el.onclick = () => send({ t: 'trade', op: 'remove', idx: +el.dataset.r! }));
  const ad = $('tr-ad') as HTMLInputElement; if (document.activeElement !== ad) ad.value = String(m.myAdena ?? 0);
  $('tr-thad').textContent = (m.theirAdena ?? 0).toLocaleString(); $('tr-myok').textContent = m.myOk ? '✔ 확인함' : ''; $('tr-thok').textContent = m.theirOk ? '✔ 확인함' : '';
  ($('tr-ok') as HTMLButtonElement).textContent = m.myOk ? '상대 확인 기다리는 중…' : '확인';
}
($('tr-ad') as HTMLInputElement).onchange = () => send({ t: 'trade', op: 'adena', n: +($('tr-ad') as HTMLInputElement).value || 0 });
$('tr-ok').onclick = () => send({ t: 'trade', op: 'ok' }); $('tr-x').onclick = () => send({ t: 'trade', op: 'cancel' });
$('btn-pvp').onclick = () => send({ t: 'pvp', on: !me?.pvp });
$('tg-act').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.onclick = () => { const id = me?.target ?? 0; if (!id) return; const a = b.dataset.a;
  if (a === 'party') send({ t: 'party', op: 'invite', id }); else if (a === 'trade') send({ t: 'trade', op: 'req', id }); else if (a === 'clan') send({ t: 'clan', op: 'invite', id }); else send({ t: 'attack', id }); });
function banner(big: string, small: string) {
  const d = document.createElement('div'); d.className = 'banner'; d.innerHTML = `<b>${big}</b><span>${small}</span>`; document.body.appendChild(d); setTimeout(() => d.remove(), 2600);
}
function onEvent(ev: Ev) {
  const A = (id: number) => actors.get(id);
  const pos = (id: number) => { const a = A(id); return a ? a.root.position.clone() : new THREE.Vector3(); };
  switch (ev.k) {
    case 'swing': { const a = A(ev.a); a?.oneShot('attack', a.data.k === 'p' ? Math.max(1, me?.atkSpd ?? 1) : 1); if (a?.data.k === 'p') sfx('swing', 0.3); break; }
    case 'dmg': {
      const t = A(ev.t), a = A(ev.a);
      if (ev.miss) { floatText(t, '회피', 'miss'); break; }
      t?.oneShot('hit'); const mine = ev.a === myId, toMe = ev.t === myId;
      t?.flash(ev.crit ? 0xffffff : t.data.k === 'p' ? 0xff2010 : 0xff5030);
      if (t && ev.crit) fx.burst(t.root.position.clone().setY(t.root.position.y + t.height() * 0.6), 0xffc040);
      if ((mine && ev.crit) || (toMe && ev.v > (me?.maxHp ?? 100) * 0.12)) shake = Math.min(0.35, shake + (ev.crit ? 0.22 : 0.15));
      floatText(t, ev.v.toLocaleString(), (ev.crit ? 'crit ' : '') + (toMe ? 'hurt' : mine ? 'mine' : 'other'));
      if (mine) { chat('dmg', '', `${t?.data.name ?? ''}에게 ${ev.v.toLocaleString()}의 피해${ev.crit ? ' (크리티컬!)' : ''}`); sfx(ev.crit ? 'crit' : 'hit', 0.4); }
      if (t && !ev.skill && a) fx.particles(t.root.position.clone().setY(t.root.position.y + t.height() * 0.6), ev.crit ? 0xffd060 : 0xff6040, ev.crit ? 30 : 12, 1.2, 1, 380, 0.08);
      break; }
    case 'heal': floatText(A(ev.t), '+' + ev.v, 'heal'); break;
    case 'cast': { const a = A(ev.a); const sk = C.skills.get(ev.skill);
      a?.oneShot(sk?.anim === 'spin' ? 'spin' : sk?.anim === 'shoot' ? 'shoot' : sk?.anim === 'attack' ? 'attack' : 'cast', sk ? 1 : 1);
      if (a && (sk?.kind === 'magic' || sk?.kind === 'heal' || sk?.kind === 'buff' || !sk)) fx.castCircle(a.root.position, sk ? parseInt(sk.color.slice(1), 16) : 0xb05cff, Math.max(400, ev.ms), a.data.boss ? 4 : 1.5);
      else if (a) fx.ring(a.root.position, sk ? parseInt(sk.color.slice(1), 16) : 0xffd060, 0.5, 1.6, 300, 0.05);
      if (ev.a === myId) sfx('cast', 0.35); break; }
    case 'fx': { const a = A(ev.a);
      if (ev.fx.startsWith('enchant') || ev.fx === 'summon') { const p0 = pos(ev.a);
        if (ev.fx === 'enchant_fail') { fx.particles(p0.clone().setY(p0.y + 1), 0x6a6a7a, 40, 1.5, 0.6, 900, 0.16, false); fx.ring(p0, 0x8a2a2a, 0.3, 1.6, 600); if (ev.a === myId) sysMsg('강화 실패…'); }
        else if (ev.fx === 'summon') { fx.castCircle(p0, 0x9ef08f, 600, 1.4); fx.particles(p0.clone().setY(p0.y + 0.5), 0x9ef08f, 40, 1, 2, 800); }
        else { const big = ev.fx === 'enchant_great'; fx.pillar(p0, big ? 0xff7a1a : 0x7ab8ff, 1200, big ? 7 : 4); fx.burst(p0.clone().setY(p0.y + 1.2), big ? 0xffb040 : 0x9ad8ff); if (ev.a === myId) { sfx('levelup', 0.5); banner('강화 성공!', ''); } }
        break; } const sk = C.skills.get(ev.t === ev.a ? '' : ''); void sk;
      fx.play(ev.fx, pos(ev.a), () => pos(ev.t), a ? a.r : 0); break; }
    case 'die': { const a = A(ev.id); if (a?.data.k === 'm') { sfx('die', 0.4); fx.soul(a.root.position, a.height()); aggroSeen.delete(ev.id); } if (ev.id === myId) { $('death').hidden = false; } break; }
    case 'lvl': { const a = A(ev.id); if (a) fx.levelUp(a.root.position); if (ev.id === myId) { sysMsg(`레벨 업! Lv.${ev.lv}`); sfx('levelup', 0.6); banner(`LEVEL UP!`, `Lv.${ev.lv}`); } break; }
    case 'pick': { const d = A(ev.id); fx.sparkle(d ? d.root.position : pos(ev.by), d?.data.item === 'adena' ? 0xffd34a : 0x9fd8ff); if (ev.by === myId) sfx('pickup', 0.4); break; }
  }
}
function onMsg(m: S2C) {
  const now = performance.now();
  switch (m.t) {
    case 'err': $('lerr').textContent = m.msg; chat('sys', '', m.msg); break;
    case 'welcome': myId = m.id; me = m.me; $('login').hidden = true; $('hud').hidden = false; enterZone(m.zone.id); buildSlots(); chat('sys', '', `${m.zone.name}에 들어왔습니다. 땅을 누르면 이동, 몬스터를 한 번 누르면 선택, 한 번 더 누르면 공격합니다.`); break;
    case 'ask': askId = m.id; $('ask-t').textContent = m.text; $('ask').hidden = false; sfx('cast', 0.3); break;
    case 'party': renderParty(m.members); break;
    case 'clan': clanState = m; if (!$('clanw').hidden) renderClan(); break;
    case 'trade': renderTrade(m); break;
    case 'zone': enterZone(m.zone.id); sysMsg(m.zone.name); setTimeout(() => { const pl = actors.get(myId); if (pl) fx.teleport(pl.root.position); }, 350); break;
    case 'snap': {
      serverDt = serverDt ? serverDt * 0.9 + (now - performance.now()) * 0.1 : 0;
      const prevSkills = me?.skills.join(); me = m.me; if (prevSkills !== me.skills.join()) buildSlots();
      for (const e of m.add) { let a = actors.get(e.id); if (!a) { a = new Actor(e, C.models, tagsEl); actors.set(e.id, a); scene.add(a.root); a.samples = [{ t: now - 1, x: e.x, y: e.y, r: e.r }]; } a.push(e, now); }
      for (const ev of m.ev) onEvent(ev);
      for (const id of m.rm) { actors.get(id)?.dispose(); actors.delete(id); }
      renderMe(); break; }
    case 'inv': inv = m.items; equip = m.equip ?? {}; enc = m.enc ?? {}; renderSlots(); if (!$('inv').hidden) renderInv(); break;
    case 'chat': chat(m.ch, m.from, m.msg); if (m.ch === 'sys' && /쓰러뜨렸|레벨|배웠/.test(m.msg)) sysMsg(m.msg); break;
    case 'dialog': openDialog(m); break;
    case 'dead': $('death').hidden = false; break;
  }
}
function enterZone(id: string) {
  for (const a of actors.values()) a.dispose(); actors.clear(); world?.dispose(); closeDialog();
  const def = C.zones.get(id)!; world = buildWorld(def, scene); setLight(def); buildMinimap(); bgm(def);
}

// ---------- 로그인 ----------
let cls = 'human_fighter';
async function boot() {
  const [models, skills, items, zones, classes] = await Promise.all(['models', 'skills', 'items', 'zones', 'classes'].map((f) => fetch(`/content/${f}.json`).then((r) => r.json())));
  C.models = models; skills.forEach((s: SkillDef) => C.skills.set(s.id, s)); items.forEach((s: ItemDef) => { C.items.set(s.id, s); itemDefs.set(s.id, s); }); zones.forEach((z: ZoneDef) => C.zones.set(z.id, z)); C.classes = classes;
  $('classes').innerHTML = classes.map((k: ClassDef) => `<button data-c="${k.id}" class="${k.id === cls ? 'on' : ''}"><b>${k.name}</b><small>${esc(k.desc)}</small></button>`).join('');
  $('classes').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.onclick = () => { cls = b.dataset.c!; $('classes').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
  // 모델 미리 받기(진행 막대)
  const files = [...new Set(Object.values(C.models).map((m) => m.file))]; let done = 0;
  await Promise.all(files.map((f) => loadModel(f).catch(() => null).then(() => { done++; $('load').style.setProperty('--p', `${(100 * done) / files.length}%`); $('loadt').textContent = `모델 불러오는 중 ${done}/${files.length}`; })));
  $('loadt').textContent = '준비 완료'; ($('go') as HTMLButtonElement).disabled = false; ($('new') as HTMLButtonElement).disabled = false;
  const saved = localStorage.getItem('era-name'); if (saved) ($('u') as HTMLInputElement).value = saved;
}
function login(create: boolean) {
  const name = ($('u') as HTMLInputElement).value.trim(), pass = ($('p') as HTMLInputElement).value; localStorage.setItem('era-name', name);
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => send({ t: 'login', name, pass, create, cls });
  ws.onmessage = (e) => onMsg(JSON.parse(e.data));
  ws.onclose = () => { if (me) { chat('sys', '', '서버와 연결이 끊겼습니다. 새로고침 하세요.'); sysMsg('연결 끊김'); } };
}
$('go').onclick = () => login(false); $('new').onclick = () => login(true);
($('p') as HTMLInputElement).onkeydown = (e) => { if (e.key === 'Enter') login(false); };
boot();

// ---------- 메인 루프 ----------
const clock = new THREE.Clock(); const v3 = new THREE.Vector3();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, clock.getDelta()), now = performance.now(), renderT = now - INTERP;
  if (world) {
    world.update(now / 1000);
    for (const a of actors.values()) {
      a.update(dt, renderT, world.height);
      if (a.data.k === 'd' || a.data.k === 'n') continue;
      const near = camera.position.distanceToSquared(a.root.position) < 900;
      // 발걸음 먼지
      if (near && a.data.st === 'run' && now - (lastStep.get(a.data.id) ?? 0) > (a.data.boss ? 420 : 280)) { lastStep.set(a.data.id, now); fx.dust(a.root.position, a.data.boss ? 3 : Math.max(0.8, a.height() / 1.8)); }
      // 나를 노리기 시작한 몬스터 머리 위 '!'
      if (a.data.k === 'm' && a.data.st !== 'dead') { if (a.data.tg === myId && !aggroSeen.has(a.data.id)) { aggroSeen.add(a.data.id); floatText(a, '!', 'hurt'); } else if (a.data.tg !== myId) aggroSeen.delete(a.data.id); }
    }
    const pl = actors.get(myId);
    if (pl) {
      const tx = pl.x, ty = pl.root.position.y + 1.4, tz = pl.y;
      const cx = tx + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, cz = tz + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist;
      let cy = ty + Math.sin(cam.pitch) * cam.dist; cy = Math.max(cy, world.height(cx, cz) + 1.2);
      camera.position.lerp(v3.set(cx, cy, cz), 1 - Math.pow(0.0001, dt)); camera.lookAt(tx, ty, tz);
      if (shake > 0.002) { camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake; shake *= Math.pow(0.002, dt); }
      if (me?.buffs.length && now - lastAura > 220) { lastAura = now; fx.particles(pl.root.position.clone().setY(pl.root.position.y + 0.2 + Math.random()), 0xff9a4a, 3, 0.9, 1.4, 900, 0.06); }
      sun.target.position.set(tx, ty, tz); sun.position.copy(sun.target.position).add((sky.material.uniforms.sunPosition.value as THREE.Vector3).clone().multiplyScalar(60));
    }
    // 선택 고리
    const t = me?.target ? actors.get(me.target) : null;
    selRing.visible = !!t; if (t) { selRing.position.copy(t.root.position).setY(t.root.position.y + 0.05); const s = Math.max(0.7, t.height() * 0.45); selRing.scale.setScalar(s);
      (selRing.material as THREE.MeshBasicMaterial).color.set(t.data.k === 'm' ? 0xff4a3a : t.data.k === 'n' ? 0x6aff8a : 0x6ac8ff); }
    if (marker.visible) { const k = (now - markerT) / 600; marker.scale.setScalar(1 + k); (marker.material as THREE.MeshBasicMaterial).opacity = 1 - k; if (k > 1) marker.visible = false; }
    // 이름표
    for (const a of actors.values()) {
      v3.set(a.x, a.root.position.y + a.height() + 0.35, a.y); const d = camera.position.distanceTo(v3); v3.project(camera);
      const vis = v3.z < 1 && d < 36 && (a.data.k !== 'p' || a.data.id !== myId || true) && !(a.data.k === 'm' && a.data.st === 'dead' && now - a.dieAt > 2500);
      a.tag.style.display = vis ? '' : 'none'; if (vis) { a.tag.style.transform = `translate(${(v3.x + 1) / 2 * innerWidth}px, ${(1 - v3.y) / 2 * innerHeight}px) translate(-50%,-100%)`; a.tag.style.opacity = String(Math.min(1, (36 - d) / 8)); }
      a.tag.classList.toggle('sel', me?.target === a.data.id);
    }
    drawMinimap();
  }
  fx.update(); composer.render();
}
frame();
setInterval(() => send({ t: 'ping', c: Date.now() }), 5000);
(window as any).__era = { actors, get me() { return me; }, send, cam };
