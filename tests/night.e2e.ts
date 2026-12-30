/** Phone, doors and money with two players: orders, haggling, being turned away, and what everyone sees. */
import { NIGHT } from '../shared/config';
import { REGULARS } from '../shared/people';
import { click, free, play, text, until, wait } from './browser';
import { answer, ask, blind, knock, night, toDoor, toMat } from './hands';

void play('Night, two players', async ({ browser, open, check }) => {
  const [a, b] = await Promise.all([open('A', await browser.newContext()), open('B', await browser.newContext())]);
  await free(a); await click(a, '#create'); await until(a, '__game.inGame');
  await b.evaluate(`__game.input.forced = true, __game.begin('Jesse', '${await a.evaluate('__game.net.code')}')`);
  check('both are on shift', (await until(b, '__game.inGame')) && (await until(a, '__game.otherVisible')));
  for (const p of [a, b]) { await p.evaluate(`__game.screen('playing')`); await blind(p); }
  check('two people have to earn more', await until(a, `__game.night.target === ${NIGHT.target.duo}`));

  // --- the first call ---
  check('the phone rings for both', (await until(a, '!!__game.night.call')) && (await until(b, '!!__game.night.call')));
  check('and says so on the list', (await until(b, `/phone is ringing/.test(document.querySelector('#todo').textContent)`)));
  await wait(1500); check('the clock waits for an answer', (await night(b)).minutes === NIGHT.start);
  await b.evaluate(() => { const g = (window as any).__game; g.body.place(-9.65, 0.02, 6.9); g.me.prev.copy(g.body.pos); g.me.yaw = Math.PI; g.me.pitch = -0.6; });
  await until(b, `__game.use === 'Answer the phone'`); await wait(200); await b.keyboard.press('KeyE');
  check('whoever answers hears the order', (await until(b, '!document.querySelector("#call").hidden')) && (await a.evaluate('document.querySelector("#call").hidden')), await text(b, '#call'));
  check('the other one sees them on the phone', await until(a, '__game.phone.theirs.visible'));
  await b.keyboard.press('KeyG'); check('G turns it down', (await until(a, '__game.night.call === null')) && (await night(a)).orders.length === 0);
  const o = (await answer(a, 0))!;
  check('the first order asks for one box you already have', o.boxes === 1 && o.grade <= 2, o);
  check('the clock runs from then on', await until(b, `__game.night.minutes > ${NIGHT.start}`));
  check('both get the slip', (await until(b, `document.querySelectorAll('#job li').length === 1`)) && (await text(a, '#job li')) === (await text(b, '#job li')), await text(b, '#job li'));
  await b.keyboard.press('KeyM'); check('the address is on the map', await until(b, '__game.me.map')); await b.keyboard.press('KeyM');

  // --- at the door ---
  await toDoor(a, o.at); await toDoor(b, o.at);
  check('without a box nobody opens', !(await knock(a, 0)) && /mat/.test(await text(a, '#notice')), await text(a, '#notice'));
  const full: number = await a.evaluate('__game.line.packs.findIndex(p => p.n >= 4)');
  await toMat(a, o.at, [full]); await until(a, `__game.onMat(${o.at}).length === 1`);
  check('with one on the mat they do', await knock(a, 0));
  check('the same customer for both', (await until(a, `__game.customers.state.who === ${o.who} && __game.customers.state.open === 1`)) && (await until(b, `__game.customers.state.who === ${o.who} && __game.customers.state.open === 1`)));
  check('they say their line on both screens', (await text(a, '#deal q')) === REGULARS[o.who].good && (await text(b, '#deal q')) === REGULARS[o.who].good, await text(b, '#deal q'));
  check('the box stays on the mat, out from under their feet', await until(b, `(() => { const g = __game, p = g.sim.boxAt(${full}), c = g.customers.mouth; return Math.hypot(p.x - c.x, p.z - c.z) > 0.45 && g.onMat(${o.at}).length === 1; })()`));
  const first = (await night(a)).deal!;
  await b.evaluate('__game.trigger(true), __game.trigger(false)'); await b.keyboard.press('KeyE'); await wait(500);
  check('only whoever knocked does the talking', (await night(b)).deal?.offer === first.offer && (await night(b)).cash === 0);
  await ask(a); check('a click in the middle raises the offer', await until(b, `__game.night.deal.offer > ${first.offer}`), { from: first.offer, to: (await night(b)).deal?.offer });
  const second = (await night(a)).deal!;
  await ask(a, 0.9); check('a bad one only costs patience', (await until(b, `__game.night.deal.patience < ${second.patience - 0.1}`)) && (await night(b)).deal!.offer === second.offer, { before: second.patience, after: (await night(b)).deal?.patience });
  await a.keyboard.press('KeyE');
  check('E takes the money, for both', (await until(a, `__game.night.cash === ${second.offer}`)) && (await until(b, `__game.night.cash === ${second.offer}`)), `$${second.offer}`);
  check('the order is off the slip', (await until(b, `document.querySelectorAll('#job li').length === 0`)) && (await until(a, '__game.night.orders.length === 0')));
  check('the box comes home empty', await until(b, `__game.line.packs[${full}].n === 0 && Math.hypot(__game.sim.boxAt(${full}).x + 2.2, __game.sim.boxAt(${full}).z) < 4`));
  check('and the door shuts', (await until(a, '!__game.customers.visible')) && (await until(b, '!__game.customers.visible')));

  // --- a customer who has had enough ---
  const c = (await answer(b, 1))!, left: number = await a.evaluate('__game.line.packs.findIndex(p => p.n >= 4)');
  await toMat(a, c.at, [left]); await toDoor(b, c.at); await until(b, `__game.onMat(${c.at}).length === 1`);
  check('the friend can sell too', await knock(b, 1));
  for (let i = 0; i < 6 && (await night(b)).deal; i++) await ask(b, 0.9);
  check('push too hard and they walk away', (await until(a, '__game.night.deal === null')) && (await until(a, `__game.night.moods[${c.who}] < 0`)) && (await night(a)).orders.length === 0, await text(a, '#notice'));
  check('but the candy is still ours', (await a.evaluate(`__game.line.packs[${left}].n`)) === 4 && (await a.evaluate(`__game.onMat(${c.at}).length`)) === 1);

  // --- dropping out in the middle of a deal ---
  const d = (await answer(b, 1))!; await toMat(a, d.at, [left]); await toDoor(b, d.at); await until(b, `__game.onMat(${d.at}).length === 1`); await knock(b, 1);
  await b.evaluate('__game.net.drop()'); await until(b, `__game.net.status !== 'online'`);
  check('a dropped connection ends the talk but not the order', (await until(a, '__game.night.deal === null')) && (await night(a)).orders.length === 1);
  check('and they can knock again once back', (await until(b, `__game.net.status === 'online' && !__game.world.paused`)) && (await until(b, '!__game.customers.visible')) && (await knock(b, 1)));
});
