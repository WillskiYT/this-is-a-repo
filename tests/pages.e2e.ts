/** The copy that plays straight from GitHub Pages: no game server, the host's own tab runs the night. Needs `npm run pages`. */
process.env.PAGES = '1';
const { at, click, fill, free, place, play, text, until, wait } = await import('./browser');

void play('Pages', async ({ browser, open, check, url }) => {
  const a = await open('A', await browser.newContext());
  await free(a); await click(a, '#create'); check('hosting works without a server', await until(a, '__game.inGame'), await text(a, '#error'));
  const code = await a.evaluate('__game.net.code'), link = `${url}?room=${code}`;
  await a.evaluate(() => { (navigator as any).clipboard.writeText = (t: string) => { (window as any).__copied = t; return Promise.resolve(); }; }); await click(a, '#copy');
  check('the invite link leads back here', await until(a, `window.__copied === '${link}'`), await a.evaluate('window.__copied'));

  const cb = await browser.newContext(), b = await open('B', cb, link);
  await free(b); await fill(b, '#name', 'Jesse'); await click(b, '#join');
  check('a friend joins with just the link', (await until(b, '__game.inGame')) && (await until(a, '__game.otherVisible')), await text(b, '#error'));
  for (const p of [a, b]) await p.evaluate(`__game.screen('playing')`);
  await place(b, 5, -4.6, 0); check('the host sees them move', await until(a, 'Math.hypot(__game.otherAt.x - 5, __game.otherAt.z + 4.6) < 0.1'));
  await place(a, 2, 2, 0); check('and they see the host', await until(b, 'Math.hypot(__game.otherAt.x - 2, __game.otherAt.z - 2) < 0.1'));
  await place(b, 0.4, -4.75, -Math.PI / 2, -0.15); await until(b, `__game.use === 'Suit up: clean gloves'`); await wait(170); await b.keyboard.press('KeyE');
  check('the friend can work the line', await until(a, '__game.line.clean[1]'));
  await wait(1700); check('the line between them is quick', (await b.evaluate('__game.net.rtt')) < 80, `${Math.round(await b.evaluate('__game.net.rtt'))} ms`);

  const c = await open('C', await browser.newContext(), link); await free(c); await click(c, '#join');
  check('a third person is turned away', await until(c, `/two people/.test(document.querySelector('#error').textContent)`)); await c.close();
  const w = await open('W', await browser.newContext(), `${url}?room=ZZZZ`); await free(w); await click(w, '#join');
  check('a wrong code says so', await until(w, `/No warehouse/.test(document.querySelector('#error').textContent)`)); await w.close();

  // --- dropping out and coming back ---
  await b.evaluate('__game.net.drop()');
  check('a dropped friend comes back by themselves', (await until(b, `__game.net.status === 'reconnecting'`)) && (await until(b, `__game.net.status === 'online'`, 20000)) && (await until(a, '!__game.world.paused')));
  const spot = await at(b); await b.close(); check('closing their tab pauses the night', await until(a, '__game.world.paused', 20000));
  const b2 = await open('B2', cb, link); await free(b2); await click(b2, '#join');
  check('and the same link puts them back in their spot', (await until(b2, '__game.inGame')) && Math.hypot((await at(b2)).x - spot.x, (await at(b2)).z - spot.z) < 0.3 && (await b2.evaluate('__game.line.clean[1]')));
  await a.evaluate('__game.net.drop()'); check('the host cannot lose their own night', await until(a, `__game.net.status === 'online' && !__game.world.paused`));

  // --- the end ---
  await click(a, '#leave'); check('when the host leaves, the friend is told', await until(b2, `/closed the game/.test(document.querySelector('#error').textContent)`), await text(b2, '#error'));
  await click(a, '#solo'); check('solo works', await until(a, '__game.inGame && __game.world.solo'));
  await a.evaluate(`__game.input.forced = false, __game.input.onLock(false)`); await until(a, '__game.world.paused');
  await click(a, '#invite'); await until(a, '!__game.world.solo'); await wait(1500);
  const again = await a.evaluate('__game.net.code'), d = await open('D', await browser.newContext(), `${url}?room=${again}`); await free(d); await click(d, '#join');
  check('and a friend can be invited in later', (await until(d, '__game.inGame')) && (await until(a, '__game.otherVisible')), await text(d, '#error'));
  await a.close(); check('closing the host tab ends it for the friend', await until(d, `/closed the game/.test(document.querySelector('#error').textContent)`, 70000), await text(d, '#error'));
});
export {};
