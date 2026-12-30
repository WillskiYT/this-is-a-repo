import { describe, expect, it } from 'vitest';
import { BOXES, DOOR, LINE, POSTS, STATIONS } from '../shared/config';
import { ACTS, bagScore, bagWeight, batchQuality, boxGrade, canPour, enough, grade, grace, gush, INGREDIENTS, isFull, missing, mistakes, newCard, newRecipe, offers, packed, POST_NAMES, poured, scoops, swirling, tasks, trayAt, trayQuality, vialX, type Act, type Ingredient, type Note, type Post } from '../shared/line';
import { FLAG, pack, parseClientMsg, SIM_VAN, type ServerMsg } from '../shared/protocol';
import { startFrame } from '../shared/start';
import { Room } from '../server/rooms';

/** Repeatable "random" numbers. */
const dice = (seed = 5) => () => ((seed = (seed * 16807) % 2147483647) % 10000) / 10000;

/** A shift with one or two players who can walk anywhere at once. */
function shift(players = 2, seed = 5) {
  const r = new Room('ABCD', players === 1, dice(seed)), got: ServerMsg[][] = [];
  for (let i = 0; i < players; i++) { const g: ServerMsg[] = []; got.push(g); r.add({ send: (m) => g.push(structuredClone(m)), close() {} }, `P${i}`, undefined, false); }
  const l = r.making.line, notes = (k?: Note) => got[0].filter((m) => m.t === 'note' && (!k || m.k === k)) as Extract<ServerMsg, { t: 'note' }>[];
  const go = (s: number, x: number, z: number, flags = 0) => r.handle(s, { t: 's', s: pack({ t: 0, x, y: 0, z, yaw: 0, pitch: 0, vx: 0, vz: 0, flags }) });
  const atScale = () => { const f = r.sim, s = STATIONS.box; return BOXES.home.findIndex((_, i) => r.world.held[i] < 0 && Math.hypot(f[SIM_VAN + i * 7] - s.x, f[SIM_VAN + i * 7 + 2] - s.z) < 0.5); };
  const can = (s: number) => offers(l, s, r.world.held.includes(s), atScale());
  /** Walks to whatever is offered and does it. */
  const act = (s: number, a: Act, n?: number, flags = 0) => {
    const o = can(s).find((x) => x.act === a && (n === undefined || x.n === n));
    if (!o) return false;
    go(s, o.at.x, o.at.z, flags); r.handle(s, { t: 'do', act: a, n: o.n });
    return true;
  };
  const post = (s: number, p: Post | null) => act(s, 'post', p ? POST_NAMES.indexOf(p) : -1);
  const work = (s: number, x: number, on = false, v = 0) => r.handle(s, { t: 'work', x, y: 0, on, v });
  const run = (sec: number, each?: () => void) => { for (let i = 0; i < Math.round(sec * 10); i++) { each?.(); r.tick(0.1); } };
  /** Pours this many scoops of what they hold, letting go at the right moment. */
  const tip = (s: number, amount: number, flags = 0) => {
    const i = l.hands[s] as Ingredient; let sec = 0; while (poured(i, sec) < amount) sec += 0.01;
    go(s, STATIONS.vat.x, STATIONS.vat.z, flags); work(s, 0, true); run(Math.floor(sec * 10) / 10); work(s, 0, false, sec);
  };
  /** Follows the card at the chemistry bench. */
  const brew = (s: number) => {
    post(s, 'lab');
    for (let i = 0; i < LINE.lab.order; i++) { const x = vialX(l.lab.want[i]); work(s, x, false); work(s, x, true); run(LINE.lab.pourSeconds + 0.15); }
    work(s, 0, false, 1); run(LINE.lab.swirlSeconds + 0.2);
  };
  const mix = (s: number, flags = 0) => { for (const i of INGREDIENTS) while (l.recipe[i] - l.have[i] > LINE.recipe.slack) { if (i === 'regret' && !l.lab.stock) brew(s); else act(s, 'take', INGREDIENTS.indexOf(i), flags); tip(s, Math.min(LINE.tip.hold, l.recipe[i] - l.have[i]), flags); if (l.hands[s]) act(s, 'back', 0, flags); } };
  /** Keeps the needle in the green like a careful person would. */
  const gas = (s: number) => { const aim = l.phase === 'pour' ? -1 : (LINE.heat.low + LINE.heat.high) / 2 / LINE.gas.power + (0.645 - l.heat) * 1.2; work(s, 0, false, Math.abs(aim - l.gas) < 0.03 ? 0 : Math.sign(aim - l.gas)); };
  return { r, l, got, notes, go, can, act, post, work, run, tip, brew, mix, gas, atScale };
}
type Shift = ReturnType<typeof shift>;

