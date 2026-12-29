import { WORLD } from './config';

export const FLAG = { crouch: 1, air: 2, maskOff: 4 } as const;
export const EMOTES = ['wave', 'point', 'dance'] as const;
export type Emote = (typeof EMOTES)[number];

/** One movement sample. `t` is the sender's own clock in ms. */
export interface PlayerState {
  t: number; x: number; y: number; z: number; yaw: number; pitch: number;
  vx: number; vz: number; flags: number;
}
export interface PeerInfo { slot: number; name: string; connected: boolean }
/** Shared facts only the server may change. */
export interface WorldState { fans: boolean; air: number; paused: boolean; minutes: number }

export type PackedState = [number, number, number, number, number, number, number, number, number];

export type ClientMsg =
  | { t: 'create'; name: string }
  | { t: 'join'; code: string; name: string; token?: string; takeover?: boolean }
  | { t: 's'; s: PackedState }
  | { t: 'emote'; e: Emote }
  | { t: 'mark'; p: [number, number, number] }
  | { t: 'fans'; on: boolean }
  | { t: 'echo'; c: number }
  | { t: 'leave' };

export type JoinError = 'not_found' | 'full' | 'busy' | 'bad_request';
export type ServerMsg =
  | { t: 'joined'; code: string; slot: number; token: string; peers: PeerInfo[]; world: WorldState; last: PackedState | null }
  | { t: 'error'; error: JoinError }
  | { t: 'peers'; peers: PeerInfo[] }
  | { t: 's'; slot: number; s: PackedState }
  | { t: 'emote'; slot: number; e: Emote }
  | { t: 'mark'; slot: number; p: [number, number, number] }
  | { t: 'world'; world: WorldState; by?: number }
  | { t: 'echo'; c: number }
  | { t: 'replaced' };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const pack = (s: PlayerState): PackedState =>
  [Math.round(s.t), r3(s.x), r3(s.y), r3(s.z), r3(s.yaw), r3(s.pitch), r3(s.vx), r3(s.vz), s.flags];
export const unpack = (p: PackedState): PlayerState =>
  ({ t: p[0], x: p[1], y: p[2], z: p[3], yaw: p[4], pitch: p[5], vx: p[6], vz: p[7], flags: p[8] });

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
    case 'create': return { t: 'create', name: cleanName(m.name) };
    case 'join': return {
      t: 'join', code: cleanCode(m.code), name: cleanName(m.name),
      token: typeof m.token === 'string' && m.token.length <= 64 ? m.token : undefined, takeover: m.takeover === true,
    };
    case 's': {
      const s = m.s;
      if (!Array.isArray(s) || s.length !== 9 || !s.every(num)) return null;
      if (!inWorld(s[1], s[2], s[3]) || Math.abs(s[6]) > 20 || Math.abs(s[7]) > 20) return null;
      return { t: 's', s: s as PackedState };
    }
    case 'emote': return EMOTES.includes(m.e as Emote) ? { t: 'emote', e: m.e as Emote } : null;
    case 'mark': {
      const p = m.p;
      return Array.isArray(p) && p.length === 3 && p.every(num) && inWorld(p[0], p[1], p[2])
        ? { t: 'mark', p: p as [number, number, number] } : null;
    }
    case 'fans': return typeof m.on === 'boolean' ? { t: 'fans', on: m.on } : null;
    case 'echo': return num(m.c) ? { t: 'echo', c: m.c } : null;
    case 'leave': return { t: 'leave' };
    default: return null;
  }
}
