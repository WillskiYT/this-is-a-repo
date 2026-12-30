import { LINE } from '../shared/config';
import {
  bagScore, bagWeight, batchQuality, canPour, emptyTray, enough, filled, grace, idle, INGREDIENTS, newCard, newLine, newRecipe, none, packed, POST_NAMES, poured, steady, swirling, trayAt, trayQuality, vialAt,
  type Ingredient, type Line, type Note, type Offer, type Post, type Spot, type Work,
} from '../shared/line';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const SPOTS: Spot[] = ['spout', 'rack0', 'rack1', 'rack2', 'table'];

/** Runs the machines. It never checks distances: the room does that before calling. */
export class ProductionLine {
  readonly line: Line;
  private surge = { now: 0, to: 0, left: 0 };
  private jam = 0; private spillT = 0; private bagStart: number[] = [0, 0]; private clock = 0;
  /** What each player is pouring by hand: since when, how much was in it, how much is out, and whether it was handled before. */
  private tips = [0, 1].map(() => ({ since: 0, full: 0, out: 0, touched: false }));

  constructor(private random: () => number, private note: (k: Note, slot: number, v?: number) => void) {
    this.line = newLine(random);
    this.line.flow = this.between(LINE.bag.flow);
  }
  private between([a, b]: readonly number[]) { return a + (b - a) * this.random(); }

  /** Rounded, so that it is short to send and only changes when something visible does. */
  view(): Line {
    const r = (v: number, k = 100) => Math.round(v * k) / k, l = this.line;
    return {
      ...l, gas: r(l.gas), heat: r(l.heat, 200), stir: r(l.stir, 20), progress: r(l.progress), burnt: r(l.burnt), dirt: r(l.dirt), volume: r(l.volume, 20), slide: r(l.slide, 50), flow: r(l.flow, 1),
      have: Object.fromEntries(INGREDIENTS.map((i) => [i, r(l.have[i], 20)])) as Line['have'], left: l.left.map((v) => r(v, 20)),
      lab: { ...l.lab, dose: r(l.lab.dose, 20), swirl: r(l.lab.swirl, 50), stock: r(l.lab.stock, 20) },
      work: l.work.map((w) => ({ x: r(w.x, 50), y: r(w.y, 50), on: w.on })),
      trays: l.trays.map((t) => ({ ...t, lanes: t.lanes.map((v) => r(v, 50)), cool: t.cool >= 1 ? 1 : Math.min(0.99, r(t.cool)), age: Math.round(t.age), q: r(t.q, 1) })),
      packs: l.packs.map((p) => ({ n: p.n, q: r(p.q, 1) })),
    };
  }

  busy(slot: number) { return this.line.hands[slot] !== null || this.line.posts[slot] !== null; }
  /** With one person here, props stand in for the second. */
  setAlone(on: boolean) {
    const l = this.line;
    l.alone = on;
    if (!on && l.clamp !== 'off') l.clamp = 'off';
  }

  /** Handling candy with dirty gloves or a bare face costs quality. */
  private dirty(slot: number, masked: boolean) {
    const clean = this.line.clean[slot];
    if (clean && masked) return 0;
    this.note(clean ? 'mask' : 'dirty', slot);
    return LINE.dirt * (clean || masked ? 1 : 2);
  }
  private spoil(k: number) { this.line.dirt = Math.min(LINE.dirtWorst, this.line.dirt + k); }

