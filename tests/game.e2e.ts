/** Two players in the warehouse: joining, moving, using things, dropping out and coming back. */
import { at, click, free, OUT, PAGES, place, play, text, until, wait } from './browser';

void play('Players', async ({ url, browser, server, open, ready, check }) => {
  const ca = await browser.newContext(), cb = await browser.newContext();
  // --- joining, through the real menu ---
  const [a, b0] = await Promise.all([open('A', ca), open('B', cb)]);
  await free(a);
  await a.evaluate(() => { (document.querySelector('#name') as HTMLInputElement).value = 'Walt'; });
  await click(a, '#create');
  check('opening a warehouse works', await until(a, '__game.inGame'));
  const code: string = await a.evaluate('__game.net.code');
  check('the room code is four letters', /^[A-Z]{4}$/.test(code), code);
  check('the card shows the code', (await text(a, '#roomcode')) === code);

  await b0.evaluate(() => { (document.querySelector('#code') as HTMLInputElement).value = 'QQQQ'; });
  await click(b0, '#join');
  check('a wrong code explains itself', await until(b0, `document.querySelector('#error').textContent.includes('No warehouse')`));
  await b0.close();
  let b = await open('B', cb, `${url}?room=${code}`);
  await free(b);
  check('an invite link fills in the code', (await b.evaluate(() => (document.querySelector('#code') as HTMLInputElement).value)) === code);
  await b.evaluate(() => { (document.querySelector('#name') as HTMLInputElement).value = 'Jesse'; });
  await click(b, '#join');
  check('a friend can join', await until(b, '__game.inGame'));
  check('both players see each other', (await until(a, '__game.otherVisible')) && (await until(b, '__game.otherVisible')));

  const c = await open('C', await browser.newContext(), `${url}?room=${code}`);
  await click(c, '#join');
  check('a third person is turned away', await until(c, `document.querySelector('#error').textContent.includes('already has two')`));
  await c.close();
  for (const p of [a, b]) await p.evaluate(`__game.screen('playing')`);

  // --- moving, with real key presses ---
  const seen = (p: any) => p.evaluate(() => { const o = (window as any).__game.other; return o && { x: o.x, y: o.y, z: o.z, flags: o.flags }; });
  const apart = (p: any, q: any) => Math.hypot(p.x - q.x, p.z - q.z);
  const before = await at(b);
  // Record what A sees of B on A's own clock, sampled finely, to judge smoothness.
  await a.evaluate(() => { const w = window as any; w.__trail = []; const sim = w.__game.sim, draw = sim.draw.bind(sim); let was = 0; sim.draw = (k: number, now: number, dt: number) => { const o = w.__game.other; if (o && was && !w.__stop) w.__trail.push([was, o.x, o.z]); was = now; draw(k, now, dt); }; });
  await b.keyboard.down('KeyW'); await wait(1500); await b.keyboard.up('KeyW'); await wait(900);
  const after = await at(b), view = await seen(a);
  check('W walks forward', apart(before, after) > 2.8, `${apart(before, after).toFixed(2)} m`);
  check('the friend sees them in the same place', apart(after, view) < 0.05, `${(apart(after, view) * 100).toFixed(1)} cm off`);
  const trail: number[][] = await a.evaluate(() => { const w = window as any; w.__stop = true; return w.__trail; });
  // These browsers stutter badly while drawing on the CPU, so this also covers a friend with a slow computer.
  const speeds = trail.slice(1).map((s, i) => Math.hypot(s[1] - trail[i][1], s[2] - trail[i][2]) / Math.max(0.016, (s[0] - trail[i][0]) / 1000));
  check('their movement never jumps', Math.max(...speeds) < 7 && trail.length > 25, `fastest ${Math.max(...speeds).toFixed(1)} m/s, ${trail.length} samples`);

  await b.keyboard.down('KeyC'); await wait(500);
  check('crouching shows', (await until(a, '__game.other.flags & 1')) && (await b.evaluate('__game.body.crouched')));
  await b.keyboard.up('KeyC'); await wait(300);
  await b.keyboard.down('Space'); const jumped = await until(b, '__game.body.pos.y > 0.3', 3000); await b.keyboard.up('Space');
  check('jumping leaves the ground and lands', jumped && (await until(b, '__game.body.grounded && __game.body.pos.y < 0.05', 4000)));
  await b.keyboard.press('KeyR');
  check('taking the respirator off shows', await until(a, '__game.other.flags & 4'));
  await b.keyboard.press('KeyR');

  // --- walls ---
  const walls = await b.evaluate(() => {
    const g = (window as any).__game, out: Record<string, number[]> = {};
    const push = (n: string, x: number, z: number, dx: number, dz: number, extra = {}) => { g.body.place(x, 0.02, z); for (let i = 0; i < 240; i++) g.body.step(1 / 60, { x: dx, z: dz, sprint: true, crouch: false, jump: i % 50 === 0, ...extra }); out[n] = [g.body.pos.x, g.body.pos.y, g.body.pos.z]; };
    push('west', -8, 0, -1, 0); push('east', 9, 4, 1, 0); push('south', -2, 6, 0, 1); push('north', 0.8, -5, 0, -1); push('corner', 9, 5, 0.7, 0.7);
    push('sheet', 0, -5, 1, 0, { jump: false }); push('doorway', 0, -1.2, 1, 0, { jump: false }); push('table', 7.3, -1, 0, -1, { jump: false });
    return out;
  });
  const inside = (p: number[]) => Math.abs(p[0]) < 12 && Math.abs(p[2]) < 9 && p[1] > -0.1 && p[1] < 3;
  check('nobody can run or jump out of the building', ['west', 'east', 'south', 'north', 'corner'].every((k) => inside(walls[k])), Object.fromEntries(Object.entries(walls).map(([k, v]) => [k, (v as number[]).map((n) => +n.toFixed(1))])));
  check('plastic walls are solid', walls.sheet[0] < 1.8); check('the curtain doorway is open', walls.doorway[0] > 2.5); check('tables are solid', walls.table[2] > -3.45 && walls.table[1] < 0.2);

  // --- curtain, fans, marks ---
  await place(b, 1.95, -1.2, -Math.PI / 2);
  check('the curtain parts for the other player too', (await until(a, '__game.house.curtains[0].maxSwing > 0.15')) && (await until(b, '__game.house.curtains[0].maxSwing > 0.15')));
  await place(b, -1, 2, 0);
  check('the curtain settles again', await until(a, '__game.house.curtains[0].maxSwing < 0.06', 15000));
  await place(b, 0.6, -3.3, -Math.PI / 2, -0.12);
  check('looking at the breaker offers to use it', await until(b, `document.querySelector('#prompt').textContent.includes('Switch the fans off')`));
  await wait(200); await b.keyboard.press('KeyE');
  check('switching the fans off reaches both players', (await until(a, '!__game.world.fans')) && (await until(b, '!__game.world.fans')));
  check('the air gets worse', await until(a, '__game.world.air < 0.95'));
  await a.keyboard.press('KeyE'); await wait(400);
  check('it cannot be switched from across the room', !(await a.evaluate('__game.world.fans')));
  await b.keyboard.press('KeyE');
  check('the fans come back on', await until(a, '__game.world.fans'));
  // Both at the breaker, both pressing at the same moment.
  await place(a, 0.7, -2.7, -1.04, -0.15); await place(b, 0.7, -3.8, -2.03, -0.15);
  const offered = `document.querySelector('#prompt').textContent.includes('Switch the fans off')`;
  check('two people fit at the breaker', (await until(a, offered)) && (await until(b, offered)));
  await wait(400);
  // Only counts if neither had heard about the other's press yet; on a very busy machine that can take a second try.
  let wa: unknown, wb: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    const when = Date.now() + 700;
    const saw: boolean[] = await Promise.all([a, b].map((p) => p.evaluate((t: number) => new Promise<boolean>((r) => { setTimeout(() => { const g = (window as any).__game, on = g.world.fans; g.act('interact'); r(on); }, t - Date.now()); }), when)));
    await wait(900);
    [wa, wb] = await Promise.all([a, b].map((p) => p.evaluate('__game.world.fans')));
    if (saw[0] && saw[1]) break;
    if (!wa) { await b.keyboard.press('KeyE'); await until(a, '__game.world.fans'); await wait(500); }
  }
  check('pressing at the same instant switches it once, for both', wa === wb && wa === false, { wa, wb });
  await b.keyboard.press('KeyE'); await until(a, '__game.world.fans');
  await b.keyboard.press('KeyQ');
  check('marking a spot shows on the other screen', await until(a, `[...document.querySelectorAll('.mark')].some((e) => e.textContent === 'Jesse')`));

  // --- dropping and coming back ---
  const spot = await at(b);
  await b.evaluate('__game.net.drop()');
  check('a dropped connection pauses the night', await until(a, '__game.world.paused'));
  check('it reconnects by itself, same seat', (await until(b, `__game.net.status === 'online'`)) && (await b.evaluate('__game.net.slot')) === 1);
  check('the night resumes', (await until(a, '!__game.world.paused')) && (await until(a, '__game.otherVisible')));
  check('nobody was moved', apart(await at(b), spot) < 0.05);

  await b.reload(); await ready(b);
  await free(b); await click(b, '#join');
  check('reloading the page returns to the same seat and spot', (await until(b, '__game.inGame')) && (await b.evaluate('__game.net.slot')) === 1 && apart(await at(b), spot) < 0.1);
  check('the friend sees them again', await until(a, '__game.otherVisible'));

  const shot = async (p: any, n: string) => { await p.screenshot({ path: `${OUT}/${n}.png`, timeout: 20000 }).catch(() => {}); };
  await shot(a, 'end');

  // The web copy has no server to lose; the host leaving is in pages.e2e.ts.
  if (PAGES) return;
  server.stop(); await wait(400);
  check('losing the server is noticed', await until(a, `__game.net.status === 'reconnecting'`));
  await server.start();
  check('a restarted server sends players back to the menu with a reason', (await until(a, '!__game.inGame', 12000)) && !!(await text(a, '#error')), await text(a, '#error'));
});
