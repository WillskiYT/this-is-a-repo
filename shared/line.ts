import { BOXES, LINE, POSTS, STATIONS } from './config';

/** The candy production line. These rules run on the server; the browser uses the same ones to know what it may offer. */
export const INGREDIENTS = ['sugar', 'wobble', 'blue', 'regret'] as const;
export type Ingredient = (typeof INGREDIENTS)[number];
export const NAMES: Record<Ingredient, string> = { sugar: 'sugar', wobble: 'Wobble Powder', blue: 'Blue No. 7', regret: 'Regret Extract' };
export type Post = keyof typeof POSTS;
export const POST_NAMES = Object.keys(POSTS) as Post[];
/** An ingredient, the number of a tray, or nothing. */
export type Hand = Ingredient | number | null;
export type Spot = 'stack' | 'spout' | 'rack0' | 'rack1' | 'rack2' | 'table' | 'hand0' | 'hand1';

export interface Tray {
  at: Spot;
  /** How full each lane is, 0 to 1. */
  lanes: number[];
  /** 0 straight from the tap, 1 set. */
  cool: number;
  /** Seconds on the rack since it was ready. */
  age: number;
  /** Quality so far, 0 to 100. */
  q: number;
  /** Bags still to come out of it, once it is on the packing table. */
  bags: number;
}
/** What someone at a post is doing: two positions, and whether they hold the button. */
export interface Work { x: number; y: number; on: boolean }
export interface Line {
  batch: number;
  recipe: Record<Ingredient, number>;
  have: Record<Ingredient, number>;
  phase: 'mix' | 'cook' | 'pour';
  gas: number; heat: number; stir: number; progress: number;
  /** Shares of quality lost, 0 to 1. */
  burnt: number; dirt: number;
  /** Syrup left, in lanes. */
  volume: number;
  clamp: 'off' | 'on' | 'jam';
  posts: (Post | null)[]; work: Work[]; hands: Hand[]; clean: boolean[];
  /** Nobody else is here, so the props that replace a second person are allowed. */
  alone: boolean;
  trays: Tray[];
  /** Where the tray under the spout is on its rail, -1 to 1. */
  slide: number;
  spilt: number;
  /** Grams per second out of the hopper for the bag being filled. */
  flow: number;
  /** Bags in every box, and the sum of their quality. */
  packs: { n: number; q: number }[];
}
export type Act = 'suit' | 'take' | 'back' | 'tip' | 'drain' | 'clamp' | 'mould' | 'place' | 'lift' | 'bin' | 'box' | 'post';
export const ACTS: readonly Act[] = ['suit', 'take', 'back', 'tip', 'drain', 'clamp', 'mould', 'place', 'lift', 'bin', 'box', 'post'];
/** Things worth telling the players about. */
export type Note = 'dirty' | 'mask' | 'boil' | 'jam' | 'cooked' | 'spill' | 'ready' | 'hard' | 'bag' | 'packed' | 'batch' | 'extra' | 'returned' | 'unfinished' | 'steady';

type P = { x: number; y: number; z: number };
export interface Offer { act: Act; n: number; at: P; text: string }

const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
export const scoops = (r: Record<Ingredient, number>) => sum(INGREDIENTS.map((i) => r[i]));
export const filled = (t: Tray) => sum(t.lanes);
export const trayAt = (l: Line, at: Spot) => l.trays.findIndex((t) => t.at === at);
export const isFull = (t: Tray) => t.lanes.every((v) => v >= LINE.pour.full);
/** Still accepting ingredients? */
export const mixing = (l: Line) => l.phase !== 'pour' && l.progress < LINE.cook.closed;
export const missing = (l: Line) => INGREDIENTS.map((i) => [i, l.recipe[i] - l.have[i]] as const).filter(([, n]) => n > 0);
export const mistakes = (l: Line) => sum(INGREDIENTS.map((i) => Math.abs(l.recipe[i] - l.have[i])));
export const batchQuality = (l: Line) => 100 * Math.max(0, 1 - mistakes(l) * LINE.recipe.wrong) * (1 - l.burnt) * (1 - l.dirt);
/** What a tray is worth when it is bagged now. */
export const trayQuality = (t: Tray) => Math.max(0, t.q - (1 - t.cool) * LINE.cool.sticky - Math.min(LINE.cool.hardMost, Math.max(0, t.age - LINE.cool.graceSeconds) * LINE.cool.hardPerSecond));
export const GRADES = ['A', 'B', 'C', 'D', 'F'] as const;
export const grade = (q: number) => GRADES[q >= 86 ? 0 : q >= 70 ? 1 : q >= 50 ? 2 : q >= 30 ? 3 : 4];
export const packed = (p: { n: number }) => p.n >= LINE.bag.perBox;
export const boxGrade = (p: { n: number; q: number }) => grade(p.q / Math.max(1, p.n));
/** Whole bears only. The same on every computer, so lag never decides what a bag weighs. */
export const bagWeight = (seconds: number, flow: number) => Math.floor((Math.max(0, seconds) * flow) / LINE.bag.bear) * LINE.bag.bear;
/** 1 on target, down to 0.3 for a bag that is a joke. */
export const bagScore = (grams: number) => {
  const off = Math.abs(grams - LINE.bag.grams), { good, bad } = LINE.bag;
  return off <= good ? 1 : Math.max(0.3, 1 - (0.7 * (off - good)) / (bad - good));
};
export const freeRack = (l: Line) => [0, 1, 2].filter((i) => trayAt(l, `rack${i}` as Spot) < 0);
/** Is there someone to hold the tray, or a prop that does it? */
export const steady = (l: Line) => l.alone || l.posts.includes('tray');