  /** Does something the room has already allowed: `o` came from `offers`. False if it was no use after all. */
  act(slot: number, o: Offer, masked: boolean) {
    const l = this.line, hand = l.hands[slot], mine = `hand${slot}` as Spot;
    switch (o.act) {
      case 'suit': l.clean[slot] = true; break;
      case 'take': l.work[slot] = idle(); this.putBack(slot); l.hands[slot] = INGREDIENTS[o.n]; l.left[slot] = LINE.tip.hold; this.tips[slot].touched = false;
        if (INGREDIENTS[o.n] === 'regret') { l.left[slot] = l.lab.stock; l.lab.stock = 0; }
        break;
      case 'back': this.putBack(slot); break;
      case 'drain': this.fresh(false); break;
      case 'clamp': l.clamp = o.n ? 'on' : 'off'; this.jam = this.between(LINE.clamp.jamSeconds); break;
      case 'mould': { const id = trayAt(l, 'stack'); l.trays[id].at = mine; l.hands[slot] = id; break; }
      case 'place': {
        const t = l.trays[hand as number];
        if (o.n === 4) {
          t.q = trayQuality(t, grace(this.line)) * (1 - this.dirty(slot, masked)); t.cool = 1; t.age = 0;
          t.bags = Math.max(1, Math.round((filled(t) / LINE.pour.lanes) * LINE.bag.perBox));
        }
        t.at = SPOTS[o.n]; l.hands[slot] = null;
        if (o.n === 0) l.slide = l.spilt = 0;
        break;
      }
      case 'lift': {
        const id = trayAt(l, SPOTS[o.n]), t = l.trays[id];
        if (o.n === 0 && filled(t) >= 0.3) {
          const even = filled(t) / LINE.pour.lanes;
          // The vat may be on its next batch already, so the quality was noted while pouring.
          t.q = Math.max(0, t.q * (0.45 + 0.55 * Math.min(1, even / LINE.pour.full)) - l.spilt * LINE.pour.spill * 100 / LINE.pour.lanes);
        } else if (o.n === 0) t.lanes.fill(0);
        t.at = mine; l.hands[slot] = id;
        if (o.n === 0 && l.phase === 'pour' && l.volume < LINE.pour.scrapings) { this.fresh(true); this.note('batch', -1); }     // too little for another tray
        break;
      }
      case 'bin': l.trays[hand as number] = emptyTray(); l.hands[slot] = null; break;
      case 'post': this.post(slot, o.n < 0 ? null : POST_NAMES[o.n], masked); break;
      case 'box': break;                                             // the room moves boxes
    }
  }
  private post(slot: number, p: Post | null, masked: boolean) {
    const l = this.line;
    l.posts[slot] = p; l.work[slot] = idle(); this.stirring[slot] = 0;
    if (p === 'lab') l.lab.dose = 0;
    if (p === 'stir') this.spoil(this.dirty(slot, masked));
    if (p === 'scale') { const t = l.trays[trayAt(l, 'table')]; t.q *= 1 - this.dirty(slot, masked); }
  }
  /** Tips what they hold over the vat, or straightens it again. `seconds`: how long it was tipped by their own clock, so lag does not pour for them. */
  tip(slot: number, on: boolean, seconds: number, masked: boolean) {
    const l = this.line, w = l.work[slot], t = this.tips[slot];
    if (l.posts[slot] || on === w.on) return;
    if (!on) { this.pourOut(slot, Math.min(seconds, this.clock - t.since + 1)); this.upright(slot); return; }
    if (!canPour(l, slot)) return;
    l.work[slot] = { ...idle(), on: true };
    Object.assign(t, { since: this.clock, full: l.left[slot], out: 0 });
    if (!t.touched) { t.touched = true; this.spoil(this.dirty(slot, masked)); }
  }
  /** Settles how much came out after this many seconds. It may give a little back when we had counted too far. */
  private pourOut(slot: number, seconds: number) {
    const l = this.line, t = this.tips[slot], i = l.hands[slot] as Ingredient, was = l.have[i], out = Math.min(t.full, poured(i, seconds)), over = l.recipe[i] + LINE.recipe.slack;
    l.have[i] = Math.max(0, was + out - t.out); l.left[slot] = t.full - out; t.out = out;
    if (was <= over && l.have[i] > over) this.note('extra', slot);
  }
  private upright(slot: number) {
    const l = this.line;
    l.work[slot] = idle();
    if (l.left[slot] < 0.05) { l.hands[slot] = null; l.left[slot] = 0; }      // empty: done with it
  }
  /** What their hands do at the post. `v` is stirring speed, valve direction, or how long the hopper was open. */
  work(slot: number, w: Work, v: number, box: number) {
    const l = this.line, p = l.posts[slot];
    if (!p) return;
    const was = l.work[slot].on;
    l.work[slot] = { x: clamp(w.x, -1, 1), y: clamp(w.y, -1, 1), on: w.on };
    if (p === 'stir' || p === 'lab') this.stirring[slot] = clamp(v, 0, 1);
    if (p === 'valve') this.turning[slot] = Math.sign(v);
    if (p === 'tray' || (p === 'tap' && l.alone)) l.slide = l.work[slot].x;
    if (p === 'tap' && w.on && !was && !steady(l)) this.note('steady', slot);
    if (p === 'scale') {
      if (w.on && !was) this.bagStart[slot] = this.clock;
      if (!w.on && was) this.bag(slot, Math.min(v, this.clock - this.bagStart[slot] + 1, LINE.bag.longest), box);
    }
  }
  /** The chemistry bench. Returns the clean air a wrong mix costs. */
  private brew(dt: number) {
    const l = this.line, slot = l.posts.indexOf('lab'), b = l.lab, { pourSeconds, swirlSeconds, wrong, smoke, order } = LINE.lab;
    if (slot < 0) return 0;
    if (swirling(l)) {
      b.swirl += (dt / swirlSeconds) * this.stirring[slot];
      if (b.swirl >= 1) {
        Object.assign(b, { want: newCard(this.random), got: [], dose: 0, swirl: 0 });
        l.posts[slot] = null; l.work[slot] = idle(); l.hands[slot] = 'regret'; l.left[slot] = LINE.tip.hold; this.tips[slot].touched = false;
        this.note('brewed', slot);
      }
      return 0;
    }
    const vial = vialAt(l.work[slot].x);
    if (vial !== this.vial) { this.vial = vial; b.dose = 0; }                     // another one in hand
    if (!l.work[slot].on || b.got.includes(vial)) return 0;
    b.dose += dt / pourSeconds;
    if (vial !== b.want[b.got.length] && b.dose >= wrong) { Object.assign(b, { got: [], dose: 0 }); l.work[slot].on = false; this.note('fizz', slot); return smoke; }
    if (b.dose >= 1) { b.got.push(vial); b.dose = 0; l.work[slot].on = false; this.stirring[slot] = 0; this.note('vial', slot, b.got.length / order); }
    return 0;
  }
  private vial = -1;
  private stirring = [0, 0]; private turning = [0, 0];

