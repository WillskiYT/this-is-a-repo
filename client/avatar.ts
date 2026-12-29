import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PLAYER } from '../shared/config';
import { FLAG, type Emote, type PlayerState } from '../shared/protocol';
import { wrapAngle } from '../shared/interp';
import { HANDS } from './render';
import { noiseNormal } from './textures';

const UP = new THREE.Vector3(0, 1, 0);
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3();
export const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);

let suitMats: Map<string, THREE.Material> | null = null;
/** Suit surfaces, shared by every worker on screen. */
function workerMaterials(src: THREE.Object3D) {
  if (suitMats) return suitMats;
  const crinkle = noiseNormal(256, 5, 1.1);
  crinkle.repeat.set(3.2, 3.2);
  const mask = (() => {
    let map: THREE.Texture | null = null;
    src.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.name === 'mask') map = m.map;
    });
    return map;
  })();
  suitMats = new Map<string, THREE.Material>([
    ['suit', new THREE.MeshPhysicalMaterial({ color: 0xf2b10a, roughness: 0.46, normalMap: crinkle, normalScale: new THREE.Vector2(0.14, 0.14), clearcoat: 0.25, clearcoatRoughness: 0.5, vertexColors: true, side: THREE.DoubleSide })],
    ['rubber', new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.56, vertexColors: true, side: THREE.DoubleSide })],
    ['mask', new THREE.MeshStandardMaterial({ map: mask, color: 0xb8bcb8, roughness: 0.42, vertexColors: true })],
    ['canister', new THREE.MeshStandardMaterial({ color: 0x39453a, roughness: 0.45, metalness: 0.5, vertexColors: true })],
    ['balaclava', new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.95 })],
    ['clean', new THREE.MeshStandardMaterial({ color: 0x2f86d8, roughness: 0.5, vertexColors: true, side: THREE.DoubleSide })],
  ]);
  return suitMats;
}

