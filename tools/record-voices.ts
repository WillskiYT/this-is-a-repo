/**
 * Turns ElevenLabs takes into the customers' recordings. One take is one person reading their lines with long pauses,
 * made in ElevenLabs with the voice and model below; this prints what they read, and cuts the take into one file per line.
 *
 *   npx tsx tools/record-voices.ts                                what is missing
 *   npx tsx tools/record-voices.ts --script gary [ID ...]         what Gary reads: everything, or only these lines
 *   npx tsx tools/record-voices.ts --cut gary take.mp3 [ID ...]   cut that take (IDs look like gary/1a2b3c4d)
 *   ... --at 3.1,7.4,...                                          cut at these seconds instead of in the longest pauses
 *
 * Needs ffmpeg.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PEOPLE, type Person } from '../shared/people';
import { spoken, voiceId } from '../shared/voices';

const OUT = 'public/assets/voices', PAUSE = '[long pause]', LOUDNESS = -18;
/** Made with the model eleven_v4. The words in brackets are stage directions; they are not read out. */
const TAKES: Record<Person, { voice: string; name: string; lines: string }> = {
  gary: { voice: 'mSOmKHC6GZcZbSTGlqHO', name: 'Mister Gruff', lines: `
[tired] It's Gary. I'm under a sink. I need the blue ones.
Gary again. The sink is winning. Same as before.
[grumpy] It's Gary. That last box tasted like pipe. Do better.
[annoyed] Gary. I'll say the time slowly so you hear it.
[suspicious] Gary. I can count, you know.
Gary. I brought a calculator this time.
[sarcastic] Oh, now you pick up.
[grumpy] I waited on that step till my knee went.
[impressed] Now that is a blue bear.
[disappointed] I've pulled better out of a drain.
[annoyed] I aged on this step.
[suspicious] Where's the rest of it?
[grudging] You drive a hard bargain for a person in a bin bag.
[sighs] Fine. Plumber's rates.
[quietly] My wife can't know about this.
[amazed] Take it. Take the wallet.
[flatly] No.
[annoyed] I fix toilets for less.
[warning] Watch it.
[defeated] That's all the sink money.
[pleased] Pleasure. I was never here. I live here.
[angry] I'll chew a washer instead.` },
  dolores: { voice: 'jVMsZEw3hfmEAe9OUUtS', name: 'Nan', lines: `
[elderly voice] [sweetly] Hello, dear. It's Dolores. It's for the grandchildren.
[mischievously] It's Dolores. The grandchildren are vibrating. More.
[disappointed] Dolores. The grandchildren gave that box back.
[stern] Dolores. I'm eighty-one. Don't be late twice.
Dolores. In my day a box meant a box.
[cold] It's Dolores. I remember what you did to my pension.
You let it ring, dear. I counted.
[hurt] I put my teeth in for you, and you never came.
[delighted] Ooh. Look at the wobble on that.
[appalled] I survived a war for this?
[sweetly] The grandchildren are in their forties now, dear.
[stern] I asked for more than that, dear.
[fondly] You remind me of my third husband.
[giggles] Oh, you're naughty.
[sighs] I'll skip bingo.
[impressed] That is how my second husband talked. Here.
[sweetly] Speak up, dear. [flatly] Actually, don't.
[cold] I've buried better salesmen.
[disapproving] Tut.
[sadly] That's the last of the biscuit tin.
[sweetly] Lovely. Don't tell the grandchildren they exist.
[cold] I have a shotgun and a bedtime, dear.` },
  finch: { voice: 'Qnp3tqhQHIbPOCt45v0T', name: 'Giles', lines: `
[haughty] Finch speaking. I have guests. They have expectations.
[pleased] Finch. The guests wept. In a good way. Again, please.
[disdainful] Finch. A guest described the last box as 'brave'.
[cold] Finch. The invitation said a time. Times are real.
Finch. I counted. Then the butler counted.
[intrigued] Finch. I am told I was overcharged. I found it thrilling.
[haughty] I do not leave messages. I leave impressions.
[wounded] I stood at my own door like a coat.
[delighted] Exquisite. Is that a hint of remorse?
[disgusted] I shall serve this to my enemies.
[cold] The soufflé has fallen. So have you.
[dry] An intimate portion, I see.
[amused] Vulgar. Go on.
[haughty] One does not discuss money. One does it quietly.
[bored] Add it to the bill.
[amazed] Magnificent nerve. Have it all.
[offended] I beg your pardon?
[quietly] Careful.
[cold] The door is right here.
[firmly] I shall not go higher. The cuff links stay.
[pleased] Charmed. Leave by the hedge.
[cold] Good night. Mind the peacock.` },
  wes: { voice: 'bIHbv24MWmeRgasZH58o', name: 'Will', lines: `
[sleepy] Yo, it's Wes. Movie night. I'm on part nine.
[amazed] Wes. That stuff made the movie 3D. It isn't.
[sleepy] It's Wes. The last box was mid. I ate all of it.
[disappointed] Wes. You missed the whole second act.
Wes. It said family size. I am the family.
[sleepy] Wes. I paid you in coins and I'd do it again.
[hurt] Bro, I called you. From a landline.
[disappointed] I paused the movie for you. It logged me out.
[amazed] Whoa. They're looking right at me.
[unimpressed] It's giving expired. I'll take it.
[tired] I watched the credits. Twice.
[disappointed] That's a snack, not a night.
[laughs softly] Okay, okay. Rent is a social construct.
[sleepy] Let me check the couch.
[impressed] You're good at this, it's upsetting.
[amazed] Take my streaming password too.
[lazily] Nah.
[disappointed] Bro.
[defensive] I'm an adult. I have a lamp.
[sad] That's literally my bus fare.
[happy] Sick. Wanna see part ten? [sad] No? [happy] Cool.
[sulking] I'm just gonna lick the box from last time.` },
  dan: { voice: 'D9Thk1W7FRMgiOhy3zVI', name: 'Aaron', lines: `
[monotone] Hello. This is Dan. I am a normal man with a normal phone.
It is Dan. The candy was candy. I would like further candy.
Dan here. The candy was below the legal... [nervous] the usual standard.
[monotone] This is Dan. I wrote down when you arrived. For fun.
Dan. The quantity did not match my notes. [nervous] My diary.
[monotone] Dan. I have kept the receipt. We did not have a receipt.
You did not answer. Noted. [nervous] I mean, no worries.
[monotone] I waited. In a parked car. As people do.
Yes. This is certainly some candy. Is this the usual blue?
[stern] This is a crime. [awkwardly] Ha. Ha. Figure of speech.
[monotone] You are late. I have it as twelve minutes. Roughly.
I count fewer. I count everything.
That is acceptable. Say it closer to my tie.
I am allowed to spend this.
Sure. It is not my money. [nervous] It is my money.
[monotone] Approved. By me. Dan.
[stern] Please speak normally.
[monotone] Hm. Hold on. No.
My tie did not like that.
That is the whole budget. [nervous] My budget. At home.
[monotone] Thank you, criminal. [nervous] Friend. Thank you, friend.
[stern] This conversation is over. All of it. Tape and all.` },
  brenda: { voice: 'FGY2WhTYpPnrIDTdsKH5', name: 'Laura', lines: `
[excited] Hi! Brenda. Life coach. I'm up at two because winners are.
Brenda! Obsessed with your growth. Bring more growth.
[patronizing] It's Brenda. Let's unpack why that box was bad.
[cheerful] Brenda. Late is just early for people who gave up.
[patronizing] Brenda. You under-delivered. How does that feel in your body?
[strained cheerful] Brenda. You negotiated well. I've been furious for an hour.
[disappointed] I sent you an opportunity, and you let it ring.
I manifested you at my door. You didn't show.
[excited] Now that is abundance.
[disgusted] This is what giving up looks like.
[cheerful] I've had a whole breakthrough since you said that time.
[patronizing] Half the boxes. Half the mindset.
[excited] Ooh, boundaries. Love that for you.
[through gritted teeth] Own it. I hate it.
[impressed] I'd charge people for this lesson.
[amazed] Chills. Take it. Write a book.
[patronizing] That's a fear number.
Let's try that with confidence.
[cheerful] No is a full sentence.
[tense] That's my ceiling, and I don't believe in ceilings.
[happy] So proud of us. Mostly me.
[sweetly] I'm releasing you. [cold] With hate.` },
};

