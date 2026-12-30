import { NIGHT } from '../shared/config';
import { gradeNumber, newNight, PACE, type Deal, type Night, type NightEvent, type Order } from '../shared/night';
import { REGULARS, type Memory } from '../shared/people';
import { ADDRESSES } from '../shared/town';

/** Who calls, what they want, and what they pay. The room checks distances and moves the boxes. */
export class NightShift {
  readonly night: Night;
  /** Where each regular lives tonight. */
  private homes: number[];
  private ring = 0; private next = NIGHT.phone.first; private ids = 0; private last = -1;
  private talk = { fair: 0, from: 0, most: 0, late: false, short: false, ids: [] as number[], said: 0 };

  constructor(private random: () => number, private tell: (k: NightEvent, who: number, v?: number) => void, n = 1) {
    this.night = newNight(n);
    const free = ADDRESSES.map((a) => a.id);
    this.homes = REGULARS.map(() => free.splice(Math.floor(random() * free.length), 1)[0]);
  }
  private between([a, b]: readonly number[]) { return a + (b - a) * this.random(); }
  private pick(n: number) { return Math.min(n - 1, Math.floor(this.random() * n)); }

  /** Short to send, and only different when something visible is. */
  view(): Night {
    const n = this.night, d = n.deal;
    return { ...n, minutes: Math.floor(n.minutes), deal: d && { ...d, patience: Math.round(d.patience * 50) / 50, offer: Math.round(d.offer) } };
  }
  setTeam(players: number) { if (this.night.phase === 'wait') this.night.target = players > 1 ? NIGHT.target.duo : NIGHT.target.solo; }
  /** Boxes on a doormat that are being talked about. */
  onTable(id: number) { return !!this.night.deal && this.talk.ids.includes(id); }

  // ---- the phone ----
  private feel(who: number, by: number, memory: Memory) {
    const n = this.night, was = n.moods[who];
    n.moods[who] = Math.max(NIGHT.gone, Math.min(3, was + by)); n.memories[who] = memory;
    if (n.moods[who] <= NIGHT.gone && was > NIGHT.gone) this.tell('gone', who);
  }
  private dial(players: number) {
    const n = this.night, free = REGULARS.map((_, i) => i).filter((i) => n.moods[i] > NIGHT.gone && !n.orders.some((o) => o.who === i));
    const list = free.length > 1 ? free.filter((i) => i !== this.last) : free;
    if (!list.length) { this.next = 5; return; }
    // People who like you call more often.
    const weight = (i: number) => 1 + Math.max(-0.7, n.moods[i] * 0.35), total = list.reduce((s, i) => s + weight(i), 0);
    let at = this.random() * total, who = list[list.length - 1];
    for (const i of list) if ((at -= weight(i)) < 0) { who = i; break; }
    const r = REGULARS[who], first = n.phase === 'wait', most = players > 1 ? 3 : 2, o = NIGHT.order;
    const boxes = first ? 1 : 1 + (this.random() < 0.5 ? 1 : 0) + (most > 2 && this.random() < 0.15 ? 1 : 0);
    // The first order can be filled with what is left from last night.
    const grade = first ? Math.min(2, r.picky[0]) : r.picky[0] + this.pick(r.picky[1] - r.picky[0] + 1);
    const due = Math.min(o.latest, Math.round((n.minutes + o.time + o.perBox * (boxes - 1) + this.random() * o.luck) / 5) * 5);
    this.last = who; this.ring = NIGHT.phone.rings;
    n.call = { who, boxes, grade, due, by: -1, say: r.call[n.memories[who]] };
  }
  phone(slot: number, what: 'answer' | 'yes' | 'no', busy = false): boolean {
    const n = this.night, c = n.call;
    if (!c || n.phase === 'over') return false;
    if (what === 'answer') { if (c.by >= 0 || busy) return false; c.by = slot; this.ring = NIGHT.phone.rings; return true; }
    if (c.by !== slot) return false;
    n.call = null; this.next = this.between(NIGHT.phone.gap);
    if (what === 'yes') { n.orders.push({ id: ++this.ids, who: c.who, at: this.homes[c.who], boxes: c.boxes, grade: c.grade, due: c.due }); n.phase = 'on'; this.tell('taken', c.who); }
    else { if (n.phase === 'wait') this.next = NIGHT.phone.first; this.tell('refused', c.who); }
    return true;
  }

