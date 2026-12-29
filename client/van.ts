import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOXES, DOOR, DOOR_BUTTONS, VAN } from '../shared/config';
import { boxGrade, GRADES, packed } from '../shared/line';
import type { Assets } from './assets';
import type { Physics } from './physics';
import { damp } from './avatar';
import { SLOTS, type MakeBag } from './bagging';
import { HANDS } from './render';
import { WHEELS, type Sim } from './sim';
import { canvasTexture } from './textures';
import { label } from './world/signs';

/** Centre and tilt of the steering wheel in van space. */
const WHEEL_AT = new THREE.Vector3(-0.45, 1.23, -1.13), WHEEL_TILT = -0.49, RIM = 0.19;

/** Everything you see of the van. The physics lives in Sim. */
export class VanView {
  readonly root = new THREE.Group();
  /** Drawn in the town scene only: inside, the lamps just glow. */
  readonly beam = new THREE.SpotLight(0xffedcf, 0, 70, 0.46, 0.75, 0.6);
  private wheels: { steer: THREE.Group; spin: THREE.Object3D }[] = [];
  private steering = new THREE.Group();
  private doors: { pivot: THREE.Group; side: number }[] = [];
  private back = 0;
  private lens!: THREE.MeshStandardMaterial; private tail!: THREE.MeshStandardMaterial;
  private flares: THREE.Sprite[] = [];
  private lamp = 0; private stop = 0;
  private dial!: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; mat: THREE.MeshBasicMaterial; key: string };

  constructor(assets: Assets) {
    const src = assets.props.get('van')!.scene;
    src.updateMatrixWorld(true);
    const get = (n: string) => src.getObjectByName(n)!;
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      m.castShadow = mat.name !== 'glass'; m.receiveShadow = true;
      if (mat.name === 'headlight') this.lens = mat;
      if (mat.name === 'taillight') this.tail = mat;
      if (mat.name === 'glass') { mat.transparent = true; mat.opacity = 0.16; mat.depthWrite = false; mat.side = THREE.DoubleSide; m.renderOrder = 2; }
    });
    const wheel = get('Wheel'), left = get('DoorL'), right = get('DoorR'), helm = get('SteeringWheel');
    for (const [x, z] of WHEELS) {
      const steer = new THREE.Group(), w = wheel.clone();
      steer.position.set(x, VAN.wheel.radius, z);
      if (x < 0) steer.scale.x = 1; else w.rotation.y += Math.PI;
      const spin = new THREE.Group(); spin.add(w); steer.add(spin);
      this.wheels.push({ steer, spin }); this.root.add(steer);
    }
    wheel.removeFromParent();
    for (const [door, side] of [[left, -1], [right, 1]] as const) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.86, 0, 2.7); pivot.updateMatrixWorld(true);
      pivot.attach(door);
      this.doors.push({ pivot, side }); this.root.add(pivot);
    }
    const tilt = new THREE.Group();
    tilt.position.copy(WHEEL_AT); tilt.rotation.x = WHEEL_TILT;
    helm.position.set(0, 0, 0);
    this.steering.add(helm); tilt.add(this.steering);
    this.root.add(tilt, src);
    this.dash();
    const halo = canvasTexture(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 1, 32, 32, 31); r.addColorStop(0, 'rgba(255,244,220,1)'); r.addColorStop(0.2, 'rgba(255,232,190,.4)'); r.addColorStop(1, 'rgba(255,220,170,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
    for (const x of [-0.72, 0.72]) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.position.set(x, 0.86, -2.84); this.flares.push(s); this.root.add(s);
    }
  }

  /** Speedometer and clock, drawn on two small screens. */
  private dash() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 256;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: true });
    const panel = (w: number, h: number, v0: number, v1: number, x: number, y: number, z: number, tilt: number) => {
      const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < 4; i++) uv.setY(i, v0 + uv.getY(i) * (v1 - v0));
      const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.rotation.x = tilt; this.root.add(m);
    };
    panel(0.35, 0.105, 0.4, 1, -0.45, 1.3755, -1.3465, -0.42);
    panel(0.185, 0.042, 0, 0.34, 0, 1.24, -1.3355, 0);
    this.dial = { g: c.getContext('2d')!, tex, mat, key: '' };
  }
  private drawDash(kmh: number, minutes: number, on: number, warn: boolean) {
    const key = `${Math.round(kmh)}|${Math.floor(minutes)}|${on.toFixed(1)}|${warn}`, d = this.dial, g = d.g;
    if (key === d.key) return;
    d.key = key; d.mat.color.setScalar(0.5 + on * 0.5);
    g.fillStyle = '#05080b'; g.fillRect(0, 0, 512, 256);
    const cx = 170, cy = 142, at = (v: number) => Math.PI * (1.06 + (v / 120) * 0.88);
    g.textAlign = 'center'; g.fillStyle = '#d9e6f2'; g.strokeStyle = '#d9e6f2';
    for (let v = 0; v <= 120; v += 10) {
      const a = at(v), big = v % 20 === 0, r0 = big ? 106 : 114; g.lineWidth = big ? 4 : 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * 124, cy + Math.sin(a) * 124); g.stroke();
      if (big) { g.font = '600 20px "Barlow Condensed", sans-serif'; g.fillText(String(v), cx + Math.cos(a) * 88, cy + Math.sin(a) * 88 + 7); }
    }
    const a = at(Math.min(124, kmh)); g.strokeStyle = '#ff5a2a'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * 116, cy + Math.sin(a) * 116); g.stroke();
    g.fillStyle = '#ff5a2a'; g.beginPath(); g.arc(cx, cy, 9, 0, 7); g.fill();
    // Fuel: always nearly empty. The warning lamp has been on for years.
    g.fillStyle = '#d9e6f2'; g.font = '600 24px "Barlow Condensed", sans-serif'; g.fillText('E', 352, 60); g.fillText('F', 478, 60);
    g.fillStyle = '#24313b'; g.fillRect(368, 42, 94, 18); g.fillStyle = '#ff5a2a'; g.fillRect(368, 42, 13, 18);
    g.fillStyle = '#ffb020'; g.font = '700 24px "Barlow Condensed", sans-serif'; g.fillText('CHECK ENGINE', 415, 100);
    if (warn) { g.fillStyle = '#ff3a22'; g.fillText('DOORS OPEN', 415, 132); }
    g.fillStyle = '#0a1a14'; g.fillRect(0, 170, 512, 86); g.fillStyle = '#5dffb0'; g.font = '700 74px "Courier Prime", monospace';
    g.fillText(`${Math.floor(minutes / 60) % 12 || 12}:${String(Math.floor(minutes) % 60).padStart(2, '0')}`, 256, 236);
    d.tex.needsUpdate = true;
  }

  /** Where the hands go on the wheel, in van space. */
  grip(side: number, steer: number, out: THREE.Vector3) {
    const a = steer * 1.6 + (side < 0 ? Math.PI * 0.93 : Math.PI * 0.07);
    return out.set(Math.cos(a) * RIM, Math.sin(a) * RIM, 0.02).applyAxisAngle(new THREE.Vector3(1, 0, 0), WHEEL_TILT).add(WHEEL_AT);
  }

  update(dt: number, sim: Sim, on: { back: boolean; lights: boolean; minutes: number }, eye: THREE.Vector3) {
    const v = sim.view.van;
    this.root.position.copy(v.pos); this.root.quaternion.copy(v.quat);
    this.back = damp(this.back, on.back ? 1 : 0, 7, dt);
    for (const d of this.doors) d.pivot.rotation.y = d.side * this.back * 1.95;
    this.wheels.forEach((w, i) => {
      w.steer.position.y = VAN.wheel.radius + VAN.wheel.rest - 9.81 / 4 / VAN.wheel.stiffness - sim.suspension[i];
      w.steer.rotation.y = i < 2 ? sim.steer : 0;
      w.spin.rotation.x = -sim.spin[i];
    });
    this.steering.rotation.z = sim.steer * 1.6;
    this.lamp = damp(this.lamp, on.lights ? 1 : 0, 14, dt);
    this.stop = damp(this.stop, sim.braking && sim.isDriven || Math.abs(sim.speed) > 0.5 && sim.braking ? 1 : 0, 16, dt);
    this.lens.emissive.setHex(0xffe6bd); this.lens.emissiveIntensity = this.lamp * 6;
    this.tail.emissive.setHex(0xff1a0c); this.tail.emissiveIntensity = this.lamp * 0.7 + this.stop * 3.2;
    this.drawDash(Math.abs(sim.speed) * 3.6, on.minutes, this.lamp, on.back);
    this.root.updateMatrixWorld(true);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(v.quat), to = eye.clone().sub(v.pos).normalize(), facing = Math.max(0, f.dot(to));
    for (const s of this.flares) { s.visible = this.lamp > 0.02 && facing > 0.05; s.material.opacity = this.lamp * facing; s.scale.setScalar(0.35 + facing * 1.1); }
    this.beam.intensity = this.lamp * 150;
    this.beam.position.set(0, 2.1, -2.6).applyQuaternion(v.quat).add(v.pos);
    this.beam.target.position.set(0, 0.1, -24).applyQuaternion(v.quat).add(v.pos);
    this.beam.target.updateMatrixWorld();
  }
}

