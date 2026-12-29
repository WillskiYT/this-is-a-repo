import { randomBytes, randomInt } from 'node:crypto';
import { AIR, BOXES, DOOR, DOOR_BUTTONS, JOB, LINE, NET, SHIFT, SPAWNS, STATIONS, VAN, VENT_SWITCH } from '../shared/config';
import { offers, packed } from '../shared/line';
import { homeOf, startFrame } from '../shared/start';
import { FLAG, SIM_VAN, type ClientMsg, type JoinError, type PackedState, type PeerInfo, type Placement, type ServerMsg, type WorldState } from '../shared/protocol';
import { ADDRESSES } from '../shared/town';
import { ProductionLine } from './line';

/** What a room needs from a connection. Keeps the rules testable without a network. */
export interface Link { send(m: ServerMsg): void; close(): void }

interface Slot { token: string; name: string; link: Link | null; last: PackedState | null }

const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';     // no I, O or Q: they get misread
const MAX_PLAYERS = 2;

export class Room {
  slots: Slot[] = [];
  world: WorldState;
  sim = startFrame();
  emptySince = 0;
  /** Boxes already counted as delivered, until the host has taken them away. */
  private gone = new Set<number>();
  private soloPause = false;
  readonly making: ProductionLine;
  private lineSent = '';

  constructor(readonly code: string, solo = false, private random: () => number = Math.random) {
    this.world = {
      fans: true, air: 1, paused: false, minutes: SHIFT.startMinutes, solo, door: false, back: false, lights: false, host: 0,
      seats: [-1, -1], held: BOXES.home.map(() => -1), job: { to: this.nextJob(-1), done: 0, need: JOB.boxes, total: 0 },
    };
    this.making = new ProductionLine(random, (k, slot, v) => this.send({ t: 'note', k, slot, v }));
  }
  private nextJob(last: number) {
    const to = Math.floor(this.random() * ADDRESSES.length);
    return to === last ? (to + 1) % ADDRESSES.length : to;
  }
  private get seatsOpen() { return this.world.solo ? 1 : MAX_PLAYERS; }

  get peers(): PeerInfo[] { return this.slots.map((s, slot) => ({ slot, name: s.name, connected: !!s.link })); }
  get connected() { return this.slots.filter((s) => s.link).length; }

