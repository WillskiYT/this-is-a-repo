import { NIGHT } from './config';
import { grade } from './line';
import type { Memory } from './people';

/** The shift from the first call to 6:00. These rules run on the server; the browser uses the same types and numbers. */
export interface Order {
  id: number;
  /** Number of the regular, and of the address in town. */
  who: number; at: number;
  boxes: number;
  /** Lowest grade they want, from F (0) to A (4). */
  grade: number;
  /** Clock time, in minutes after midnight. */
  due: number;
}
/** The phone rings, or someone (`by`) is on it. */
export interface Call { who: number; boxes: number; grade: number; due: number; by: number; say: string }
/** A conversation at a door. */
export interface Deal {
  order: number; who: number; at: number;
  /** The player who knocked and does the talking. */
  by: number;
  offer: number;
  /** 1 calm, 0 gone. */
  patience: number;
  round: number;
  /** Where the needle has to be when you ask, from 0 to 1, and its speed. No zone: this is their last word. */
  zone: [number, number] | null; speed: number;
  say: string; mood: 'calm' | 'happy' | 'angry';
  boxes: number; grade: number;
}
export interface Sale { who: number; boxes: number; grade: number; paid: number; late: boolean }
export interface Night {
  /** Which night this is, from 1. A new one starts over with everything. */
  n: number;
  /** 'wait': nobody has answered the first call yet, so the clock stands still. */
  phase: 'wait' | 'on' | 'over';
  minutes: number; cash: number; target: number;
  /** For each regular: how they feel about you, and the last thing they remember. */
  moods: number[]; memories: Memory[];
  call: Call | null; orders: Order[]; deal: Deal | null; sales: Sale[];
  /** Calls nobody answered, and orders that never came. */
  missed: number; stood: number;
}
/** Things that just happened, for sounds and words on the screen. */
export type NightEvent = 'taken' | 'refused' | 'missed' | 'open' | 'empty' | 'hit' | 'great' | 'miss' | 'final' | 'sold' | 'walked' | 'stood' | 'late' | 'gone' | 'over';

export const LETTERS = ['F', 'D', 'C', 'B', 'A'] as const;
export const gradeNumber = (q: number) => LETTERS.indexOf(grade(q));
export const clock = (minutes: number) => { const m = Math.floor(minutes); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
/** Clock minutes per real second. */
export const PACE = (NIGHT.end - NIGHT.start) / NIGHT.seconds;
/** Where the needle is after `t` seconds: it sweeps from side to side. */
export const needle = (t: number, speed: number) => { const k = (t * speed) % 2; return k < 1 ? k : 2 - k; };
export const newNight = (n = 1): Night => ({
  n, phase: 'wait', minutes: NIGHT.start, cash: 0, target: NIGHT.target.solo, moods: [0, 0, 0, 0, 0, 0], memories: ['new', 'new', 'new', 'new', 'new', 'new'],
  call: null, orders: [], deal: null, sales: [], missed: 0, stood: 0,
});
