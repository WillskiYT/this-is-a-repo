import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../client/physics';
import { Sim } from '../client/sim';
import { VAN } from '../shared/config';
import { startFrame } from '../shared/start';

const STEP = 1 / 60;
const world = async () => { const p = await Physics.create(); p.box(0, -0.5, 0, 900, 1, 900); const s = new Sim(p, startFrame()); s.setHost(true); return { p, s, t: 0 }; };
type World = Awaited<ReturnType<typeof world>>;
const go = (w: World, seconds: number, steer = 0, gas = 0, handbrake = false, each?: () => void, driver = true) => {
  for (let i = 0; i < seconds * 60; i++) { w.t += 1000 / 60; w.s.before(STEP, w.t, driver ? { steer, gas, handbrake } : null, false); w.p.step(); w.s.after(STEP); each?.(); }
};
const upTo = (w: World, v: number) => { for (let i = 0; i < 1500 && w.s.speed < v; i++) go(w, STEP, 0, 1); };

describe('walking', () => {
  let p: Physics;
  beforeAll(async () => { p = await Physics.create(); p.box(0, -0.5, 0, 200, 1, 200); p.box(6, 0.07, 0, 4, 0.14, 40); });
  const walk = (dir: number, seconds: number) => {
    const b = p.body(0, 0.02, 0), speeds: number[] = [];
    for (let i = 0; i < 20; i++) { p.step(); b.step(STEP, { x: 0, z: 0, sprint: false, crouch: false, jump: false }); }
    for (let i = 0; i < seconds * 60; i++) {
      const x = b.pos.x, z = b.pos.z;
      p.step(); b.step(STEP, { x: Math.cos(dir), z: Math.sin(dir), sprint: false, crouch: false, jump: false });
      if (i > 30) speeds.push(Math.hypot(b.pos.x - x, b.pos.z - z) / STEP);
    }
    b.solid = false;
    return { b, speeds };
  };
  it('never stalls or stutters, whichever way you walk', () => {
    for (let k = 0; k < 16; k++) {
      const { speeds } = walk((k / 16) * Math.PI * 2 + 0.01, 1.2);
      expect(Math.min(...speeds), `direction ${k}, step ${speeds.indexOf(Math.min(...speeds))}`).toBeGreaterThan(2.65);
      expect(Math.max(...speeds)).toBeLessThan(2.8);
    }
  });
  it('steps up a kerb without stopping', () => {
    const { b, speeds } = walk(0, 2.4);
    expect(b.pos.y).toBeGreaterThan(0.12);
    expect(Math.min(...speeds)).toBeGreaterThan(2);
  });
});

