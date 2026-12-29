import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LINE } from '../shared/config';
import type { Kit } from './mould';
import { noiseNormal } from './textures';
import { label } from './world/signs';

/** A bag, in metres: open and empty. */
const W = 0.2, D = 0.145, H = 0.27, SIDES = 32, RINGS = 16;
/** Physics likes big things better than gummy bears. */
const BIG = 10, MOST = 46, STEP = 1 / 60;
/** Where the four bags stand in a box, from the middle of its floor. */
export const SLOTS = [[-0.12, -0.165], [0.12, -0.165], [-0.12, 0.165], [0.12, 0.165]] as const;
const ease = (t: number) => t * t * (3 - 2 * t), clamp = THREE.MathUtils.clamp;

let looks: { film: THREE.MeshPhysicalMaterial; label: THREE.MeshStandardMaterial; tie: THREE.MeshStandardMaterial } | null = null;
const materials = () => {
  if (looks) return looks;
  const crinkle = noiseNormal(128, 5, 1.1); crinkle.repeat.set(2, 1.5);
  return (looks = {
    film: new THREE.MeshPhysicalMaterial({ color: 0xdcecff, transparent: true, opacity: 0.2, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.08, normalMap: crinkle, normalScale: new THREE.Vector2(0.8, 0.8), side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 2.6 }),
    label: new THREE.MeshStandardMaterial({ map: label(['BLUE BEAR', '250 g OF CANDY'], '#1746a0', '#f2f4f8', 256, 128), roughness: 0.45, side: THREE.DoubleSide }),
    tie: new THREE.MeshStandardMaterial({ color: 0xc3202a, roughness: 0.4 }),
  });
};

/** Shapes the film. `full`: height of the bears, `pinch`: 0 wide open, 1 twisted shut. */
function shape(g: THREE.BufferGeometry, full: number, pinch: number) {
  const p = g.attributes.position as THREE.BufferAttribute, neck = clamp(full + 0.05, 0.12, H - 0.06), top = H - pinch * 0.012;
  for (let r = 0; r <= RINGS; r++) {
    const v = r / RINGS, y = v * top, near = Math.exp(-(((y - neck) / 0.022) ** 2)), above = THREE.MathUtils.smoothstep(y, neck - 0.075, neck);
    const swell = 1 + 0.07 * Math.sin(Math.min(1, y / (full + 0.02)) * Math.PI) * Math.min(1, full * 14), foot = 0.9 + 0.1 * Math.min(1, v * 8);
    const shut = pinch * above * (0.74 + 0.16 * near), k = swell * foot * (1 - shut) * (1 + 0.05 * v * (1 - pinch));
    for (let s = 0; s <= SIDES; s++) {
      const twist = pinch * above * 1.6, a = (s / SIDES) * Math.PI * 2, c = Math.cos(a), i = Math.sin(a), square = 0.45 + 0.5 * pinch * above;
      const wave = 1 + pinch * above * 0.14 * Math.sin(a * 7), x = Math.sign(c) * Math.abs(c) ** square * (W / 2) * k * wave, z = Math.sign(i) * Math.abs(i) ** square * (D / 2) * k * wave;
      p.setXYZ(r * (SIDES + 1) + s, x * Math.cos(twist) - z * Math.sin(twist), y, x * Math.sin(twist) + z * Math.cos(twist));
    }
  }
  p.needsUpdate = true; g.computeVertexNormals();
  return neck;
}
function film() {
  const g = new THREE.PlaneGeometry(1, 1, SIDES, RINGS), uv = g.attributes.uv as THREE.BufferAttribute, idx: number[] = [];
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s <= SIDES; s++) uv.setXY(r * (SIDES + 1) + s, s / SIDES, r / RINGS);
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < SIDES; s++) { const a = r * (SIDES + 1) + s, b = a + SIDES + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  g.setIndex(idx); return g;
}
const sticker = () => new THREE.CylinderGeometry(0.3, 0.3, 0.05, 8, 1, true, -0.18, 0.36).translate(0, 0.045, -0.3 + D / 2 + 0.006);

/** One bag and the bears in it. They are real little bodies that tumble and pile up. */
class Rig {
  readonly root = new THREE.Group();
  readonly bears: THREE.InstancedMesh;
  private world = new RAPIER.World({ x: 0, y: -9.81 * BIG, z: 0 }); private bodies: RAPIER.RigidBody[] = [];
  private skin: THREE.Mesh; private tie: THREE.Mesh; private key = ''; private rest = 0;
  full = 0; pinch = 0;

