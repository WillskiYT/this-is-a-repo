import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NIGHT } from '../shared/config';
import { clock, needle, PACE, type NightEvent } from '../shared/night';
import { PEOPLE, REGULARS } from '../shared/people';
import { spoken } from '../shared/voices';
import { NightShift } from '../server/night';

/** A repeatable stream of random numbers. */
const dice = (seed = 7) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const start = (seed = 7, players = 2) => {
  const log: [NightEvent, number, number?][] = [], s = new NightShift(dice(seed), (k, who, v) => log.push([k, who, v]));
  s.setTeam(players);
  const run = (sec: number, inside = true) => { for (let t = 0; t < sec; t += 0.1) s.tick(0.1, players, inside); };
  const order = () => { while (!s.night.call) run(0.5); s.phone(0, 'answer'); s.phone(0, 'yes'); return s.night.orders.at(-1)!; };
  return { s, log, run, order, saw: (k: NightEvent) => log.filter((e) => e[0] === k).length };
};
const boxes = (n: number, q: number) => Array.from({ length: n }, (_, id) => ({ id, q }));
const middle = (z: readonly number[]) => (z[0] + z[1]) / 2;

describe('the phone', () => {
  it('stands at 2:13 until the first order is taken, then reaches 6:00 in the promised time', () => {
    const { s, run, order, saw } = start();
    run(120); expect(s.view().minutes).toBe(NIGHT.start); expect(saw('missed')).toBeGreaterThan(1); expect(s.night.missed).toBe(0); expect(s.night.moods.every((m) => m === 0)).toBe(true);
    order(); run(NIGHT.seconds - 1); expect(s.night.phase).toBe('on'); run(1.5); expect(s.night).toMatchObject({ phase: 'over', minutes: NIGHT.end });
    expect(clock(NIGHT.start)).toBe('2:13'); expect(clock(NIGHT.end)).toBe('6:00');
  });
  it('only rings while someone is in the building', () => {
    const { s, run } = start(); run(60, false); expect(s.night.call).toBeNull(); run(5); expect(s.night.call).not.toBeNull();
  });
  it('starts with one box that last night can fill', () => {
    for (let seed = 1; seed < 40; seed++) { const o = start(seed).order(); expect(o.boxes).toBe(1); expect(o.grade).toBeLessThanOrEqual(2); }
  });
  it('gives the call to whoever picks up, and remembers being ignored', () => {
    const { s, run, order } = start(); order();
    while (!s.night.call) run(0.5);
    const { who } = s.night.call!;
    expect(s.phone(1, 'yes')).toBe(false); expect(s.phone(1, 'answer')).toBe(true); expect(s.phone(0, 'answer')).toBe(false); expect(s.phone(0, 'no')).toBe(false);
    run(NIGHT.phone.rings + 1); expect(s.night.call).toBeNull(); expect(s.night.memories[who]).toBe('missed'); expect(s.night.moods[who]).toBe(-1); expect(s.night.missed).toBe(0);
    while (!s.night.call) run(0.5);
    run(NIGHT.phone.rings + 1); expect(s.night.missed).toBe(1);
  });
  it('keeps to the number of open orders and never asks for the impossible', () => {
    for (const players of [1, 2]) for (let seed = 1; seed < 30; seed++) {
      const { s, run } = start(seed, players);
      for (let i = 0; i < 300; i++) { run(1); if (s.night.call?.by === -1) { s.phone(0, 'answer'); s.phone(0, 'yes'); }
        expect(s.night.orders.length).toBeLessThanOrEqual(players > 1 ? NIGHT.phone.open.duo : NIGHT.phone.open.solo);
        for (const o of s.night.orders) { expect(o.due).toBeLessThanOrEqual(NIGHT.order.latest); expect(o.boxes).toBeLessThanOrEqual(players > 1 ? 3 : 2); expect(o.grade).toBeLessThanOrEqual(4); }
        expect(new Set(s.night.orders.map((o) => o.at)).size).toBe(s.night.orders.length); }
    }
  });
});

