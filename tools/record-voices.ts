/**
 * Records the customers with ElevenLabs. Only lines without a recording are made, so running it again costs nothing.
 *
 *   npx tsx tools/record-voices.ts                 what is missing, and what it would cost
 *   npx tsx tools/record-voices.ts --record        record what is missing
 *   npx tsx tools/record-voices.ts --record gary   only this person
 *   npx tsx tools/record-voices.ts --redo ID ...   record these again (IDs look like gary/1a2b3c4d)
 *
 * Reads the key from ELEVENLABS_API_KEY, unless something in between already adds it. Needs ffmpeg and curl.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PEOPLE, type Person } from '../shared/people';
import { spoken, type Kind, type Spoken } from '../shared/voices';

const OUT = 'public/assets/voices', MODEL = process.env.ELEVENLABS_MODEL ?? 'eleven_v3';
/** Stock voices, and how each person talks. Tags are stage directions; they are not read out. */
const CAST: Record<Person, { voice: string; tag: string }> = {
  gary: { voice: 'N2lVS1w4EtoT3dr4eOWO', tag: '[gruff, tired]' },
  dolores: { voice: process.env.DOLORES_VOICE ?? 'pFZP5JQG7iQjIQuC4Bku', tag: '[elderly, sweet]' },
  finch: { voice: 'JBFqnCBsd6RMkjVDRZzb', tag: '[aristocratic, dry]' },
  wes: { voice: 'bIHbv24MWmeRgasZH58o', tag: '[sleepy, slow]' },
  dan: { voice: 'pNInz6obpgDQGcFmaJgB', tag: '[stiff, monotone]' },
  brenda: { voice: 'XrExE9yKIg1WjnnlVkGX', tag: '[overly cheerful]' },
};
const MOOD: Partial<Record<Kind, string>> = { bad: '[disappointed]', late: '[annoyed]', short: '[suspicious]', great: '[impressed]', miss: '[irritated]', walk: '[angry]', deal: '[pleased]' };

const script = (l: Spoken) => (MODEL === 'eleven_v3' ? `${CAST[PEOPLE[l.who]].tag}${MOOD[l.kind] ?? ''} ${l.text}` : l.text);
const file = (id: string) => join(OUT, `${id}.mp3`);

function record(l: Spoken) {
  const dir = mkdtempSync(join(tmpdir(), 'voice-')), raw = join(dir, 'raw.mp3'), body = join(dir, 'body.json'), to = file(l.id), { voice } = CAST[PEOPLE[l.who]];
  try {
    writeFileSync(body, JSON.stringify({ text: script(l), model_id: MODEL, seed: 213, voice_settings: { stability: 0.5 } }));
    const key = process.env.ELEVENLABS_API_KEY, head = key ? ['-H', '@-'] : [];                   // through standard input, so it shows in no process list
    const code = execFileSync('curl', ['-sS', '--retry', '3', '--max-time', '90', '-o', raw, '-w', '%{http_code}', ...head, '-H', 'Content-Type: application/json', '--data-binary', `@${body}`,
      `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`], { input: key ? `xi-api-key: ${key}\n` : '' }).toString();
    if (code !== '200') throw new Error(`ElevenLabs said ${code}: ${readFileSync(raw, 'utf8').slice(0, 300)}`);
    mkdirSync(dirname(to), { recursive: true });
    // No silence at either end, everyone equally loud, one channel.
    const quiet = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03';
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-af', `${quiet},areverse,${quiet},areverse,loudnorm=I=-18:TP=-2:LRA=9`, '-ac', '1', '-ar', '44100', '-b:a', '64k', '-map_metadata', '-1', to]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The game only asks for recordings on this list. */
function index() {
  const all = PEOPLE.flatMap((_, who) => spoken(who)), have = all.filter((l) => existsSync(file(l.id))).map((l) => l.id).sort(), wanted = new Set(have);
  for (const p of PEOPLE) for (const f of existsSync(join(OUT, p)) ? readdirSync(join(OUT, p)) : []) if (!wanted.has(`${p}/${f.replace('.mp3', '')}`)) console.log(`No line uses ${p}/${f} any more`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(have, null, 1)}\n`);
  return { all, have };
}

const args = process.argv.slice(2), redo = args[0] === '--redo', who = args[1] as Person | undefined;
if (!redo && who && !PEOPLE.includes(who)) throw new Error(`Nobody is called ${who}`);
const lines = PEOPLE.flatMap((_, i) => spoken(i)), todo = redo ? lines.filter((l) => args.includes(l.id)) : lines.filter((l) => !existsSync(file(l.id)) && (!who || PEOPLE[l.who] === who));
console.log(`${todo.length} of ${lines.length} lines to record, ${todo.reduce((s, l) => s + script(l).length, 0)} characters`);
if (redo || args[0] === '--record') {
  for (const l of todo) { record(l); console.log(`${l.id}  ${l.text}`); }
}
console.log(`${index().have.length} recordings in ${OUT}`);