  private bag(slot: number, seconds: number, box: number) {
    const l = this.line, id = trayAt(l, 'table'), t = l.trays[id], pack = l.packs[box], grams = bagWeight(seconds, l.flow);
    if (!t || t.bags < 1 || !pack || packed(pack) || grams < LINE.bag.least) return;           // a tap on the button is not a bag
    pack.n++; pack.q += t.q * bagScore(grams); t.bags--;
    l.flow = this.between(LINE.bag.flow);
    this.note('bag', slot, grams);
    if (packed(pack)) this.note('packed', slot, pack.q / pack.n);
    if (t.bags < 1) l.trays[id] = emptyTray();
    if (t.bags < 1 || packed(pack)) { l.posts[slot] = null; l.work[slot] = idle(); }
  }

  /** Starts the next batch, or the same recipe again after draining. */
  private fresh(next: boolean) {
    const l = this.line;
    if (next) { l.batch++; l.recipe = newRecipe(this.random); }
    Object.assign(l, { have: none(), phase: 'mix', gas: 0, heat: Math.min(l.heat, 0.3), stir: 0, progress: 0, burnt: 0, dirt: 0, volume: 0, clamp: 'off' });
    this.leave('stir'); this.leave('valve'); this.leave('tap'); this.leave('tray');
  }
  private leave(p: Post) { const i = this.line.posts.indexOf(p); if (i >= 0) { this.line.posts[i] = null; this.line.work[i] = idle(); } }
  private putBack(slot: number) {
    const l = this.line, h = l.hands[slot];
    if (typeof h === 'number') l.trays[h] = emptyTray();
    if (h === 'regret') l.lab.stock = Math.min(LINE.tip.hold, l.lab.stock + l.left[slot]);      // what is left keeps
    l.hands[slot] = null; l.left[slot] = 0; l.work[slot] = idle();
  }
  /** They stepped outside: nothing from the clean room leaves with them, and the gloves are done for. True if anything changed. */
  outside(slot: number) {
    const l = this.line;
    if (!l.clean[slot] && !this.busy(slot)) return false;
    l.clean[slot] = false; l.posts[slot] = null; l.work[slot] = idle();
    if (l.hands[slot] !== null) { this.putBack(slot); this.note('returned', slot); }
    return true;
  }
  /** They disconnected. A full tray goes to the rack if it can. */
  release(slot: number) {
    const l = this.line, h = l.hands[slot];
    l.posts[slot] = null; l.work[slot] = idle(); this.stirring[slot] = this.turning[slot] = 0;
    if (typeof h === 'number' && filled(l.trays[h]) >= 0.3) {
      const free = (['rack0', 'rack1', 'rack2'] as Spot[]).find((s) => trayAt(l, s) < 0);
      if (free) { l.trays[h].at = free; l.hands[slot] = null; return; }
    }
    this.putBack(slot);
  }
  /** The box was delivered: the next one starts empty. */
  emptied(id: number) { this.line.packs[id] = { n: 0, q: 0 }; }