/** A fresh line. `random` gives numbers from 0 to 1. */
export function newRecipe(random: () => number): Record<Ingredient, number> {
  const r = { ...LINE.recipe.base };
  while (scoops(r) < LINE.recipe.need) r[INGREDIENTS[Math.min(3, Math.floor(random() * 4))]]++;
  return r;
}

export const none = (): Record<Ingredient, number> => ({ sugar: 0, wobble: 0, blue: 0, regret: 0 });
export const idle = (): Work => ({ x: 0, y: 0, on: false });
export const emptyTray = (): Tray => ({ at: 'stack', lanes: Array(LINE.pour.lanes).fill(0), cool: 0, age: 0, q: 0, bags: 0 });
/** The line as a shift finds it: cold, clean, and with a little left over from last night. */
export const newLine = (random: () => number = Math.random): Line => ({
  batch: 1, recipe: newRecipe(random), have: none(), phase: 'mix', gas: 0, heat: 0, stir: 0, progress: 0, burnt: 0, dirt: 0, volume: 0, clamp: 'off',
  posts: [null, null], work: [idle(), idle()], hands: [null, null], clean: [false, false], alone: true,
  trays: Array.from({ length: LINE.trays }, emptyTray), slide: 0, spilt: 0, flow: (LINE.bag.flow[0] + LINE.bag.flow[1]) / 2,
  packs: BOXES.home.map((_, i) => (i < LINE.leftovers ? { n: LINE.bag.perBox, q: LINE.leftoverQuality * LINE.bag.perBox } : { n: 0, q: 0 })),
});

/** Everything this player could use right now, wherever it is. `box`: they carry a box. `atScale`: number of the box waiting on the packing table, or -1. */
export function offers(l: Line, slot: number, box: boolean, atScale: number): Offer[] {
  const out: Offer[] = [], S = STATIONS, hand = l.hands[slot], add = (act: Act, at: P, text: string, n = 0) => out.push({ act, n, at, text });
  if (l.posts[slot]) return [{ act: 'post', n: -1, at: POSTS[l.posts[slot]!].at, text: '' }];
  if (box) { if (atScale < 0) add('box', S.box, 'Set the box down for packing'); return out; }
  if (!l.clean[slot]) add('suit', S.suit, 'Suit up: clean gloves');
  const total = scoops(l.have), under = trayAt(l, 'spout'), open = mixing(l) && total < LINE.recipe.max;
  if (typeof hand === 'string') {
    if (open) add('tip', S.vat, `Tip in the ${NAMES[hand]}`);
    add('back', S[hand], `Put the ${NAMES[hand]} back`);
    return out;
  }
  if (typeof hand === 'number') {
    const t = l.trays[hand];
    if (!t) return out;
    if (filled(t) < 0.3) {
      add('back', S.mould, 'Put the mould back');
      if (under < 0) add('place', S.spout, 'Set the mould under the spout', 0);
    } else {
      for (const i of freeRack(l)) add('place', S.rack[i], t.cool < 1 ? 'Slide the tray in to cool' : 'Put the tray back', 1 + i);
      if (trayAt(l, 'table') < 0) add('place', S.table, t.cool < 1 ? 'Set the tray down, still soft' : 'Set the tray down for bagging', 4);
      add('bin', S.bin, 'Bin this tray');
    }
    return out;
  }
  if (open) INGREDIENTS.forEach((i, n) => add('take', S[i], `Take ${NAMES[i]}`, n));
  if (trayAt(l, 'stack') >= 0) add('mould', S.mould, 'Take an empty mould');
  const post = (p: Post, text: string) => { if (!l.posts.includes(p)) add('post', POSTS[p].at, text, POST_NAMES.indexOf(p)); };
  const ready = total >= LINE.recipe.need;
  if (ready || l.gas > 0) post('valve', 'Work the gas');
  if (ready && l.phase !== 'pour') {
    if (l.clamp === 'off') post('stir', 'Stir the vat');
    if (l.clamp === 'jam') add('clamp', S.motor, 'Kick the motor', 1);
    else if (l.clamp === 'on') add('clamp', S.motor, 'Unclip the paddle', 0);
    else if (l.alone && !l.posts.includes('stir')) add('clamp', S.motor, 'Clip the paddle to the motor', 1);
  }
  if (total > 0 && l.phase !== 'pour') add('drain', S.drain, 'Drain the vat and start over');
  if (under >= 0 && !l.posts.includes('tray')) {
    const t = l.trays[under];
    if (l.phase === 'pour' && !l.alone && !isFull(t)) post('tray', 'Hold the tray under the spout');
    else if (!l.posts.includes('tap')) add('lift', S.spout, filled(t) < 0.3 ? 'Take the mould' : 'Take the tray', 0);
  }
  if (l.phase === 'pour' && under >= 0) post('tap', 'Open the tap');
  S.rack.forEach((at, i) => {
    const t = l.trays[trayAt(l, `rack${i}` as Spot)];
    if (t) add('lift', at, t.cool >= 1 ? 'Take the tray, it is set' : `Take the tray, ${Math.round(t.cool * 100)}% set`, 1 + i);
  });
  if (atScale >= 0 && !packed(l.packs[atScale]) && (l.trays[trayAt(l, 'table')]?.bags ?? 0) > 0) post('scale', 'Bag the bears');
  return out;
}

