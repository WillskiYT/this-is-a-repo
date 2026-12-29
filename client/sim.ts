import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BOXES, NET, VAN } from '../shared/config';
import { FrameBuffer, type Pose } from '../shared/interp';
import { SIM_VAN, type Placement, type SimFrame } from '../shared/protocol';
import { GROUP, type Physics } from './physics';

export interface Pedals { steer: number; gas: number; handbrake: boolean }
interface Snap { pos: THREE.Vector3; quat: THREE.Quaternion }
const snap = (): Snap => ({ pos: new THREE.Vector3(), quat: new THREE.Quaternion() });
const copy = (to: Snap, from: Snap) => { to.pos.copy(from.pos); to.quat.copy(from.quat); };
const read = (b: RAPIER.RigidBody, to: Snap) => { const p = b.translation(), q = b.rotation(); to.pos.set(p.x, p.y, p.z); to.quat.set(q.x, q.y, q.z, q.w); };
const W = VAN.wheel, UPRIGHT = { x: 0, y: 1, z: 0 };
/** Wheel order: front left, front right, back left, back right. */
export const WHEELS = [[-W.x, W.front], [W.x, W.front], [-W.x, W.rear], [W.x, W.rear]] as const;
const r3 = (n: number) => Math.round(n * 1000) / 1000, r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * The van and the boxes. On the host they are real physics. For the other player they are solid
 * shapes that follow the host's messages, so both can walk around in the back and stack boxes.
 */
export class Sim {
  host = false;
  readonly van: RAPIER.RigidBody;
  readonly boxes: RAPIER.RigidBody[] = [];
  private car: RAPIER.DynamicRayCastVehicleController;
  private backDoors: RAPIER.Collider;
  private cur = { van: snap(), boxes: BOXES.home.map(snap) };
  private prev = { van: snap(), boxes: BOXES.home.map(snap) };
  /** Where things are drawn this frame. */
  readonly view = { van: snap(), boxes: BOXES.home.map(snap) };
  private buf = new FrameBuffer(NET.interpDelayMs, NET.maxExtrapolateMs);
  held: number[] = BOXES.home.map(() => -1);
  steer = 0; gas = 0; braking = false;
  /** Metres per second, forwards positive. */
  speed = 0;
  readonly velocity = new THREE.Vector3();
  readonly suspension = [0, 0, 0, 0];
  spin = [0, 0, 0, 0];
  /** 0..1 how much the tyres are sliding. */
  skid = 0;
  /** Strongest knock since last read, for sounds. */
  impact = 0;
  private lastVel = new THREE.Vector3();
  private frozen = false;
  /** Speeds from before the pause, van first. */
  private kept: { lin: RAPIER.Vector; ang: RAPIER.Vector }[] = [];
  private driven = false;
  /** Sideways push felt by the body, in m/s². */
  private sway = 0;

  constructor(physics: Physics, start: SimFrame) {
    const w = physics.world, solid = (x: number, y: number, z: number, a: number, b: number, c: number) =>
      w.createCollider(RAPIER.ColliderDesc.cuboid(a / 2, b / 2, c / 2).setTranslation(x, y, z).setDensity(0).setFriction(0.55).setRestitution(0.1).setCollisionGroups(GROUP.van), this.van);
    this.van = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setLinearDamping(0.02).setAngularDamping(0.35)
      .setAdditionalMassProperties(VAN.mass, { x: 0, y: VAN.com, z: -0.12 }, { x: 5400, y: 5400, z: 1500 }, { x: 0, y: 0, z: 0, w: 1 }));
    solid(0, 0.54, 0, 1.86, 0.16, 5.3);                                                      // floor
    for (const s of [-1, 1]) { solid(s * 0.94, 1.5, 1.3, 0.09, 1.8, 2.84); solid(s * 0.785, 0.74, W.rear, 0.29, 0.25, 1.0); }  // walls, wheel wells
    solid(0, 2.45, 1.3, 1.84, 0.1, 2.84);                                                    // roof
    solid(0, 1.5, -0.72, 1.86, 1.8, 1.16); solid(0, 0.92, -2.0, 1.8, 0.72, 1.4);             // cab, nose
    solid(0, 0.48, 2.78, 1.8, 0.2, 0.18);                                                    // back step
    this.backDoors = solid(0, 1.46, 2.71, 1.7, 1.68, 0.07);

