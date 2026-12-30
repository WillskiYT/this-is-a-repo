import * as THREE from 'three';
import { PHONE } from '../shared/config';
import { LETTERS, clock, type Call } from '../shared/night';
import { REGULARS } from '../shared/people';

/** The burner: a small grey brick on the desk that shakes and lights up. */
export class Phone {
  readonly root = new THREE.Group();
  readonly at = new THREE.Vector3(PHONE.x, PHONE.y, PHONE.z);
  private body = new THREE.Group(); private g: CanvasRenderingContext2D; private tex: THREE.CanvasTexture; private screen: THREE.MeshBasicMaterial; private key = '-'; private t = 0;
  private glow = new THREE.PointLight(0x9dff6a, 0, 1.6, 2);
  /** Each time it rings. */
  onRing = () => {};
  private rang = -1;
  /** The same phone in your hand, and in your friend's. */
  readonly mine: THREE.Object3D; readonly theirs: THREE.Object3D;

  constructor() {
    const c = document.createElement('canvas'); c.width = 168; c.height = 128;
    this.g = c.getContext('2d')!; this.tex = new THREE.CanvasTexture(c); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4;
    this.screen = new THREE.MeshBasicMaterial({ map: this.tex });
    const shell = new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.55 }), keys = new THREE.MeshStandardMaterial({ color: 0x9aa39c, roughness: 0.5 });
    const block = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; this.body.add(o); return o; };
    // Lying on its back: x across, z along, screen up.
    const s = new THREE.Shape(), W = 0.029, L = 0.066, r = 0.013;
    s.moveTo(-W + r, -L); s.lineTo(W - r, -L); s.quadraticCurveTo(W, -L, W, -L + r); s.lineTo(W, L - r); s.quadraticCurveTo(W, L, W - r, L); s.lineTo(-W + r, L); s.quadraticCurveTo(-W, L, -W, L - r); s.lineTo(-W, -L + r); s.quadraticCurveTo(-W, -L, -W + r, -L);
    const hull = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: true, bevelSize: 0.0025, bevelThickness: 0.0025, bevelSegments: 2, curveSegments: 5 }).rotateX(-Math.PI / 2).translate(0, 0.0025, 0), shell);
    hull.castShadow = hull.receiveShadow = true; this.body.add(hull);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.044, 0.0335).rotateX(-Math.PI / 2), this.screen); face.position.set(0, 0.0216, -0.031); this.body.add(face);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) block(0.0125, 0.003, 0.0085, (j - 1) * 0.0165, 0.0218, 0.014 + i * 0.013, keys);
    block(0.018, 0.003, 0.007, 0, 0.0218, 0.001, keys);
    const aerial = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0055, 0.03, 10).rotateX(Math.PI / 2), shell); aerial.position.set(0.019, 0.011, -0.08); this.body.add(aerial);
    this.body.scale.setScalar(1.7);                                // a little larger than life, or nobody finds it
    this.mine = this.body.clone(); this.theirs = this.body.clone(); this.mine.visible = this.theirs.visible = false;
    this.root.add(this.body, this.glow); this.glow.position.y = 0.22;
    this.root.position.set(PHONE.x, 0.797, PHONE.z); this.root.rotation.y = Math.PI + 0.25;
  }
  private draw(lit: boolean, lines: string[]) {
    const g = this.g; g.fillStyle = lit ? '#b7f06a' : '#3d4a2c'; g.fillRect(0, 0, 168, 128); g.fillStyle = lit ? '#14210a' : '#1d2514'; g.textAlign = 'center';
    lines.forEach((l, i) => { g.font = `700 ${i ? 27 : 36}px "Barlow Condensed", sans-serif`; g.fillText(l, 84, 40 + i * 36, 156); });
    this.tex.needsUpdate = true;
  }
  update(dt: number, call: Call | null, minutes: number, still: boolean) {
    const key = call ? `${call.who}${call.by}${call.due}` : `${Math.floor(minutes)}`;
    if (key !== this.key) {
      this.key = key;
      if (call) this.draw(true, [REGULARS[call.who].name, call.by < 0 ? 'calling' : `${call.boxes} ${call.boxes > 1 ? 'boxes' : 'box'}, ${call.grade ? LETTERS[call.grade] + ' or better' : 'any grade'}`, call.by < 0 ? '' : `by ${clock(call.due)}`]);
      else this.draw(false, [clock(minutes), 'no calls']);
    }
    const ringing = !!call && call.by < 0 && !still;
    this.t = ringing ? this.t + dt : 0;
    const beat = this.t % 2.4, buzz = ringing && beat < 1.3, n = ringing ? Math.floor(this.t / 2.4) : -1;
    if (n !== this.rang) { this.rang = n; if (n >= 0) this.onRing(); }
    this.body.rotation.y = buzz ? Math.sin(this.t * 95) * 0.05 : 0; this.body.position.y = buzz ? Math.abs(Math.sin(this.t * 80)) * 0.004 : 0;
    this.screen.color.setScalar(call ? (buzz ? 2.1 : 1.3) : 0.55);
    this.root.visible = !call || call.by < 0;
    this.glow.intensity = call ? (buzz ? 0.11 : 0.04) : 0;
  }
}