function cookTogether(t: Shift) {
  t.post(0, 'stir'); t.post(1, 'valve');
  for (let i = 0; i < 900 && t.l.phase !== 'pour'; i++) { t.work(0, 0, false, 1); t.gas(1); t.r.tick(0.1); }
  t.run(6, () => t.gas(1)); t.post(1, null);
}
function cookAlone(t: Shift) {
  t.act(0, 'clamp', 1); t.post(0, 'valve');
  for (let i = 0; i < 1500 && t.l.phase !== 'pour'; i++) {
    if (t.l.clamp === 'jam') { t.post(0, null); t.run(1.5); t.act(0, 'clamp', 1); t.post(0, 'valve'); }
    t.gas(0); t.r.tick(0.1);
  }
  t.run(6, () => t.gas(0)); t.post(0, null);
}
/** Fills one tray evenly and carries it to the rack. */
function pour(t: Shift, two: boolean) {
  t.act(0, 'mould'); t.act(0, 'place', 0);
  if (two) t.post(1, 'tray'); t.post(0, 'tap');
  for (let i = 0; i < 400; i++) {
    const tray = t.l.trays[trayAt(t.l, 'spout')];
    if (!tray || isFull(tray)) break;
    const lane = tray.lanes.findIndex((v) => v < 0.92);
    if (two) t.work(1, (lane - 1) * 0.66);
    t.work(0, (lane - 1) * 0.66, true); t.r.tick(0.1);
  }
  t.work(0, 0, false); t.post(0, null); if (two) t.post(1, null);
  t.act(0, 'lift', 0); t.act(0, 'place');
}
function bagUp(t: Shift, box: number) {
  t.act(0, 'lift'); t.act(0, 'place', 4);
  t.go(0, BOXES.home[box].x - 0.5, BOXES.home[box].z); t.r.handle(0, { t: 'grab', id: box }); t.act(0, 'box');
  t.post(0, 'scale');
  for (let i = 0; i < LINE.bag.perBox; i++) {
    const s = Math.ceil((LINE.bag.grams / t.l.flow) * 10) / 10;
    t.work(0, 0, true); t.run(s); t.work(0, 0, false, s);
  }
}

describe('the recipe', () => {
  it('always adds up, and always has sugar', () => {
    const d = dice(9);
    for (let i = 0; i < 200; i++) { const r = newRecipe(d); expect(scoops(r)).toBe(LINE.recipe.need); expect(r.sugar).toBeGreaterThan(1); }
    expect(scoops(newRecipe(() => 1))).toBe(LINE.recipe.need);
  });
  it('weighs whole bears and forgives a small slip', () => {
    expect(bagWeight(2.5, 100) % LINE.bag.bear).toBe(0); expect(bagWeight(-1, 100)).toBe(0);
    expect(bagScore(250)).toBe(1); expect(bagScore(261)).toBe(1); expect(bagScore(300)).toBeLessThan(0.8); expect(bagScore(9000)).toBe(0.3);
    expect([95, 75, 55, 35, 5].map(grade)).toEqual(['A', 'B', 'C', 'D', 'F']);
  });
});

describe('a batch from start to finish', () => {
  it.each([[1, 'alone'], [2, 'with two']])('%i: comes out well when done carefully %s', (players) => {
    for (const seed of [5, 77, 4242]) {
      const t = shift(players, seed), two = players === 2, clock = { s: 0 }, tick = t.r.tick.bind(t.r);
      t.r.tick = (dt) => { clock.s += dt; tick(dt); };
      t.act(0, 'suit'); if (two) t.act(1, 'suit');
      t.mix(0); expect(missing(t.l)).toEqual([]); expect(t.l.phase).toBe('mix');
      (two ? cookTogether : cookAlone)(t);
      expect(t.l.phase).toBe('pour'); expect(t.l.gas).toBe(0); expect(t.l.burnt).toBeLessThan(0.2);
      expect(clock.s).toBeLessThan(two ? 55 : 80);
      for (let i = 0; i < 3; i++) pour(t, two);
      expect(t.l).toMatchObject({ batch: 2, phase: 'mix', gas: 0 }); expect(scoops(t.l.have)).toBe(0);
      expect(t.l.trays.filter((x) => x.at.startsWith('rack')).length).toBe(3);
      t.run(LINE.cool.seconds + 1); expect(t.notes('ready').length).toBe(3);
      bagUp(t, 3);
      expect(packed(t.l.packs[3])).toBe(true); expect(['A', 'B']).toContain(boxGrade(t.l.packs[3]));
      expect(t.l.posts[0]).toBe(null); expect(trayAt(t.l, 'stack')).toBeGreaterThanOrEqual(0);
      expect(t.notes('packed').length).toBe(1); expect(t.notes('dirty').length + t.notes('mask').length).toBe(0);
    }
  });
});