  constructor(kit: Kit, jelly: THREE.Material) {
    const m = materials();
    this.skin = new THREE.Mesh(film(), m.film); this.skin.renderOrder = 2; this.skin.frustumCulled = false;
    this.tie = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.004, 6, 14).rotateX(Math.PI / 2), m.tie);
    this.bears = new THREE.InstancedMesh(kit.bear, jelly, MOST); this.bears.frustumCulled = false; this.bears.count = 0; this.bears.castShadow = true;
    this.root.add(this.skin, this.tie, this.bears, new THREE.Mesh(sticker(), m.label));
    this.world.timestep = STEP;
    const wall = (x: number, y: number, z: number, w: number, h: number, d: number) => this.world.createCollider(RAPIER.ColliderDesc.cuboid(w * BIG, h * BIG, d * BIG).setTranslation(x * BIG, y * BIG, z * BIG).setFriction(0.35));
    const t = 0.1, w = W / 2 - 0.004, d = D / 2 - 0.004;
    wall(0, -t, 0, 0.5, t, 0.5); wall(w + t, 0.3, 0, t, 0.5, 0.5); wall(-w - t, 0.3, 0, t, 0.5, 0.5); wall(0, 0.3, d + t, 0.5, 0.5, t); wall(0, 0.3, -d - t, 0.5, 0.5, t);
    this.pose();
  }
  get count() { return this.bodies.length; }
  empty() { this.bodies.forEach((b) => this.world.removeRigidBody(b)); this.bodies = []; this.full = this.pinch = 0; this.rest = 0; }
  /** Another bear falls in from `from`, in the bag's own space. */
  drop(from: THREE.Vector3, down: number) {
    if (this.bodies.length >= MOST) return;
    const r = () => Math.random() - 0.5, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6));
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation((from.x + r() * 0.05) * BIG, from.y * BIG, (from.z + r() * 0.03) * BIG).setRotation(q).setLinvel(r() * 0.4 * BIG, -down * BIG, r() * 0.3 * BIG).setAngvel({ x: r() * 14, y: r() * 14, z: r() * 14 }).setLinearDamping(0.15).setAngularDamping(0.6));
    this.world.createCollider(RAPIER.ColliderDesc.roundCuboid(0.011 * BIG, 0.006 * BIG, 0.026 * BIG, 0.006 * BIG).setRestitution(0.28).setFriction(0.45), b);
    this.bodies.push(b);
  }
  /** `pull`: how the bag itself is being swung, so the bears slosh. */
  step(dt: number, pull?: THREE.Vector3) {
    this.world.gravity = { x: -(pull?.x ?? 0) * BIG, y: Math.min(0, -9.81 - (pull?.y ?? 0)) * BIG, z: -(pull?.z ?? 0) * BIG };
    if (pull) this.bodies.forEach((b) => b.wakeUp());
    for (this.rest = Math.min(0.1, this.rest + dt); this.rest >= STEP; this.rest -= STEP) this.world.step();
    this.pose();
  }
  pose() {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), tops: number[] = [];
    this.bodies.forEach((b, i) => {
      const p = b.translation(), r = b.rotation(), low = p.y / BIG;
      v.set(p.x / BIG, low, p.z / BIG); q.set(r.x, r.y, r.z, r.w); this.bears.setMatrixAt(i, m.compose(v, q, one));
      if (Math.abs(b.linvel().y) < 1.2) tops.push(low);
    });
    this.bears.count = this.bodies.length; this.bears.instanceMatrix.needsUpdate = true;
    const high = tops.length ? tops.sort((a, b) => b - a)[Math.min(2, tops.length - 1)] + 0.012 : 0;
    this.full += (high - this.full) * 0.2;
    const key = `${this.full.toFixed(3)}|${this.pinch.toFixed(2)}`;
    if (key !== this.key) { this.key = key; this.tie.position.y = shape(this.skin.geometry, this.full, ease(this.pinch)); this.tie.visible = this.pinch > 0.75; }
  }
  /** A finished bag as three plain meshes, for the boxes. */
  bake(kit: Kit, jelly: THREE.Material) {
    const n = Math.round(LINE.bag.grams / LINE.bag.bear), from = new THREE.Vector3(0, H + 0.02, 0);
    for (let i = 0; i < n * 5 + 60; i++) { if (i < n * 5 && i % 5 === 0) this.drop(from, 0.8); this.world.step(); }
    this.full = 0; for (let i = 0; i < 40; i++) this.pose();
    this.pinch = 1; this.pose();
    const m = new THREE.Matrix4(), bears = mergeGeometries(Array.from({ length: n }, (_, i) => { this.bears.getMatrixAt(i, m); return kit.bear.clone().applyMatrix4(m); }));
    const out = { bears, film: this.skin.geometry.clone(), tie: this.tie.geometry.clone().translate(0, this.tie.position.y, 0), label: sticker() };
    this.empty(); this.pose();
    return () => { const g = new THREE.Group(), l = materials(), skin = new THREE.Mesh(out.film, l.film); skin.renderOrder = 2; g.add(new THREE.Mesh(out.bears, jelly), skin, new THREE.Mesh(out.tie, l.tie), new THREE.Mesh(out.label, l.label)); return g; };
  }
}
export type MakeBag = () => THREE.Group;

