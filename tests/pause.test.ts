import { describe, expect, it } from 'vitest';
import { Physics } from '../client/physics';
import { Sim } from '../client/sim';
import { startFrame } from '../shared/start';

const DT = 1 / 60;
async function yard() {
  const physics = await Physics.create(); physics.box(0, -0.5, 0, 600, 1, 600);
  const sim = new Sim(physics, startFrame()); sim.setHost(true);
  let now = 0;
  const run = (seconds: number, paused: boolean, gas = 0) => { for (let i = 0; i < seconds * 60; i++) { sim.before(DT, (now += 1000 * DT), gas ? { steer: 0, gas, handbrake: false } : null, paused); physics.step(); sim.after(DT); } };
  return { sim, run };
}

describe('pausing', () => {
  it('holds a parked van and the boxes exactly where they are', async () => {
    const { sim, run } = await yard(); run(3, false);
    const van = sim.now.pos.clone(), box = sim.boxAt(1).clone(); run(60, true);
    expect(sim.now.pos.distanceTo(van)).toBeLessThan(0.001); expect(sim.boxAt(1).distanceTo(box)).toBeLessThan(0.001);
    run(2, false); expect(sim.now.pos.distanceTo(van)).toBeLessThan(0.03);
  });
  it('holds a van that was still dropping onto its springs', async () => {
    const { sim, run } = await yard(); run(0.05, false);
    const y = sim.now.pos.y; run(20, true); expect(Math.abs(sim.now.pos.y - y)).toBeLessThan(0.001);
    run(3, false); expect(sim.now.pos.y).toBeGreaterThan(-0.1);
  });
  it('stops a moving van in place and lets it roll on afterwards', async () => {
    const { sim, run } = await yard(); run(1, false); run(3, false, 1); const speed = sim.velocity.length(), at = sim.now.pos.clone(); expect(speed).toBeGreaterThan(4);
    run(10, true); expect(sim.now.pos.distanceTo(at)).toBeLessThan(0.001);
    run(DT, false, 1); expect(sim.velocity.length()).toBeGreaterThan(speed * 0.9); run(1, false, 1); expect(sim.now.pos.distanceTo(at)).toBeGreaterThan(2);
  });
  it('survives a pause that begins or ends while the other player runs the physics', async () => {
    const { sim, run } = await yard(); run(2, false); run(1, true); sim.setHost(false); run(1, true); sim.setHost(true); run(5, true);
    const y = sim.now.pos.y; run(3, false); expect(Math.abs(sim.now.pos.y - y)).toBeLessThan(0.05);
  });
});
