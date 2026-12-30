import { BOXES, WORLD } from './config';
import { ACTS, type Act, type Line, type Note } from './line';
import type { Night, NightEvent } from './night';

export const FLAG = { crouch: 1, air: 2, maskOff: 4,
  /** Standing in the back of the van: the position is in van space. */
  aboard: 8, carry: 16 } as const;
export const EMOTES = ['wave', 'point', 'dance'] as const;
export type Emote = (typeof EMOTES)[number];

/** One movement sample. `t` is the sender's own clock in ms. */
export interface PlayerState {
  t: number; x: number; y: number; z: number; yaw: number; pitch: number;
  vx: number; vz: number; flags: number;
}
export interface PeerInfo { slot: number; name: string; connected: boolean }
/** Shared facts only the server may change. */
export interface WorldState {
  fans: boolean; air: number; paused: boolean;
  solo: boolean;
  /** Roller door, van back doors, headlights: true is open or on. */
  door: boolean; back: boolean; lights: boolean;
  /** The player whose computer runs the van and box physics. */
  host: number;
  /** Who sits in the driver and passenger seats, or -1. */
  seats: [number, number];
  /** Who carries each box, or -1. */
  held: number[];
}

/** Physics from the host: time, van position (3), rotation (4), velocity (3), steering, gas, brake, then 7 numbers per box. */
export type SimFrame = number[];
export const SIM_VAN = 14, SIM_LENGTH = SIM_VAN + BOXES.home.length * 7;
export type VanOrder = 'back' | 'lights' | 'flip' | 'home';
export type Placement = [id: number, x: number, y: number, z: number, vx: number, vy: number, vz: number];

export type PackedState = [number, number, number, number, number, number, number, number, number];

export type ClientMsg =
  | { t: 'create'; name: string; solo?: boolean }
  | { t: 'open' }
  | { t: 'pause'; on: boolean }
  | { t: 'door'; on: boolean }
  | { t: 'seat'; seat: number }
  | { t: 'sim'; f: SimFrame }
  | { t: 'grab'; id: number }
  | { t: 'drop'; at: Placement }
  | { t: 'van'; do: VanOrder }
  | { t: 'horn'; on: boolean }
  | { t: 'join'; code: string; name: string; token?: string; takeover?: boolean }
  | { t: 's'; s: PackedState }
  | { t: 'emote'; e: Emote }
  | { t: 'mark'; p: [number, number, number] }
  | { t: 'fans'; on: boolean }
  /** Use something on the production line. The server looks it up in its own list of offers. */
  | { t: 'do'; act: Act; n: number }
  /** What our hands do at a post: position, button, and one number that depends on the post. */
  | { t: 'work'; x: number; y: number; on: boolean; v: number }
  /** The burner phone: pick up, then take the order or turn it down. */
  | { t: 'phone'; do: 'answer' | 'yes' | 'no' }
  /** At the door of an open order. */
  | { t: 'knock'; order: number }
  /** Ask for more with the needle at `v`, or take the money. */
  | { t: 'haggle'; do: 'push' | 'take'; v: number }
  /** After the results: another night. */
  | { t: 'again' }
  | { t: 'echo'; c: number }
  | { t: 'leave' };

/** 'ended': the friend whose browser ran the night has closed it. */
export type JoinError = 'not_found' | 'full' | 'busy' | 'bad_request' | 'ended';
export type ServerMsg =
  | { t: 'joined'; code: string; slot: number; token: string; peers: PeerInfo[]; world: WorldState; last: PackedState | null; sim: SimFrame; line: Line; night: Night }
  | { t: 'error'; error: JoinError }
  | { t: 'peers'; peers: PeerInfo[] }
  | { t: 's'; slot: number; s: PackedState }
  | { t: 'emote'; slot: number; e: Emote }
  | { t: 'mark'; slot: number; p: [number, number, number] }
  | { t: 'world'; world: WorldState; by?: number }
  | { t: 'echo'; c: number }
  | { t: 'sim'; f: SimFrame }
  /** For the host: put these boxes here, and the van back home or on its wheels. */
  | { t: 'put'; boxes: Placement[]; van?: 'flip' | 'home' }
  | { t: 'horn'; slot: number; on: boolean }
  | { t: 'night'; night: Night }
  /** `who`: the regular it is about, or -1. `v`: dollars, for a sale. */
  | { t: 'event'; k: NightEvent; who: number; v?: number }
  | { t: 'line'; line: Line }
  | { t: 'note'; k: Note; slot: number; v?: number }
  | { t: 'replaced' };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const pack = (s: PlayerState): PackedState =>
  [Math.round(s.t), r3(s.x), r3(s.y), r3(s.z), r3(s.yaw), r3(s.pitch), r3(s.vx), r3(s.vz), s.flags];
