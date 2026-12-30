/** The production line with two players: suit up, mix, cook, pour, cool, bag, and sell what came out. */
import { LINE, POSTS } from '../shared/config';
import { packed, trayQuality } from '../shared/line';
import { click, free, play, text, until, wait } from './browser';
import { answer, autopilot, blind, emptyBox, homes, isMixed, knock, leave, lift, line, mould, night, post, scoop, suitUp, toDoor, toMat, toTable } from './hands';

void play('Line, two players', async ({ browser, open, check }) => {
  const [a, b] = await Promise.all([open('A', await browser.newContext()), open('B', await browser.newContext())]);
  await free(a); await click(a, '#create'); await until(a, '__game.inGame');
  await b.evaluate(`__game.input.forced = true, __game.begin('Jesse', '${await a.evaluate('__game.net.code')}')`);
  check('both are on shift', (await until(b, '__game.inGame')) && (await until(a, '__game.otherVisible')));
  for (const p of [a, b]) { await p.evaluate(`__game.screen('playing')`); await blind(p); await autopilot(p); }
  check('the line knows there are two of us', (await until(a, '!__game.line.alone')) && (await until(b, '!__game.line.alone')));

  // --- suit up and mix, both at once ---
  await Promise.all([suitUp(a, 0), suitUp(b, 1)]);
  check('clean gloves show for both', (await until(a, '__game.line.clean[1]')) && (await until(b, '__game.line.clean[0]')));
  const { recipe } = await line(a);
  await Promise.all([a, b].map(async (p, slot) => { for (const i of slot ? (['regret', 'blue'] as const) : (['sugar', 'wobble'] as const)) await scoop(p, slot, i, recipe[i]); }));
  check('poured by hand, the vat holds the recipe', isMixed(await line(a)), { recipe, have: (await line(a)).have });
  check('and both screens agree', JSON.stringify((await line(a)).have) === JSON.stringify((await line(b)).have));

  // --- cook: one stirs, one works the gas ---
  await Promise.all([post(a, 0, 'stir', 'Stir the vat'), post(b, 1, 'valve', 'Work the gas')]);
  check('one stirs while the other works the gas', await until(b, `__game.line.posts[0] === 'stir' && __game.line.posts[1] === 'valve'`));
  await wait(700);
  const off = await b.evaluate((s: { x: number; z: number }) => { const o = (window as any).__game.otherAt; return Math.hypot(o.x - s.x, o.z - s.z); }, POSTS.stir);
  check('they are seen standing at the vat', off < 0.12, `${(off * 100).toFixed(0)} cm off`);
  check('it reaches cooking heat', await until(a, `__game.line.heat > ${LINE.heat.low}`, 30000));
  check('the paddle keeps moving on the other screen', await until(b, '__game.line.stir > 0.7', 4000), (await line(b)).stir);
  check('cooked', await until(a, `__game.line.phase === 'pour'`, 60000), { burnt: (await line(a)).burnt });
  check('hardly burnt', (await line(a)).burnt < 0.2);
  check('the gas goes off again', await until(b, '__game.line.gas === 0', 8000));
  await Promise.all([leave(a, 0), leave(b, 1)]);

  // --- pour: one on the tap, one slides the tray ---
  for (let n = 0; n < 2; n++) {
    await mould(a, 0);
    await post(b, 1, 'tray', 'Hold the tray under the spout'); await post(a, 0, 'tap', 'Open the tap');
    check(`tray ${n + 1} fills up`, await until(a, `__game.line.trays.find(t => t.at === 'spout').lanes.every(v => v >= ${LINE.pour.full})`, 20000), { lanes: (await line(a)).trays.find((t) => t.at === 'spout')?.lanes.map((v) => +v.toFixed(2)), spilt: +(await line(a)).spilt.toFixed(2) });
    await Promise.all([leave(a, 0), leave(b, 1)]);
    await lift(n ? b : a, n, n);
  }
  check('both trays cool on the rack', (await line(b)).trays.filter((t) => t.at.startsWith('rack')).length === 2);

  // --- bag it ---
  await emptyBox(b, 1, 3);
  check('the first tray sets', await until(a, `__game.line.trays.some(t => t.at === 'rack0' && t.cool >= 1)`, 40000));
  await toTable(a, 0, 0);
  await post(a, 0, 'scale', 'Bag the bears');
  check('four bags make a packed box', await until(b, `__game.line.packs[3].n === ${LINE.bag.perBox}`, 30000), (await line(b)).packs[3]);
  const l = await line(a), box = l.packs[3], tray = l.trays.find((t) => t.at === 'table');
  check('it is good candy', packed(box) && box.q / box.n > 70, { box: +(box.q / box.n).toFixed(0), tray: tray && +trayQuality(tray, LINE.cool.graceSeconds).toFixed(0) });
  if (l.posts[0]) await leave(a, 0);

  // --- sell it ---
  const order = (await answer(b, 1))!; await toMat(a, order.at, [4]); await toDoor(b, order.at);
  check('nobody opens for an empty box', !(await knock(b, 1)) && /full boxes/.test(await text(b, '#notice')), await text(b, '#notice'));
  await toMat(a, order.at, [3]); await until(b, `__game.onMat(${order.at}).length === 1`);
  check('the customer opens for the packed one', (await knock(b, 1)) && (await until(a, '__game.night.deal.grade === 4 || __game.night.deal.grade === 3')), (await night(a)).deal);
  await wait(300); await b.keyboard.press('KeyE');
  check('and pays both of us', (await until(a, '__game.night.cash > 0')) && (await until(b, '__game.night.cash > 0')), `$${(await night(b)).cash}`);
  check('the sold box comes home empty', await until(b, `__game.line.packs[3].n === 0 && Math.hypot(__game.sim.boxAt(3).x - ${homes[3].x}, __game.sim.boxAt(3).z - ${homes[3].z}) < 3`));

  // --- one leaves in the middle of a job ---
  await post(a, 0, 'tap', 'Open the tap').catch(() => {});
  await mould(b, 1); await post(b, 1, 'tray', 'Hold the tray under the spout');
  await b.close();
  check('a friend who drops out frees their post', await until(a, '__game.line.posts[1] === null', 20000));
});
