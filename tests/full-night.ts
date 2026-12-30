/**
 * Plays whole nights in real time, to see what a careful pair or a careful person earns: `npx tsx tests/full-night.ts solo` (or duo).
 * They walk, carry and drive at human speed, and miss a quarter of the time when haggling. Takes ten minutes and a bit.
 */
import { LINE, NIGHT, STATIONS } from '../shared/config';
import { packed } from '../shared/line';
import { clock, LETTERS } from '../shared/night';
import { REGULARS } from '../shared/people';
import { ADDRESSES } from '../shared/town';
import { free, play, text, until, wait } from './browser';
import { answer, ask, autopilot, blind, emptyBox, gait, homes, knock, leave, lift, line, mould, night, post, press, scoop, suitUp, toDoor, toMat, toTable } from './hands';

const duo = process.argv[2] === 'duo', SPARE = 0.25;
let seed = Number(process.argv[3] ?? 7); const luck = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

void play(`Full night, ${duo ? 'two players' : 'alone'}`, async ({ browser, open, check }) => {
  const a = await open('A', await browser.newContext()), b = duo ? await open('B', await browser.newContext()) : a, seller = duo ? 1 : 0;
  await free(a); await a.evaluate(`__game.begin('Walt', '', ${!duo})`); await until(a, '__game.inGame');
  if (duo) { await free(b); await b.evaluate(`__game.begin('Jesse', '${await a.evaluate('__game.net.code')}')`); await until(b, '__game.inGame'); }
  for (const p of new Set([a, b])) { await p.evaluate(`__game.screen('playing')`); await blind(p); await autopilot(p); }
  gait.pace = 1 / 3.4;
  const t0 = Date.now(), say = (s: string) => console.log(`     ${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s  ${s}`);
  const over = async () => (await night(a)).phase === 'over';
  const stock = async (skip = -1) => (await line(a)).packs.flatMap((p, i) => (packed(p) && i !== skip ? [{ i, q: p.q / p.n }] : []));
  const onScale = () => a.evaluate(`(() => { const s = ${JSON.stringify(STATIONS.box)}; return [0,1,2,3,4,5].findIndex(i => { const p = __game.sim.boxAt(i); return Math.hypot(p.x - s.x, p.z - s.z) < 0.5 && Math.abs(p.y - s.y) < 0.35; }); })()`);

  const phone = async () => {
    const n = await night(a);
    if (!n.call || n.call.by >= 0) return;
    const o = await answer(b, seller, true, 1500).catch((e) => { say(`missed a call: ${(e as Error).message.slice(0, 60)}`); return null; });
    if (o) say(`${clock((await night(a)).minutes)} ${REGULARS[o.who].name} wants ${o.boxes}, ${LETTERS[o.grade]} or better, by ${clock(o.due)}`);
  };
  /** Everything that can be delivered goes on one trip. */
  const deliver = async (all = false) => {
    const boxes = (await stock()).sort((x, y) => x.q - y.q), n = await night(a), trip: { at: number; ids: number[]; id: number }[] = [];
    for (const o of [...n.orders].sort((x, y) => x.due - y.due)) {
      const good = boxes.filter((x) => LETTERS.indexOf(x.q >= 90 ? 'A' : x.q >= 75 ? 'B' : x.q >= 60 ? 'C' : x.q >= 40 ? 'D' : 'F') >= o.grade), pick = good.length >= o.boxes ? good.slice(0, o.boxes) : all || o.due - n.minutes < 35 ? boxes.slice(-o.boxes) : [];
      if (!pick.length) continue;
      pick.forEach((x) => boxes.splice(boxes.indexOf(x), 1)); trip.push({ at: o.at, ids: pick.map((x) => x.i), id: o.id });
    }
    if (!trip.length) return false;
    say(`leaving with ${trip.reduce((s, t) => s + t.ids.length, 0)} boxes for ${trip.length}`);
    await wait(6000 + 7000 * trip.reduce((s, t) => s + t.ids.length, 0));                     // carry them to the van, doors, buckle up
    let x = -8, z = 0;
    for (const t of trip) {
      const d = ADDRESSES[t.at]; await wait(((Math.abs(d.x - x) + Math.abs(d.z - z)) / 8.5) * 1000 + 5000); x = d.x; z = d.z;
      if (await over()) return true;
      await toDoor(b, t.at); await wait(5000 * t.ids.length); await toMat(a, t.at, t.ids); await until(b, `__game.onMat(${t.at}).length === ${t.ids.length}`, 4000);
      if (!(await b.evaluate(`__game.night.orders.some(o => o.id === ${t.id})`))) { say('too late for that one'); continue; }
      if (!(await knock(b, seller).catch(() => false))) continue;
      const from = (await night(a)).deal?.offer; await wait(900);
      for (let i = 0; i < 3; i++) { const deal = (await night(a)).deal; if (!deal?.zone || deal.patience < 0.5) break; await ask(b, luck() < SPARE ? 0.9 : 0); await wait(500); }
      const deal = (await night(a)).deal; if (deal) { await b.keyboard.press('KeyE'); await wait(500); }
      const last = (await night(a)).sales.at(-1); say(`${clock((await night(a)).minutes)} sold ${last?.boxes} grade ${LETTERS[last?.grade ?? 0]} for $${last?.paid} (they opened with $${from})${last?.late ? ', late' : ''}`);
    }
    await wait(((Math.abs(x + 8) + Math.abs(z)) / 8.5) * 1000 + 5000);
    await b.evaluate(() => { const g = (window as any).__game; g.body.place(-6, 0.02, 4); g.me.prev.copy(g.body.pos); });
    say('back');
    return true;
  };
  const suit = async (p: any, slot: number) => { if (!(await line(p)).clean[slot]) await suitUp(p, slot); };
  const bagOne = async () => {
    const l = await line(a), rack = l.trays.find((t) => t.at.startsWith('rack') && t.cool >= 1);
    let box = await onScale();
    if (box >= 0 && packed(l.packs[box])) { await a.evaluate((i: number) => (window as any).__game.sim.put([[i, -4.2 + (i % 3) * 0.9, 0.3, 5 + (i > 2 ? 1 : 0), 0, 0, 0]]), box); await wait(6000); box = -1; }
    if (!l.trays.some((t) => t.at === 'table')) { if (!rack) return false; await suit(a, 0); await toTable(a, 0, Number(rack.at.slice(4))); }
    if (box < 0) for (const i of [5, 3, 1, 4, 2, 0]) { if ((await line(a)).packs[i].n || Math.abs((await a.evaluate(`__game.sim.boxAt(${i}).x`)) - homes[0].x) > 1.2) continue; if (await emptyBox(a, 0, i).then(() => true, () => false)) break; }
    await suit(a, 0); await post(a, 0, 'scale', 'Bag the bears'); const id = await onScale();
    await until(a, `__game.line.packs[${id}].n >= ${LINE.bag.perBox} || !__game.line.trays.some(t => t.at === 'table')`, 30000);
    if ((await line(a)).posts[0]) await leave(a, 0);
    const p = (await line(a)).packs[id]; say(`box packed, quality ${Math.round(p.q / Math.max(1, p.n))}`);
    return true;
  };

  // ---- the night ----
  await wait(6000); await phone(); if (!duo) await deliver();
  let sales: Promise<unknown> = Promise.resolve(), selling = false;
  /** With two, one of them is free to answer and drive while the other bags. */
  const errands = () => { if (duo && !selling) { selling = true; sales = (async () => { await phone(); await deliver(); })().catch((e) => say(`trip: ${e.message}`)).finally(() => { selling = false; }); } };
  while (!(await over())) try {
    const l = await line(a), n = await night(a);
    if (!duo) { await phone(); if ((await stock()).length && n.orders.length && (await deliver(n.minutes > 310))) continue; }
    const cooling = l.trays.some((t) => t.at.startsWith('rack')) || l.trays.some((t) => t.at === 'table');
    if (cooling) { errands(); if (!(await bagOne())) await wait(700); continue; }
    if (n.minutes > 300) { errands(); await wait(1000); continue; }                                // no time for another batch
    await sales; await phone(); const start = Date.now(); say('starting a batch');
    await Promise.all([suit(a, 0), duo && suit(b, 1)]);
    const { recipe } = await line(a);
    if (duo) await Promise.all([a, b].map(async (p, slot) => { for (const i of slot ? (['regret', 'blue'] as const) : (['sugar', 'wobble'] as const)) await scoop(p, slot, i, recipe[i]); }));
    else for (const i of ['regret', 'sugar', 'wobble', 'blue'] as const) { await scoop(a, 0, i, recipe[i]); await phone(); await suit(a, 0); }
    if (duo) { await Promise.all([post(a, 0, 'stir', 'Stir the vat'), post(b, 1, 'valve', 'Work the gas')]); await until(a, `__game.line.phase === 'pour' && __game.line.gas === 0`, 70000); say('cooked'); await Promise.all([leave(a, 0), leave(b, 1)]); }
    else {
      await press(a, { x: 4.2, z: -5.3 }, STATIONS.motor, 'Clip the paddle to the motor', `__game.line.clamp === 'on'`); await post(a, 0, 'valve', 'Work the gas');
      while (!(await a.evaluate(`__game.line.phase === 'pour' && __game.line.gas === 0`)) && !(await over())) { if ((await line(a)).clamp === 'jam' && (await line(a)).phase === 'cook') { await leave(a, 0); await press(a, { x: 4.2, z: -5.3 }, STATIONS.motor, 'Kick the motor', `__game.line.clamp === 'on'`); await post(a, 0, 'valve', 'Work the gas'); } await wait(150); }
      await leave(a, 0);
    }
    for (let k = 0; k < LINE.pour.trays && (await line(a)).phase === 'pour'; k++) {
      await phone(); await suit(a, 0); await mould(a, 0);
      if (duo) { await suit(b, 1); await post(b, 1, 'tray', 'Hold the tray under the spout'); }
      await post(a, 0, 'tap', 'Open the tap'); await until(a, `__game.line.trays.find(t => t.at === 'spout').lanes.every(v => v >= ${LINE.pour.full})`, 20000);
      await Promise.all([leave(a, 0), duo && leave(b, 1)]); await lift(a, 0, k);
    }
    say(`${clock((await night(a)).minutes)} a batch in ${Math.round((Date.now() - start) / 1000)} s`);
  } catch (e) { say(`(${(e as Error).message.slice(0, 160)})`); for (const [p, slot] of duo ? [[a, 0], [b, 1]] as const : [[a, 0]] as const) if ((await line(p)).posts[slot]) await leave(p, slot).catch(() => {}); await wait(500); }
  const n = await night(a), secs = (Date.now() - t0) / 1000;
  check('the night ends at six', n.minutes === NIGHT.end, `after ${(secs / 60).toFixed(1)} minutes`);
  check('the books open for everyone', (await until(a, '!document.querySelector("#over").hidden')) && (await until(b, '!document.querySelector("#p-results").hidden')), await text(a, '#verdict'));
  console.log(`     $${n.cash} of $${n.target}, ${n.sales.length} sales, ${n.missed} calls missed, ${n.stood} never delivered`);
  await a.evaluate(`document.querySelector('#again').click()`);
  check('another night starts over for everyone', (await until(a, `__game.night.n === 2 && __game.night.phase === 'wait'`)) && (await until(b, `__game.night.n === 2 && __game.night.cash === 0 && document.querySelector('#over').hidden`)) && (await until(b, `__game.line.packs.filter(p => p.n >= 4).length === ${LINE.leftovers} && Math.abs(__game.sim.now.pos.x + 8.35) < 0.3 && Math.hypot(__game.body.pos.x + 4, __game.body.pos.z - 6) < 2`)));
  check('and the phone rings again', await until(a, '__game.night.call !== null', 15000));
});