  /** One step. Returns how much clean air the smoke used up. */
  tick(dt: number, fans: boolean) {
    const l = this.line, { heat, cook, gas, pour, cool } = LINE;
    this.clock += dt;
    let smoke = this.brew(dt);

    l.work.forEach((w, slot) => {
      if (!w.on || typeof l.hands[slot] !== 'string') return;
      this.pourOut(slot, this.clock - this.tips[slot].since);
      if (!canPour(l, slot)) this.upright(slot);
    });

    const valve = l.posts.indexOf('valve');
    if (valve >= 0) l.gas = clamp(l.gas + this.turning[valve] * gas.turn * dt, 0, 1);
    if (l.gas > 0 && !enough(l) && l.phase !== 'pour') l.gas = 0;
    const stirrer = l.posts.indexOf('stir'), by = l.clamp === 'on' ? LINE.clamp.stir : stirrer >= 0 ? this.stirring[stirrer] : 0;
    l.stir += (by - l.stir) * (1 - Math.exp(-4 * dt));
    if (l.clamp === 'on' && l.gas > 0 && (this.jam -= dt) <= 0) { l.clamp = 'jam'; this.note('jam', -1); }

    // The flame wavers, so the valve is never quite done.
    const s = this.surge;
    if ((s.left -= dt) <= 0) { s.to = (this.random() * 2 - 1) * gas.surge; s.left = this.between(gas.surgeSeconds); }
    s.now += (s.to - s.now) * (1 - Math.exp(-dt / 1.5));
    const goal = l.gas * gas.power * (1 + s.now);
    l.heat += (goal - l.heat) * (1 - Math.exp(-dt / gas.lag));
    if (l.heat < 0.005 && !l.gas) l.heat = 0;

    if (l.phase !== 'pour' && enough(l) && l.heat > 0.05) {
      l.phase = 'cook';
      l.progress += (dt / cook.seconds) * l.stir * (l.heat < heat.low ? (cook.coldRate * l.heat) / heat.low : 1);
      if (l.heat > 0.4 && l.stir < cook.lazy) l.burnt += cook.stick * dt;
      if (l.progress >= 1) { l.phase = 'pour'; l.progress = 1; l.volume = pour.trays * pour.lanes + pour.spare; l.clamp = 'off'; this.leave('stir'); this.note('cooked', -1, batchQuality(l)); }
    }
    if (l.phase !== 'mix' && l.heat > heat.high) { l.burnt += cook.burn * dt * (1 + (l.heat - heat.high) * 4); smoke += LINE.smoke * dt; }
    if (l.heat >= heat.boil) { l.gas = 0; l.heat = 0.8; l.burnt += cook.boilOver; smoke += LINE.boilSmoke; this.leave('valve'); this.note('boil', -1); }
    l.burnt = Math.min(cook.worst, l.burnt);

    // Pouring: whoever slides the tray decides which lane fills.
    this.spillT -= dt;
    const tap = l.posts.indexOf('tap'), t = l.trays[trayAt(l, 'spout')];
    if (tap >= 0 && l.work[tap].on && l.phase === 'pour' && t && steady(l)) {
      const lane = clamp(Math.floor(((l.slide + 1) / 2) * pour.lanes), 0, pour.lanes - 1), flow = Math.min(l.volume, (dt / pour.laneSeconds) * (l.alone ? pour.aloneFlow : 1));
      if (filled(t) === 0) { t.q = batchQuality(l); t.cool = t.age = 0; }
      const room = 1 - t.lanes[lane];
      t.lanes[lane] = Math.min(1, t.lanes[lane] + flow);
      l.volume -= flow;
      if (flow > room) { l.spilt = Math.min(1.5, l.spilt + flow - room); if (this.spillT <= 0) { this.spillT = 1.5; this.note('spill', tap); } }
      if (l.volume <= 0.001) { this.fresh(true); this.note('batch', -1); }
    }

    for (const r of l.trays) {
      if (filled(r) < 0.3 || r.at === 'table') continue;
      const racked = r.at.startsWith('rack');
      if (r.cool < 1) {
        r.cool += (dt / cool.seconds) * (racked ? (fans ? 1 : cool.fansOff) : cool.elsewhere);
        if (r.cool >= 1) { r.cool = 1; this.note('ready', -1); }
      } else if (racked) { const old = r.age; r.age += dt; if (old < grace(l) && r.age >= grace(l)) this.note('hard', -1); }
    }
    return smoke;
  }
}
