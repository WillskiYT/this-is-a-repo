/** The production line alone: the motor stirs, the stand holds the tray. Also what goes wrong, and how it is put right. */
import { LINE, STATIONS, VENT_SWITCH } from '../shared/config';
import { packed } from '../shared/line';
import { click, free, place, play, text, until, wait } from './browser';
import { autopilot, blind, emptyBox, face, fetch, handsOff, isMixed, leave, lift, line, mould, pour, post, press, putBack, scoop, suitUp, toTable } from './hands';

void play('Line, alone', async ({ browser, open, check }) => {
  const s = await open('S', await browser.newContext());
  await free(s); await click(s, '#solo'); check('solo starts', await until(s, '__game.inGame && __game.line.alone'));
  await s.evaluate(`__game.screen('playing')`); await blind(s); await autopilot(s);
  await until(s, `!document.querySelector('#todo').hidden`);
  check('the list says what to do first', /gloves/.test(await text(s, '#todo')), await text(s, '#todo'));

  // --- mistakes first ---
  await fetch(s, 0, 'sugar'); await pour(s, 0, 'sugar', 1);
  check('dirty gloves are noticed', /[Dd]irty gloves/.test(await text(s, '#notice')) && (await line(s)).dirt > 0, await text(s, '#notice'));
  await putBack(s, 0, 'sugar');
  await face(s, { x: 3.75, z: -5.0 }, STATIONS.drain); await until(s, `__game.use === 'Drain the vat and start over'`); await wait(170);
  await s.keyboard.press('KeyE'); await wait(400);
  check('draining asks first', (await line(s)).have.sugar > 0.8);
  await s.keyboard.press('KeyE'); check('and then empties the vat', await until(s, '__game.line.have.sugar === 0 && __game.line.dirt === 0'));
  await suitUp(s, 0); await fetch(s, 0, 'sugar');

  // --- pausing with the sack tipped over ---
  await face(s, { x: 4.2, z: -5.3 }, STATIONS.vat); await until(s, `document.querySelector('#prompt').textContent.includes('Pour in')`);
  await s.evaluate('__game.trigger(true)'); await until(s, '__game.line.have.sugar > 0.1');
  await s.evaluate('__game.input.forced = false, __game.input.onLock(false)'); await until(s, '__game.world.paused'); await wait(500);
  await s.evaluate('__game.input.forced = true, __game.input.onLock(true)'); await until(s, '!__game.world.paused'); await wait(500);
  const sugar = (await line(s)).have.sugar; await wait(900);
  check('after a pause nothing keeps pouring', (await line(s)).have.sugar === sugar && !(await line(s)).work[0].on && sugar < 0.95, sugar);
  await putBack(s, 0, 'sugar');
  await face(s, { x: 3.75, z: -5.0 }, STATIONS.drain); await until(s, `__game.use === 'Drain the vat and start over'`); await wait(170); await s.keyboard.press('KeyE'); await wait(400); await s.keyboard.press('KeyE'); await until(s, '__game.line.have.sugar === 0');

  // --- the wrong vial ---
  await handsOff(s); await post(s, 0, 'lab', 'Mix Regret Extract'); await wait(300);
  const { want } = (await line(s)).lab, first = await s.evaluate(`document.querySelector('#meter b').textContent`), at = LINE.lab.vials.indexOf(first), bad = at === want[0];
  if (bad) { await s.keyboard.press(at ? 'KeyA' : 'KeyD', { delay: 120 }); await wait(500); }
  await s.evaluate('__game.trigger(true)'); check('the wrong vial fizzes over', await until(s, `/fizzed/.test(document.querySelector('#notice').textContent)`, 5000), { first, want: LINE.lab.vials[want[0]] });
  await s.evaluate('__game.trigger(false)'); check('and the flask starts empty again', (await line(s)).lab.got.length === 0); await leave(s, 0); await autopilot(s);
  await press(s, { x: 6.35, z: -7.1 }, STATIONS.wobble, 'Take Wobble Powder', `__game.line.hands[0] === 'wobble'`);
  await place(s, -4.2, 0, 1.57); await wait(300); await s.keyboard.press('KeyG'); await wait(300);
  check('things cannot be dropped just anywhere', (await line(s)).hands[0] === 'wobble');
  await face(s, { x: 6.35, z: -7.1 }, STATIONS.wobble); await wait(400); await s.keyboard.press('KeyG');
  check('but G puts them back', await until(s, '__game.line.hands[0] === null'));

  // --- a proper batch ---
  const { recipe } = await line(s);
  for (const i of ['sugar', 'wobble', 'blue', 'regret'] as const) await scoop(s, 0, i, recipe[i]);
  check('poured by hand, the vat holds the recipe', isMixed(await line(s)), { recipe, have: (await line(s)).have });
  await press(s, { x: 4.2, z: -5.3 }, STATIONS.motor, 'Clip the paddle to the motor', `__game.line.clamp === 'on'`);
  await post(s, 0, 'valve', 'Work the gas');
  let kicks = 0;
  for (let i = 0; i < 400 && (await line(s)).phase !== 'pour'; i++) {
    if ((await line(s)).clamp === 'jam') { kicks++; await leave(s, 0); 
      // It can jam in the very moment the batch is done. Then there is nothing left to kick.
      await press(s, { x: 4.2, z: -5.3 }, STATIONS.motor, 'Kick the motor', `__game.line.clamp === 'on'`).catch(async (e) => { const l = await line(s); if (l.phase !== 'pour') throw new Error(`${e.message} ${JSON.stringify({ phase: l.phase, clamp: l.clamp, heat: l.heat, progress: l.progress, posts: l.posts, hands: l.hands })}`); console.log('     (jammed as it finished)'); });
      if ((await line(s)).phase !== 'pour' || (await line(s)).gas > 0) await post(s, 0, 'valve', 'Work the gas'); }
    await wait(150);
  }
  const l = await line(s); check('cooked alone, kicking the motor when it jams', l.phase === 'pour' && l.burnt < 0.3, { kicks, burnt: +l.burnt.toFixed(2) });
  check('the gas goes off again', await until(s, '__game.line.gas === 0', 8000)); await leave(s, 0);
  await handsOff(s); await mould(s, 0); await post(s, 0, 'tap', 'Open the tap');

  // --- pausing with the tap open must not leave it running ---
  const level = async () => (await line(s)).trays.find((t) => t.at === 'spout')!.lanes.reduce((x, y) => x + y, 0);
  await s.evaluate('__game.trigger(true)'); check('holding the button pours', await until(s, `__game.line.trays.find(t => t.at === 'spout').lanes.some(v => v > 0.1)`));
  await s.evaluate('__game.input.forced = false, __game.input.onLock(false)'); await until(s, '__game.world.paused');
  await s.evaluate('__game.input.forced = true, __game.input.onLock(true)'); await until(s, '!__game.world.paused'); await wait(600);
  const poured = await level(); await wait(900);
  check('after a pause the tap is shut', Math.abs((await level()) - poured) < 0.02 && (await line(s)).posts[0] === 'tap', { before: poured, after: await level() });
  await autopilot(s);
  check('one person fills a tray', await until(s, `__game.line.trays.find(t => t.at === 'spout').lanes.every(v => v >= ${LINE.pour.full})`, 25000));
  await leave(s, 0); await lift(s, 0, 1);

  // --- the pause menu holds everything ---
  await s.evaluate('__game.input.forced = false, __game.input.onLock(false)'); await until(s, '__game.world.paused'); await wait(300);
  const cool = async () => (await line(s)).trays.find((t) => t.at === 'rack1')!.cool, c0 = await cool(), high = () => s.evaluate('__game.sim.now.pos.y'), y0 = await high(); await wait(1800);
  check('and the van stays on the floor', Math.abs((await high()) - y0) < 0.005, `${(((await high()) - y0) * 100).toFixed(2)} cm`);
  check('pausing stops the cooling', Math.abs((await cool()) - c0) < 0.02);
  await s.evaluate('__game.input.forced = true, __game.input.onLock(true)'); check('and it carries on after', await until(s, `__game.line.trays.find(t => t.at === 'rack1').cool > ${c0 + 0.05}`));

  await emptyBox(s, 0, 3);
  check('the tray sets', await until(s, `__game.line.trays.some(t => t.at === 'rack1' && t.cool >= 1)`, 40000));
  await toTable(s, 0, 1); await post(s, 0, 'scale', 'Bag the bears');
  check('and fills a box', await until(s, `__game.line.packs[3].n === ${LINE.bag.perBox}`, 30000)); check('worth selling', packed((await line(s)).packs[3]) && (await line(s)).packs[3].q / 4 > 60, (await line(s)).packs[3]);
  if ((await line(s)).posts[0]) await leave(s, 0);

  // --- outside and back ---
  await place(s, -4.2, 3, 1.57); await s.evaluate('__game.net.send({ t: "door", open: true })'); await until(s, '__game.door.open === 1');
  await place(s, -16, 4, 1.57); check('gloves get dirty outside', await until(s, '!__game.line.clean[0]')); void VENT_SWITCH;
});
