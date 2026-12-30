/** Voices with two players: over the phone, next to a friend on the phone, and at the door. Plays stand-in clips, so it does not need the recordings. */
import { PHONE } from '../shared/config';
import { PEOPLE, REGULARS } from '../shared/people';
import { spoken } from '../shared/voices';
import { click, free, play, until, wait } from './browser';
import { ask, blind, face, knock, toDoor, toMat } from './hands';

/** `seconds` of a buzzing tone that swells four times a second, like syllables. */
const clip = (seconds: number) => {
  const rate = 16000, n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * (((i * 150) / rate) % 1 - 0.5) * (1 - Math.cos((i / rate) * Math.PI * 8))), 44 + i * 2);
  return b;
};
const LONG = 3;

void play('Voices', async ({ browser, open, check }) => {
  const asked: string[] = [], all = PEOPLE.flatMap((_, i) => spoken(i));
  const context = async () => {
    const c = await browser.newContext();
    await c.route('**/assets/voices/**', (r: any) => { const u: string = r.request().url(); asked.push(u); return u.endsWith('.json') ? r.fulfill({ json: all.map((l) => l.id) }) : r.fulfill({ body: clip(LONG), contentType: 'audio/wav' }); });
    return c;
  };
  const [a, b] = await Promise.all([open('A', await context()), open('B', await context())]);
  /** Keeps a list of what was said on this computer, and the loudest moment and widest mouth since. */
  const spy = (p: any) => p.evaluate(() => {
    const w = window as any, s = w.__game.sound, say = s.say.bind(s); w.__said = []; w.__top = { door: 0, phone: 0, quiet: 1 };
    s.say = (line: string, who: number, text: string, at: unknown, level: number) => { const t = say(line, who, text, at, level); w.__said.push({ line, who, text, at: at && { ...(at as object) }, t: +t.toFixed(2) }); return t; };
    setInterval(() => { for (const l of ['door', 'phone']) { const v = s.loud(l); if (v !== null) { w.__top[l] = Math.max(w.__top[l], v); if (l === 'door') w.__top.quiet = Math.min(w.__top.quiet, v); } } }, 15);
  });
  const said = (p: any) => p.evaluate('__said.at(-1)');
  await free(a); await click(a, '#create'); await until(a, '__game.inGame'); await free(b);
  await b.evaluate((c: string) => { (document.querySelector('#code') as HTMLInputElement).value = c; }, await a.evaluate('__game.net.code')); await click(b, '#join');
  await until(b, '__game.inGame'); await until(a, '__game.otherVisible');
  for (const p of [a, b]) { await p.evaluate(`__game.screen('playing')`); await blind(p); await spy(p); }

  // --- the phone ---
  await until(a, '!!__game.night.call && !!__game.night.call.say'); const call = await a.evaluate('__game.night.call');
  const theirs = spoken(call.who).length; await wait(2500);
  check('their lines are fetched while it rings, and nobody else\'s', asked.filter((u) => u.endsWith('.mp3')).length === theirs * 2 && asked.every((u) => u.endsWith('.json') || u.includes(PEOPLE[call.who])), { files: asked.length, theirs });
  await face(a, { x: -9.65, z: 6.9 }, PHONE); await until(a, `__game.use === 'Answer the phone'`); await wait(200); await a.keyboard.press('KeyE');
  check('answering plays the recording in your ear', (await until(a, `__said.length === 1`)) && (await said(a)).text === call.say && (await said(a)).at === null && (await said(a)).t === LONG, await said(a));
  check('you can hear it', await until(a, '__top.phone > 0.1'), await a.evaluate('__top'));
  check('a friend in the room hears it from your phone', (await until(b, `__said.length === 1`)) && (await b.evaluate(`Math.hypot(__said[0].at.x - __game.otherAt.x, __said[0].at.z - __game.otherAt.z) < 0.3`)), await said(b));
  await wait(450); await a.keyboard.press('KeyE');
  check('hanging up cuts them short, for both', (await until(a, `__game.sound.loud('phone') === null`, 900)) && (await until(b, `__game.sound.loud('phone') === null`, 900)));

  // --- the door ---
  await until(a, '__game.night.orders.length === 1'); const o = await a.evaluate('__game.night.orders[0]'), box: number = await a.evaluate('__game.line.packs.findIndex(p => p.n >= 4)');
  await toMat(a, o.at, [box]); await toDoor(a, o.at); await toDoor(b, o.at); await until(a, `__game.onMat(${o.at}).length === 1`); await knock(a, 0);
  const good = REGULARS[o.who].good;
  check('they say their line at the door, on both computers', (await until(a, `__said.at(-1).line === 'door'`)) && (await until(b, `__said.at(-1).line === 'door'`)) && (await said(a)).text === good && (await said(b)).text === good && (await said(b)).t === LONG, await said(b));
  await wait(900); const top = await b.evaluate('__top');
  check('the mouth has a voice to follow, loud and soft', top.door > 0.1 && top.quiet < top.door * 0.4, top);
  await ask(a); check('a new line replaces the old one', (await until(b, `__said.at(-1).text !== ${JSON.stringify(good)}`)) && (await b.evaluate(`!!__game.night.deal`)), await said(b));
  await a.keyboard.press('KeyE');
  check('they finish their goodbye before the door shuts', (await until(b, `__said.at(-1).text === ${JSON.stringify(REGULARS[o.who].deal)}`)) && (await wait((LONG - 0.8) * 1000), await b.evaluate('__game.customers.state.open === 1')));
  check('and then it shuts', await until(b, '!__game.customers.visible', 6000));
});
