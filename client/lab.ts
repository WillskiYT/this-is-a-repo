import * as THREE from 'three';
import { LINE, POSTS } from '../shared/config';
import { swirling, vialAt, type Line } from '../shared/line';
import { damp } from './avatar';
import { Stream } from './stream';
import { canvasTexture } from './textures';

const FONT = '"Barlow Condensed", sans-serif', V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TOP = 0.9, AT = POSTS.lab.at, N = LINE.lab.vials.length;
export const VIAL_COLORS = [0x5f7f9c, 0xff4f9a, 0xf2b81f, 0x7a3cf0, 0x2fae5a, 0xff6a1f];
/** Three on each side of the flask. */
export const vialSpot = (i: number) => V(AT.x + (i < N / 2 ? i - N / 2 - 0.05 : i - N / 2 + 1.05) * 0.165, TOP, AT.z - (Math.abs(i - (N - 1) / 2) < 1 ? 0.05 : 0));
const FLASK = V(AT.x, TOP, AT.z + 0.03), NECK = 0.215, RED = new THREE.Color(0x9a0c2e);

/** The chemistry bench: six vials with questionable names, a flask, and the card that says what goes in. */
export class LabView {
  readonly root = new THREE.Group();
  readonly noise = { pour: 0, swirl: 0 };
  private vials: { root: THREE.Group; juice: THREE.Mesh; mat: THREE.MeshStandardMaterial; lift: number; tilt: number; left: number }[] = [];
  private flask = new THREE.Group(); private juice: THREE.Mesh; private vortex: THREE.Mesh; private mix = new THREE.MeshStandardMaterial({ roughness: 0.15 }); private level = 0; private levelKey = ''; private hue = new THREE.Color();
  private stream = new Stream(); private bubbles: THREE.InstancedMesh; private smoke: THREE.InstancedMesh; private smokeT = 9; private angle = 0; private speed = 0; private t = 0;
  private card: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; key: string };

  constructor() {
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xdff0f5, transparent: true, opacity: 0.2, roughness: 0.04, clearcoat: 1, depthWrite: false, envMapIntensity: 3, side: THREE.DoubleSide });
    const lathe = (p: number[][], n = 28) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), n);
    const body = lathe([[0, 0.002], [0.036, 0.002], [0.04, 0.008], [0.04, 0.098], [0.033, 0.112], [0.019, 0.122], [0.019, 0.142], [0.023, 0.144], [0.023, 0.15]]), inside = new THREE.CylinderGeometry(0.036, 0.036, 0.095, 22).translate(0, 0.0475, 0);
    LINE.lab.vials.forEach((name, i) => {
      const root = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: VIAL_COLORS[i], emissive: VIAL_COLORS[i], emissiveIntensity: 0.18, roughness: 0.2 }), juice = new THREE.Mesh(inside, mat), shell = new THREE.Mesh(body, glass);
      const words = name.split(' '), tex = canvasTexture(256, 160, (g) => {
        g.fillStyle = '#efe6cf'; g.fillRect(0, 0, 256, 160); g.fillStyle = `#${VIAL_COLORS[i].toString(16).padStart(6, '0')}`; g.fillRect(0, 0, 256, 20); g.fillStyle = '#17181a'; g.textAlign = 'center'; g.font = `700 ${words.length > 1 ? 60 : 72}px ${FONT}`;
        const lines = words.length > 2 ? [words.slice(0, 2).join(' '), words.slice(2).join(' ')] : words; lines.forEach((w, k) => g.fillText(w, 128, lines.length > 1 ? 78 + k * 60 : 112));
      });
      const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.0408, 0.0408, 0.062, 16, 1, true, -1.05, 2.1).translate(0, 0.052, 0), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 }));
      juice.position.y = 0.006; shell.renderOrder = 2; juice.castShadow = tag.castShadow = true;
      root.add(juice, shell, tag); root.position.copy(vialSpot(i)); this.root.add(root); this.vials.push({ root, juice, mat, lift: 0, tilt: 0, left: 1 });
    });
    const shell = new THREE.Mesh(lathe([[0, 0.002], [0.074, 0.002], [0.08, 0.01], [0.076, 0.026], [0.026, 0.145], [0.024, NECK - 0.01], [0.031, NECK]], 36), glass); shell.renderOrder = 3;
    this.juice = new THREE.Mesh(new THREE.BufferGeometry(), this.mix); this.vortex = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 28, 1, true).rotateX(Math.PI).translate(0, -0.5, 0), this.mix); this.mix.side = THREE.DoubleSide;
    this.bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(0.004, 8, 6), new THREE.MeshStandardMaterial({ color: 0xffe3ea, roughness: 0.1, transparent: true, opacity: 0.7 }), 12); this.bubbles.frustumCulled = false;
    this.flask.add(this.juice, this.vortex, this.bubbles, shell); this.flask.position.copy(FLASK); this.root.add(this.flask, this.stream.root);
    const puff = canvasTexture(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 1, 32, 32, 31); r.addColorStop(0, 'rgba(255,255,255,.8)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    this.smoke = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: puff, color: 0x7d9a62, transparent: true, opacity: 0.4, depthWrite: false }), 14); this.smoke.frustumCulled = false; this.smoke.renderOrder = 6; this.smoke.visible = false; this.root.add(this.smoke);
    // The card, leaning against the wall behind the bench.
    const c = document.createElement('canvas'); c.width = 640; c.height = 400; const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; this.card = { g: c.getContext('2d')!, tex, key: '' };
    const card = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.375), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.22 })); card.position.set(AT.x, 1.12, -8.6); card.rotation.x = -0.22; this.root.add(card);
  }

  private drawCard(l: Line) {
    const b = l.lab, key = `${b.want}|${b.got}|${b.stock > 0}`;
    if (key === this.card.key) return;
    this.card.key = key;
    const g = this.card.g; g.fillStyle = '#efe6cf'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#a3262a'; g.fillRect(0, 0, 640, 74); g.fillStyle = '#f7efdc'; g.font = `700 50px ${FONT}`; g.textAlign = 'left'; g.fillText('Regret Extract, in this order', 24, 55);
    b.want.forEach((v, i) => {
      const y = 146 + i * 76, done = i < b.got.length; g.globalAlpha = done ? 0.4 : 1;
      g.fillStyle = `#${VIAL_COLORS[v].toString(16).padStart(6, '0')}`; g.fillRect(28, y - 46, 54, 58); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `700 46px ${FONT}`; g.fillText(String(i + 1), 55, y);
      g.fillStyle = '#17181a'; g.textAlign = 'left'; g.font = `700 58px ${FONT}`; g.fillText(LINE.lab.vials[v], 104, y + 4); if (done) { g.fillRect(100, y - 18, g.measureText(LINE.lab.vials[v]).width + 8, 6); }
      g.globalAlpha = 1;
    });
    g.fillStyle = swirling(l) ? '#a3262a' : '#6b6353'; g.font = `600 40px ${FONT}`; g.fillText(b.stock > 0 ? 'There is still some left in the bottle' : 'then swirl until it looks sorry', 28, 374); this.card.tex.needsUpdate = true;
  }
  /** Something went wrong in the flask. */
  fizz() { this.smokeT = 0; this.level = 0; }
  /** Where both hands go. */
  grips(l: Line): [THREE.Vector3, THREE.Vector3] {
    const w = l.work[Math.max(0, l.posts.indexOf('lab'))], neck = this.flask.localToWorld(V(0, 0.15, 0.03));
    if (swirling(l)) return [neck.clone().add(V(-0.05, -0.05, 0.02)), neck.add(V(0.045, 0.02, 0.02))];
    const i = vialAt(this.pick ?? w.x), v = this.vials[i], hold = v.root.localToWorld(V(0, 0.06, 0)).add(V(0, 0, 0.05)), right = i >= N / 2;
    return right ? [neck.add(V(-0.04, -0.03, 0.02)), hold] : [hold, neck.add(V(0.04, -0.03, 0.02))];
  }
  private pick: number | null = null;

  /** `own`: what our own hands do at the bench right now, or null when it is not us. */
  update(dt: number, l: Line, own: { x: number; y: number; on: boolean } | null, camera: THREE.Vector3) {
    const t = (this.t += dt), b = l.lab, slot = l.posts.indexOf('lab'), w = own ?? (slot >= 0 ? l.work[slot] : null), stir = swirling(l); this.pick = own ? own.x : null;
    const held = w && !stir ? vialAt(w.x) : -1; let flow: number | null = null;
    this.vials.forEach((v, i) => {
      const home = vialSpot(i), used = b.got.includes(i), mine = i === held && !used, pour = mine && w!.on, side = i < N / 2 ? -1 : 1;
      v.lift = damp(v.lift, pour ? 1 : 0, pour ? 13 : 9, dt); v.tilt = damp(v.tilt, pour ? 1 : 0, pour ? 9 : 14, dt); v.left = damp(v.left, used ? 0.02 : mine ? 1 - b.dose * 0.98 : 1, used ? 12 : 8, dt);
      const over = V(FLASK.x + side * 0.105, FLASK.y + NECK + 0.05, FLASK.z), p = home.clone().lerp(over, v.lift); p.y += Math.sin(v.lift * Math.PI) * 0.05 + (mine && !pour ? 0.022 : 0) * (1 - v.lift);
      v.root.position.copy(p); v.root.rotation.z = side * v.tilt * (1.55 + (1 - v.left) * 0.35); v.mat.emissiveIntensity = damp(v.mat.emissiveIntensity, mine ? 0.6 : 0.16, 12, dt); v.juice.scale.set(1, Math.max(0.03, v.left), 1); v.juice.visible = v.left > 0.03;
      if (pour && v.tilt > 0.72 && v.left > 0.04) flow = i;
    });
    // Two hands on the flask: it goes where the mouse goes.
    const x = stir && w ? w.x : 0, y = stir && w ? w.y : 0, now = Math.atan2(y, x), turned = Math.atan2(Math.sin(now - this.angle), Math.cos(now - this.angle)); this.angle = now;
    this.speed = damp(this.speed, stir && w && dt > 0 ? Math.min(1, Math.abs(turned) / dt / 7) : 0, 4, dt);
    this.flask.position.set(FLASK.x + x * 0.045, FLASK.y + (stir && w ? 0.05 : 0), FLASK.z + y * 0.035); this.flask.rotation.set(y * 0.14, 0, -x * 0.14); this.flask.updateMatrixWorld();

    const want = stir ? 1 : (b.got.length + (held >= 0 && !b.got.includes(held) ? b.dose : 0)) / LINE.lab.order; this.level = damp(this.level, want, 7, dt);
    if (b.got.length || flow !== null) { const c = new THREE.Color(0, 0, 0), all = flow === null || b.got.includes(flow) ? b.got : [...b.got, flow]; all.forEach((i) => c.add(new THREE.Color(VIAL_COLORS[i]))); c.multiplyScalar(1 / all.length); if (stir) c.lerp(RED, THREE.MathUtils.smoothstep(b.swirl, 0.1, 0.9)); this.hue.lerp(c, 1 - Math.exp(-5 * dt)); }
    this.mix.color.copy(this.hue); this.mix.emissive.copy(this.hue).multiplyScalar(0.22 + 0.25 * b.swirl);
    const h = 0.012 + this.level * 0.1, rim = (yy: number) => (yy < 0.026 ? 0.073 : 0.073 - (yy - 0.026) * 0.42), key = h.toFixed(3); this.juice.visible = this.vortex.visible = this.level > 0.02;
    if (key !== this.levelKey) { this.levelKey = key; this.juice.geometry.dispose(); this.juice.geometry = new THREE.LatheGeometry([[0, 0.006], [0.07, 0.006], [rim(Math.min(h, 0.026)), Math.min(h, 0.026)], [rim(h), h]].map(([r, yy]) => new THREE.Vector2(r, yy)), 28); }
    this.vortex.position.y = h; this.vortex.scale.set(rim(h), 0.004 + this.speed * 0.055, rim(h)); this.vortex.rotation.y = -now;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), busy = stir ? 0.4 + this.speed : 0;
    for (let i = 0; i < 12; i++) { const f = (t * (0.5 + (i % 5) * 0.13) + i * 0.37) % 1, a = i * 2.4 + t * this.speed * 6, r = (0.25 + (i % 4) * 0.2) * rim(h * f) * 0.95, s = busy * (0.6 + (i % 3) * 0.4) * Math.sin(f * Math.PI); this.bubbles.setMatrixAt(i, m.compose(V(Math.cos(a) * r, 0.01 + f * (h - 0.01), Math.sin(a) * r), q, V(s, s, s))); }
    this.bubbles.visible = busy > 0; this.bubbles.instanceMatrix.needsUpdate = true;

    const f = flow as number | null;
    if (f !== null) { const lip = this.vials[f].root.localToWorld(V(f < N / 2 ? 0.02 : -0.02, 0.15, 0)); this.stream.update(dt, true, { color: VIAL_COLORS[f], radius: 0.0065, glow: 0.3, lumps: 0.3, beat: 11 }, lip, V((FLASK.x - lip.x) * 5.5, -0.1, (FLASK.z - lip.z) * 5.5), FLASK.y + h); }
    else this.stream.update(dt, false, { color: 0, radius: 0.0065 }, FLASK, FLASK, FLASK.y + h);
    this.noise.pour = f !== null ? 1 : 0; this.noise.swirl = this.speed;

    this.smokeT += dt; this.smoke.visible = this.smokeT < 2.6;
    if (this.smoke.visible) { for (let i = 0; i < 14; i++) { const k = THREE.MathUtils.clamp((this.smokeT - i * 0.07) / 1.7, 0, 1), s = k > 0 && k < 1 ? (0.05 + k * 0.34) * Math.min(1, (1 - k) * 2.5) : 0, p = V(FLASK.x + Math.sin(i * 2.3) * k * 0.2, FLASK.y + NECK + k * 0.55, FLASK.z + Math.cos(i * 1.7) * k * 0.14); this.smoke.setMatrixAt(i, m.lookAt(camera, p, V(0, 1, 0)).setPosition(p).scale(V(s, s, s))); } this.smoke.instanceMatrix.needsUpdate = true; }
    this.drawCard(l);
  }
}