describe('what goes wrong', () => {
  it('costs quality to handle candy with dirty gloves or without a respirator', () => {
    const t = shift(1); t.mix(0); expect(t.notes('dirty').length).toBeGreaterThan(2); expect(t.l.dirt).toBeGreaterThan(0.35);
    const u = shift(1); u.act(0, 'suit'); u.mix(0, FLAG.maskOff); expect(u.notes('mask').length).toBe(t.notes('dirty').length); expect(u.l.dirt).toBeCloseTo(u.notes('mask').length * LINE.dirt);
  });
  it('counts wrong scoops, warns about them, and draining starts over', () => {
    const t = shift(1); t.act(0, 'suit');
    for (let n = t.l.recipe.sugar + 1; n > 0; n -= LINE.tip.hold) { t.act(0, 'take', 0); t.tip(0, Math.min(LINE.tip.hold, n)); if (t.l.hands[0]) t.act(0, 'back'); }
    expect(t.notes('extra').length).toBe(1);
    const recipe = { ...t.l.recipe }; expect(t.act(0, 'drain')).toBe(true); expect(scoops(t.l.have)).toBe(0); expect(t.l.recipe).toEqual(recipe); expect(t.l.batch).toBe(1);
  });
  it('refuses gas under an empty vat', () => {
    const t = shift(1); expect(t.post(0, 'valve')).toBe(false); expect(t.can(0).some((o) => o.act === 'clamp')).toBe(false);
  });
  it('burns when nobody stirs', () => {
    const t = shift(2); t.mix(0); t.post(1, 'valve'); t.run(15, () => t.gas(1));
    expect(t.l.burnt).toBeGreaterThan(0.1); expect(t.l.progress).toBeLessThan(0.05); expect(tasks(t.l, 1, false, -1, true)[0]).toMatchObject({ level: 2 });
  });
  it('boils over on full gas, smokes up the room, shuts the gas, and can be rescued', () => {
    const t = shift(2); t.act(0, 'suit'); t.mix(0); t.post(0, 'stir'); t.post(1, 'valve');
    let worst = 1; t.run(25, () => { if (!t.notes('boil').length) { t.work(0, 0, false, 1); t.work(1, 0, false, 1); } worst = Math.min(worst, t.r.world.air); });
    expect(t.notes('boil').length).toBe(1); expect(worst).toBeLessThan(0.75); expect(t.l.posts[1]).toBe(null); expect(t.l.gas).toBe(0); expect(t.l.burnt).toBeGreaterThan(0.1);
    if (t.l.phase !== 'pour') cookTogether(t);
    expect(t.l.phase).toBe('pour');
  });
  it('jams the motor now and then until it is kicked', () => {
    const t = shift(1); t.act(0, 'suit'); t.mix(0); t.act(0, 'clamp', 1); t.post(0, 'valve');
    t.run(LINE.clamp.jamSeconds[1] + 1, () => t.gas(0)); expect(t.l.clamp).toBe('jam'); expect(t.can(0)[0].act).toBe('post');
    t.post(0, null); t.run(1); expect(t.l.stir).toBeLessThan(0.1); expect(t.act(0, 'clamp')).toBe(true); t.run(1); expect(t.l.stir).toBeGreaterThan(0.5);
  });
  it('may finish cooking just after the motor jams, and then needs no kick', () => {
    const t = shift(1); t.act(0, 'suit'); t.mix(0); t.act(0, 'clamp', 1); t.post(0, 'valve');
    t.run(LINE.clamp.jamSeconds[1] + 1, () => t.gas(0)); expect(t.l.clamp).toBe('jam'); t.post(0, null);
    Object.assign(t.l, { progress: 0.9999, stir: 0.6, heat: (LINE.heat.low + LINE.heat.high) / 2 }); t.run(0.3);
    expect(t.l.phase).toBe('pour'); expect(t.l.clamp).toBe('off'); expect(t.can(0).some((o) => /Kick/.test(o.text))).toBe(false);
  });
  it('cools slowly without fans, and goes hard when forgotten', () => {
    const make = () => { const t = shift(1); Object.assign(t.l.trays[0], { at: 'rack0', lanes: [1, 1, 1], q: 90 }); return t; };
    const a = make(), b = make(); b.r.world.fans = false; a.run(10); b.run(10); expect(a.l.trays[0].cool).toBeCloseTo(0.5, 1); expect(b.l.trays[0].cool).toBeLessThan(0.2);
    a.run(80); expect(a.notes('hard').length).toBe(0); expect(trayQuality(a.l.trays[0], grace({ alone: false }))).toBeLessThan(trayQuality(a.l.trays[0], grace({ alone: true })));
    a.run(60); expect(a.notes('hard').length).toBe(1); a.act(0, 'suit'); a.act(0, 'lift', 1); a.act(0, 'place', 4); expect(a.l.trays[0].q).toBeLessThan(55);
  });
  it('spills when a lane is overfilled', () => {
    const t = shift(1); Object.assign(t.l, { phase: 'pour', volume: 9.9, progress: 1 }); t.act(0, 'mould'); t.act(0, 'place', 0); t.post(0, 'tap');
    t.run(5, () => t.work(0, 0, true)); expect(t.notes('spill').length).toBeGreaterThan(0); expect(t.l.trays[trayAt(t.l, 'spout')].lanes).toEqual([0, 1, 0]);
    t.work(0, 0, false); t.post(0, null); t.act(0, 'lift', 0); expect(t.l.trays[t.l.hands[0] as number].q).toBeLessThan(70);
  });
});