const file = (id: string) => join(OUT, `${id}.mp3`);
/** Every line with its stage directions, checked against what the game says. */
const script = (p: Person) => TAKES[p].lines.trim().split('\n').map((read) => ({ read, id: voiceId(PEOPLE.indexOf(p), read.replace(/\[[^\]]+\] ?/g, '')) }));
for (const [i, p] of PEOPLE.entries()) {
  const reads = new Set(script(p).map((l) => l.id)), says = spoken(i), extra = script(p).filter((l) => !says.some((s) => s.id === l.id)), gone = says.filter((s) => !reads.has(s.id));
  if (extra.length || gone.length) throw new Error(`The script for ${p} differs from the game. Only in the script: ${extra.map((l) => l.read).join(' / ') || 'nothing'}. Only in the game: ${gone.map((l) => l.text).join(' / ') || 'nothing'}`);
}

const ffmpeg = (...args: string[]) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', ...args], { encoding: 'utf8' }); if (r.status) throw new Error(r.stderr.slice(-400)); return r.stderr; };

/** The middle of the longest pauses. Refuses if they are not clearly longer than the pauses inside lines. */
function pauses(take: string, count: number) {
  const log = ffmpeg('-i', take, '-af', 'silencedetect=n=-42dB:d=0.12', '-f', 'null', '-'), starts = [...log.matchAll(/silence_start: ([-\d.]+)/g)].map((m) => +m[1]), ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  const total = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', take]), gaps = starts.map((a, i) => [a, ends[i] ?? total]).filter(([a, b]) => a > 0.2 && b < total - 0.2).sort((x, y) => y[1] - y[0] - (x[1] - x[0]));
  const long = (g?: number[]) => (g ? g[1] - g[0] : 0), last = long(gaps[count - 1]), next = long(gaps[count]);
  if (count && last < next * 1.15) throw new Error(`Cannot tell the pauses between lines (shortest ${last.toFixed(2)} s) from those inside them (longest ${next.toFixed(2)} s). Give the times with --at.`);
  return gaps.slice(0, count).map(([a, b]) => (a + b) / 2).sort((a, b) => a - b);
}

