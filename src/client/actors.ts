// 캐릭터·몬스터·NPC·떨어진 아이템을 3D 로 그리고, 상태에 맞는 동작을 튼다.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ModelDef } from '../shared/content';
import type { WireEnt, Act } from '../shared/protocol';

const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const gltfs = new Map<string, Promise<GLTF>>();
import { buildWeapon, attachWeapon } from './weapons';
import { Trail, runeTexture, dotTexture } from './vfx';
import type { ItemDef } from '../shared/content';
export const itemDefs = new Map<string, ItemDef>();

export function loadModel(file: string): Promise<GLTF> {
  if (!gltfs.has(file)) gltfs.set(file, loader.loadAsync('/assets/models/' + file).then((g) => {
    for (const c of g.animations) {                     // 앞에 빈 시간이 있는 클립을 0초부터 시작하게
      let t0 = Infinity; for (const tr of c.tracks) t0 = Math.min(t0, tr.times[0]);
      if (t0 > 0.05) { for (const tr of c.tracks) for (let i = 0; i < tr.times.length; i++) tr.times[i] -= t0; c.resetDuration(); }
    }
    return g;
  }));
  return gltfs.get(file)!;
}

interface Sample { t: number; x: number; y: number; r: number }
export class Actor {
  root = new THREE.Group(); body = new THREE.Group(); model: THREE.Object3D | null = null;
  mixer: THREE.AnimationMixer | null = null; clips = new Map<string, THREE.AnimationClip>();
  cur: THREE.AnimationAction | null = null; curName = ''; oneShotUntil = 0;
  wpnObj?: THREE.Object3D; wpnShown?: string;
  static fx: Effects | null = null; static scene: THREE.Scene | null = null;
  mats: { m: THREE.MeshStandardMaterial; e: THREE.Color }[] = []; flashT = 0; flashCol = new THREE.Color(); trail?: Trail; swingUntil = 0; lastSpark = 0;
  samples: Sample[] = []; x = 0; y = 0; r = 0; data: WireEnt; def?: ModelDef; staticKind?: string; baseScale = 1; ready = false;
  tag: HTMLDivElement; hpbar?: HTMLDivElement; lastSt: Act = 'idle'; dieAt = 0;
  constructor(e: WireEnt, public models: Record<string, ModelDef>, tags: HTMLElement) {
    this.data = e; this.x = e.x; this.y = e.y; this.r = e.r; this.root.add(this.body);
    this.tag = document.createElement('div'); this.tag.className = 'nmtag ' + e.k + (e.boss ? ' boss' : '');
    tags.appendChild(this.tag); this.updateTag();
    if (e.k === 'd') this.makeDrop(); else this.load(e.model);
  }
  updateTag() {
    const e = this.data;
    if (e.k === 'd') this.tag.innerHTML = `<span class="it">${e.name}${e.n && e.n > 1 ? ' ×' + e.n.toLocaleString() : ''}</span>`;
    else if (e.k === 'n') this.tag.innerHTML = `<small>${e.title ?? ''}</small><br>${e.name}`;
    else if (e.k === 'm') this.tag.innerHTML = `${e.name} <small>Lv.${e.lv}</small>${e.hp < 100 && e.st !== 'dead' ? `<i class="hb"><b style="width:${e.hp}%"></b></i>` : ''}`;
    else if (e.k === 'e') this.tag.innerHTML = `${e.name}<small style="display:block;font-size:9px;opacity:.7">${e.owner ?? ''}</small>`;
    else { this.tag.innerHTML = `${e.clan ? `<span class="cl">🛡 ${e.clan}</span>` : ''}${e.name}`; this.tag.classList.toggle('pvp', !!e.pvp); }
  }
  async load(key: string) {
    const def = this.models[key]; if (!def) return; this.def = def; this.staticKind = def.static;
    const g = await loadModel(def.file); const m = SkeletonUtils.clone(g.scene);
    m.traverse((o) => { const mesh = o as THREE.Mesh; if (!mesh.isMesh) return; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      if (def.hide?.some((h) => o.name.includes(h))) o.visible = false;
      if (def.tint || this.data.tint) { const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const tinted = mats.map((mt) => { const c = (mt as THREE.MeshStandardMaterial).clone(); c.color.multiply(new THREE.Color(this.data.tint ?? def.tint)); return c; }); mesh.material = Array.isArray(mesh.material) ? tinted : tinted[0]; } });
    // 맞을 때 번쩍이게: 이 개체만의 재질 복사본(공유 재질이면 같은 몬스터가 다 같이 번쩍임)
    if (this.data.k === 'p' || this.data.k === 'm') m.traverse((o) => { const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
      const list = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((mt) => (mt as THREE.MeshStandardMaterial).clone());
      mesh.material = Array.isArray(mesh.material) ? list : list[0]; for (const mt of list) if (mt.emissive) this.mats.push({ m: mt, e: mt.emissive.clone() }); });
    // 키 맞추기: 기본 자세 상자 높이를 모델 정의 키(m)로
    this.mixer = new THREE.AnimationMixer(m); for (const c of g.animations) this.clips.set(c.name, c);
    const idle = def.anims.idle && this.clips.get(def.anims.idle); if (idle) { this.mixer.clipAction(idle).play(); this.mixer.update(0.01); }
    m.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(m, true); const hgt = Math.max(0.2, box.max.y - box.min.y);
    this.baseScale = (def.scale * (this.data.scale ?? 1)) / hgt; m.scale.setScalar(this.baseScale); m.position.y = -box.min.y * this.baseScale;
    this.model = m; this.body.add(m); this.ready = true; this.wpnShown = undefined; this.syncWeapon(); this.cur = null; this.curName = ''; this.play(this.data.st, true);
  }
  /** 장착 무기가 바뀌면 손에 쥔 모형을 갈아 끼운다 */
  syncWeapon() {
    const key = (this.data.wpn ?? '') + '+' + (this.data.wpnE ?? 0);
    if (!this.model || this.data.k !== 'p' || this.wpnShown === key) return;
    this.wpnShown = key; this.wpnObj?.removeFromParent(); this.wpnObj = undefined;
    const it = this.data.wpn ? itemDefs.get(this.data.wpn) : undefined; if (!it) return;
    const w = buildWeapon(/staff/.test(it.id) ? 'staff' : 'sword', it.grade ?? 'N', this.data.wpnE ?? 0);
    if (attachWeapon(this.model, w)) this.wpnObj = w;
  }
  makeDrop() {
    const gold = this.data.item === 'adena';
    const mesh = gold ? new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 16), new THREE.MeshStandardMaterial({ color: 0xffd34a, metalness: 0.9, roughness: 0.25, emissive: 0x6a4a00 }))
      : new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), new THREE.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.3, roughness: 0.3, emissive: 0x204a7a }));
    mesh.position.y = 0.3; mesh.castShadow = true; this.body.add(mesh); this.ready = true;
  }
  clipFor(st: Act): string | undefined {
    const a = this.def?.anims; if (!a) return;
    return st === 'run' ? a.run : st === 'dead' ? a.die : st === 'cast' ? a.cast : st === 'sit' ? (a.sitIdle ?? a.idle) : st === 'atk' ? undefined : a.idle;
  }
  play(st: Act | string, force = false, fade = 0.18) {
    if (!this.mixer || !this.def) return;
    const name = typeof st === 'string' && this.clips.has(st) ? st : this.clipFor(st as Act); if (!name || (!force && name === this.curName)) return;
    const clip = this.clips.get(name); if (!clip) return;
    const act = this.mixer.clipAction(clip); act.reset(); act.enabled = true; act.setEffectiveWeight(1); act.setEffectiveTimeScale(1);
    const once = st === 'dead'; act.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); act.clampWhenFinished = once;
    if (this.cur && this.cur !== act) act.crossFadeFrom(this.cur, fade, false); act.play(); this.cur = act; this.curName = name;
  }
  /** 한 번 재생하는 동작(공격·피격·시전). 끝나면 상태 동작으로 돌아간다 */
  oneShot(kind: 'attack' | 'hit' | 'cast' | 'shoot' | 'spin', speed = 1) {
    if (!this.mixer || !this.def || this.data.st === 'dead') return;
    const a = this.def.anims; const list = kind === 'attack' ? a.attack : undefined;
    const name = list?.length ? list[Math.floor(Math.random() * list.length)] : kind === 'hit' ? a.hit : kind === 'spin' ? (a.spin ?? a.attack?.[0]) : kind === 'shoot' ? a.shoot : a.cast;
    const clip = name && this.clips.get(name); if (!clip) return;
    if (kind === 'hit' && this.now() < this.oneShotUntil) return;                 // 공격 중엔 피격 동작 생략
    // 긴 연속 공격 동작은 다음 타격 전에 끝나도록 빨리 재생(안 그러면 앞부분만 반복돼 멈춘 것처럼 보임)
    speed = Math.max(speed, clip.duration / (kind === 'attack' ? 0.7 : kind === 'spin' ? 1.4 : 99));
    const act = this.mixer.clipAction(clip); act.reset(); act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; act.setEffectiveTimeScale(speed);
    if (this.cur && this.cur !== act) act.crossFadeFrom(this.cur, 0.08, false); act.play(); this.cur = act; this.curName = name!;
    this.oneShotUntil = this.now() + (clip.duration / speed) * 1000 * (kind === 'hit' ? 0.7 : 0.92);
    if ((kind === 'attack' || kind === 'spin') && this.wpnObj) this.swingUntil = this.oneShotUntil;
  }
  flash(color: number) { this.flashT = this.now(); this.flashCol.set(color); }
  now() { return performance.now(); }
  push(e: WireEnt, t: number) {
    const prevSt = this.data.st; const hpChanged = e.hp !== this.data.hp || e.st !== this.data.st || e.pvp !== this.data.pvp || e.clan !== this.data.clan;
    this.data = e; this.samples.push({ t, x: e.x, y: e.y, r: e.r }); if (this.samples.length > 20) this.samples.shift();
    if (hpChanged) this.updateTag();
    this.syncWeapon();
    if (e.st === 'dead' && prevSt !== 'dead') { this.dieAt = this.now(); this.oneShotUntil = 0; this.play('dead', true, 0.1); }
    else if (prevSt === 'dead' && e.st !== 'dead') { this.dieAt = 0; this.body.visible = true; this.body.position.y = 0; this.samples = [{ t, x: e.x, y: e.y, r: e.r }]; this.x = e.x; this.y = e.y; }
  }
  update(dt: number, renderT: number, height: (x: number, y: number) => number) {
    // 보간(서버 스냅샷 110ms 뒤)
    const s = this.samples; let a = s[0], b = s[s.length - 1];
    for (let i = 0; i < s.length - 1; i++) if (s[i].t <= renderT && s[i + 1].t >= renderT) { a = s[i]; b = s[i + 1]; break; }
    if (a && b) { const k = b.t === a.t ? 1 : Math.min(1, Math.max(0, (renderT - a.t) / (b.t - a.t))); this.x = a.x + (b.x - a.x) * k; this.y = a.y + (b.y - a.y) * k;
      let dr = b.r - a.r; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); const tr = a.r + dr * k; let d2 = tr - this.r; d2 = Math.atan2(Math.sin(d2), Math.cos(d2)); this.r += d2 * Math.min(1, dt * 12); }
    this.root.position.set(this.x, height(this.x, this.y), this.y); this.body.rotation.y = this.r;
    const t = this.now();
    if (this.data.k === 'd') { this.body.rotation.y += dt * 2; this.body.position.y = Math.sin(t / 300) * 0.05; return; }
    if (this.mixer) {
      if (t >= this.oneShotUntil && this.data.st !== 'dead') { const want = this.clipFor(this.data.st === 'atk' ? 'idle' : this.data.st); if (want && want !== this.curName) this.play(this.data.st === 'atk' ? 'idle' : this.data.st); }
      const moving = this.data.st === 'run'; if (this.cur && moving && this.curName === this.def?.anims.run) this.cur.setEffectiveTimeScale(1.05);
      this.mixer.update(dt);
    }
    // 맞은 순간 붉게/하얗게 번쩍
    if (this.mats.length && this.flashT) { const k = Math.max(0, 1 - (t - this.flashT) / 160); for (const { m, e } of this.mats) m.emissive.copy(e).lerp(this.flashCol, k); if (!k) this.flashT = 0; }
    // 무기: 휘두를 때 칼끝 궤적, A·S 등급은 칼날에서 불꽃이 튄다, 지팡이 구슬은 맥동
    const w = this.wpnObj;
    if (w && Actor.scene) {
      const ud = w.userData as { base: number; tip: number; glow: number; grade: string; orb?: THREE.Mesh };
      const swinging = t < this.swingUntil;
      if (swinging || this.trail) {
        if (!this.trail) this.trail = new Trail(Actor.scene, new THREE.Color(ud.glow).lerp(new THREE.Color(0xffffff), 0.35), 160);
        this.trail.update(t, swinging ? w.localToWorld(new THREE.Vector3(0, ud.base, 0)) : null, swinging ? w.localToWorld(new THREE.Vector3(0, ud.tip, 0)) : null);
      }
      if ((ud.grade === 'A' || ud.grade === 'S' || ud.grade === 'B') && Actor.fx && t - this.lastSpark > (ud.grade === 'S' ? 90 : 200) && this.data.st !== 'dead') {
        this.lastSpark = t; const p = w.localToWorld(new THREE.Vector3(0, ud.base + Math.random() * (ud.tip - ud.base), 0));
        Actor.fx.particles(p, ud.glow, 2, 0.15, 0.5, 700, 0.07);
      }
      if (ud.orb) { const mt = ud.orb.material as THREE.MeshStandardMaterial; mt.emissiveIntensity = 1.2 + Math.sin(t / 220) * 0.5; }
    }
    if (this.staticKind && this.model) {                               // 뼈대 없는 모델: 몸 흔들기로 생동감
      const k = t / 1000, st = this.data.st, m = this.model;
      if (st === 'dead') { m.rotation.z = Math.min(Math.PI / 2, (t - this.dieAt) / 300); }
      else { m.rotation.z = 0; const run = st === 'run' ? 1 : 0, atk = t < this.oneShotUntil ? 1 : 0;
        m.position.y = (m.position.y * 0.9) + 0.1 * (Math.abs(Math.sin(k * (run ? 9 : 2))) * (run ? 0.12 : 0.03) * this.def!.scale + atk * 0.15);
        m.rotation.x = atk ? -Math.sin((this.oneShotUntil - t) / 120) * 0.25 : Math.sin(k * 2) * 0.02; m.scale.setScalar(this.baseScale * (1 + Math.sin(k * 2.5) * 0.015)); }
    }
    if (this.data.st === 'dead' && this.dieAt && t - this.dieAt > 3500 && this.data.k === 'm') { this.body.position.y = -Math.min(1.5, (t - this.dieAt - 3500) / 1500); }
  }
  height(): number { return (this.def?.scale ?? 0.5) * (this.data.scale ?? 1); }
  dispose() { this.trail?.dispose(); this.tag.remove(); this.root.removeFromParent(); this.mixer?.stopAllAction(); }
}

