/** Which recording belongs to which line. Recordings are made by `tools/record-voices.ts`. */
import { PEOPLE, REGULARS } from './people';

/** A short name for a line, made from its words: reword a line and it needs a new recording. */
export const voiceId = (who: number, text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${PEOPLE[who]}/${h.toString(16).padStart(8, '0')}`;
};

export type Kind = 'call' | 'good' | 'bad' | 'late' | 'short' | 'hit' | 'great' | 'miss' | 'final' | 'deal' | 'walk';
export interface Spoken { who: number; kind: Kind; text: string; id: string }

/** Everything a regular ever says out loud. */
export function spoken(who: number): Spoken[] {
  const r = REGULARS[who], out: Spoken[] = [], add = (kind: Kind, ...lines: string[]) => lines.forEach((text) => out.push({ who, kind, text, id: voiceId(who, text) }));
  add('call', ...Object.values(r.call)); add('good', r.good); add('bad', r.bad); add('late', r.late); add('short', r.short);
  add('hit', ...r.hit); add('great', r.great); add('miss', ...r.miss); add('final', r.final); add('deal', r.deal); add('walk', r.walk);
  return out;
}