interface BoxView {
  root: THREE.Group; card: THREE.Object3D; closed: THREE.Group; open: THREE.Group; flaps: THREE.Group; side: THREE.Object3D[]; end: THREE.Object3D[]; roll: THREE.Mesh; bags: THREE.Group[]; stamp: THREE.Mesh; key: string;
  /** Bags in it, how far it is shut (0 to 1), and seconds since the last bag landed and since the stamp came down. */
  n: number; shut: number; bounce: number; thunk: number;
}
/** How deep the shredded paper is that the bags stand on. */
const NEST = 0.2;
/** The candy, boxed. Totally candy. */
export class BoxViews {
  readonly boxes: THREE.Object3D[] = [];
  /** The one in your own hands. */
  readonly mine: THREE.Object3D;
  private views: BoxView[] = [];
  private stamps: THREE.Texture[];
  /** Something you can hear happens to the box on the packing table. */
  onSound: (k: 'flap' | 'tape' | 'stamp') => void = () => {};
  constructor(bag: MakeBag) {
    const s = BOXES.size;
    const map = label(['BLUE BEAR', 'CANDY', 'THIS WAY UP, WE THINK'], '#1746a0', '#f2f4f8', 512, 300), paint = new THREE.MeshStandardMaterial({ map, roughness: 0.75 });
    this.stamps = GRADES.map((g) => canvasTexture(128, 128, (x) => {
      x.fillStyle = '#efe6cf'; x.fillRect(0, 0, 128, 128); x.strokeStyle = x.fillStyle = g === 'A' || g === 'B' ? '#1d5c3b' : g === 'C' ? '#8a6a12' : '#a3262a';
      x.lineWidth = 6; x.strokeRect(9, 9, 110, 110); x.textAlign = 'center'; x.font = '700 96px "Barlow Condensed", sans-serif'; x.fillText(g, 64, 92); x.font = '600 15px "Barlow Condensed", sans-serif'; x.fillText('GRADE', 64, 110);
    }));
    // Plain brown cardboard: flat colour, faint flutes, a few scuffs, darker towards the edges.
    const board = (edge: boolean) => canvasTexture(256, 256, (g) => {
      g.fillStyle = '#a17c52'; g.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 256; x += 4) { g.fillStyle = `rgba(50,30,10,${0.03 + Math.random() * 0.02})`; g.fillRect(x, 0, 2, 256); }
      for (let i = 0; i < 2600; i++) { g.fillStyle = Math.random() > 0.5 ? 'rgba(255,230,190,.05)' : 'rgba(50,28,8,.06)'; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2); }
      for (let i = 0; i < 9; i++) { g.strokeStyle = `rgba(${i % 2 ? '70,42,16' : '225,196,150'},.13)`; g.lineWidth = 1 + Math.random() * 2; const x = Math.random() * 256, y = Math.random() * 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 60, y + (Math.random() - 0.5) * 30); g.stroke(); }
      if (edge) for (const [x0, y0, x1, y1] of [[0, 0, 16, 0], [256, 0, 240, 0], [0, 0, 0, 16], [0, 256, 0, 240]]) { const f = g.createLinearGradient(x0, y0, x1, y1); f.addColorStop(0, 'rgba(48,28,10,.34)'); f.addColorStop(1, 'rgba(48,28,10,0)'); g.fillStyle = f; g.fillRect(0, 0, 256, 256); }
    });
    const wall = new THREE.MeshStandardMaterial({ map: board(true), roughness: 0.94 }), card = new THREE.MeshStandardMaterial({ map: board(false), roughness: 0.94, side: THREE.DoubleSide }), tape = new THREE.MeshStandardMaterial({ color: 0xb08a4a, roughness: 0.22 });
    // Shredded paper at the bottom, so the bags stand proud.
    const strips: THREE.BufferGeometry[] = []; for (let i = 0; i < 90; i++) strips.push(new THREE.BoxGeometry(0.012, 0.003, 0.09 + (i % 5) * 0.02).rotateX(Math.sin(i * 7) * 0.5).rotateY(i * 2.4).translate(Math.sin(i * 12.9) * 0.19, Math.cos(i * 4.1) * 0.012, Math.sin(i * 78.2) * 0.27));
    const nest = mergeGeometries(strips), nestMat = new THREE.MeshStandardMaterial({ color: 0xd8bb8a, roughness: 1 });
    const make = (): BoxView => {
      const root = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(s.x, s.y, s.z), wall), closed = new THREE.Group(), open = new THREE.Group(), flaps = new THREE.Group(), top = s.y / 2;
      root.add(m, closed, open);
      for (const side of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), paint); p.position.set(side * (s.x / 2 + 0.003), 0, 0); p.rotation.y = side * Math.PI / 2; closed.add(p); }
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.07, s.z), tape); strip.rotation.x = -Math.PI / 2; strip.position.y = top + 0.003; closed.add(strip);
      const stamp = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.17), new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.9 })); stamp.rotation.set(-Math.PI / 2, 0, 0.12); stamp.position.set(0.14, top + 0.004, 0.18); closed.add(stamp);
      // Really hollow: four walls and a floor.
      const t = 0.008, put = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material = wall) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); o.position.set(x, y, z); open.add(o); return o; };
      for (const k of [-1, 1]) { put(t, s.y, s.z, k * (s.x - t) / 2, 0, 0); put(s.x - 2 * t, s.y, t, 0, 0, k * (s.z - t) / 2); const p = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), paint); p.position.set(k * (s.x / 2 + 0.002), 0, 0); p.rotation.y = k * Math.PI / 2; open.add(p); }
      put(s.x - 2 * t, t, s.z - 2 * t, 0, -top + t / 2 + 0.002, 0); put(s.x - 2 * t, 0.01, s.z - 2 * t, 0, NEST - top - 0.022, 0, nestMat);
      const fluff = new THREE.Mesh(nest, nestMat); fluff.position.y = NEST - top - 0.012; open.add(fluff, flaps);
      const side: THREE.Object3D[] = [], end: THREE.Object3D[] = [];
      for (const k of [-1, 1]) {
        const f = new THREE.Mesh(new THREE.PlaneGeometry(s.x / 2 - 0.002, s.z - 0.006).rotateX(-Math.PI / 2).translate(k * s.x / 4, 0, 0), card); f.position.set(k * s.x / 2, top, 0); side.push(f);
        const e = new THREE.Mesh(new THREE.PlaneGeometry(s.x - 0.02, 0.2).rotateX(-Math.PI / 2).translate(0, 0, k * 0.1), card); e.position.set(0, top - 0.002, k * s.z / 2); end.push(e); flaps.add(f, e);
      }
      const bags = SLOTS.map(([x, z]) => { const b = bag(); b.position.set(x, NEST - top, z); open.add(b); return b; });
      const roll = new THREE.Mesh(new THREE.PlaneGeometry(0.07, s.z).rotateX(-Math.PI / 2).translate(0, 0, s.z / 2), tape); roll.position.set(0, top + 0.004, -s.z / 2); open.add(roll);
      root.traverse((o) => { o.castShadow = o.receiveShadow = true; });
      for (const o of [strip, stamp, roll]) o.castShadow = false;
      return { root, card: m, closed, open, flaps, side, end, roll, bags, stamp, key: '', n: 0, shut: 0, bounce: 9, thunk: 9 };
    };
    for (const _ of BOXES.home) this.views.push(make());
    this.views.push(make());
    this.views.slice(0, -1).forEach((v) => this.boxes.push(v.root));
    this.mine = this.views.at(-1)!.root;
    this.mine.traverse((o) => { o.layers.set(HANDS); o.castShadow = false; });
    this.mine.visible = false;
    this.views.forEach((v) => this.show(v, 0, 0, false, 0, false));
  }
  /** `live`: on the packing table, where the flaps are out and closing takes its time. */
  private show(v: BoxView, n: number, q: number, live: boolean, dt: number, landed: boolean) {
    const full = packed({ n }), g = GRADES.indexOf(boxGrade({ n, q })), was = v.shut;
    v.shut = full ? (live || was > 0 ? Math.min(1, was + dt / 1.5) : 1) : 0;
    if (landed && n > v.n) v.bounce = 0;
    v.bounce += dt; v.thunk += dt;
    if (full && live && was < 1) for (const [at, k] of [[0.1, 'flap'], [0.3, 'flap'], [0.52, 'tape']] as const) if (was < at && v.shut >= at) this.onSound(k);
    if (full && was < 1 && v.shut >= 1 && dt > 0 && was > 0) { v.thunk = 0; this.onSound('stamp'); }
    const key = `${n}|${g}|${live}|${v.shut.toFixed(3)}|${Math.min(0.5, v.bounce).toFixed(2)}|${Math.min(0.4, v.thunk).toFixed(2)}`;
    v.n = n;
    if (key === v.key) return;
    v.key = key;
    const k = v.shut, done = k >= 1, part = (a: number, b: number) => THREE.MathUtils.smoothstep(k, a, b); v.card.visible = v.closed.visible = done; v.open.visible = !done; v.flaps.visible = live || k > 0;
    v.bags.forEach((b, i) => { b.visible = i < n; const s = i === n - 1 ? Math.exp(-v.bounce * 9) * Math.cos(v.bounce * 30) : 0; b.scale.set(1 + s * 0.1, (1 - s * 0.16) * (1 - part(0, 0.2) * 0.1), 1 + s * 0.1); });
    v.end.forEach((f, i) => { const d = i ? 1 : -1; f.rotation.x = d * THREE.MathUtils.lerp(1.25, -Math.PI, part(0, 0.24)); });
    v.side.forEach((f, i) => { const d = i ? 1 : -1; f.rotation.z = d * THREE.MathUtils.lerp(-1.2, Math.PI, part(0.18 + i * 0.05, 0.46 + i * 0.05)); });
    v.roll.visible = k > 0.52; v.roll.scale.z = Math.max(0.001, part(0.5, 0.95));
    const h = Math.max(0, 1 - v.thunk / 0.12); v.stamp.scale.setScalar(1 + h * 0.8); v.root.scale.set(1 + h * 0.02, 1 - Math.sin(Math.min(1, v.thunk / 0.3) * Math.PI) * 0.03, 1 + h * 0.02);
    const m = v.stamp.material as THREE.MeshStandardMaterial; if (m.map !== this.stamps[g]) { m.map = this.stamps[g]; m.needsUpdate = true; }
  }
  /** Where a bag comes to stand in this box. */
  slot(id: number, i: number) { const v = this.views[id].root; v.updateWorldMatrix(true, false); return v.localToWorld(new THREE.Vector3(SLOTS[i][0], NEST - BOXES.size.y / 2, SLOTS[i][1])); }
  /** `inHand`: the box we carry ourselves, `atScale`: the one being filled, or -1. `coming`: the first bag of that box still in the air. */
  update(dt: number, packs: { n: number; q: number }[], inHand: number, atScale: number, coming: (id: number) => number) {
    packs.forEach((p, i) => this.show(this.views[i], Math.min(p.n, coming(i)), p.q, i === atScale, dt, true));
    if (inHand >= 0) this.show(this.views.at(-1)!, packs[inHand].n, packs[inHand].q, false, 0, false);
  }
}