// ---------- 효과 ----------
interface Fx { obj: THREE.Object3D; t0: number; life: number; tick: (k: number, o: THREE.Object3D) => void }
export class Effects {
  list: Fx[] = [];
  constructor(public scene: THREE.Scene) {}
  add(obj: THREE.Object3D, life: number, tick: Fx['tick']) { this.scene.add(obj); this.list.push({ obj, t0: performance.now(), life, tick }); }
  update() { const n = performance.now(); this.list = this.list.filter((f) => { const k = (n - f.t0) / f.life; if (k >= 1) { f.obj.removeFromParent(); f.obj.traverse((o: any) => { o.geometry?.dispose?.(); }); return false; } f.tick(k, f.obj); return true; }); }
  glowMat(color: number, op = 1) { return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }); }
  particles(pos: THREE.Vector3, color: number, n: number, spread: number, up: number, life: number, size = 0.12, additive = true) {
    const g = new THREE.BufferGeometry(); const p = new Float32Array(n * 3), v: number[] = [];
    for (let i = 0; i < n; i++) { p.set([pos.x, pos.y, pos.z], i * 3); v.push((Math.random() - 0.5) * spread, Math.random() * up, (Math.random() - 0.5) * spread); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size: size * 2.2, map: dotTexture(), transparent: true, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false }));
    this.add(pts, life, (k) => { const a = g.attributes.position as THREE.BufferAttribute; for (let i = 0; i < n; i++) a.setXYZ(i, pos.x + v[i * 3] * k, pos.y + v[i * 3 + 1] * k - k * k * 0.3, pos.z + v[i * 3 + 2] * k); a.needsUpdate = true; (pts.material as THREE.PointsMaterial).opacity = 1 - k; });
  }
  ring(pos: THREE.Vector3, color: number, r0: number, r1: number, life: number, y = 0.05) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), this.glowMat(color)); m.rotation.x = -Math.PI / 2; m.position.copy(pos).setY(pos.y + y);
    this.add(m, life, (k, o) => { o.scale.setScalar(r0 + (r1 - r0) * k); ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k; });
  }
  bolt(from: THREE.Vector3, to: () => THREE.Vector3, color: number, life: number, size = 0.22) {
    const g = new THREE.Group(); const core = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 12), this.glowMat(0xffffff)); const halo = new THREE.Mesh(new THREE.SphereGeometry(size * 2.2, 12, 12), this.glowMat(color, 0.6));
    const light = new THREE.PointLight(color, 6, 6, 2); g.add(core, halo, light);
    this.add(g, life, (k, o) => { const t = to(); o.position.lerpVectors(from, t, k); o.position.y += Math.sin(k * Math.PI) * 0.6; });
    setTimeout(() => this.particles(to(), color, 40, 2.2, 1.6, 600), life);
  }
  slash(pos: THREE.Vector3, rotY: number, color: number) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.05, 6, 32, Math.PI * 0.9), this.glowMat(color)); m.position.copy(pos).setY(pos.y + 1.1);
    m.rotation.set(0.6, rotY, Math.random() * 0.8 - 0.4); this.add(m, 260, (k, o) => { o.rotation.y = rotY + k * 1.2; ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k; o.scale.setScalar(1 + k * 0.3); });
  }
  pillar(pos: THREE.Vector3, color: number, life = 1200, h = 6) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, h, 24, 1, true), this.glowMat(color, 0.5)); m.position.copy(pos).setY(pos.y + h / 2);
    this.add(m, life, (k, o) => { o.scale.set(1 - k * 0.6, 1, 1 - k * 0.6); ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k); });
    this.particles(pos.clone().setY(pos.y + 0.2), color, 80, 1.6, 5, life, 0.1);
  }
  /** 발밑에서 돌며 커졌다 사라지는 마법진 */
  castCircle(pos: THREE.Vector3, color: number, ms: number, size = 1.4) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: runeTexture(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.copy(pos).setY(pos.y + 0.06);
    this.add(m, Math.max(350, ms + 250), (k, o) => { const intro = Math.min(1, k * 5); o.scale.setScalar(size * (0.4 + 0.6 * intro)); o.rotation.z = k * 2.4;
      ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = k > 0.8 ? (1 - k) * 5 : 0.9; });
    this.particles(pos.clone().setY(pos.y + 0.1), color, 24, 1.6, 1.8, Math.max(500, ms), 0.06);
  }
  /** 치명타: 하얀 섬광 구 + 충격파 고리 */
  burst(pos: THREE.Vector3, color: number) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), this.glowMat(0xffffff, 0.9)); s.position.copy(pos);
    this.add(s, 220, (k, o) => { o.scale.setScalar(0.4 + k * 1.8); ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k); });
    const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40), this.glowMat(color)); r.position.copy(pos); r.lookAt(pos.clone().add(new THREE.Vector3(0, 1, 0.4)));
    this.add(r, 320, (k, o) => { o.scale.setScalar(0.3 + k * 2.2); ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - k; });
    this.particles(pos, color, 40, 3, 1.6, 500, 0.09);
  }
  levelUp(pos: THREE.Vector3) {
    this.pillar(pos, 0xffd060, 1800, 9); this.castCircle(pos, 0xffd060, 1400, 2.6);
    for (let i = 0; i < 3; i++) setTimeout(() => this.ring(pos, 0xfff0a0, 0.4, 4 + i, 700, 0.1 + i * 0.6), i * 180);
    this.particles(pos.clone().setY(pos.y + 1), 0xfff0a0, 120, 3, 5, 1600, 0.08);
  }
  teleport(pos: THREE.Vector3) { this.pillar(pos, 0x7ac8ff, 1000, 5); this.castCircle(pos, 0x7ac8ff, 700, 1.8); }
  /** 몬스터가 쓰러질 때 영혼처럼 피어오르는 연기 */
  soul(pos: THREE.Vector3, h: number) {
    this.particles(pos.clone().setY(pos.y + h * 0.4), 0x2a2030, 26, 1.4 * Math.max(1, h / 2), 0.9, 1100, 0.22, false);
    this.particles(pos.clone().setY(pos.y + h * 0.5), 0xb090ff, 18, 0.6, 2.6, 1500, 0.08);
  }
  dust(pos: THREE.Vector3, big = 1) { this.particles(pos.clone().setY(pos.y + 0.05), 0x8a7a60, 4, 0.5 * big, 0.35, 520, 0.14 * big, false); }
  sparkle(pos: THREE.Vector3, color = 0xffe08a) { this.particles(pos.clone().setY(pos.y + 0.3), color, 22, 0.8, 1.6, 650, 0.07); this.ring(pos, color, 0.2, 0.9, 350); }
  play(fx: string, from: THREE.Vector3, to: () => THREE.Vector3, rotY: number) {
    const col: Record<string, number> = { slash_gold: 0xffd060, slash_red: 0xff5a3a, bolt_wind: 0x9ad8ff, bolt_ice: 0x7ad0ff, bolt_dark: 0xb05cff, bolt_poison: 0x7aff5a, heal: 0x60ff90, buff_red: 0xff6a3a, buff_blue: 0x6a8aff, whirl: 0xb08aff, flare: 0xff7a3a, wave_dark: 0xa040ff, breath_fire: 0xff6020 };
    const c = col[fx] ?? 0xffffff;
    if (fx.startsWith('slash')) this.slash(to(), rotY, c);
    else if (fx.startsWith('bolt')) this.bolt(from.clone().setY(from.y + 1.3), () => to().clone().setY(to().y + 1.0), c, 320);
    else if (fx === 'heal') this.particles(to(), c, 70, 1.2, 2.6, 900, 0.1), this.ring(to(), c, 0.3, 1.4, 700);
    else if (fx.startsWith('buff')) this.ring(to(), c, 0.4, 1.6, 900), this.particles(to(), c, 50, 1, 3, 900);
    else if (fx === 'whirl') this.ring(from, c, 0.6, 3.4, 450, 0.8), this.ring(from, 0xffffff, 0.4, 3, 380, 1.1);
    else if (fx === 'flare' || fx === 'wave_dark') { this.ring(to(), c, 0.5, fx === 'wave_dark' ? 5 : 3.2, 600); this.particles(to().clone().setY(to().y + 0.6), c, 120, 5, 3, 800, 0.16);
      const s = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 20), this.glowMat(c, 0.7)); s.position.copy(to()).setY(to().y + 0.8); this.add(s, 450, (k, o) => { o.scale.setScalar(0.3 + k * 2.5); ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k); }); }
    else if (fx === 'breath_fire') { const dir = to().clone().sub(from); for (let i = 0; i < 6; i++) setTimeout(() => this.bolt(from.clone().setY(from.y + 3), () => to().clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0.5, (Math.random() - 0.5) * 2)), c, 380, 0.35), i * 70); void dir; }
  }
}