type Flight = { rig: Rig; t: number; from: THREE.Vector3; to: THREE.Vector3; turn: number; last: THREE.Vector3; speed: THREE.Vector3; box: number; slot: number; landed: boolean };
const CLOSE = 0.24, FLY = 0.52;
/** Filling bags on the scale and swinging them over into the box. Only looks and sounds: the weight comes from the rules. */
export class Bagging {
  readonly root = new THREE.Group();
  /** A fresh bag for a box. */
  readonly make: MakeBag;
  onBear: (n: number) => void = () => {}; onClose: () => void = () => {}; onLand: () => void = () => {};
  private rigs: Rig[]; private at = 0; private pop = 1; private flights: Flight[] = []; private busy = false;
  constructor(kit: Kit, jelly: THREE.Material, private spot: THREE.Vector3) {
    this.rigs = [new Rig(kit, jelly), new Rig(kit, jelly)];
    this.make = this.rigs[0].bake(kit, jelly);
    for (const r of this.rigs) { r.root.visible = false; r.root.traverse((o) => { o.receiveShadow = true; }); this.root.add(r.root); }
  }
  /** Bags on their way to this box that its count may already include. */
  coming(box: number) { return this.flights.find((f) => f.box === box)?.slot ?? 99; }
  /** Let go: twist it shut and send it on its way. */
  send(box: number, slot: number, to: THREE.Vector3 | null) {
    const rig = this.rigs[this.at];
    if (!to || !rig.count) { rig.empty(); return; }
    this.flights = this.flights.filter((f) => f.rig !== this.rigs[1 - this.at]);
    this.flights.push({ rig, t: 0, from: this.spot.clone(), to: to.clone(), turn: (Math.random() - 0.5) * 0.3, last: this.spot.clone(), speed: new THREE.Vector3(), box, slot, landed: false });
    this.at = 1 - this.at; this.rigs[this.at].empty(); this.pop = -0.25; this.onClose();
  }
  get ready() { return this.pop > 0.2; }
  /** `there`: someone works the scale. `bears`: how many should be in the bag, or -1 between bags. `counted`: bags the rules know of in a box. */
  update(dt: number, there: boolean, bears: number, lip: THREE.Vector3, counted: (box: number) => number) {
    const rig = this.rigs[this.at];
    this.pop = there ? Math.min(1, this.pop + dt * 5) : 0;
    rig.root.visible = there && this.pop > 0;
    if (bears >= 0) { const from = lip.clone().sub(this.spot); while (rig.count < Math.min(bears, MOST)) { rig.drop(from, 0.5); this.onBear(rig.count); } } else if (this.busy && rig.count) rig.empty();
    this.busy = bears >= 0;
    if (rig.root.visible) {
      const k = ease(clamp(this.pop, 0.01, 1)); rig.root.position.copy(this.spot); rig.root.quaternion.identity(); rig.root.scale.set(0.8 + 0.2 * k, k, 0.8 + 0.2 * k);
      if (rig.count || this.pop < 1) rig.step(dt); else rig.pose();
    }
    for (const f of this.flights) {
      f.t += dt; const r = f.rig, s = clamp((f.t - CLOSE) / FLY, 0, 1), p = f.last.clone();
      r.root.visible = true; r.root.scale.setScalar(1); r.pinch = clamp(f.t / CLOSE, 0, 1);
      // Up, across, and let it drop.
      const across = ease(clamp((s - 0.08) / 0.62, 0, 1)), high = Math.max(f.from.y, f.to.y + 0.46) + 0.1;
      r.root.position.lerpVectors(f.from, f.to, across); r.root.position.y = s < 0.45 ? THREE.MathUtils.lerp(f.from.y, high, ease(s / 0.45)) : THREE.MathUtils.lerp(high, f.to.y, ((s - 0.45) / 0.55) ** 2);
      r.root.rotation.set(0, f.turn * across, -Math.sin(across * Math.PI) * 0.35);
      if (dt > 0) { const v = r.root.position.clone().sub(p).divideScalar(dt), pull = v.clone().sub(f.speed).divideScalar(dt).clampLength(0, 25); r.step(dt, f.landed ? undefined : pull); f.speed.copy(v); f.last.copy(r.root.position); }
      if (s >= 1 && !f.landed) { f.landed = true; this.onLand(); }
    }
    // Stays until the rules have counted it too, or never will.
    this.flights = this.flights.filter((f) => { const done = f.landed && (counted(f.box) > f.slot || f.t > CLOSE + FLY + 1.2); if (done) { f.rig.root.visible = false; f.rig.empty(); } return !done; });
  }
}