describe('pouring by hand', () => {
  it('comes out only once it has tipped over, never runs back, and glugs', () => {
    for (const i of INGREDIENTS) {
      expect(poured(i, LINE.tip.seconds)).toBe(0); expect(gush(i, 0.1)).toBe(0);
      for (let s = 0, was = 0; s < 6; s += 0.02) { const now = poured(i, s); expect(now).toBeGreaterThanOrEqual(was - 1e-9); was = now; }
      expect(poured(i, 5)).toBeGreaterThan(LINE.tip.hold);
    }
  });
  it('counts by the clock of whoever pours, not by when the message arrives', () => {
    for (const late of [0, 0.4, 0.8]) {
      const t = shift(1); t.act(0, 'suit'); t.act(0, 'take', 0); t.go(0, STATIONS.vat.x, STATIONS.vat.z);
      t.work(0, 0, true); t.run(1.6 + late); t.work(0, 0, false, 1.65);
      expect(t.l.have.sugar).toBeCloseTo(poured('sugar', 1.65)); expect(t.l.left[0] + t.l.have.sugar).toBeCloseTo(LINE.tip.hold); expect(t.l.hands[0]).toBe('sugar');
    }
    const t = shift(1); t.act(0, 'take', 0); t.go(0, STATIONS.vat.x, STATIONS.vat.z); t.work(0, 0, true); t.run(1); t.work(0, 0, false, 90);
    expect(t.l.have.sugar).toBeLessThan(poured('sugar', 2.1));                    // nobody holds for longer than has passed
  });
  it('is done with an empty sack, stops at a full vat, and needs you to stand there', () => {
    const t = shift(1); t.act(0, 'take', 0); t.work(0, 0, true); expect(t.l.work[0].on).toBe(false);
    t.go(0, STATIONS.vat.x, STATIONS.vat.z); t.work(0, 0, true); t.run(4); expect(t.l.have.sugar).toBeCloseTo(LINE.tip.hold); expect(t.l.hands[0]).toBe(null); expect(t.l.work[0].on).toBe(false);
    t.l.have.sugar = LINE.recipe.max - 0.5; t.act(0, 'take', 0); t.go(0, STATIONS.vat.x, STATIONS.vat.z); t.work(0, 0, true); t.run(4);
    expect(scoops(t.l.have)).toBeLessThan(LINE.recipe.max + 0.2); expect(canPour(t.l, 0)).toBe(false); expect(t.l.hands[0]).toBe('sugar');
  });
  it('forgives a small slip, charges for a big one, and lets two people pour at once', () => {
    const t = shift(2); t.act(0, 'suit'); t.act(1, 'suit'); t.mix(0); expect(mistakes(t.l)).toBe(0); expect(batchQuality(t.l)).toBe(100);
    t.l.have.sugar -= 0.1; expect(enough(t.l)).toBe(true); expect(batchQuality(t.l)).toBe(100); t.l.have.sugar -= 0.9; expect(batchQuality(t.l)).toBeLessThan(85);
    const u = shift(2); u.act(0, 'take', 0); u.act(1, 'take', 0); for (const s of [0, 1]) { u.go(s, STATIONS.vat.x, STATIONS.vat.z); u.work(s, 0, true); }
    u.run(1); for (const s of [0, 1]) u.work(s, 0, false, 1); expect(u.l.have.sugar).toBeCloseTo(2 * poured('sugar', 1));
  });
  it('swaps one thing for another, and stops when they walk out or drop out', () => {
    const t = shift(1); t.act(0, 'take', 0); expect(t.act(0, 'take', 1)).toBe(true); expect(t.l.hands[0]).toBe('wobble'); expect(t.l.left[0]).toBe(LINE.tip.hold);
    t.go(0, STATIONS.vat.x, STATIONS.vat.z); t.work(0, 0, true); t.go(0, DOOR.x - 3, 0); expect(t.l.work[0].on).toBe(false); t.run(1); expect(t.l.have.wobble).toBe(0);
  });
});

