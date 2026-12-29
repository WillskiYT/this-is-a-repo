/** Test players for the production line: they walk up to things, read the same hints a person sees, and use the real keys. */
import { BOXES, LINE, POSTS, STATIONS } from '../shared/config';
import { type Ingredient, type Line } from '../shared/line';
import { until, wait } from './browser';

type P = { x: number; y: number; z: number };
export const line = (p: any): Promise<Line> => p.evaluate('__game.line');
const EYE = 1.66;

/** Stands `from` and looks right at `to`. */
export const face = (p: any, from: { x: number; z: number }, to: P) => p.evaluate((v: number[]) => {
  const g = (window as any).__game; g.body.place(v[0], 0.02, v[1]); g.me.prev.copy(g.body.pos); g.me.aboard = false; g.me.yaw = v[2]; g.me.pitch = v[3];
}, [from.x, from.z, Math.atan2(-(to.x - from.x), -(to.z - from.z)), Math.atan2(to.y - EYE, Math.hypot(to.x - from.x, to.z - from.z))]);

/** Walks up, waits for the hint, presses E, and waits until `done` holds. */
export async function press(p: any, from: { x: number; z: number }, to: P, hint: string | RegExp, done: string) {
  await face(p, from, to);
  const ok = await until(p, hint instanceof RegExp ? `${hint}.test(__game.use ?? '')` : `__game.use === ${JSON.stringify(hint)}`, 6000);
  if (!ok) throw new Error(`Wanted "${hint}", but the game offers "${await p.evaluate('__game.use')}"`);
  await wait(170);
  await p.keyboard.press('KeyE');
  if (!(await until(p, done, 6000))) throw new Error(`Nothing came of "${hint}" (${done})`);
}

const FROM: Record<Ingredient, { x: number; z: number }> = { sugar: { x: 9.5, z: -5.4 }, wobble: { x: 6.35, z: -7.1 }, regret: { x: 7.5, z: -7.1 }, blue: { x: 3.4, z: -5.3 } };
export const suitUp = (p: any, slot: number) => press(p, { x: 0.4, z: -4.75 }, STATIONS.suit, 'Suit up: clean gloves', `__game.line.clean[${slot}]`);
/** Mixes a bottle of Regret Extract, reading the card. The autopilot does the hands. */
export async function brew(p: any, slot: number) {
  await press(p, POSTS.lab, POSTS.lab.at, 'Mix Regret Extract', `__game.post === 'lab' && __game.line.posts[${slot}] === 'lab'`);
  if (!(await until(p, `__game.line.hands[${slot}] === 'regret' && __game.post === null`, 40000))) throw new Error(`No extract: ${JSON.stringify((await line(p)).lab)}`);
}
export const fetch = async (p: any, slot: number, i: Ingredient) => {
  if (i === 'regret' && !(await line(p)).lab.stock) return brew(p, slot);
  await press(p, FROM[i], STATIONS[i], /^Take (?!the)/, `__game.line.hands[${slot}] === '${i}'`);
};
/** Tips what they hold until the vat has `to` of it, by the number on the screen, then lets go. */
export async function pour(p: any, slot: number, i: Ingredient, to: number) {
  await face(p, { x: 4.2, z: -5.3 }, STATIONS.vat);
  if (!(await until(p, `document.querySelector('#prompt').textContent.includes('Pour in')`, 6000))) throw new Error('No hint to pour');
  await p.evaluate(([k, n, me]: [string, number, number]) => new Promise<void>((done) => {
    const g = (window as any).__game, t0 = performance.now(); g.trigger(true);
    const look = setInterval(() => { if (g.inVat(k) >= n - 0.03 || g.line.hands[me] !== k || performance.now() - t0 > 8000) { clearInterval(look); g.trigger(false); done(); } }, 4);
  }), [i, to, slot]);
  await until(p, `!__game.line.work[${slot}].on`); await wait(250);
}
/** Gets `n` more of something into the vat, however many trips that takes, and puts the rest away. */
export async function scoop(p: any, slot: number, i: Ingredient, n = 1) {
  const to = Math.round((await line(p)).have[i]) + n;
  for (let trip = 0; (await line(p)).have[i] < to - LINE.recipe.slack && trip < 4; trip++) {
    if ((await line(p)).hands[slot] !== i) await fetch(p, slot, i);
    await pour(p, slot, i, to);
  }
  if ((await line(p)).hands[slot] !== null) await putBack(p, slot, i);
}
export async function putBack(p: any, slot: number, i: Ingredient) {
  await face(p, FROM[i], STATIONS[i]); await wait(400); await p.keyboard.press('KeyG');
  if (!(await until(p, `__game.line.hands[${slot}] === null`, 5000))) throw new Error('Could not put it back');
}
/** Holds the recipe, near enough? */
export const isMixed = (l: Line) => (['sugar', 'wobble', 'blue', 'regret'] as const).every((i) => Math.abs(l.have[i] - l.recipe[i]) <= LINE.recipe.slack);
export const mould = async (p: any, slot: number) => {
  await press(p, { x: 8.6, z: -7.1 }, STATIONS.mould, 'Take an empty mould', `typeof __game.line.hands[${slot}] === 'number'`);
  await press(p, { x: 6.5, z: -6.0 }, STATIONS.spout, 'Set the mould under the spout', `__game.line.hands[${slot}] === null`);
};
export const post = (p: any, slot: number, name: keyof typeof POSTS, hint: string) => press(p, POSTS[name], POSTS[name].at, hint, `__game.post === '${name}' && __game.line.posts[${slot}] === '${name}'`);
export const leave = async (p: any, slot: number) => { await p.keyboard.press('KeyE'); if (!(await until(p, `__game.post === null && __game.line.posts[${slot}] === null`, 5000))) throw new Error('Could not leave the post'); await wait(150); };
export const lift = async (p: any, slot: number, rack: number) => {
  await press(p, { x: 6.5, z: -6.0 }, STATIONS.spout, 'Take the tray', `typeof __game.line.hands[${slot}] === 'number'`);
  await press(p, { x: 9.9, z: -7.0 }, STATIONS.rack[rack], 'Slide the tray in to cool', `__game.line.hands[${slot}] === null`);
};
export const toTable = async (p: any, slot: number, rack: number) => {
  await press(p, { x: 9.9, z: -7.0 }, STATIONS.rack[rack], 'Take the tray, it is set', `typeof __game.line.hands[${slot}] === 'number'`);
  await press(p, { x: STATIONS.table.x, z: -3.0 }, STATIONS.table, 'Set the tray down for bagging', `__game.line.hands[${slot}] === null`);
};
/** Puts an empty box on the packing table, carried there by hand. */
export async function emptyBox(p: any, slot: number, id: number) {
  const b = await p.evaluate((i: number) => ({ ...(window as any).__game.sim.boxAt(i) }), id);
  await press(p, { x: b.x + 0.95, z: b.z }, { x: b.x, y: b.y, z: b.z }, 'Pick up the box', `__game.world.held[${id}] === ${slot}`);
  await press(p, { x: STATIONS.box.x, z: -3.0 }, STATIONS.box, 'Set the box down for packing', `__game.world.held[${id}] === -1`);
}
export const homes = BOXES.home;

