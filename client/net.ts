import { NET } from '../shared/config';
import type { ClientMsg, JoinError, PlayerState, ServerMsg, SimFrame } from '../shared/protocol';
import { pack } from '../shared/protocol';

type Handler = (m: ServerMsg) => void;
export type NetStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';

/** True for the copy that plays straight from a web page, without a game server. */
export const DIRECT = import.meta.env.MODE === 'pages';
/** What we need from a connection. A WebSocket fits, and so does a direct line to a friend. */
export interface Pipe {
  readyState: number; bufferedAmount: number;
  onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onclose: (() => void) | null;
  send(text: string): void; close(): void;
}

const read = (s: Storage, k: string) => { try { return s.getItem(k) ?? undefined; } catch { return undefined; } };
const write = (s: Storage, k: string, v: string) => { try { s.setItem(k, v); } catch { /* private window */ } };

/** Connection to the server. After a drop it retries by itself and takes the same seat again. */
export class Net {
  status: NetStatus = 'offline';
  code = '';
  slot = -1;
  rtt = 0;
  onMessage: Handler = () => {};
  onStatus: (s: NetStatus) => void = () => {};
  onFail: (e: JoinError | 'unreachable' | 'replaced') => void = () => {};

  private ws: Pipe | null = null;
  private name = '';
  private solo = false;
  private token = '';
  private tries = 0;
  private retry = 0;
  private heard = 0;
  /** When a friend's night could first not be found again. */
  private lost = 0;
  private attempt = 0;

  constructor() {
    let ticked = performance.now();
    setInterval(() => {
      const now = performance.now();
      // If this page itself was frozen, the replies are still waiting to be read: do not blame the line.
      if (now - ticked > 3000) this.heard = now;
      ticked = now;
      if (this.status !== 'online') return;
      this.send({ t: 'echo', c: performance.now() });
      if (performance.now() - this.heard > (DIRECT ? NET.directTimeoutMs : NET.timeoutMs)) this.ws?.close();     // the line is dead but nobody told us
    }, 1500);
    addEventListener('online', () => { if (this.status === 'reconnecting') { clearTimeout(this.retry); void this.open(); } });
  }

  start(name: string, code: string, solo = false) {
    this.name = name;
    this.solo = solo;
    this.code = code;
    this.token = '';
    this.tries = 0;
    this.lost = 0;
    this.set('connecting');
    void this.open();
  }

  leave() {
    clearTimeout(this.retry);
    this.send({ t: 'leave' });
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.slot = -1;
    this.code = '';
    this.attempt++;
    if (DIRECT) void import('./direct').then((d) => d.endNight());
    this.set('offline');
  }

  send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  sendState(s: PlayerState) {
    // Skip a beat rather than queue old positions behind a slow connection.
    if (this.ws && this.ws.bufferedAmount < 4096) this.send({ t: 's', s: pack(s) });
  }
  sendSim(f: SimFrame) { if (this.ws && this.ws.bufferedAmount < 4096) this.send({ t: 'sim', f }); }
  /** Testing aid: cut the connection as if the network died. */
  drop() { this.ws?.close(); }

  private set(s: NetStatus) { if (s !== this.status) { this.status = s; this.onStatus(s); } }

  private async open() {
    const id = ++this.attempt;
    let ws: Pipe;
    if (DIRECT) {
      try {
        const direct = await import('./direct'), code = this.code || await direct.startNight(this.solo);
        if (id !== this.attempt) { if (!this.code) direct.endNight(); return; }
        this.code = code;
        ws = direct.connect(code);
      } catch { if (id === this.attempt) this.fail('unreachable'); return; }
    } else ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`) as unknown as Pipe;
    this.ws = ws;
    ws.onopen = () => {
      if (!this.code) { this.send({ t: 'create', name: this.name, solo: this.solo }); return; }
      const key = `bbcc.seat.${this.code}`;
      const mine = this.token || read(sessionStorage, key);
      this.send({ t: 'join', code: this.code, name: this.name, token: mine ?? read(localStorage, key), takeover: !!mine });
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.heard = performance.now();
      const m = JSON.parse(e.data) as ServerMsg;
      if (m.t === 'joined') {
        this.code = m.code; this.slot = m.slot; this.token = m.token; this.tries = this.lost = 0;
        write(sessionStorage, `bbcc.seat.${m.code}`, m.token);
        write(localStorage, `bbcc.seat.${m.code}`, m.token);
        this.onMessage(m);
        this.set('online');
        return;
      }
      if (m.t === 'echo') { const r = performance.now() - m.c; this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r; return; }
      if (m.t === 'error') {
        // Mid-game, a friend's tab may only be out of reach for a moment.
        if (DIRECT && m.error === 'not_found' && this.slot >= 0) { this.lost ||= performance.now(); if (performance.now() - this.lost < 45000) return; this.fail('ended'); return; }
        this.fail(m.error); return;
      }
      if (m.t === 'replaced') { this.fail('replaced'); return; }
      this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.slot < 0) { this.fail('unreachable'); return; }
      this.set('reconnecting');
      this.retry = window.setTimeout(() => void this.open(), Math.min(5000, 400 * 1.7 ** this.tries++));
    };
  }

  private fail(e: Parameters<Net['onFail']>[0]) {
    this.attempt++;
    if (DIRECT) void import('./direct').then((d) => d.endNight());
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.slot = -1;
    this.code = '';
    this.set('offline');
    this.onFail(e);
  }
}
