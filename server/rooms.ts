import { randomBytes, randomInt } from 'node:crypto';
import { AIR, NET, SHIFT, SPAWNS, VENT_SWITCH } from '../shared/config';
import type { ClientMsg, JoinError, PackedState, PeerInfo, ServerMsg, WorldState } from '../shared/protocol';

/** What a room needs from a connection. Keeps the rules testable without a network. */
export interface Link { send(m: ServerMsg): void; close(): void }

interface Slot { token: string; name: string; link: Link | null; last: PackedState | null }

const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';     // no I, O or Q: they get misread
const MAX_PLAYERS = 2;

export class Room {
  slots: Slot[] = [];
  world: WorldState = { fans: true, air: 1, paused: false, minutes: SHIFT.startMinutes };
  emptySince = 0;

  constructor(readonly code: string) {}

  get peers(): PeerInfo[] { return this.slots.map((s, slot) => ({ slot, name: s.name, connected: !!s.link })); }
  get connected() { return this.slots.filter((s) => s.link).length; }

  send(m: ServerMsg, except = -1) { this.slots.forEach((s, i) => { if (i !== except) s.link?.send(m); }); }

  add(link: Link, name: string, token: string | undefined, takeover: boolean): number | JoinError {
    let i = token ? this.slots.findIndex((s) => s.token === token) : -1;
    if (i >= 0 && this.slots[i].link) {
      // Same tab coming back before the server noticed it left: replace the dead connection.
      // Otherwise it is a second tab in the same browser: treat it as a new person.
      if (takeover) {
        const old = this.slots[i].link!;
        this.slots[i].link = null;
        old.send({ t: 'replaced' });
        old.close();
      } else i = -1;
    }
    if (i < 0) {
      const fresh: Slot = { token: randomBytes(18).toString('base64url'), name, link: null, last: null };
      if (this.slots.length < MAX_PLAYERS) i = this.slots.push(fresh) - 1;
      else {
        // Someone dropped and may be back on another computer: anyone with the code can take that seat.
        i = this.slots.findIndex((s) => !s.link);
        if (i < 0) return 'full';
        this.slots[i] = { ...fresh, last: this.slots[i].last };
      }
    }
    const s = this.slots[i];
    s.link = link;
    s.name = name;
    this.updatePause();
    link.send({ t: 'joined', code: this.code, slot: i, token: s.token, peers: this.peers, world: this.world, last: s.last });
    // Show the newcomer where everyone already stands.
    this.slots.forEach((o, j) => { if (j !== i && o.link && o.last) link.send({ t: 's', slot: j, s: o.last }); });
    this.send({ t: 'peers', peers: this.peers }, i);
    this.send({ t: 'world', world: this.world }, i);
    return i;
  }

  drop(slot: number, link: Link) {
    const s = this.slots[slot];
    if (!s || s.link !== link) return;          // already replaced by a newer connection
    s.link = null;
    this.updatePause();
    if (!this.connected) this.emptySince = Date.now();
    this.send({ t: 'peers', peers: this.peers });
    this.send({ t: 'world', world: this.world });
  }

  /** The night pauses while someone who was playing is missing. */
  private updatePause() { this.world.paused = this.slots.length === MAX_PLAYERS && this.connected < MAX_PLAYERS; }

  handle(slot: number, m: ClientMsg) {
    const s = this.slots[slot];
    switch (m.t) {
      case 's': s.last = m.s; this.send({ t: 's', slot, s: m.s }, slot); break;
      case 'emote': this.send({ t: 'emote', slot, e: m.e }, slot); break;
      case 'mark': this.send({ t: 'mark', slot, p: m.p }, slot); break;
      case 'echo': s.link?.send({ t: 'echo', c: m.c }); break;
      case 'fans': {
        const p = s.last ?? [0, SPAWNS[slot].x, 0, SPAWNS[slot].z];
        const near = Math.hypot(p[1] - VENT_SWITCH.x, p[3] - VENT_SWITCH.z) <= VENT_SWITCH.reach + 0.6;
        if (near && m.on !== this.world.fans) {
          this.world.fans = m.on;
          this.send({ t: 'world', world: this.world, by: slot });
        } else s.link?.send({ t: 'world', world: this.world });
        break;
      }
    }
  }

  tick(dt: number) {
    if (this.world.paused || !this.connected) return;
    const w = this.world, before = Math.round(w.air * 50);
    w.air = Math.min(1, Math.max(0, w.air + (w.fans ? dt / AIR.clearSeconds : -dt / AIR.foulSeconds)));
    if (Math.round(w.air * 50) !== before) this.send({ t: 'world', world: w });
  }
}

export class Rooms {
  readonly map = new Map<string, Room>();

  create(): Room | null {
    if (this.map.size >= NET.maxRooms) this.sweep(true);
    if (this.map.size >= NET.maxRooms) return null;
    let code: string;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (this.map.has(code));
    const r = new Room(code);
    r.emptySince = Date.now();
    this.map.set(code, r);
    return r;
  }

  tick(dt: number) { for (const r of this.map.values()) r.tick(dt); }

  sweep(anyEmpty = false) {
    const now = Date.now();
    for (const [code, r] of this.map) if (!r.connected && (anyEmpty || now - r.emptySince > NET.emptyRoomTtlMs)) this.map.delete(code);
  }
}