/** Works whatever post the player is at, about as well as a careful person. */
export const autopilot = (p: any) => p.evaluate(({ full, grams, vials }: { full: number; grams: number; vials: string[] }) => {
  const w = window as any, g = w.__game, down = new Set<string>();
  const key = (c: string, on: boolean) => { if (on !== down.has(c)) { if (on) down.add(c); else down.delete(c); dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: c })); } };
  let got = 0, beat = 0, turn = 0, held = false, rest = 0, then = performance.now();
  const hold = (on: boolean) => { if (on !== held) { held = on; g.trigger(on); } };
  clearInterval(w.__pilot);
  w.__pilot = setInterval(() => {
    const l = g.line, at = g.post, under = l.trays.find((t: any) => t.at === 'spout'), mine = g.me.work;
    const now = performance.now(), dt = Math.min(0.3, (now - then) / 1000); then = now;
    if (at === 'lab' && l.lab.got.length < l.lab.want.length) {
      const now = vials.indexOf(document.querySelector('#meter b')!.textContent!), want = l.lab.want[l.lab.got.length]; beat++;
      if (l.lab.got.length !== got) { got = l.lab.got.length; hold(false); beat = 0; }
      key('KeyD', now < want && beat % 24 < 6 && !held); key('KeyA', now > want && beat % 24 < 6 && !held); if (now === want && beat > 20) hold(true);
    }
    if (at === 'stir' || (at === 'lab' && l.lab.got.length === l.lab.want.length)) for (let i = 0; i < 6; i++) { turn += dt * 1.5; g.input.onLook(Math.cos(turn) * dt * 150, Math.sin(turn) * dt * 150); }
    if (at === 'valve') { const want = l.phase === 'pour' ? -1 : 0.475 + (0.645 - l.heat) * 1.6; key('KeyD', l.gas < want - 0.04); key('KeyA', l.gas > want + 0.04 || (l.phase === 'pour' && l.gas > 0)); }
    if (at === 'tray' || (at === 'tap' && l.alone)) {
      const lane = under ? under.lanes.findIndex((v: number) => v < full + 0.04) : -1, to = lane < 0 ? 0 : (lane - 1) * 0.667, off = to - mine.slide;
      key('KeyD', off > 0.08); key('KeyA', off < -0.08);
      if (at === 'tap') hold(lane >= 0 && Math.abs(off) < 0.2);
    } else if (at === 'tap') hold(!!under && under.lanes.some((v: number) => v < full + 0.04) && Math.abs(under.lanes.findIndex((v: number) => v < full + 0.04) - 1 - l.slide / 0.667) < 0.35);
    if (at === 'scale') { const shown = parseInt(document.querySelector('#meter b')!.textContent!); if (held && shown >= grams - 4) { hold(false); rest = performance.now() + 600; } else if (!held && performance.now() > rest) hold(true); }
    if (at === null) { hold(false); for (const c of [...down]) key(c, false); }
  }, 25);
}, { full: LINE.pour.full, grams: LINE.bag.grams, vials: LINE.lab.vials });
export const handsOff = (p: any) => p.evaluate('clearInterval(__pilot)');
/** Drawing without a graphics card freezes for a second at a time, too long for careful work. */
export const blind = (p: any) => p.evaluate('window.__draw ??= __game.view.render, __game.view.render = () => {}, 0');
