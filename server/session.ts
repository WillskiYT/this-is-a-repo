import { NET } from '../shared/config';
import { parseClientMsg, type ClientMsg } from '../shared/protocol';
import type { Link, Room, Rooms } from './rooms';

/** One player's connection to the rooms, whatever it runs over: a socket, or a direct line to a browser tab. */
export class Session {
  private room: Room | null = null; private slot = -1;
  private badJoins = 0; private count = 0; private windowStart = Date.now();
  constructor(private rooms: Rooms, private link: Link) {}

  /** Checks a raw message. Null if it is broken, or if there are too many. */
  read(text: string): ClientMsg | null {
    const now = Date.now();
    if (now - this.windowStart > 1000) { this.windowStart = now; this.count = 0; }
    return ++this.count > NET.maxMessagesPerSecond || text.length > NET.maxMessageBytes ? null : parseClientMsg(text);
  }
  handle(m: ClientMsg) {
    if (m.t === 'create' || m.t === 'join') {
      if (this.room) return;
      const r = m.t === 'create' ? this.rooms.create(m.solo) : this.rooms.map.get(m.code);
      const got = !r ? (m.t === 'create' ? 'busy' : 'not_found')
        : r.add(this.link, m.name, m.t === 'join' ? m.token : undefined, m.t === 'join' && !!m.takeover);
      if (typeof got === 'number') { this.room = r!; this.slot = got; return; }
      this.link.send({ t: 'error', error: got });
      if (++this.badJoins >= NET.maxBadJoins) this.link.close();
      return;
    }
    if (m.t === 'leave') { this.gone(); return; }
    this.room?.handle(this.slot, m);
  }
  gone() { this.room?.drop(this.slot, this.link); this.room = null; }
}
