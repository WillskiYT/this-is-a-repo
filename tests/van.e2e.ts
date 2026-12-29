/** The van: loading it, riding along, driving into town together, and playing alone. */
import { at, click, free, OUT, place, play, until, wait } from './browser';

const g = (p: any, expr: string) => p.evaluate(expr);
const hold = async (p: any, key: string, ms: number) => { await p.keyboard.down(key); await wait(ms); await p.keyboard.up(key); };
const vanAt = (p: any) => g(p, '(() => { const v = __game.sim.view.van.pos; return { x: v.x, y: v.y, z: v.z }; })()');
const gap = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const boxIn = (p: any, i: number) => g(p, `__game.sim.inCargo(__game.sim.boxAt(${i}))`);

void play('Van', async ({ browser, open, check, url }) => {
  const [ca, cb] = [await browser.newContext(), await browser.newContext()];
  const [a, b] = await Promise.all([open('A', ca), open('B', cb)]);
  await free(a); await click(a, '#create'); check('hosting works', await until(a, '__game.inGame'));
  await g(b, `__game.input.forced = true, __game.begin('Jesse', '${await g(a, '__game.net.code')}')`);
  check('the friend joins', (await until(b, '__game.inGame')) && (await until(a, '__game.otherVisible')));
  for (const p of [a, b]) await g(p, `__game.screen('playing')`);
  check('one computer runs the physics', (await g(a, '__game.sim.host')) === true && (await g(b, '__game.sim.host')) === false);

  // --- doors and boxes ---
  await place(b, -11.2, 2.62, Math.PI / 2, -0.2); check('the door button is offered', await until(b, `__game.use === 'Open the roller door'`)); await wait(350);
  await b.keyboard.press('KeyE'); check('the roller door opens for both', (await until(a, '__game.door.open === 1')) && (await until(b, '__game.door.open === 1')));
  await place(a, -4.2, 0, Math.PI / 2, -0.1); await until(a, `__game.use === 'Open the back doors'`); await wait(350);
  await a.keyboard.press('KeyE'); check('the back doors open for both', (await until(a, '__game.world.back')) && (await until(b, '__game.world.back')));
  await place(b, -3.6, -2.3, -Math.PI / 2, -0.45); await until(b, `__game.use === 'Pick up the box'`); await wait(350);
  await b.keyboard.press('KeyE'); check('the friend picks up a box', await until(b, '__game.holding >= 0'));
  const id: number = await g(b, '__game.holding');
  check('the other player sees who carries it', await until(a, `__game.world.held[${id}] === 1`));
  check('it is one of the packed ones', await g(a, `__game.line.packs[${id}].n === 4`));
  await wait(500);
  check('it is seen in their hands', (await g(a, `(() => { const g = __game, p = g.sim.view.boxes[${id}].pos, o = g.otherAt; return Math.hypot(p.x - o.x, p.z - o.z); })()`)) < 0.8);
  await place(b, -15, 5, 1.2);
  check('walking outside with it, they are both seen outside', await until(a, `(() => { const g = __game, o = g.otherAt, x = g.sim.view.boxes[${id}].pos; return Math.hypot(o.x + 15, o.z - 5) < 0.1 && Math.hypot(x.x - o.x, x.z - o.z) < 0.8; })()`));
  await place(b, -4.6, 0, Math.PI / 2, -0.35); await wait(300);
  await g(b, `__game.trigger(true)`); await wait(450); await g(b, `__game.trigger(false)`);
  check('a thrown box lands in the van, on both screens', (await until(a, `__game.sim.inCargo(__game.sim.boxAt(${id}))`)) && (await until(b, `__game.sim.inCargo(__game.sim.boxAt(${id}))`)));
  await wait(1500);
  let apart = 9;
  for (let i = 0; i < 20 && apart > 0.05; i++) { await wait(350); const [ba, bb] = await Promise.all([a, b].map((p) => g(p, `({ ...__game.sim.view.boxes[${id}].pos })`))); apart = gap(ba, bb); }
  check('and comes to rest in the same spot', apart < 0.05, `${(apart * 100).toFixed(1)} cm apart`);
  await place(b, -4.6, 0, Math.PI / 2, -0.2); await wait(200); await hold(b, 'Space', 150);
  check('Space climbs into the back', await until(b, '__game.me.aboard'));
  await place(a, -4.2, 1.2, Math.PI / 2 - 0.7, -0.1); await place(a, -4.0, 0, Math.PI / 2, -0.1); await until(a, `__game.use === 'Close the back doors'`); await wait(350);
  await a.keyboard.press('KeyE'); check('the back doors close', await until(b, '!__game.world.back'));

  // --- driving with someone in the back ---
  await place(a, -9.05, 1.8, 0, -0.05); await until(a, `__game.use === 'Drive the van'`); await wait(350);
  await a.keyboard.press('KeyE'); check('getting in works', await until(a, '__game.seat === 0'));
  check('the friend sees them in the seat', await until(b, '__game.world.seats[0] === 0'));
  const spot = await g(b, '(() => { const l = __game.sim.toLocal(__game.body.pos); return { x: l.x, y: l.y, z: l.z }; })()');
  // Watch how evenly the van moves on the passenger's screen. Drawing without a graphics card freezes for a second at a time, so it is off meanwhile.
  for (const p of [a, b]) await g(p, 'window.__still = true, window.__draw = __game.view.render, __game.view.render = () => {}, 0');
  await wait(300);
  await b.evaluate(() => { const w = window as any, sim = w.__game.sim, draw = sim.draw.bind(sim); w.__v = []; sim.draw = (k: number, now: number, dt: number) => { draw(k, now, dt); if (!w.__stop) w.__v.push([now, sim.view.van.pos.x, sim.view.van.pos.z]); }; });
  await hold(a, 'KeyW', 2600);
  const speed = await g(a, '__game.sim.speed'); check('W drives out of the bay', speed > 5 && (await vanAt(a)).x < -14, `${(speed * 3.6).toFixed(0)} km/h at x ${(await vanAt(a)).x.toFixed(0)}`);
  await hold(a, 'KeyS', 1300); await hold(a, 'Space', 1500); await wait(1200);
  await g(b, 'window.__stop = true');
  for (const p of [a, b]) await g(p, 'window.__still = false, __game.view.render = window.__draw, 0');
  const trail: number[][] = await g(b, '__v'), v = trail.slice(1).map((s, i) => Math.hypot(s[1] - trail[i][1], s[2] - trail[i][2]) / Math.max(0.016, (s[0] - trail[i][0]) / 1000));
  check('the van never jumps on the passenger’s screen', Math.max(...v) < 24, `fastest ${(Math.max(...v) * 3.6).toFixed(0)} km/h over ${trail.length} frames`);
  const settled = async () => { let d = 9; for (let i = 0; i < 40 && d > 0.05; i++) { await wait(350); const [x, y] = await Promise.all([vanAt(a), vanAt(b)]); d = gap(x, y); } return d; };
  const off = await settled(); check('it is in the same place on both screens', off < 0.05, `${(off * 100).toFixed(1)} cm apart`);
  const now = await g(b, '(() => { const l = __game.sim.toLocal(__game.body.pos); return { x: l.x, y: l.y, z: l.z, aboard: __game.me.aboard }; })()');
  check('the passenger in the back came along', now.aboard && gap(spot, now) < 0.5, now);
  check('and stands in the van on the driver’s screen', await g(a, '(() => { const g = __game, l = g.sim.toLocal(g.otherAt); return Math.abs(l.x) < 1 && l.y > 0.5 && l.y < 1 && l.z > -0.2 && l.z < 2.8; })()'));
  check('the box is still in the van', (await boxIn(a, id)) && (await boxIn(b, id)));

  // --- mirrors and the reversing camera ---
  check('the mirrors are on for the driver, not for someone in the back', (await g(a, '__game.mirrors.on')) && !(await g(b, '__game.mirrors.on')));
  check('the reversing screen is dark', !(await g(a, '__game.mirrors.reversing')));
  await a.keyboard.down('KeyS'); check('reversing turns it on', await until(a, '__game.sim.speed < -0.5 && __game.mirrors.reversing')); await a.keyboard.up('KeyS');
  await hold(a, 'Space', 900); check('and it goes dark again after', await until(a, '!__game.mirrors.reversing')); await wait(900);

  // --- changing drivers ---
  await a.keyboard.press('KeyE'); check('getting out puts you beside the van', (await until(a, '__game.seat === -1')) && gap(await at(a), await vanAt(a)) < 4.2, await at(a));
  await b.evaluate(() => { const q = (window as any).__game, d = q.sim.toWorld({ x: 1.6, y: 0, z: -0.6 }); q.body.place(d.x, 0.2, d.z); q.me.prev.copy(q.body.pos); q.me.aboard = false; const at = q.sim.toWorld({ x: 0, y: 1, z: -0.6 }); q.me.yaw = Math.atan2(-(at.x - d.x), -(at.z - d.z)); q.me.pitch = -0.1; });
  await until(b, `__game.use === 'Get in as co-driver'`); await wait(200); await b.keyboard.press('KeyE'); check('the co-driver seat works', await until(b, '__game.seat === 1'));
  await b.keyboard.press('KeyM'); check('the co-driver can open the map', await until(b, '__game.me.map')); await b.keyboard.press('KeyM');
  await b.keyboard.press('KeyE'); await until(b, '__game.seat === -1'); await wait(200);
  await b.evaluate(() => { const q = (window as any).__game, d = q.sim.toWorld({ x: -1.6, y: 0, z: -0.6 }); q.body.place(d.x, 0.2, d.z); q.me.prev.copy(q.body.pos); const at = q.sim.toWorld({ x: 0, y: 1, z: -0.6 }); q.me.yaw = Math.atan2(-(at.x - d.x), -(at.z - d.z)); q.me.pitch = -0.1; });
  await until(b, `__game.use === 'Drive the van'`); await wait(200); await b.keyboard.press('KeyE');
  check('the friend can drive too, and takes over the physics', (await until(b, '__game.seat === 0 && __game.sim.host')) && (await until(a, '!__game.sim.host')));
  const from = await vanAt(b); await hold(b, 'KeyW', 1500); await hold(b, 'Space', 1500); await wait(900);
  const off2 = await settled(); check('and it moves for both', gap(from, await vanAt(b)) > 3 && off2 < 0.05, `${gap(from, await vanAt(b)).toFixed(1)} m, ${(off2 * 100).toFixed(1)} cm apart`);
  await g(b, '__game.net.drop()');
  check('if the driver drops out, the other computer takes over', (await until(a, '__game.sim.host && __game.world.seats[0] === -1')));
  check('and the driver comes back on foot next to the van', (await until(b, `__game.net.status === 'online' && __game.seat === -1`)) && gap(await at(b), await vanAt(b)) < 4.2);

  // --- a delivery ---
  const job = await g(a, '__game.world.job'); await until(a, '!__game.world.paused');
  await a.evaluate((box: number) => { const q = (window as any).__game, t = q.town.targetSpot; q.sim.put([[box, t.x, t.y + 0.5, t.z, 0, -0.1, 0]]); }, id);
  check('a box at the door counts, for both', (await until(a, `__game.world.job.total === ${job.total + 1}`)) && (await until(b, `__game.world.job.total === ${job.total + 1}`)));
  check('and it comes home empty', await until(b, `Math.hypot(__game.sim.boxAt(${id}).x + 2.2, __game.sim.boxAt(${id}).z) < 4 && __game.line.packs[${id}].n === 0`));
  await g(a, `__game.net.send({ t: 'van', do: 'home' })`);
  check('the van can be sent home', (await until(a, 'Math.abs(__game.sim.now.pos.x + 8.35) < 0.3')) && (await until(b, 'Math.abs(__game.sim.now.pos.x + 8.35) < 0.3')));
  await a.screenshot({ path: `${OUT}/van.png`, timeout: 20000 }).catch(() => {});
  await a.close(); await b.close();

  // --- alone ---
  const s = await open('S', await browser.newContext());
  await free(s); await click(s, '#solo'); check('solo starts right away', await until(s, '__game.inGame && __game.world.solo'));
  check('without a room code in the address', !(await g(s, 'location.search')).includes('room'));
  await g(s, `__game.input.forced = false, __game.input.onLock(false)`); check('the menu really pauses it', await until(s, '__game.world.paused'));
  await g(s, `__game.input.forced = true, __game.input.onLock(true)`); check('and resuming carries on', await until(s, '!__game.world.paused'));
  const code = await g(s, '__game.net.code'), d = await open('D', await browser.newContext(), `${url}?room=${code}`);
  await free(d); await click(d, '#join'); check('strangers cannot walk into a solo night', await until(d, `document.querySelector('#error').textContent.length > 5`, 30000));
  await click(s, '#invite'); check('inviting opens it up', await until(s, '!__game.world.solo'));
  await click(d, '#join'); check('and then a friend can join', (await until(d, '__game.inGame')) && (await until(s, '__game.otherVisible')));
});