function cut(p: Person, take: string, ids: string[], at?: number[]) {
  const lines = script(p).filter((l) => !ids.length || ids.includes(l.id)), cuts = at ?? pauses(take, lines.length - 1);
  if (cuts.length !== lines.length - 1) throw new Error(`${lines.length} lines need ${lines.length - 1} cuts, not ${cuts.length}`);
  mkdirSync(join(OUT, p), { recursive: true });
  // No silence at either end, everyone equally loud, one channel.
  const quiet = 'silenceremove=start_periods=1:start_threshold=-60dB:start_silence=0.03';
  lines.forEach((l, i) => {
    const to = i < cuts.length ? `:end=${cuts[i]}` : '', clip = `atrim=start=${cuts[i - 1] ?? 0}${to},asetpts=PTS-STARTPTS,${quiet},areverse,${quiet},areverse`;
    const loud = [...ffmpeg('-i', take, '-af', `${clip},apad=pad_dur=1,ebur128`, '-f', 'null', '-').matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1), gain = LOUDNESS - Number(loud![1]);
    ffmpeg('-v', 'error', '-y', '-i', take, '-af', `${clip},volume=${gain}dB,alimiter=limit=0.8:attack=2:release=60:level=disabled:latency=1`, '-ac', '1', '-ar', '44100', '-b:a', '64k', '-map_metadata', '-1', file(l.id));
    console.log(`${l.id}  ${l.read}`);
  });
}

/** The game only asks for recordings on this list. */
function index() {
  const all = PEOPLE.flatMap((_, who) => spoken(who)), have = all.filter((l) => existsSync(file(l.id))).map((l) => l.id).sort(), wanted = new Set(have);
  for (const p of PEOPLE) for (const f of existsSync(join(OUT, p)) ? readdirSync(join(OUT, p)) : []) if (!wanted.has(`${p}/${f.replace('.mp3', '')}`)) console.log(`No line uses ${p}/${f} any more`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(have, null, 1)}\n`);
  for (const l of all) if (!wanted.has(l.id)) console.log(`Missing ${l.id}  ${l.text}`);
  console.log(`${have.length} of ${all.length} recordings in ${OUT}`);
}

const args = process.argv.slice(2), at = args.indexOf('--at'), times = at < 0 ? undefined : args.splice(at, 2)[1].split(',').map(Number), who = args[1] as Person;
if (args[0] && !PEOPLE.includes(who)) throw new Error(`Say who: ${PEOPLE.join(', ')}`);
if (args[0] === '--script') {
  const ids = args.slice(2), { voice, name } = TAKES[who];
  console.error(`Voice: ${name} (${voice}), model: eleven_v4`);
  console.log(script(who).filter((l) => !ids.length || ids.includes(l.id)).map((l) => l.read).join(` ${PAUSE}\n\n`));
} else {
  if (args[0] === '--cut') cut(who, args[2], args.slice(3), times);
  else if (args[0]) throw new Error(`No option called ${args[0]}`);
  index();
}