  /** Tells everyone about the production line, if anything they can see has changed. */
  private sendLine(force = false) {
    const line = this.making.view(), text = JSON.stringify(line);
    if (force || text !== this.lineSent) { this.lineSent = text; this.send({ t: 'line', line }); }
  }
  /** The box standing on the packing table, or -1. */
  private get atScale() {
    const s = STATIONS.box;
    return this.world.held.findIndex((h, id) => { const [x, y, z] = this.box(id); return h < 0 && Math.hypot(x - s.x, z - s.z) < 0.5 && Math.abs(y - s.y) < 0.35; });
  }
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
      if (this.slots.length < this.seatsOpen) i = this.slots.push(fresh) - 1;
      else {
        // Someone dropped and may be back on another computer: anyone with the code can take that seat.
        i = this.world.solo ? -1 : this.slots.findIndex((s) => !s.link);
        if (i < 0) return 'full';
        this.slots[i] = { ...fresh, last: this.slots[i].last };
      }
    }
    const s = this.slots[i];
    s.link = link;
    s.name = name;
    this.soloPause = false;
    this.updatePause();
    this.pickHost();
    this.making.setAlone(this.connected < 2);
    link.send({ t: 'joined', code: this.code, slot: i, token: s.token, peers: this.peers, world: this.world, last: s.last, sim: this.sim, line: this.making.view() });
    // Show the newcomer where everyone already stands.
    this.slots.forEach((o, j) => { if (j !== i && o.link && o.last) link.send({ t: 's', slot: j, s: o.last }); });
    this.send({ t: 'peers', peers: this.peers }, i);
    this.send({ t: 'world', world: this.world }, i);
    this.sendLine();
    return i;
  }

  drop(slot: number, link: Link) {
    const s = this.slots[slot];
    if (!s || s.link !== link) return;          // already replaced by a newer connection
    s.link = null;
    this.release(slot);
    this.making.release(slot);
    this.making.setAlone(this.connected < 2);
    this.updatePause();
    this.pickHost();
    if (!this.connected) this.emptySince = Date.now();
    this.send({ t: 'peers', peers: this.peers });
    this.send({ t: 'world', world: this.world });
    this.sendLine();
  }

  /** The night pauses while someone who was playing is missing. */
  private updatePause() { this.world.paused = this.soloPause || (this.slots.length === MAX_PLAYERS && this.connected < MAX_PLAYERS); }

  /** The driver's computer runs the physics, so driving never lags. Otherwise whoever had it keeps it. */
  private pickHost() {
    const w = this.world, driver = w.seats[0];
    if (driver >= 0 && this.slots[driver]?.link) w.host = driver;
    else if (!this.slots[w.host]?.link) w.host = Math.max(0, this.slots.findIndex((s) => s.link));
  }
  /** Someone left: free their seat and let go of their box where they stood. */
  private release(slot: number) {
    const w = this.world;
    w.seats = w.seats.map((s) => (s === slot ? -1 : s)) as [number, number];
    w.held.forEach((h, id) => {
      if (h !== slot) return;
      w.held[id] = -1;
      const p = this.where(slot);
      this.put([[id, p[0], p[1] + 0.8, p[2], 0, 0, 0]]);
    });
  }
  private put(boxes: Placement[], van?: 'flip' | 'home') {
    // Keep our copy right too: the host may be the one who is missing.
    for (const [id, x, y, z] of boxes) this.sim.splice(SIM_VAN + id * 7, 3, x, y, z);
    if (van === 'home') this.sim.splice(1, 13, ...startFrame().slice(1, SIM_VAN));
    this.slots[this.world.host]?.link?.send({ t: 'put', boxes, van });
  }
  private box(id: number) { const i = SIM_VAN + id * 7; return [this.sim[i], this.sim[i + 1], this.sim[i + 2]]; }
  /** Where a player is in the world, also when their position is measured from the van. */
  private where(slot: number): [number, number, number] {
    const p = this.slots[slot].last, s = SPAWNS[slot];
    if (!p) return [s.x, s.y, s.z];
    return p[8] & FLAG.aboard ? this.fromVan(p[1], p[2], p[3]) : [p[1], p[2], p[3]];
  }
  private fromVan(x: number, y: number, z: number): [number, number, number] {
    const [, vx, vy, vz, a, b, c, w] = this.sim;
    const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
    return [vx + x + w * tx + b * tz - c * ty, vy + y + w * ty + c * tx - a * tz, vz + z + w * tz + a * ty - b * tx];
  }
  /** Is the player close enough? Generous, because their position is a little old. */
  private near(slot: number, p: readonly number[], reach: number) {
    const w = this.where(slot);
    return Math.hypot(w[0] - p[0], w[2] - p[2]) <= reach + 1.2;
  }

  handle(slot: number, m: ClientMsg) {
    const s = this.slots[slot], w = this.world;
    const changed = () => this.send({ t: 'world', world: w, by: slot }), refused = () => s.link?.send({ t: 'world', world: w });
    switch (m.t) {
      case 'open':
        if (!w.solo) break;
        w.solo = this.soloPause = false; this.updatePause(); changed(); this.send({ t: 'peers', peers: this.peers });
        break;
      case 'pause':
        if (!w.solo) break;
        this.soloPause = m.on; this.updatePause(); changed();
        break;
      case 'door': {
        if (m.on === w.door || !DOOR_BUTTONS.some((b) => this.near(slot, [b.x, b.y, b.z], VAN.reach))) { refused(); break; }
        w.door = m.on; changed();
        break;
      }
      case 'seat': {
        const old = w.seats.indexOf(slot);
        if (m.seat < 0) { if (old >= 0) { w.seats[old] = -1; changed(); } break; }
        const d = VAN.doors[m.seat], speed = Math.hypot(this.sim[8], this.sim[10]);
        if (w.seats[m.seat] >= 0 || w.held.includes(slot) || this.making.busy(slot) || (old < 0 && (speed > 3 || !this.near(slot, this.fromVan(d.x, 0, d.z), VAN.reach)))) { refused(); break; }
        if (old >= 0) w.seats[old] = -1;
        w.seats[m.seat] = slot;
        this.pickHost(); changed();
        break;
      }
      case 'sim':
        if (slot !== w.host || w.paused) break;
        this.sim = m.f; this.send({ t: 'sim', f: m.f }, slot); this.deliveries();
        break;
      case 'grab': {
        if (w.held[m.id] >= 0 || w.held.includes(slot) || w.seats.includes(slot) || this.making.busy(slot) || this.gone.has(m.id) || !this.near(slot, this.box(m.id), BOXES.reach)) { refused(); break; }
        w.held[m.id] = slot; changed();
        break;
      }
      case 'drop': {
        const id = m.at[0];
        if (w.held[id] !== slot) { refused(); break; }
        w.held[id] = -1; this.put([m.at]); changed();
        break;
      }
      case 'van': {
        const back = this.fromVan(VAN.back.x, 0, VAN.back.z), here = this.fromVan(0, 0, 0), seated = w.seats.includes(slot);
        if (m.do === 'back') { if (this.near(slot, back, VAN.reach)) { w.back = !w.back; changed(); } else refused(); }
        else if (m.do === 'lights') { if (w.seats[0] === slot) { w.lights = !w.lights; changed(); } }
        else if (m.do === 'flip') { if (seated || this.near(slot, here, 5)) this.put([], 'flip'); }
        else {
          // Boxes in someone's hands stay there. Everything else starts over with the van.
          this.put(BOXES.home.flatMap((_, id) => (w.held[id] < 0 ? [homeOf(id)] : [])), 'home');
        }
        break;
      }
      case 'horn': if (w.seats[0] === slot || !m.on) this.send({ t: 'horn', slot, on: m.on }, slot); break;
      case 's': if (m.s[8] & FLAG.aboard && !this.inVan(m.s)) break; s.last = m.s; this.send({ t: 's', slot, s: m.s }, slot);
        if (this.where(slot)[0] < DOOR.x - 0.4 && this.making.outside(slot)) this.sendLine();
        break;
      case 'do': {
        const o = w.paused || w.seats.includes(slot) ? undefined : offers(this.making.line, slot, w.held.includes(slot), this.atScale).find((x) => x.act === m.act && x.n === m.n);
        if (!o || !this.near(slot, [o.at.x, o.at.y, o.at.z], LINE.reach)) { s.link?.send({ t: 'line', line: this.making.view() }); break; }
        if (o.act === 'box') {
          const id = w.held.indexOf(slot);
          w.held[id] = -1; this.put([[id, STATIONS.box.x, STATIONS.box.y, STATIONS.box.z, 0, 0, 0]]); changed();
        }
        this.making.act(slot, o, !((s.last?.[8] ?? 0) & FLAG.maskOff)); this.sendLine(true);
        break;
      }
      case 'work': {
        if (w.paused) break;
        const v = STATIONS.vat;
        if (this.making.line.posts[slot]) this.making.work(slot, m, m.v, this.atScale);
        else if (!m.on || this.near(slot, [v.x, v.y, v.z], LINE.reach)) this.making.tip(slot, m.on, m.v, !((s.last?.[8] ?? 0) & FLAG.maskOff));
        break;
      }
      case 'emote': this.send({ t: 'emote', slot, e: m.e }, slot); break;
      case 'mark': this.send({ t: 'mark', slot, p: m.p }, slot); break;
      case 'echo': s.link?.send({ t: 'echo', c: m.c }); break;
      case 'fans': {
        const p = this.where(slot), near = Math.hypot(p[0] - VENT_SWITCH.x, p[2] - VENT_SWITCH.z) <= VENT_SWITCH.reach + 0.6;
        if (near && m.on !== this.world.fans) {
          this.world.fans = m.on;
          this.send({ t: 'world', world: this.world, by: slot });
        } else s.link?.send({ t: 'world', world: this.world });
        break;
      }
    }
  }

  private inVan(p: PackedState) { return Math.abs(p[1]) < 2 && Math.abs(p[2]) < 4 && Math.abs(p[3]) < 4; }

  /** Counts boxes that were put down at the right door. */
  private deliveries() {
    const w = this.world, a = ADDRESSES[w.job.to];
    for (let id = 0; id < w.held.length; id++) {
      const [x, y, z] = this.box(id), there = w.held[id] < 0 && y < 1.6 && Math.hypot(x - a.x, z - a.z) < JOB.radius;
      if (!there) { this.gone.delete(id); continue; }
      if (this.gone.has(id)) continue;
      this.gone.add(id);
      const p = this.making.line.packs[id];
      if (!packed(p)) { this.send({ t: 'note', k: 'unfinished', slot: -1 }); continue; }
      const q = p.q / p.n;
      this.making.emptied(id);
      w.job.done++; w.job.total++;
      const finished = w.job.done >= w.job.need, to = w.job.to;
      if (finished) { w.job.to = this.nextJob(to); w.job.done = 0; }
      this.slots[w.host]?.link?.send({ t: 'put', boxes: [homeOf(id)] });
      this.send({ t: 'delivered', to, finished, q });
      this.send({ t: 'world', world: w });
      this.sendLine();
      if (finished) break;
    }
  }

  tick(dt: number) {
    if (this.world.paused || !this.connected) return;
    const w = this.world, before = Math.round(w.air * 50);
    w.air = Math.min(1, Math.max(0, w.air + (w.fans ? dt / AIR.clearSeconds : -dt / AIR.foulSeconds) - this.making.tick(dt, w.fans)));
    if (Math.round(w.air * 50) !== before) this.send({ t: 'world', world: w });
    this.sendLine();
  }
}

export class Rooms {
  readonly map = new Map<string, Room>();

  create(solo = false): Room | null {
    if (this.map.size >= NET.maxRooms) this.sweep(true);
    if (this.map.size >= NET.maxRooms) return null;
    let code: string;
    do code = Rooms.code(); while (this.map.has(code));
    return this.open(code, solo);
  }
  static code() { return Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); }
  open(code: string, solo: boolean): Room {
    const r = new Room(code, solo);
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