  // ---- at the door ----
  /** `packs`: the full boxes on the mat, with their quality. */
  knock(slot: number, id: number, packs: { id: number; q: number }[]): boolean {
    const n = this.night, o = n.orders.find((x) => x.id === id);
    if (!o || n.deal || n.phase !== 'on') return false;
    if (!packs.length) { this.tell('empty', o.who); return false; }
    const r = REGULARS[o.who], p = NIGHT.price, h = NIGHT.haggle, take = [...packs].sort((a, b) => b.q - a.q).slice(0, o.boxes);
    const grade = gradeNumber(take.reduce((s, b) => s + b.q, 0) / take.length), late = n.minutes > o.due, short = take.length < o.boxes, mid = grade < o.grade, mood = n.moods[o.who];
    const fair = take.reduce((s, b) => s + p.box[gradeNumber(b.q)], 0) * r.pay * (1 + p.mood * mood) * (late ? p.late : 1) * (mid ? p.mid : 1) * (short ? p.short : 1);
    this.talk = { fair, from: fair * r.open, most: fair * p.most, late, short, ids: take.map((b) => b.id), said: this.pick(3) };
    n.deal = {
      order: id, who: o.who, at: o.at, by: slot, offer: fair * r.open, patience: Math.max(0.3, Math.min(1, 1 + h.mood * Math.min(0, mood) - (late ? 0.15 : 0) - (mid ? 0.2 : 0) - (short ? 0.1 : 0))), round: 0, zone: null, speed: 0,
      say: late ? r.late : mid ? r.bad : short ? r.short : r.good, mood: late || mid || short ? 'angry' : grade > o.grade ? 'happy' : 'calm', boxes: take.length, grade,
    };
    this.aim(n.deal);
    this.tell('open', o.who);
    return true;
  }
  private aim(d: Deal) {
    const h = NIGHT.haggle, r = REGULARS[d.who], w = h.zone * r.zone * h.shrink ** d.round, from = 0.06 + this.random() * (0.88 - w);
    d.zone = [Math.round(from * 1000) / 1000, Math.round((from + w) * 1000) / 1000];
    d.speed = Math.round(h.speed * r.speed * (1 + h.faster * d.round) * 100) / 100;
  }
  /** Ask for more, with the needle at `v`. */
  push(slot: number, v: number): boolean {
    const d = this.night.deal, h = NIGHT.haggle, t = this.talk;
    if (!d || d.by !== slot) return false;
    const r = REGULARS[d.who], z = d.zone, off = z ? Math.abs(v - (z[0] + z[1]) / 2) / (z[1] - z[0]) : 1, line = (a: string[]) => a[t.said++ % a.length];
    if (z && off <= 0.5) {
      const great = off <= h.perfect / 2;
      d.offer = Math.min(t.most, d.offer + (t.most - t.from) * (great ? h.great : h.hit)); d.patience = Math.max(0.02, d.patience - h.ask / r.patience); d.round++;
      d.say = great ? r.great : line(r.hit); d.mood = great ? 'happy' : 'calm';
      if (d.offer >= t.most - 0.5) { d.zone = null; d.speed = 0; d.say = r.final; this.tell('final', d.who); } else { this.aim(d); this.tell(great ? 'great' : 'hit', d.who); }
    } else {
      d.patience -= h.miss / r.patience; d.mood = 'angry'; d.say = line(r.miss);
      this.tell('miss', d.who);
      if (d.patience <= 0) this.walk(d); else if (z) this.aim(d);
    }
    return true;
  }
  /** Take the money. Returns the boxes that go with the customer. */
  take(slot: number): number[] {
    const n = this.night, d = n.deal, t = this.talk;
    if (!d || d.by !== slot) return [];
    const o = n.orders.find((x) => x.id === d.order)!, paid = Math.round(d.offer), mid = d.grade < o.grade, tough = d.offer > t.fair * 1.15;
    n.cash += paid; n.sales.push({ who: d.who, boxes: d.boxes, grade: d.grade, paid, late: t.late });
    n.orders = n.orders.filter((x) => x !== o); n.deal = null;
    if (t.late) this.feel(d.who, -1, 'late'); else if (mid) this.feel(d.who, -1, 'mid'); else if (t.short) this.feel(d.who, -1, 'short'); else this.feel(d.who, tough ? 0 : 1, tough ? 'greedy' : 'good');
    this.tell('sold', d.who, paid);
    return t.ids;
  }
  private walk(d: Deal) {
    const n = this.night;
    n.orders = n.orders.filter((x) => x.id !== d.order); n.deal = null;
    this.feel(d.who, -2, 'greedy'); this.tell('walked', d.who);
  }
  /** The one doing the talking has left the game: the customer shuts the door, and the order stands. */
  release(slot: number) {
    const n = this.night;
    if (n.deal?.by === slot) n.deal = null;
    if (n.call?.by === slot) n.call.by = -1;
  }

  /** `inside`: someone could hear the phone. Returns the boxes sold when the night ends in the middle of a deal. */
  tick(dt: number, players: number, inside: boolean): number[] {
    const n = this.night, ph = NIGHT.phone;
    if (n.phase === 'over') return [];
    if (n.phase === 'on') n.minutes = Math.min(NIGHT.end, n.minutes + dt * PACE);
    if (n.minutes >= NIGHT.end) {
      const ids = n.deal ? this.take(n.deal.by) : [];                       // whoever is at the door settles for the offer
      n.stood += n.orders.length; n.orders = []; n.call = null; n.phase = 'over';
      this.tell('over', -1);
      return ids;
    }
    if (n.call) {
      if ((this.ring -= dt) <= 0) {
        const { who, by } = n.call;
        n.call = null; this.next = n.phase === 'wait' ? ph.first : this.between(ph.gap);
        if (n.phase === 'on') { if (by < 0) n.missed++; this.feel(who, -1, 'missed'); }
        this.tell('missed', who);
      }
    } else if (inside && n.minutes < ph.last && n.orders.length < (players > 1 ? ph.open.duo : ph.open.solo) && (this.next -= dt) <= 0) this.dial(players);
    const d = n.deal;
    if (d) {
      d.patience -= dt * NIGHT.haggle.wait / REGULARS[d.who].patience;
      if (d.patience <= 0) this.walk(d);
    }
    for (const o of n.orders) {
      if (n.deal?.order === o.id) continue;
      const before = n.minutes - dt * PACE;
      if (before <= o.due && n.minutes > o.due) this.tell('late', o.who);
      if (n.minutes > o.due + NIGHT.order.grace) this.stood(o);
    }
    return [];
  }
  private stood(o: Order) {
    const n = this.night;
    n.orders = n.orders.filter((x) => x !== o); n.stood++;
    this.feel(o.who, -2, 'stood'); this.tell('stood', o.who);
  }
}