const ownMats = new Map<THREE.Material, THREE.Material>();
/** The same material for your own arms. They sit right at the eye, so a lamp overhead must never blow them out. */
function ownMaterial(m: THREE.Material) {
  let o = ownMats.get(m);
  if (!o) {
    ownMats.set(m, (o = m.clone()));
    o.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
      { float peak = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)), over = max(0., peak - .32); gl_FragColor.rgb *= (min(peak, .32) + over / (1. + over / .4)) / max(peak, 1e-4); }`); };
  }
  return o;
}

const FINGERS = ['f_index', 'f_middle', 'f_ring', 'f_pinky', 'thumb'];

/** A posed copy of the worker model. */
class Rig {
  readonly root = new THREE.Group();
  readonly meshes = new Map<string, THREE.SkinnedMesh>();
  readonly mixer: THREE.AnimationMixer;
  readonly actions = new Map<string, THREE.AnimationAction>();
  private bones = new Map<string, THREE.Bone>();
  private rest = new Map<THREE.Bone, THREE.Quaternion>();

  constructor(gltf: GLTF, private part: 'Worker' | 'Arms') {
    const model = clone(gltf.scene);
    const mats = workerMaterials(gltf.scene), drop: THREE.Object3D[] = [];
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones.set(o.name.replace(/[^\w]/g, '').replace('DEF', ''), o as THREE.Bone);
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      if (m.name !== part && !m.parent?.name.startsWith(part) && !m.name.startsWith(part)) { drop.push(m); return; }
      const name = (m.material as THREE.Material).name;
      m.material = mats.get(name) ?? m.material;
      if (part === 'Arms') m.material = ownMaterial(m.material as THREE.Material);
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = part === 'Worker';
      this.meshes.set(name, m);
    });
    drop.forEach((o) => o.removeFromParent());
    for (const b of this.bones.values()) this.rest.set(b, b.quaternion.clone());     // the model rests with straight fingers
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    for (const c of gltf.animations) {
      const a = this.mixer.clipAction(c);
      a.play();
      a.weight = 0;
      this.actions.set(c.name, a);
    }
  }
  bone(n: string) {
    const b = this.bones.get(n);
    if (!b) throw new Error(`The worker model has no bone "${n}"`);
    return b;
  }
  /** Turn a bone around a world-space axis on top of its animation. */
  turn(b: THREE.Bone, axis: THREE.Vector3, angle: number) {
    if (!angle) return;
    b.parent!.getWorldQuaternion(qa);
    qb.setFromAxisAngle(axis, angle);
    b.quaternion.premultiply(qa.clone().invert().multiply(qb).multiply(qa));
    b.updateMatrixWorld(true);
  }
  /** Swing a bone so that it points along a world direction, by `k` (0 to 1). */
  aim(b: THREE.Bone, tip: THREE.Bone, dir: THREE.Vector3, k: number) {
    b.getWorldPosition(va);
    tip.getWorldPosition(vb).sub(va).normalize();
    qb.setFromUnitVectors(vb, dir).slerp(new THREE.Quaternion(), 1 - k);
    b.parent!.getWorldQuaternion(qa);
    b.quaternion.premultiply(qa.clone().invert().multiply(qb).multiply(qa));
    b.updateMatrixWorld(true);
  }
  /** Bend an arm so the wrist ends at a world position. `pole` is where the elbow should point. */
  grab(side: 'L' | 'R', at: THREE.Vector3, pole: THREE.Vector3, k: number) {
    const upper = this.bone(`upper_arm${side}`), fore = this.bone(`forearm${side}`), hand = this.bone(`hand${side}`);
    const s = upper.getWorldPosition(new THREE.Vector3()), e = fore.getWorldPosition(new THREE.Vector3()), h = hand.getWorldPosition(new THREE.Vector3());
    const a = e.distanceTo(s), b = h.distanceTo(e), n = at.clone().sub(s), d = Math.min(n.length(), (a + b) * 0.999);
    n.normalize();
    const c = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), p = pole.clone().addScaledVector(n, -pole.dot(n)).normalize();
    const elbow = n.clone().multiplyScalar(c).addScaledVector(p, Math.sqrt(1 - c * c));
    this.aim(upper, fore, elbow, k);
    fore.getWorldPosition(e);
    this.aim(fore, hand, at.clone().sub(e).normalize(), k);
  }
  /** Straighten fingers: 0 keeps the animated curl, 1 is a flat hand. */
  open(side: 'L' | 'R', k: number, fingers: string[] = FINGERS) {
    for (const f of fingers) for (const n of ['01', '02', '03']) {
      const b = this.bone(`${f}${n}${side}`);
      b.quaternion.slerp(this.rest.get(b)!, k);
    }
  }
  /** Fingers wrapped round something, the way they are when running. */
  private fist: Map<THREE.Bone, THREE.Quaternion> | null = null;
  close(side: 'L' | 'R', k: number) {
    if (!this.fist) {
      this.fist = new Map();
      const now = new Map([...this.bones.values()].map((b) => [b, b.quaternion.clone()] as const)), w = [...this.actions.values()].map((a) => a.weight);
      this.actions.forEach((a, n) => { a.weight = n === 'jog' ? 1 : 0; }); this.mixer.update(0);
      for (const s of ['L', 'R']) for (const f of FINGERS) for (const n of ['01', '02', '03']) { const b = this.bone(`${f}${n}${s}`); this.fist.set(b, b.quaternion.clone()); }
      [...this.actions.values()].forEach((a, i) => { a.weight = w[i]; }); now.forEach((q, b) => b.quaternion.copy(q));
    }
    for (const f of FINGERS) for (const n of ['01', '02', '03']) { const b = this.bone(`${f}${n}${side}`); b.quaternion.slerp(this.fist.get(b)!, k); }
  }
  private gloves = false;
  setGloves(clean: boolean) {
    const m = this.meshes.get('rubber');
    if (!m || clean === this.gloves) return;
    this.gloves = clean; const mat = suitMats!.get(clean ? 'clean' : 'rubber')!; m.material = this.part === 'Arms' ? ownMaterial(mat) : mat;
  }
  setTime(n: string, t: number) { this.actions.get(n)!.time = t; }
  weight(n: string, w: number) { this.actions.get(n)!.weight = w; }
  duration(n: string) { return this.actions.get(n)!.getClip().duration; }
}

/** Ground speed each cycle was animated for, in m/s, slowest first. */
const GAITS: [string, number][] = [['walk', 1.15], ['jog', 3.1], ['sprint', 5.4]];

/** Extra facts about someone who is in the van or has their hands full. */
export interface Ride {
  /** Which way the thing they stand on points. */
  yaw: number;
  /** 0 driver, 1 passenger, -1 standing. */
  seat: number;
  /** Where the hands go, in world space. */
  hands?: [THREE.Vector3, THREE.Vector3];
  /** Half the width of what they carry. */
  wide?: number;
}
const STANDING: Ride = { yaw: 0, seat: -1 };
/** Centre of a carried box, seen from the feet: up and forward. */
export const CARRY = { y: 1.06, z: 0.5, wide: 0.27 };

export const EMOTE_SECONDS: Record<Emote, number> = { wave: 2.2, point: 1.8, dance: 6 };

/** The full body other people see (and that casts your own shadow). */
export class Avatar {
  readonly root: THREE.Group;
  private rig: Rig;
  private phase = 0; private idleT = Math.random() * 5; private airW = 0; private crouchW = 0; private speed = 0;
  private lean = 0; private emote: Emote | null = null; private emoteT = 0; private emoteW = 0;
  private busyW = 0; private lastHands: [THREE.Vector3, THREE.Vector3] | null = null;
  /** Called when a foot lands. */
  onStep: (speed: number) => void = () => {};

  constructor(gltf: GLTF, shadowOnly = false) {
    this.rig = new Rig(gltf, 'Worker');
    this.root = this.rig.root;
    if (shadowOnly) {
      const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
      for (const m of this.rig.meshes.values()) { m.material = hidden; m.receiveShadow = false; }
    }
  }
  play(e: Emote) { this.emote = e; this.emoteT = 0; }

  private carryW = 0;

  update(s: PlayerState, dt: number, ride: Ride = STANDING) {
    const r = this.rig;
    const maskOff = !!(s.flags & FLAG.maskOff);
    r.meshes.get('mask')!.visible = r.meshes.get('canister')!.visible = !maskOff;
    r.meshes.get('balaclava')!.visible = maskOff;

    const facing = s.yaw + ride.yaw;
    if (ride.seat >= 0) { this.sit(s, ride, facing); return; }
    const speed = Math.hypot(s.vx, s.vz);
    this.speed = damp(this.speed, speed, 12, dt);
    this.airW = damp(this.airW, s.flags & FLAG.air ? 1 : 0, 12, dt);
    this.crouchW = damp(this.crouchW, s.flags & FLAG.crouch ? 1 : 0, 12, dt);

    // Legs follow the direction of travel; the chest keeps facing where the player looks.
    let turn = 0, back = 1;
    if (speed > 0.3) {
      turn = wrapAngle(Math.atan2(-s.vx, -s.vz) - s.yaw);
      if (Math.abs(turn) > Math.PI * 0.6) { turn = wrapAngle(turn + Math.PI); back = -1; }
      turn = Math.max(-1.1, Math.min(1.1, turn));
    }
    this.lean = damp(this.lean, turn, 10, dt);
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw + Math.PI + this.lean;

    // Emotes end by themselves, or when the player walks off.
    if (this.emote) {
      this.emoteT += dt;
      if (this.emoteT > EMOTE_SECONDS[this.emote] || (this.emote === 'dance' && speed > 0.5)) this.emote = null;
    }
    const dancing = this.emote === 'dance';
    this.emoteW = damp(this.emoteW, this.emote ? 1 : 0, 9, dt);
    const danceW = dancing ? this.emoteW : 0;

    // Mix the gaits on one shared phase so that feet never fight each other.
    const v = this.speed, w: Record<string, number> = { idle: 0, walk: 0, jog: 0, sprint: 0 };
    let clipSpeed = GAITS[0][1];
    if (v < GAITS[0][1]) { w.walk = Math.min(1, v / 0.6); w.idle = 1 - w.walk; }
    else {
      let i = 0;
      while (i < GAITS.length - 2 && v > GAITS[i + 1][1]) i++;
      const [a, sa] = GAITS[i], [b, sb] = GAITS[i + 1], k = Math.min(1, (v - sa) / (sb - sa));
      w[a] = 1 - k; w[b] = k;
      clipSpeed = sa + (sb - sa) * k;
    }
    const cycle = GAITS.reduce((n, [g]) => n + w[g] * r.duration(g), 0) || r.duration('walk');
    const rate = Math.min(1.6, Math.max(0.6, v / clipSpeed));
    const prev = this.phase;
    if (v > 0.15) this.phase = (((this.phase + (back * rate * dt) / cycle) % 1) + 1) % 1;
    if (v > 0.5 && this.airW < 0.5 && Math.floor(prev * 2) !== Math.floor(this.phase * 2)) this.onStep(v);
    this.idleT += dt;

    const ground = (1 - this.airW) * (1 - danceW), stand = ground * (1 - this.crouchW), low = ground * this.crouchW;
    const moving = Math.min(1, v / 0.6);
    for (const a of r.actions.values()) a.weight = 0;
    for (const n of ['idle', 'walk', 'jog', 'sprint']) r.weight(n, w[n] * stand);
    for (const [g] of GAITS) r.setTime(g, this.phase * r.duration(g));
    r.weight('crouch_idle', low * (1 - moving)); r.weight('crouch_walk', low * moving);
    r.setTime('crouch_walk', this.phase * r.duration('crouch_walk'));
    r.weight('air', this.airW); r.weight('dance', danceW * (1 - this.airW));
    for (const n of ['idle', 'crouch_idle', 'air', 'dance']) r.setTime(n, this.idleT % r.duration(n));
    r.mixer.update(0);
    this.root.updateMatrixWorld(true);

    if (dancing) return;
    for (const b of ['spine001', 'spine002', 'spine003']) r.turn(r.bone(b), UP, -this.lean / 3);
    const right = new THREE.Vector3(Math.cos(facing), 0, -Math.sin(facing));
    r.turn(r.bone('spine003'), right, s.pitch * 0.25);
    r.turn(r.bone('neck'), right, s.pitch * 0.3);
    r.turn(r.bone('head'), right, s.pitch * 0.35);
    this.carryW = damp(this.carryW, s.flags & FLAG.carry ? 1 : 0, 14, dt);
    const wide = ride.wide ?? CARRY.wide;
    if (ride.hands) this.lastHands = ride.hands;
    this.busyW = damp(this.busyW, ride.hands ? 1 : 0, 11, dt);
    if (this.busyW > 0.02 && this.lastHands) {                         // working at a machine
      this.lastHands.forEach((at, i) => { const k = i ? 1 : -1; r.grab(i ? 'R' : 'L', at, new THREE.Vector3(right.x * k * 0.7, -1, right.z * k * 0.7), this.busyW); });
    } else if (this.carryW > 0.02) {
      for (const [side, k] of [['L', -1], ['R', 1]] as const) {
        const at = new THREE.Vector3(right.x * k * wide, CARRY.y - 0.12, right.z * k * wide).add(new THREE.Vector3(-Math.sin(facing), 0, -Math.cos(facing)).multiplyScalar(CARRY.z - 0.04));
        at.y -= this.crouchW * 0.5;
        r.grab(side, at.add(this.root.getWorldPosition(va.clone())), new THREE.Vector3(right.x * k * 0.7, -1, right.z * k * 0.7), this.carryW);
        r.open(side, this.carryW * 0.8);
      }
    } else gesture(r, this.emote, this.emoteT, this.emoteW, facing, s.pitch);
  }
  /** In a seat: legs forward, head free, the driver's hands on the wheel. */
  private sit(s: PlayerState, ride: Ride, facing: number) {
    const r = this.rig, clip = ride.seat === 0 ? 'drive' : 'sit';
    this.speed = this.airW = this.crouchW = this.lean = this.carryW = 0; this.emote = null; this.emoteW = 0;
    this.root.position.set(s.x, s.y - 0.05, s.z);                     // sinks into the cushion a little
    this.root.rotation.y = Math.PI;
    for (const a of r.actions.values()) a.weight = 0;
    r.weight(clip, 1); r.setTime(clip, 0);
    r.mixer.update(0);
    this.root.updateMatrixWorld(true);
    const turn = THREE.MathUtils.clamp(wrapAngle(s.yaw), -1.25, 1.25);
    r.turn(r.bone('neck'), UP, turn * 0.45); r.turn(r.bone('head'), UP, turn * 0.55);
    r.turn(r.bone('head'), new THREE.Vector3(Math.cos(facing), 0, -Math.sin(facing)), s.pitch * 0.7);
    if (ride.hands) {
      const side = new THREE.Vector3(Math.cos(ride.yaw), 0, -Math.sin(ride.yaw));
      ride.hands.forEach((at, i) => { r.grab(i ? 'R' : 'L', at, side.clone().multiplyScalar(i ? 0.6 : -0.6).setY(-1), 1); r.open(i ? 'R' : 'L', 0.15); });
    }
  }
  /** Fresh blue gloves, or the grubby black ones. */
  setClean(on: boolean) { this.rig.setGloves(on); }
  headPosition(out: THREE.Vector3) { return this.rig.bone('head').getWorldPosition(out); }
}

const dirU = new THREE.Vector3(), dirF = new THREE.Vector3();
/** Right-arm gestures, shared by the full body and the first-person arms. */
function gesture(r: Rig, e: Emote | null, t: number, w: number, yaw: number, pitch: number, own = false) {
  if (w < 0.01 || !e || e === 'dance') return;
  const k = Math.min(1, w * 1.2) * Math.min(1, (EMOTE_SECONDS[e] - t) * 5);
  if (k <= 0) return;
  const upper = r.bone('upper_armR'), fore = r.bone('forearmR'), hand = r.bone('handR');
  if (e === 'wave') {
    const s = Math.sin(t * 11);
    if (own) { dirU.set(0.12, -0.3, -0.9); dirF.set(s * 0.3, 1, -0.35); }      // in front of your own eyes
    else { dirU.set(0.75, 0.1, -0.5); dirF.set(0.18 + s * 0.38, 1, -0.3); }
  } else { dirU.set(0.12, 0, -1); dirF.set(-0.02, 0.04, -1); }
  for (const d of [dirU, dirF]) d.normalize().applyEuler(new THREE.Euler(e === 'point' ? pitch : own ? pitch : pitch * 0.3, yaw, 0, 'YXZ'));
  r.aim(upper, fore, dirU, k);
  r.aim(fore, hand, dirF, k);
  r.open('R', k * 0.95, e === 'wave' ? FINGERS : ['f_index']);
}

/** Your own gloves. Drawn tiny and very close to the eye, so they never poke through walls. */
export class FirstPersonArms {
  readonly root = new THREE.Group();
  private rig: Rig;
  private hold = new THREE.Group();
  private bob = 0; private idle = 0; private emote: Emote | null = null; private emoteT = 0; private emoteW = 0;
  private use = 0; private raise = 0; private sway = new THREE.Vector2();

  constructor(gltf: GLTF) {
    this.rig = new Rig(gltf, 'Arms');
    this.rig.root.rotation.y = Math.PI;
    this.hold.add(this.rig.root);
    this.root.add(this.hold);
    this.root.scale.setScalar(0.12);
    this.root.traverse((o) => o.layers.set(HANDS));
  }
  play(e: Emote) { this.emote = e; this.emoteT = 0; }
  setClean(on: boolean) { this.rig.setGloves(on); }
  /** Reach out to press or grab something. */
  reach() { this.use = 1; }
  look(dx: number, dy: number) { this.sway.x = THREE.MathUtils.clamp(this.sway.x + dx * 0.0004, -0.05, 0.05); this.sway.y = THREE.MathUtils.clamp(this.sway.y + dy * 0.0004, -0.05, 0.05); }

  /**
   * `hands`: where to hold on, in camera space. `look`: how the head is turned in the seat, so the body stays facing forwards.
   */
  update(dt: number, speed: number, grounded: boolean, stepPhase: number, hold?: { hands?: [THREE.Vector3, THREE.Vector3]; look?: THREE.Quaternion; open?: number; close?: number }) {
    const r = this.rig;
    this.idle += dt;
    this.use = Math.max(0, this.use - dt * 2.6);
    this.sway.multiplyScalar(Math.exp(-9 * dt));
    if (this.emote && (this.emoteT += dt) > EMOTE_SECONDS[this.emote]) this.emote = null;
    this.emoteW = damp(this.emoteW, this.emote ? 1 : 0, 9, dt);
    const run = THREE.MathUtils.smoothstep(speed, 3.2, 4.6);
    this.raise = damp(this.raise, run, 8, dt);
    this.bob = damp(this.bob, grounded ? Math.min(1, speed / 3) : 0, 8, dt);

    for (const a of r.actions.values()) a.weight = 0;
    r.weight('idle', 1 - this.raise); r.weight('jog', this.raise);      // open hands at rest, fists when running
    r.setTime('jog', stepPhase * r.duration('jog'));
    r.mixer.update(0);
    // Everything below is posed in the arms' own space, where the camera looks along -Z.
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(q0);
    const reach = Math.sin(Math.min(1, this.use) * Math.PI), breathe = Math.sin(this.idle * 1.6) * 0.012;
    const swing = Math.sin(stepPhase * Math.PI * 2) * this.raise;
    this.pose('L', -1, breathe + swing * 0.55, 0);
    this.pose('R', 1, breathe - swing * 0.55, reach);
    if (this.emote && this.emote !== 'dance') {
      const e = new THREE.Euler().setFromQuaternion(q0, 'YXZ');
      if (!hold) gesture(r, this.emote, this.emoteT, this.emoteW, e.y, e.x, true);
    }
    if (hold) { this.grip(hold); return; }
    const b = this.bob;
    this.hold.quaternion.identity();
    this.hold.position.set(
      Math.cos(stepPhase * Math.PI * 2) * 0.02 * b - this.sway.x * 1.5,
      -PLAYER.eye + 0.14 + this.raise * 0.05 - this.emoteW * 0.1 - Math.abs(Math.sin(stepPhase * Math.PI * 2)) * 0.03 * b + this.sway.y * 1.5,
      0.02 - reach * 0.1 - (this.emote && this.emote !== 'dance' ? this.emoteW : 0) * 0.3,
    );
  }
  private grip(hold: { hands?: [THREE.Vector3, THREE.Vector3]; look?: THREE.Quaternion; open?: number; close?: number }) {
    const r = this.rig;
    if (hold.look) this.hold.quaternion.copy(hold.look).invert(); else this.hold.quaternion.identity();
    this.hold.position.set(0, -PLAYER.eye + 0.1, hold.look ? 0.1 : 0.04).applyQuaternion(this.hold.quaternion);
    this.root.updateMatrixWorld(true);
    const q = this.hold.getWorldQuaternion(new THREE.Quaternion());
    (['L', 'R'] as const).forEach((side, i) => {
      const k = i ? 1 : -1, at = hold.hands ? hold.hands[i].clone() : new THREE.Vector3(k * 0.17, -0.72, -0.42).applyQuaternion(this.hold.quaternion);
      r.grab(side, this.root.localToWorld(at), new THREE.Vector3(k * 0.8, -1, 0.1).applyQuaternion(q), 1);
      r.open(side, hold.open ?? (hold.look ? 0.12 : 0.85));
      if (hold.close) r.close(side, hold.close);
    });
  }
  private pose(side: 'L' | 'R', sign: number, lift: number, reach: number) {
    const r = this.rig;
    const upper = r.bone(`upper_arm${side}`), fore = r.bone(`forearm${side}`), hand = r.bone(`hand${side}`);
    dirU.set(sign * 0.16, -0.8 + lift * 0.4 + reach * 0.55, -0.62 - reach * 0.4).normalize().applyQuaternion(q0);
    dirF.set(sign * -0.24, 0.3 + lift + reach * 0.05, -1).normalize().applyQuaternion(q0);
    r.aim(upper, fore, dirU, 1);
    r.aim(fore, hand, dirF, 1);
    r.open(side, 0.3 * (1 - this.raise) + reach * 0.5);
  }
}
const q0 = new THREE.Quaternion();