    this.car = w.createVehicleController(this.van);
    for (const [x, z] of WHEELS) {
      const i = this.car.numWheels();
      this.car.addWheel({ x, y: W.radius + W.rest - 9.81 / 4 / W.stiffness, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, W.rest, W.radius);
      this.car.setWheelSuspensionStiffness(i, W.stiffness);
      this.car.setWheelSuspensionCompression(i, W.compression);
      this.car.setWheelSuspensionRelaxation(i, W.relaxation);
      this.car.setWheelMaxSuspensionTravel(i, W.travel);
      this.car.setWheelMaxSuspensionForce(i, 60_000);
      this.car.setWheelFrictionSlip(i, W.grip);
      this.car.setWheelSideFrictionStiffness(i, W.side);
    }
    const s = BOXES.size;
    for (const _ of BOXES.home) {
      const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.05).setAngularDamping(0.4));
      w.createCollider(RAPIER.ColliderDesc.cuboid(s.x / 2, s.y / 2, s.z / 2).setMass(BOXES.mass).setFriction(0.45).setRestitution(0.12).setCollisionGroups(GROUP.box), b);
      this.boxes.push(b);
    }
    this.load(start);
  }

  /** Jump straight to a frame: used when joining and when taking over the physics. */
  load(f: SimFrame) {
    const place = (b: RAPIER.RigidBody, i: number) => {
      b.setTranslation({ x: f[i], y: f[i + 1], z: f[i + 2] }, true); b.setRotation({ x: f[i + 3], y: f[i + 4], z: f[i + 5], w: f[i + 6] }, true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    };
    place(this.van, 1);
    this.boxes.forEach((b, i) => place(b, SIM_VAN + i * 7));
    this.buf.clear();
    this.settle();
  }
  private settle() {
    read(this.van, this.cur.van); this.boxes.forEach((b, i) => read(b, this.cur.boxes[i]));
    copy(this.prev.van, this.cur.van); this.cur.boxes.forEach((c, i) => copy(this.prev.boxes[i], c));
    copy(this.view.van, this.cur.van); this.cur.boxes.forEach((c, i) => copy(this.view.boxes[i], c));
    const v = this.van.linvel(); this.lastVel.set(v.x, v.y, v.z);
  }

  setHost(on: boolean) {
    if (on === this.host) return;
    this.host = on; this.frozen = false;
    const type = on ? RAPIER.RigidBodyType.Dynamic : RAPIER.RigidBodyType.KinematicPositionBased;
    const v = this.velocity.clone();
    this.van.setBodyType(type, true);
    this.boxes.forEach((b) => b.setBodyType(type, true));
    if (on) {                                                                                // carry the motion over
      this.van.setLinvel(v, true);
      this.boxes.forEach((b, i) => { if (this.inCargo(this.cur.boxes[i].pos)) b.setLinvel(v, true); });
    }
    this.buf.clear();
  }
  /** Gap between where the van was drawn and where newer data puts it, after a hiccup. Fades out instead of snapping. */
  private err = { v: new THREE.Vector3(), at: -Infinity };
  private probe = { van: snap(), boxes: BOXES.home.map(snap) };
  receive(f: SimFrame, now: number) {
    if (this.host) return;
    const had = this.sample(now, this.probe), before = this.probe.van.pos.clone();
    this.buf.push(f, now);
    if (!had) return;
    this.err.at = -Infinity;
    this.sample(now, this.probe);
    this.err.v.copy(before).sub(this.probe.van.pos); this.err.at = this.err.v.length() < 4 + this.velocity.length() * 1.2 ? now : -Infinity;      // further than that is a tow truck, not a hiccup
  }

  frame(t: number): SimFrame {
    const out = [Math.round(t)], add = (s: Snap) => out.push(r3(s.pos.x), r3(s.pos.y), r3(s.pos.z), r4(s.quat.x), r4(s.quat.y), r4(s.quat.z), r4(s.quat.w));
    add(this.cur.van);
    const v = this.van.linvel();
    out.push(r3(v.x), r3(v.y), r3(v.z), r3(this.steer), r3(this.gas), this.braking ? 1 : 0);
    this.cur.boxes.forEach(add);
    return out;
  }

  /** Orders from the server, for the host only. */
  put(list: Placement[], van?: 'flip' | 'home') {
    if (van) {
      const h = VAN.home, p = this.cur.van.pos, home = van === 'home';
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.cur.van.quat), yaw = home ? h.yaw : Math.atan2(-f.x, -f.z);
      this.van.setTranslation(home ? h : { x: p.x, y: Math.max(0.1, p.y) + 0.5, z: p.z }, true);
      this.van.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      this.van.setLinvel({ x: 0, y: 0, z: 0 }, true); this.van.setAngvel({ x: 0, y: 0, z: 0 }, true);
      this.steer = 0;
      read(this.van, this.cur.van); copy(this.prev.van, this.cur.van);
      this.lastVel.set(0, 0, 0);
    }
    for (const [id, x, y, z, vx, vy, vz] of list) {
      const b = this.boxes[id];
      b.setTranslation({ x, y, z }, true); b.setLinvel({ x: vx, y: vy, z: vz }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      if (!vx && !vy && !vz) b.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      read(b, this.cur.boxes[id]); copy(this.prev.boxes[id], this.cur.boxes[id]);
    }
  }
  /** Turn a carried box with the person holding it. */
  carry(id: number, pos: THREE.Vector3, quat: THREE.Quaternion) {
    const b = this.boxes[id];
    b.setTranslation(pos, true); b.setRotation(quat, true); b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    copy(this.cur.boxes[id], { pos, quat }); copy(this.view.boxes[id], this.cur.boxes[id]);
  }

  setHeld(held: number[]) {
    held.forEach((h, i) => { const c = this.boxes[i].collider(0); if (c.isEnabled() !== h < 0) c.setEnabled(h < 0); });
    this.held = [...held];
  }
  setBack(open: boolean) { if (this.backDoors.isEnabled() === open) this.backDoors.setEnabled(!open); }

  /** Before the world steps. */
  before(dt: number, now: number, pedals: Pedals | null, paused: boolean) {
    copy(this.prev.van, this.cur.van); this.cur.boxes.forEach((c, i) => copy(this.prev.boxes[i], c));
    if (!this.host) { this.follow(now); return; }
    if (paused !== this.frozen) {
      this.frozen = paused;
      // Fixed in place for real: a body with locked axes still drifts on with whatever speed it had.
      [this.van, ...this.boxes].forEach((b, i) => {
        if (paused) { this.kept[i] = { lin: b.linvel(), ang: b.angvel() }; b.setBodyType(RAPIER.RigidBodyType.Fixed, false); return; }
        b.setBodyType(RAPIER.RigidBodyType.Dynamic, true); b.setLinvel(this.kept[i].lin, true); b.setAngvel(this.kept[i].ang, true);
      });
    }
    if (paused) return;
    this.drive(dt, pedals);
    this.car.updateVehicle(dt, undefined, GROUP.ground);
  }

  private drive(dt: number, p: Pedals | null) {
    const c = this.car, f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.cur.van.quat), v = this.van.linvel();
    this.speed = v.x * f.x + v.y * f.y + v.z * f.z;
    const speed = this.speed, a = Math.abs(speed);
    this.driven = !!p;
    const want = (p?.steer ?? 0) * THREE.MathUtils.lerp(VAN.steerMax, VAN.steerFast, Math.min(1, Math.sqrt(a / 22)));
    const rate = (Math.abs(want) < Math.abs(this.steer) || want * this.steer < 0 ? VAN.steerReturn : VAN.steerRate) * dt * (1 - Math.min(0.55, a / 45));
    this.steer += THREE.MathUtils.clamp(want - this.steer, -rate, rate);
    const gas = p?.gas ?? 0;
    this.gas += (Math.abs(gas) - this.gas) * Math.min(1, dt * 7);
    // The gas pedal brakes when it points against the way we roll.
    this.braking = !p || (gas !== 0 && gas * speed < 0 && a > 0.6);
    let force = 0;
    if (!this.braking && gas > 0 && speed < VAN.topSpeed) force = Math.min(VAN.engineForce, VAN.enginePower / Math.max(1, a)) * gas;
    if (!this.braking && gas < 0 && speed > -VAN.topReverse) force = VAN.reverseForce * gas;
    const hand = !!p?.handbrake, brake = this.braking ? VAN.brake : gas === 0 ? 5 : 0;
    for (let i = 0; i < 4; i++) {
      const back = i > 1;
      c.setWheelSteering(i, back ? 0 : this.steer);
      c.setWheelEngineForce(i, back && !hand ? -force / 2 : 0);
      c.setWheelBrake(i, back && hand ? VAN.handbrake : back ? brake * 0.7 : brake);
      c.setWheelFrictionSlip(i, back && hand && a > 2 ? W.gripHandbrake : W.grip);
    }
    // The vehicle solver barely leans the body. Push the roof outwards ourselves so corners feel top-heavy and greed tips it.
    const down = [0, 1, 2, 3].filter((i) => c.wheelIsInContact(i)).length;
    if (down > 1 && a > 1.5) { const t = VAN.mass * this.sway * VAN.lean * dt; this.van.applyTorqueImpulse({ x: f.x * -t, y: f.y * -t, z: f.z * -t }, true); }
    const flat = Math.hypot(v.x, v.z), drag = VAN.drag * flat * dt;
    if (flat > 0.1) this.van.applyImpulse({ x: -v.x * drag, y: 0, z: -v.z * drag }, true);
  }

  private pose: Pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  private follow(now: number) {
    if (!this.sample(now, this.cur)) return;
    const c = this.cur.van;
    this.van.setNextKinematicTranslation(c.pos); this.van.setNextKinematicRotation(c.quat);
    this.cur.boxes.forEach((s, i) => { if (this.held[i] < 0) { this.boxes[i].setNextKinematicTranslation(s.pos); this.boxes[i].setNextKinematicRotation(s.quat); } });
  }
  private sample(now: number, to: { van: Snap; boxes: Snap[] }) {
    const f = this.buf.find(now);
    if (!f) return false;
    const set = (i: number, s: Snap) => { const p = FrameBuffer.pose(f, i, this.pose); s.pos.set(p.x, p.y, p.z); s.quat.set(p.qx, p.qy, p.qz, p.qw); };
    set(1, to.van);
    const mix = (i: number) => f.a[i] + (f.b[i] - f.a[i]) * f.k;
    this.velocity.set(mix(8), mix(9), mix(10));
    this.steer = mix(11); this.gas = mix(12); this.braking = f.b[13] > 0;
    const k = Math.exp(-Math.max(0, now - this.err.at) / 220), late = this.velocity.clone().multiplyScalar(f.over).addScaledVector(this.err.v, k);
    const real = snap(); copy(real, to.van);
    to.van.pos.add(late);
    to.boxes.forEach((s, i) => {
      if (this.held[i] >= 0) return;
      set(SIM_VAN + i * 7, s);
      if (this.inCargo(s.pos, real)) s.pos.add(late);
    });
    this.speed = -new THREE.Vector3(0, 0, 1).applyQuaternion(to.van.quat).dot(this.velocity);
    return true;
  }

  /** After the world steps. */
  after(dt: number) {
    if (this.host) {
      read(this.van, this.cur.van);
      this.boxes.forEach((b, i) => { if (this.held[i] < 0) read(b, this.cur.boxes[i]); });
      const v = this.van.linvel();
      this.velocity.set(v.x, v.y, v.z);
      this.boxes.forEach((_, i) => { if (this.cur.boxes[i].pos.y < -4) this.put([[i, BOXES.home[i].x, 1, BOXES.home[i].z, 0, 0, 0]]); });
      if (this.cur.van.pos.y < -4) this.put([], 'home');
    }
    this.impact = Math.max(this.impact, this.velocity.distanceTo(this.lastVel) - 14 * dt);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.cur.van.quat), side = right.dot(this.velocity);
    this.sway += (THREE.MathUtils.clamp(right.dot(this.lastVel.sub(this.velocity)) / -dt, -16, 16) - this.sway) * Math.min(1, dt * 9);
    this.lastVel.copy(this.velocity);
    const slide = THREE.MathUtils.clamp((Math.abs(side) - 1.1) / 4, 0, 1);
    this.skid += (slide - this.skid) * Math.min(1, dt * 12);
  }

  private ghosts = new Map<number, { pos: THREE.Vector3; vel: THREE.Vector3; t: number }>();
  /** Show a box flying at once on the screen of whoever let go, while the news travels to the host and back. */
  predict(id: number, pos: THREE.Vector3, vel: THREE.Vector3) { this.ghosts.set(id, { pos: pos.clone(), vel: vel.clone(), t: 0 }); }
  flying(id: number) { return this.ghosts.has(id); }

  /** Works out where everything is drawn, `k` of the way from the last step to this one. */
  draw(k: number, now: number, dt: number) {
    if (this.host || !this.sample(now, this.view)) {
      const mix = (o: Snap, a: Snap, b: Snap) => { o.pos.lerpVectors(a.pos, b.pos, k); o.quat.slerpQuaternions(a.quat, b.quat, k); };
      mix(this.view.van, this.prev.van, this.cur.van);
      this.view.boxes.forEach((o, i) => { if (this.held[i] < 0) mix(o, this.prev.boxes[i], this.cur.boxes[i]); });
    }
    for (const [id, g] of this.ghosts) {
      if ((g.t += dt) > 0.5) { this.ghosts.delete(id); continue; }
      const p = g.pos.clone().addScaledVector(g.vel, g.t); p.y = Math.max(g.pos.y - 1.6, p.y - 4.9 * g.t * g.t);
      this.view.boxes[id].pos.lerp(p, 1 - THREE.MathUtils.smoothstep(g.t, 0.15, 0.5));
    }
    for (let i = 0; i < 4; i++) {
      const len = this.host ? this.car.wheelSuspensionLength(i) ?? W.rest : W.rest - 9.81 / 4 / W.stiffness;
      this.suspension[i] += (len - this.suspension[i]) * Math.min(1, dt * 25);
      this.spin[i] += (this.speed / W.radius) * dt;
    }
  }

  // ---- van space ----
  private inv = new THREE.Quaternion();
  toLocal(p: { x: number; y: number; z: number }, s: Snap = this.cur.van, out = new THREE.Vector3()) { return out.set(p.x, p.y, p.z).sub(s.pos).applyQuaternion(this.inv.copy(s.quat).invert()); }
  toWorld(p: { x: number; y: number; z: number }, s: Snap = this.cur.van, out = new THREE.Vector3()) { return out.set(p.x, p.y, p.z).applyQuaternion(s.quat).add(s.pos); }
  get now() { return this.cur.van; }
  /** Moves something along with the van's last step. Returns how far the van turned, or null if the van jumped elsewhere. */
  ride(p: { x: number; y: number; z: number }, out: THREE.Vector3) {
    this.toWorld(this.toLocal(p, this.prev.van), this.cur.van, out);
    return Sim.yaw(this.cur.van.quat) - Sim.yaw(this.prev.van.quat);
  }
  boxAt(i: number) { return this.cur.boxes[i].pos; }
  /** The box under the crosshair, and how far away it is. */
  aim(eye: THREE.Vector3, dir: THREE.Vector3, reach: number) {
    let best = -1, near = reach;
    const s = BOXES.size, half = [s.x / 2 + 0.05, s.y / 2 + 0.05, s.z / 2 + 0.05];
    this.view.boxes.forEach((b, i) => {
      if (this.held[i] >= 0) return;
      const o = this.toLocal(eye, b), d = dir.clone().applyQuaternion(this.inv.copy(b.quat).invert());
      let a = 0, z = near;
      (['x', 'y', 'z'] as const).forEach((k, n) => {
        const t1 = (-half[n] - o[k]) / (d[k] || 1e-9), t2 = (half[n] - o[k]) / (d[k] || 1e-9);
        a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
      });
      if (a <= z && a < near) { near = a; best = i; }
    });
    return best < 0 ? null : { id: best, dist: near };
  }
  static yaw(q: THREE.Quaternion) { return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)); }
  inCargo(p: { x: number; y: number; z: number }, s: Snap = this.cur.van) {
    const l = this.toLocal(p, s), c = VAN.cargo;
    return Math.abs(l.x) < c.x && l.y > c.y0 - 0.12 && l.y < c.y1 && l.z > c.z0 && l.z < c.z1 + 0.1;
  }
  get upright() { return new THREE.Vector3(UPRIGHT.x, UPRIGHT.y, UPRIGHT.z).applyQuaternion(this.cur.van.quat).y; }
  get isDriven() { return this.driven; }
}