export const unpack = (p: PackedState): PlayerState =>
  ({ t: p[0], x: p[1], y: p[2], z: p[3], yaw: p[4], pitch: p[5], vx: p[6], vz: p[7], flags: p[8] });

const isBox = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < BOXES.home.length;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inWorld = (x: number, y: number, z: number) =>
  x >= WORLD.minX && x <= WORLD.maxX && y >= WORLD.minY && y <= WORLD.maxY && z >= WORLD.minZ && z <= WORLD.maxZ;

export const cleanName = (v: unknown) => {
  const s = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16) : '';
  return s || 'Employee';
};
export const cleanCode = (v: unknown) => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) : '');

/** Turns untrusted text into a valid message, or null. */
export function parseClientMsg(raw: string): ClientMsg | null {
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw); } catch { return null; }
  if (typeof m !== 'object' || m === null) return null;
  switch (m.t) {
    case 'create': return { t: 'create', name: cleanName(m.name), solo: m.solo === true };
    case 'open': return { t: 'open' };
    case 'pause': case 'door': case 'horn': return typeof m.on === 'boolean' ? { t: m.t, on: m.on } : null;
    case 'seat': return m.seat === -1 || m.seat === 0 || m.seat === 1 ? { t: 'seat', seat: m.seat } : null;
    case 'grab': return isBox(m.id) ? { t: 'grab', id: m.id } : null;
    case 'drop': {
      const a = m.at;
      return Array.isArray(a) && a.length === 7 && a.every(num) && isBox(a[0]) && inWorld(a[1], a[2], a[3]) && a.slice(4).every((v) => Math.abs(v) < 40)
        ? { t: 'drop', at: a as Placement } : null;
    }
    case 'van': return m.do === 'back' || m.do === 'lights' || m.do === 'flip' || m.do === 'home' ? { t: 'van', do: m.do } : null;
    case 'sim': {
      const f = m.f;
      return Array.isArray(f) && f.length === SIM_LENGTH && f.every((v) => num(v) && Math.abs(v) < 1e12) ? { t: 'sim', f: f as SimFrame } : null;
    }
    case 'join': return {
      t: 'join', code: cleanCode(m.code), name: cleanName(m.name),
      token: typeof m.token === 'string' && m.token.length <= 64 ? m.token : undefined, takeover: m.takeover === true,
    };
    case 's': {
      const s = m.s;
      if (!Array.isArray(s) || s.length !== 9 || !s.every(num)) return null;
      if (!inWorld(s[1], s[2], s[3]) || Math.abs(s[6]) > 45 || Math.abs(s[7]) > 45) return null;
      return { t: 's', s: s as PackedState };
    }
    case 'emote': return EMOTES.includes(m.e as Emote) ? { t: 'emote', e: m.e as Emote } : null;
    case 'mark': {
      const p = m.p;
      return Array.isArray(p) && p.length === 3 && p.every(num) && inWorld(p[0], p[1], p[2])
        ? { t: 'mark', p: p as [number, number, number] } : null;
    }
    case 'do': return ACTS.includes(m.act as Act) && num(m.n) ? { t: 'do', act: m.act as Act, n: m.n } : null;
    case 'work': return [m.x, m.y, m.v].every((v) => num(v) && Math.abs(v) < 100) && typeof m.on === 'boolean' ? { t: 'work', x: m.x as number, y: m.y as number, on: m.on, v: m.v as number } : null;
    case 'phone': return m.do === 'answer' || m.do === 'yes' || m.do === 'no' ? { t: 'phone', do: m.do } : null;
    case 'knock': return num(m.order) ? { t: 'knock', order: m.order } : null;
    case 'haggle': return (m.do === 'push' || m.do === 'take') && num(m.v) && m.v >= 0 && m.v <= 1 ? { t: 'haggle', do: m.do, v: m.v } : null;
    case 'again': return { t: 'again' };
    case 'fans': return typeof m.on === 'boolean' ? { t: 'fans', on: m.on } : null;
    case 'echo': return num(m.c) ? { t: 'echo', c: m.c } : null;
    case 'leave': return { t: 'leave' };
    default: return null;
  }
}