describe('the chemistry bench', () => {
  it('makes a bottle from three vials in order and a good swirl', () => {
    const t = shift(1); expect(t.act(0, 'take', 3)).toBe(false); t.brew(0);
    expect(t.l.hands[0]).toBe('regret'); expect(t.l.left[0]).toBe(LINE.tip.hold); expect(t.l.posts[0]).toBe(null); expect(t.notes('vial').length).toBe(3); expect(t.notes('brewed').length).toBe(1);
    expect(t.l.lab).toMatchObject({ got: [], swirl: 0, stock: 0 });
    t.tip(0, 1); t.act(0, 'back'); expect(t.l.lab.stock).toBeCloseTo(1); expect(t.can(0).some((o) => o.act === 'post')).toBe(false);
    t.act(0, 'take', 3); expect(t.l.left[0]).toBeCloseTo(1); expect(t.l.lab.stock).toBe(0);
  });
  it('fizzes and starts over after a wrong vial, and says so', () => {
    const t = shift(1), pour = (i: number, sec = LINE.lab.pourSeconds + 0.15) => { t.work(0, vialX(i), false); t.work(0, vialX(i), true); t.run(sec); }; t.post(0, 'lab');
    pour(t.l.lab.want[0]); expect(t.l.lab.got).toEqual([t.l.lab.want[0]]);
    const air = t.r.world.air; pour(t.l.lab.want[2], 0.6); expect(t.l.lab.got).toEqual([]); expect(t.notes('fizz').length).toBe(1); expect(t.r.world.air).toBeLessThan(air);
    t.work(0, vialX(t.l.lab.want[0]), false); t.run(0.1); pour(t.l.lab.want[0], 0.5); expect(t.l.lab.got).toEqual([]); t.run(0.8); expect(t.l.lab.got.length).toBe(1);
  });
  it('waits for the swirl, keeps what is in the flask, and never asks for the same vial twice', () => {
    const t = shift(2); t.post(0, 'lab'); for (const i of t.l.lab.want) { t.work(0, vialX(i), false); t.work(0, vialX(i), true); t.run(1.3); }
    expect(swirling(t.l)).toBe(true); t.run(5); expect(t.l.lab.swirl).toBe(0); t.post(0, null); expect(t.post(1, 'lab')).toBe(true); t.work(1, 0, false, 1); t.run(4); expect(t.l.hands[1]).toBe('regret');
    const d = dice(3); for (let i = 0; i < 100; i++) expect(new Set(newCard(d)).size).toBe(LINE.lab.order);
  });
});