/** The bay door. One slab in each world, moving together. */
export class RollerDoor {
  /** 0 shut, 1 open. */
  open = 0;
  moving = false;
  readonly slabs: THREE.Mesh[] = [];
  private collider;
  private buttons: THREE.MeshStandardMaterial[] = [];
  constructor(assets: Assets, physics: Physics, inside: THREE.Scene, outside: THREE.Scene) {
    const t = assets.tex.get('painted_metal_shutter')!, w = DOOR.halfWidth * 2, h = DOOR.height;
    for (const [scene, x, lintel] of [[inside, DOOR.x - 0.1, DOOR.height + 0.05], [outside, DOOR.x - 0.2, DOOR.height + 0.05]] as const) {
      const g = new THREE.BoxGeometry(0.06, h, w), uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < 8; i++) uv.setXY(i, (uv.getX(i) * w) / 1.9, (uv.getY(i) * h) / 1.9);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, roughnessMap: t.arm, metalnessMap: t.arm, color: 0xb9c1c4, metalness: 0.4,
        clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, -1, 0), lintel)], clipShadows: true,
      }));
      m.position.set(x, h / 2, 0); m.castShadow = m.receiveShadow = true;
      scene.add(m); this.slabs.push(m);
      // The button beside it.
      const at = DOOR_BUTTONS[scene === inside ? 0 : 1], out = scene === inside ? 1 : -1, box = new THREE.Group();
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.3, 0.18), new THREE.MeshStandardMaterial({ color: 0x3a4146, roughness: 0.5, metalness: 0.6 }));
      box.add(plate);
      for (const [y, c] of [[0.065, 0x1f9d4d], [-0.065, 0xb3161a]] as const) {
        const k = new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, emissive: c, emissiveIntensity: 0.5 });
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 18).rotateZ(Math.PI / 2), k);
        b.position.set(out * 0.045, y, 0); box.add(b); this.buttons.push(k);
      }
      box.position.set(at.x, at.y, at.z);
      scene.add(box);
    }
    this.collider = physics.box(DOOR.x - 0.15, h / 2, 0, 0.2, h, w);
  }
  /** `clear`: nobody and nothing stands under it. The sensor stops it from closing on people. */
  step(dt: number, want: boolean, clear: boolean) {
    const to = want ? 1 : 0, before = this.open;
    if (want || clear) this.open += THREE.MathUtils.clamp(to - this.open, -dt / DOOR.seconds, dt / DOOR.seconds);
    this.moving = this.open !== before;
    if (this.moving) this.collider.setTranslation({ x: DOOR.x - 0.15, y: DOOR.height / 2 + this.open * DOOR.height, z: 0 });
  }
  draw() { for (const s of this.slabs) { s.position.y = DOOR.height / 2 + this.open * DOOR.height; s.visible = this.open < 0.995; } }
}