describe('at the door', () => {
  it('needs boxes, an open order and one talker', () => {
    const { s, order, saw } = start(), o = order();
    expect(s.knock(0, o.id, [])).toBe(false); expect(saw('empty')).toBe(1); expect(s.knock(0, 99, boxes(1, 90))).toBe(false);
    expect(s.knock(0, o.id, boxes(3, 90))).toBe(true); expect(s.night.deal!.boxes).toBe(1); expect(s.onTable(0)).toBe(true); expect(s.onTable(1)).toBe(false);
    expect(s.knock(1, o.id, boxes(1, 90))).toBe(false); expect(s.push(1, 0.5)).toBe(false); expect(s.take(1)).toEqual([]);
  });
  it('pays more for every good ask, up to a last word', () => {
    const { s, order, saw } = start(), o = order(); s.knock(0, o.id, boxes(1, 90));
    const first = s.night.deal!.offer; let was = first, n = 0;
    while (s.night.deal!.zone && n++ < 12) { s.push(0, middle(s.night.deal!.zone!)); expect(s.night.deal!.offer).toBeGreaterThan(was); was = s.night.deal!.offer; }
    const r = REGULARS[o.who], best = NIGHT.price.box[4] * r.pay * NIGHT.price.most;
    expect(was).toBeCloseTo(best); expect(saw('final')).toBe(1); expect(n).toBeLessThan(6); expect(s.night.deal!.say).toBe(r.final);
    s.push(0, 0.5); expect(s.night.deal!.offer).toBe(was);                                         // asking again only annoys them
    expect(s.take(0)).toEqual([0]); expect(s.night.cash).toBe(Math.round(best)); expect(s.night.sales).toHaveLength(1); expect(s.night.memories[o.who]).toBe('greedy');
  });
  it('shuts the door after too many bad asks, and the boxes stay yours', () => {
    for (let seed = 1; seed < 20; seed++) {
      const { s, order, saw } = start(seed), o = order(); s.knock(0, o.id, boxes(1, 90));
      let n = 0; while (s.night.deal && n++ < 9) { const z = s.night.deal.zone!; s.push(0, z[0] > 0.5 ? 0 : 1); }
      expect(n).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(5); expect(saw('walked')).toBe(1); expect(s.night).toMatchObject({ cash: 0, orders: [], deal: null }); expect(s.night.moods[o.who]).toBe(-2); expect(s.onTable(0)).toBe(false);
    }
  });
  it('gets bored of waiting', () => { const { s, order, run, saw } = start(), o = order(); s.knock(0, o.id, boxes(1, 90)); run(80); expect(s.night.deal).toBeNull(); expect(saw('walked')).toBe(1); });
  it('pays less for bad, late or missing candy', () => {
    const offer = (q: number, late = 0, n = 0) => { const { s, order } = start(3), o = order(); o.grade = 2; o.boxes = 2; s.night.minutes += late ? o.due - s.night.minutes + 5 : 0; s.knock(0, o.id, boxes(n || 2, q)); return s.night.deal!.offer; };
    expect(offer(90)).toBeGreaterThan(offer(75)); expect(offer(75)).toBeGreaterThan(offer(55)); expect(offer(55) * 0.45).toBeGreaterThan(offer(35)); expect(offer(90, 1)).toBeCloseTo(offer(90) * NIGHT.price.late); expect(offer(90, 0, 1)).toBeCloseTo(offer(90) * NIGHT.price.short / 2);
  });
  it('remembers how it went, says so on the next call, and in the end stops calling', () => {
    const { s, order, run, saw } = start(5); const o = order(); s.knock(0, o.id, boxes(1, 90)); s.take(0); expect(s.night.moods[o.who]).toBe(1); expect(s.night.memories[o.who]).toBe('good');
    for (let i = 0; i < 400 && s.night.call?.who !== o.who; i++) { run(1); if (s.night.call && s.night.call.who !== o.who) { s.phone(0, 'answer'); s.phone(0, 'no'); } }
    expect(s.night.call).toMatchObject({ who: o.who, say: REGULARS[o.who].call.good });
    s.phone(0, 'answer'); s.phone(0, 'no');
    s.night.moods.fill(NIGHT.gone); run(60); expect(s.night.call).toBeNull(); expect(saw('gone')).toBe(0);
  });
  it('gives up on an order that never comes, and settles an open deal at six', () => {
    const a = start(4), o = a.order(); a.run((o.due + 1 - NIGHT.start) / PACE); expect(a.saw('late')).toBe(1); a.run(NIGHT.order.grace / PACE + 1); expect(a.s.night.orders.some((x) => x.id === o.id)).toBe(false); expect(a.s.night.stood).toBe(1); expect(a.s.night.memories[o.who]).toBe('stood');
    const b = start(4), p = b.order(); b.s.night.minutes = NIGHT.end - 1; b.s.night.orders[0].due = NIGHT.end; b.s.knock(0, p.id, boxes(1, 90));
    let sold: number[] = []; for (let t = 0; t < 40; t++) sold = [...sold, ...b.s.tick(0.1, 2, true)];
    expect(sold).toEqual([0]); expect(b.s.night.phase).toBe('over'); expect(b.s.night.cash).toBeGreaterThan(0);
  });
  it('lets go when the talker leaves the game', () => {
    const { s, order, run } = start(), o = order(); s.knock(0, o.id, boxes(1, 90)); s.release(0); expect(s.night.deal).toBeNull(); expect(s.night.orders).toHaveLength(1); expect(s.knock(1, o.id, boxes(1, 90))).toBe(true); s.release(1);
    while (!s.night.call) run(0.5); s.phone(0, 'answer'); s.release(0); expect(s.night.call!.by).toBe(-1); expect(s.phone(1, 'answer')).toBe(true);
  });
});

describe('numbers', () => {
  it('sweeps the needle from side to side', () => { expect(needle(0, 1)).toBe(0); expect(needle(0.5, 1)).toBe(0.5); expect(needle(1, 1)).toBe(1); expect(needle(1.5, 1)).toBe(0.5); expect(needle(2, 1)).toBe(0); });
  it('always leaves a zone a person can hit, inside the bar', () => {
    for (let seed = 1; seed < 60; seed++) { const { s, order } = start(seed), o = order(); s.knock(0, o.id, boxes(1, 90));
      while (s.night.deal!.zone) { const [a, b] = s.night.deal!.zone!; expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(1); expect((b - a) / s.night.deal!.speed).toBeGreaterThan(0.08); s.push(0, middle([a, b])); } }
  });
  it('has something to say for every regular and every memory', () => { for (const r of REGULARS) for (const t of [...Object.values(r.call), r.good, r.bad, r.late, r.short, ...r.hit, r.great, ...r.miss, r.final, r.deal, r.walk]) expect(t.length).toBeGreaterThan(1); });
});

describe('voices', () => {
  const lines = PEOPLE.flatMap((_, i) => spoken(i));
  it('names every line differently', () => { expect(lines.length).toBeGreaterThan(100); expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length); });
  it('has a recording for all of them, or for none', () => {
    const dir = 'public/assets/voices', list: string[] = existsSync(`${dir}/index.json`) ? JSON.parse(readFileSync(`${dir}/index.json`, 'utf8')) : [];
    if (list.length) expect(list).toEqual(lines.map((l) => l.id).sort());
    for (const id of list) expect(existsSync(`${dir}/${id}.mp3`), id).toBe(true);
  });
});
