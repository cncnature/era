import * as THREE from 'three';

/** 칼끝 궤적: 최근 (손잡이, 칼끝) 위치들을 이어 붙인 빛 띠. 시간이 지나면 꼬리부터 사라진다. */
export class Trail {
  static N = 18;
  mesh: THREE.Mesh; pts: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
  pos = new Float32Array(Trail.N * 2 * 3); col = new Float32Array(Trail.N * 2 * 3);
  constructor(scene: THREE.Scene, public color: THREE.Color, public life = 150) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const idx: number[] = []; for (let i = 0; i < Trail.N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  update(now: number, a: THREE.Vector3 | null, b: THREE.Vector3 | null) {
    if (a && b) this.pts.unshift({ a: a.clone(), b: b.clone(), t: now });
    this.pts = this.pts.filter((p) => now - p.t < this.life).slice(0, Trail.N);
    const n = this.pts.length; this.mesh.visible = n > 1; if (n < 2) return;
    for (let i = 0; i < n; i++) { const p = this.pts[i], k = 1 - (now - p.t) / this.life, edge = k * k;
      this.pos.set([p.a.x, p.a.y, p.a.z], i * 6); this.pos.set([p.b.x, p.b.y, p.b.z], i * 6 + 3);
      this.col.set([this.color.r * edge * 0.25, this.color.g * edge * 0.25, this.color.b * edge * 0.25], i * 6); this.col.set([this.color.r * edge, this.color.g * edge, this.color.b * edge], i * 6 + 3); }
    const g = this.mesh.geometry; g.setDrawRange(0, (n - 1) * 6); g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); }
}

/** 마법진 텍스처(한 번만 그린다): 겹원 + 룬 문자 + 별 모양 */
let runeTex: THREE.Texture | null = null;
export function runeTexture(): THREE.Texture {
  if (runeTex) return runeTex;
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!; g.translate(256, 256);
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 8;
  for (const [r, w] of [[240, 6], [222, 2], [160, 3], [146, 1.5], [70, 2]] as const) { g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
  g.lineWidth = 3; g.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i * 2 * Math.PI * 2) / 6 - Math.PI / 2; const x = Math.cos(a) * 160, y = Math.sin(a) * 160; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
  g.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i * 2 * Math.PI * 2) / 6 + Math.PI / 2; const x = Math.cos(a) * 160, y = Math.sin(a) * 160; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
  g.font = 'bold 22px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const runes = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.save(); g.rotate(a); g.fillText(runes[i], 0, -186); g.restore(); }
  runeTex = new THREE.CanvasTexture(c); runeTex.colorSpace = THREE.SRGBColorSpace; return runeTex;
}

/** 부드러운 원형 입자 텍스처 */
let dotTex: THREE.Texture | null = null;
export function dotTexture(): THREE.Texture {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); dotTex = new THREE.CanvasTexture(c); return dotTex;
}
