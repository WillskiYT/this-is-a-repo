/** The production line with two players: suit up, mix, cook, pour, cool, bag, and sell what came out. */
import { LINE, POSTS } from '../shared/config';
import { packed, trayQuality } from '../shared/line';
import { ADDRESSES } from '../shared/town';
import { click, free, play, text, until, wait } from './browser';
import { autopilot, blind, emptyBox, homes, leave, lift, line, mould, post, scoop, suitUp, toTable } from './hands';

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
  const { recipe } = await line(a), jobs = (['sugar', 'wobble', 'blue', 'regret'] as const).flatMap((i) => Array(recipe[i]).fill(i) as (typeof i)[]);
  await Promise.all([a, b].map(async (p, slot) => { for (const [n, i] of jobs.entries()) if (n % 2 === slot) { await scoopSafe(p, slot, i); } }));
  check('the vat holds exactly the recipe', await until(a, `JSON.stringify(__game.line.have) === '${JSON.stringify(recipe)}'`), (await line(a)).have);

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
  check('it is good candy', packed(box) && box.q / box.n > 70, { box: +(box.q / box.n).toFixed(0), tray: tray && +trayQuality(tray).toFixed(0) });
  if (l.posts[0]) await leave(a, 0);

  // --- sell it ---
  const job = await a.evaluate('__game.world.job');
  const door = ADDRESSES[job.to], drop = (id: number) => a.evaluate((v: number[]) => { (window as any).__game.sim.put([[v[0], v[1], 0.6, v[2], 0, -0.1, 0]]); }, [id, door.x, door.z]);
  await drop(3);
  check('the packed box counts at the door', await until(b, `__game.world.job.total === ${job.total + 1}`));
  await wait(400); check('and the message says how it went', /^Grade A/.test(await text(a, '#notice')), await text(a, '#notice'));
  await drop(4); await wait(1200);
  check('an empty one does not count', (await b.evaluate('__game.world.job.total')) === job.total + 1 && /half-empty/.test(await text(b, '#notice')), await text(b, '#notice'));
  check('the sold box comes home empty', await until(b, `__game.line.packs[3].n === 0 && Math.hypot(__game.sim.boxAt(3).x - ${homes[3].x}, __game.sim.boxAt(3).z - ${homes[3].z}) < 3`));

  // --- one leaves in the middle of a job ---
  await post(a, 0, 'tap', 'Open the tap').catch(() => {});
  await mould(b, 1); await post(b, 1, 'tray', 'Hold the tray under the spout');
  await b.close();
  check('a friend who drops out frees their post', await until(a, '__game.line.posts[1] === null', 20000));

  /** Two people may reach for the same thing in the same moment. The second simply tries again. */
  async function scoopSafe(p: any, slot: number, i: (typeof jobs)[number]) {
    const had = (await line(p)).have[i];
    await scoop(p, slot, i).catch(async (e) => { const l2 = await line(p); if (l2.hands[slot] !== null || l2.have[i] <= had) throw e; });
  }
});