describe('the van', () => {
  it('stands still on its wheels', async () => {
    const w = await world(); go(w, 3, 0, 0, false, undefined, false);
    expect(Math.abs(w.s.now.pos.y)).toBeLessThan(0.05); expect(w.s.upright).toBeGreaterThan(0.999);
    expect(Math.hypot(w.s.now.pos.x - VAN.home.x, w.s.now.pos.z - VAN.home.z)).toBeLessThan(0.05);
  });
  it('drives, brakes and reverses', async () => {
    const w = await world(); go(w, 5, 0, 1); expect(w.s.speed).toBeGreaterThan(12);
    let t = 0; for (; t < 5 && w.s.speed > 0.5; t += STEP) go(w, STEP, 0, -1);
    expect(t).toBeLessThan(3.2); go(w, 2, 0, -1); expect(w.s.speed).toBeLessThan(-2); expect(w.s.speed).toBeGreaterThan(-7);
  });
  it('turns left when steered left', async () => {
    const w = await world(); go(w, 2, 0, 1); const yaw = Sim.yaw(w.s.now.quat); go(w, 0.7, 1, 0.5);
    expect(Sim.yaw(w.s.now.quat)).toBeGreaterThan(yaw + 0.1);
  });
  it('stays upright at town speeds and tips over when pushed too far', async () => {
    const calm = await world(); upTo(calm, 11); let up = 1; go(calm, 3, 1, 0.5, false, () => { up = Math.min(up, calm.s.upright); }); expect(up).toBeGreaterThan(0.95);
    const wild = await world(); upTo(wild, 23.5); go(wild, 3, 1, 0.7); expect(wild.s.upright).toBeLessThan(0.5);
    wild.s.put([], 'flip'); go(wild, 2, 0, 0, false, undefined, false); expect(wild.s.upright).toBeGreaterThan(0.99);
  });
  it('gets over kerbs, slowly or fast, straight or at an angle', async () => {
    for (const [speed, z] of [[3, 0], [9, 0], [3, 40], [9, 40]]) {
      const w = await world(), a = z ? 0.6 : 0;
      // Pavement across the way, turned a little for the second pair.
      w.p.box(-34 - Math.sin(a) * 2, 0.07, 0, 20, 0.14, 160, a);
      upTo(w, speed); let low = 1; go(w, 26 / speed + 1.5, 0, 0.35, false, () => { low = Math.min(low, w.s.upright); });
      expect(w.s.now.pos.x, `at ${speed} m/s`).toBeLessThan(-30); expect(low).toBeGreaterThan(0.93);
    }
  });
  const load = (w: World) => { w.s.setBack(false); for (let i = 0; i < 3; i++) { const q = w.s.toWorld({ x: 0, y: 1, z: 0.5 + i * 0.75 }); w.s.put([[i, q.x, q.y, q.z, 0, 0, 0]]); } go(w, 0.8, 0, 0, false, undefined, false); };
  it('keeps boxes inside with the doors shut, and loses them with the doors open', async () => {
    const shut = await world(); load(shut); go(shut, 4, 0, 1); go(shut, 1.5, 0, -1); go(shut, 2, 1, 1);
    for (let i = 0; i < 3; i++) expect(shut.s.inCargo(shut.s.boxAt(i))).toBe(true);
    const open = await world(); load(open); open.s.setBack(true); go(open, 6, 0, 1); go(open, 1.5, 0.6, 1); go(open, 1, -1, 1); go(open, 3, 0, 1);
    expect([0, 1, 2].filter((i) => !open.s.inCargo(open.s.boxAt(i))).length).toBeGreaterThan(0);
  });
  it('sends frames another computer can follow closely', async () => {
    const a = await world(), b = await world(); b.s.setHost(false);
    let worst = 0;
    for (let i = 0; i < 60 * 5; i++) {
      go(a, STEP, Math.sin(i / 50), 1);
      if (i % 2 === 0) b.s.receive(a.s.frame(a.t), a.t + 40);
      b.t = a.t; go(b, STEP, 0, 0, false, undefined, false); b.s.draw(1, b.t, STEP);
      if (i > 60) worst = Math.max(worst, b.s.view.van.pos.distanceTo(a.s.now.pos) - a.s.velocity.length() * 0.14);
    }
    expect(worst).toBeLessThan(0.25);
  });
  it('carries on smoothly when the physics changes hands', async () => {
    const w = await world(); go(w, 3, 0, 1); const v = w.s.speed; w.s.setHost(false); w.s.setHost(true); go(w, 0.1, 0, 1);
    expect(w.s.speed).toBeGreaterThan(v * 0.9);
  });
  it('keeps passengers aboard when their computer freezes for a second', async () => {
    const a = await world(), b = await world(); b.s.setHost(false);
    const seen = new THREE.Vector3(0.3, 0.65, 1.5), p = b.s.toWorld(seen);
    for (let i = 0; i < 60 * 6; i++) {
      go(a, STEP, 0.2, 1);
      if (i % 2 === 0) b.s.receive(a.s.frame(a.t), a.t + 40);
      if (i > 120 && i % 90 > 30) continue;                                              // one second out of every 1.5
      b.t = a.t; go(b, STEP, 0, 0, false, undefined, false);
      const o = new THREE.Vector3(); b.s.ride(p, o); p.copy(o);
      expect(b.s.toLocal(p).distanceTo(seen)).toBeLessThan(0.05);
    }
    expect(a.s.speed).toBeGreaterThan(12);
  });
  it('moves passengers along with it', async () => {
    const w = await world(), p = w.s.toWorld({ x: 0.3, y: 0.65, z: 1.5 }); go(w, 1, 0, 0); let off = 0;
    go(w, 3, 0.4, 1, false, () => { const o = new THREE.Vector3(); w.s.ride(p, o); p.copy(o); const l = w.s.toLocal(p); off = Math.max(off, Math.hypot(l.x - 0.3, l.y - 0.65, l.z - 1.5)); });
    expect(off).toBeLessThan(0.05);
  });
});