describe('two people', () => {
  it('need each other: no motor, and nothing pours until someone holds the tray', () => {
    const t = shift(2); t.mix(0); expect(t.can(0).some((o) => o.act === 'clamp')).toBe(false);
    Object.assign(t.l, { phase: 'pour', volume: 9.9, progress: 1 }); t.act(0, 'mould'); t.act(0, 'place', 0); t.post(0, 'tap');
    t.run(1, () => t.work(0, 0, true)); expect(t.l.volume).toBe(9.9); expect(t.notes('steady').length).toBe(1);
    t.post(1, 'tray'); t.work(1, -0.9); t.run(1, () => t.work(0, 0.9, true)); expect(t.l.trays[trayAt(t.l, 'spout')].lanes[0]).toBeGreaterThan(0.5);
  });
  it('can not take the same post, sack or tray', () => {
    const t = shift(2); t.mix(0); expect(t.post(0, 'stir')).toBe(true); expect(t.post(1, 'stir')).toBe(false);
    t.act(1, 'mould'); expect(t.act(1, 'take', 0)).toBe(false); expect(t.l.trays.filter((x) => x.at === 'hand1').length).toBe(1);
  });
  it('get the motor when one is alone, and lose it when a friend walks in', () => {
    const r = new Room('ABCD', false, dice()), link = () => ({ send() {}, close() {} });
    r.add(link(), 'A', undefined, false); expect(r.making.line.alone).toBe(true); r.making.line.clamp = 'on';
    r.add(link(), 'B', undefined, false); expect(r.making.line).toMatchObject({ alone: false, clamp: 'off' });
  });
});

describe('the rest of the building', () => {
  it('only works within reach, and not twice', () => {
    const t = shift(1); t.go(0, -5, 5); t.r.handle(0, { t: 'do', act: 'take', n: 0 }); expect(t.l.hands[0]).toBe(null);
    t.go(0, STATIONS.sugar.x, STATIONS.sugar.z); t.r.handle(0, { t: 'do', act: 'take', n: 0 }); expect(t.l.hands[0]).toBe('sugar');
    t.r.handle(0, { t: 'do', act: 'take', n: 0 }); t.r.handle(0, { t: 'grab', id: 0 }); expect(t.r.world.held[0]).toBe(-1);
  });
  it('dirties gloves outside and leaves candy tools behind', () => {
    const t = shift(1); t.act(0, 'suit'); t.act(0, 'mould'); t.go(0, DOOR.x - 3, 0);
    expect(t.l.clean[0]).toBe(false); expect(t.l.hands[0]).toBe(null); expect(trayAt(t.l, 'hand0')).toBe(-1); expect(t.notes('returned').length).toBe(1);
  });
  it('puts everything back when someone disconnects', () => {
    const t = shift(2); Object.assign(t.l.trays[2], { at: 'hand1', lanes: [1, 1, 1], q: 80 }); t.l.hands[1] = 2; t.act(0, 'mould');
    t.r.drop(1, t.r.slots[1].link!); expect(t.l.trays[2].at).toBe('rack0'); expect(t.l.hands[1]).toBe(null);
    const paused = structuredClone(t.l); t.run(3); expect(t.l).toEqual(paused);
  });
  it('starts with a few packed boxes, and only packed ones count at the door', () => {
    const t = shift(1); expect(t.l.packs.filter(packed).length).toBe(LINE.leftovers);
    expect(startFrame().length).toBe(t.r.sim.length);
  });
  it('sends a line that is small and quiet when nothing happens', () => {
    const t = shift(1); t.run(2); const seen = () => t.got[0].filter((m) => m.t !== 'night').length, n = seen(); t.run(10); expect(seen()).toBe(n);
    expect(JSON.stringify(t.r.making.view()).length).toBeLessThan(1500);
  });
  it('has a place to stand at every post, within reach of what you hold', () => {
    for (const p of POST_NAMES) { const s = POSTS[p]; expect(Math.hypot(s.x - s.at.x, s.z - s.at.z), p).toBeLessThan(1); }
  });
  it('refuses nonsense', () => {
    for (const bad of ['{"t":"do","act":"steal","n":0}', '{"t":"do","act":"take"}', '{"t":"work","x":1,"y":0,"on":1,"v":0}', '{"t":"work","x":1,"y":0,"on":true,"v":1e9}']) expect(parseClientMsg(bad)).toBeNull();
    for (const act of ACTS) expect(parseClientMsg(JSON.stringify({ t: 'do', act, n: 1 }))).toEqual({ t: 'do', act, n: 1 });
    const t = shift(1); for (const n of [-5, 99, 0.5]) t.r.handle(0, { t: 'do', act: 'take', n }); expect(t.l.hands[0]).toBe(null);
  });
});