export interface Task { text: string; /** 0 a normal step, 1 soon, 2 right now. */ level: 0 | 1 | 2 }
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
/** What this player should know, most urgent first. */
export function tasks(l: Line, slot: number, box: boolean, atScale: number, fans: boolean): Task[] {
  const out: Task[] = [], say = (text: string, level: Task['level'] = 0) => out.push({ text, level }), hand = l.hands[slot], under = l.trays[trayAt(l, 'spout')];
  const { low, high } = LINE.heat;
  if (l.heat > high) say('Vat too hot. Turn the gas down', 2);
  if (l.clamp === 'jam') say('The motor jammed. Kick it', 2);
  else if (l.phase === 'cook' && l.heat > 0.4 && l.stir < LINE.cook.lazy) say('Nobody is stirring. It will burn', 2);
  if (l.phase === 'pour' && l.gas > 0) say('Cooked. Shut the gas', 2);
  const racked = l.trays.filter((t) => t.at.startsWith('rack')), table = l.trays[trayAt(l, 'table')];
  if (racked.some((t) => t.age > LINE.cool.graceSeconds * 0.6)) say(racked.some((t) => t.age > LINE.cool.graceSeconds) ? 'A tray is going hard on the rack' : 'A tray has been ready for a while', racked.some((t) => t.age > LINE.cool.graceSeconds) ? 2 : 1);
  if (racked.some((t) => t.cool < 1) && !fans) say('Fans off. Nothing cools', 2);
  if (!l.clean[slot]) say('Suit up: clean gloves by the breaker', 1);
  if (typeof hand === 'number' && filled(l.trays[hand]) >= 0.3) say(l.trays[hand].cool < 1 ? (freeRack(l).length ? 'Slide the tray into the rack' : 'The rack is full. Bag a tray first') : 'Set the tray on the packing table');
  const waiting = table ? table.bags > 0 : false;
  if (waiting) say(atScale < 0 ? 'Set an empty box on the packing table' : packed(l.packs[atScale]) ? 'That box is full. Swap it for an empty one' : `Bag the bears, ${l.packs[atScale].n} of ${LINE.bag.perBox} in the box`);
  else if (racked.some((t) => t.cool >= 1)) say('A tray is set. Take it to the packing table');
  const short = missing(l);
  if (l.phase === 'pour') {
    if (!under) say('Set a mould under the spout');
    else if (isFull(under)) say('Take the full tray to the rack');
    else say(l.alone ? 'Open the tap, slide the tray to fill all three lanes' : 'One on the tap, one holding the tray');
  } else if (scoops(l.have) < LINE.recipe.need || (l.phase === 'mix' && short.length && scoops(l.have) < LINE.recipe.max)) {
    if (typeof hand === 'string') say(`Tip the ${NAMES[hand]} into the vat`);
    else say(`Vat needs ${short.length ? list(short.map(([i, n]) => `${n} ${NAMES[i]}`)) : 'more of anything'}`);
  } else if (l.heat < low && l.gas < 0.3) say(l.alone ? (l.clamp === 'off' ? 'Clip the paddle to the motor' : 'Work the gas') : 'One stirs, one works the gas');
  else say(`Cooking, ${Math.floor(l.progress * 100)}%. Keep it in the green and stirred`);
  if (box) out.length = Math.min(out.length, 2);
  return out.slice(0, 4);
}
