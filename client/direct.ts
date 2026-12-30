/**
 * Playing without a game server. The tab that starts a night also runs its rules (the same code as `server/`),
 * and the friend's browser talks straight to that tab. PeerJS's free public service only introduces the two.
 */
import { Peer, type DataConnection } from 'peerjs';
import { Rooms, type Room } from '../server/rooms';
import { Session } from '../server/session';
import { NET } from '../shared/config';
import type { ClientMsg, JoinError, ServerMsg } from '../shared/protocol';
import type { Pipe } from './net';

const name = (code: string) => `blue-bear-candy-co-${code}`;
/** Automated tests bring their own introduction service. */
const options = () => (window as { __peer?: object }).__peer ?? {};
const PATIENCE = 15000;

/** The night that runs in this tab, if any. */
let home: Home | null = null;

class Home {
  readonly rooms = new Rooms(); readonly room: Room;
  private peer: Peer | null = null; private clock: Worker; private beat = 0; private guests = new Map<DataConnection, { session: Session; heard: number }>();
  private closed = false;

  constructor(readonly code: string, solo: boolean) {
    this.room = this.rooms.open(code, solo);
    // A worker keeps time: browsers slow a page's own timers down when its tab is in the background.
    const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 100)'], { type: 'text/javascript' }));
    this.clock = new Worker(url);
    let last = performance.now();
    this.clock.onmessage = () => {
      const now = performance.now(), dt = (now - last) / 1000; last = now;
      this.rooms.tick(Math.min(1, dt));
      if (++this.beat % 10) return;
      if (dt > 3) for (const g of this.guests.values()) g.heard = now;                    // this tab was frozen: do not blame them
      for (const [c, g] of this.guests) if (now - g.heard > NET.directTimeoutMs) c.close();
      if (!this.room.world.solo && !this.peer) this.share().catch(() => { /* the next beat tries again */ });
    };
    addEventListener('beforeunload', this.warn); addEventListener('pagehide', this.end);
  }
  private warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };

  /** Lets friends find this tab by its code. */
  share() {
    const peer = this.peer = new Peer(name(this.code), options());
    return new Promise<void>((done, fail) => {
      const stop = (why: string) => { if (this.peer === peer) this.peer = null; peer.destroy(); fail(new Error(why)); }, late = setTimeout(() => stop('late'), PATIENCE);
      let open = false;
      peer.on('open', () => { open = true; clearTimeout(late); done(); });
      peer.on('error', (e) => { if (!open) { clearTimeout(late); stop(e.type); } });
      // Losing the introduction service does not touch a running game, but nobody new can come in.
      peer.on('disconnected', () => { if (open && !this.closed) setTimeout(() => { if (!this.closed && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
      peer.on('close', () => { if (this.peer === peer) this.peer = null; });
      peer.on('connection', (c) => this.welcome(c));
    });
  }
  private welcome(c: DataConnection) {
    if (this.guests.size >= 8) { c.close(); return; }
    const session = new Session(this.rooms, {
      send: (m) => { if (c.open) c.send(JSON.stringify(m)); },
      close: () => { setTimeout(() => c.close(), 200); },                                 // after what was just said has gone out
    }), g = { session, heard: performance.now() };
    this.guests.set(c, g);
    const gone = () => { if (this.guests.delete(c)) session.gone(); };
    c.on('data', (d) => { g.heard = performance.now(); const m = typeof d === 'string' ? session.read(d) : null; if (m && m.t !== 'create') session.handle(m); });
    c.on('close', gone); c.on('error', gone);
  }

  /** The host's own line into the room. */
  pipe(): Pipe {
    const text: string[] = [];
    const p: Pipe = { readyState: 0, bufferedAmount: 0, onopen: null, onmessage: null, onclose: null, send: (t) => { queueMicrotask(() => { const m = session.read(t); if (m && p.readyState === 1) session.handle(m); }); }, close: () => { if (p.readyState > 1) return; p.readyState = 3; session.gone(); queueMicrotask(() => p.onclose?.()); } };
    const session = new Session(this.rooms, {
      send: (m) => { text.push(JSON.stringify(m)); if (text.length === 1) queueMicrotask(() => { for (const t of text.splice(0)) if (p.readyState === 1) p.onmessage?.({ data: t }); }); },
      close: () => p.close(),
    });
    queueMicrotask(() => { if (p.readyState) return; p.readyState = 1; p.onopen?.(); });
    return p;
  }

  end = () => {
    if (this.closed) return;
    this.closed = true;
    const bye: ServerMsg = { t: 'error', error: 'ended' };
    for (const c of this.guests.keys()) if (c.open) c.send(JSON.stringify(bye));
    this.clock.terminate(); removeEventListener('beforeunload', this.warn); removeEventListener('pagehide', this.end);
    const peer = this.peer; setTimeout(() => peer?.destroy(), 300);
    if (home === this) home = null;
  };
}

/** Starts a night in this tab and returns its code. A shared one is only started once friends can reach it. */
export async function startNight(solo: boolean): Promise<string> {
  home?.end();
  for (let i = 0; ; i++) {
    const h = home = new Home(Rooms.code(), solo);
    if (solo) return h.code;
    try { await h.share(); return h.code; } catch (e) { h.end(); if ((e as Error).message !== 'unavailable-id' || i > 4) throw e; }
  }
}
export const endNight = () => home?.end();

/** A line to the room with this code: in this tab, or in the friend's. */
export function connect(code: string): Pipe {
  if (home?.code === code) return home.pipe();
  const p: Pipe = { readyState: 0, bufferedAmount: 0, onopen: null, onmessage: null, onclose: null, send: () => {}, close: () => over() };
  const peer = new Peer(options());
  const over = (error?: JoinError) => {
    if (p.readyState === 3) return;
    clearTimeout(late); removeEventListener('pagehide', bye); p.readyState = 3;
    if (error) p.onmessage?.({ data: JSON.stringify({ t: 'error', error } satisfies ServerMsg) });
    p.onclose?.(); setTimeout(() => peer.destroy(), 200);                                 // lets a last message out
  };
  /** Closing the tab says so, or the host would wait for us as if we were only stuck. */
  const bye = () => { if (p.readyState === 1) p.send(JSON.stringify({ t: 'leave' } satisfies ClientMsg)); over(); };
  addEventListener('pagehide', bye);
  const late = setTimeout(() => over(), PATIENCE);
  peer.on('error', (e) => { if (e.type === 'peer-unavailable') over('not_found'); else if (p.readyState === 0) over(); });
  peer.on('open', () => {
    if (p.readyState) return;
    const c = peer.connect(name(code), { reliable: true, serialization: 'raw' });
    c.on('open', () => {
      if (p.readyState) return;
      clearTimeout(late); p.readyState = 1;
      p.send = (t) => { if (c.open) c.send(t); };
      Object.defineProperty(p, 'bufferedAmount', { get: () => c.dataChannel?.bufferedAmount ?? 0 });
      p.onopen?.();
    });
    c.on('data', (d) => { if (p.readyState === 1 && typeof d === 'string') p.onmessage?.({ data: d }); });
    c.on('close', () => over()); c.on('error', () => over());
  });
  return p;
}
