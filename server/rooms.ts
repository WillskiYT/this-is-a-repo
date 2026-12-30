import { randomBytes, randomInt } from 'node:crypto';
import { AIR, BOXES, DOOR, DOOR_BUTTONS, LINE, NET, NIGHT, PHONE, SPAWNS, STATIONS, VAN, VENT_SWITCH } from '../shared/config';
import { offers, packed } from '../shared/line';
import { homeOf, startFrame } from '../shared/start';
import { FLAG, SIM_VAN, type ClientMsg, type JoinError, type PackedState, type PeerInfo, type Placement, type ServerMsg, type WorldState } from '../shared/protocol';
import { ADDRESSES } from '../shared/town';
import { ProductionLine } from './line';
import { NightShift } from './night';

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
  /** Boxes sold at a door, and where they stood, until the host has taken them away. */
  private gone = new Map<number, [number, number]>();
  private soloPause = false;
  making!: ProductionLine;
  shift!: NightShift;
  private lineSent = ''; private nightSent = '';

  constructor(readonly code: string, solo = false, private random: () => number = Math.random) {
    this.world = {
      fans: true, air: 1, paused: false, solo, door: false, back: false, lights: false, host: 0,
      seats: [-1, -1], held: BOXES.home.map(() => -1),
    };
    this.newNight(1);
  }
  private newNight(n: number) {
    this.making = new ProductionLine(this.random, (k, slot, v) => this.send({ t: 'note', k, slot, v }));
    this.shift = new NightShift(this.random, (k, who, v) => this.send({ t: 'event', k, who, v }), n);
  }
  /** Everything back in its place at 2:13, with whoever is here. */
  private again() {
    const w = this.world;
    this.newNight(this.shift.night.n + 1); this.gone.clear();
    Object.assign(w, { fans: true, air: 1, door: false, back: false, lights: false, seats: [-1, -1], held: BOXES.home.map(() => -1) });
    this.sim = startFrame();
    this.making.setAlone(this.connected < 2); this.shift.setTeam(this.connected);
    this.pickHost(); this.updatePause();
    this.put(BOXES.home.map((_, id) => homeOf(id)), 'home');
    this.send({ t: 'world', world: w }); this.sendLine(true); this.sendNight(true);
  }
  private get seatsOpen() { return this.world.solo ? 1 : MAX_PLAYERS; }

  get peers(): PeerInfo[] { return this.slots.map((s, slot) => ({ slot, name: s.name, connected: !!s.link })); }
  get connected() { return this.slots.filter((s) => s.link).length; }

  /** Tells everyone about the production line, if anything they can see has changed. */
  private sendLine(force = false) {
    const line = this.making.view(), text = JSON.stringify(line);
    if (force || text !== this.lineSent) { this.lineSent = text; this.send({ t: 'line', line }); }
  }
  private sendNight(force = false) {
    const night = this.shift.view(), text = JSON.stringify(night);
    if (force || text !== this.nightSent) { this.nightSent = text; this.send({ t: 'night', night }); }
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
    this.making.setAlone(this.connected < 2); this.shift.setTeam(this.connected);
    link.send({ t: 'joined', code: this.code, slot: i, token: s.token, peers: this.peers, world: this.world, last: s.last, sim: this.sim, line: this.making.view(), night: this.shift.view() });
    // Show the newcomer where everyone already stands.
    this.slots.forEach((o, j) => { if (j !== i && o.link && o.last) link.send({ t: 's', slot: j, s: o.last }); });
    this.send({ t: 'peers', peers: this.peers }, i);
    this.send({ t: 'world', world: this.world }, i);
    this.sendLine(); this.sendNight();
    return i;
  }

  drop(slot: number, link: Link) {
    const s = this.slots[slot];
    if (!s || s.link !== link) return;          // already replaced by a newer connection
    s.link = null;
    this.release(slot);
    this.making.release(slot); this.shift.release(slot);
    this.making.setAlone(this.connected < 2); this.shift.setTeam(this.connected);
    this.updatePause();
    this.pickHost();
    if (!this.connected) this.emptySince = Date.now();
    this.send({ t: 'peers', peers: this.peers });
    this.send({ t: 'world', world: this.world });
    this.sendLine(); this.sendNight();
  }

  /** The night pauses while someone who was playing is missing, and once it is over. */
  private updatePause() { this.world.paused = this.soloPause || this.shift.night.phase === 'over' || (this.slots.length === MAX_PLAYERS && this.connected < MAX_PLAYERS); }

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
        this.sim = m.f; this.send({ t: 'sim', f: m.f }, slot);
        for (const [id, at] of this.gone) { const [x, , z] = this.box(id); if (Math.hypot(x - at[0], z - at[1]) > 3) this.gone.delete(id); }
        break;
      case 'grab': {
        if (w.held[m.id] >= 0 || w.held.includes(slot) || w.seats.includes(slot) || this.making.busy(slot) || this.gone.has(m.id) || this.shift.onTable(m.id) || !this.near(slot, this.box(m.id), BOXES.reach)) { refused(); break; }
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
      case 'phone': {
        const ok = !w.paused && !w.seats.includes(slot) && (m.do !== 'answer' || this.near(slot, [PHONE.x, PHONE.y, PHONE.z], PHONE.reach));
        if (ok) this.shift.phone(slot, m.do, this.shift.night.deal?.by === slot);
        this.sendNight(true);
        break;
      }
      case 'knock': {
        const o = this.shift.night.orders.find((x) => x.id === m.order), a = o && ADDRESSES[o.at];
        if (a && !w.paused && !w.seats.includes(slot) && this.near(slot, [a.x, 0, a.z], NIGHT.talk)) this.shift.knock(slot, m.order, this.onMat(o.at));
        this.sendNight(true);
        break;
      }
      case 'haggle':
        if (w.paused) break;
        if (m.do === 'push') this.shift.push(slot, m.v); else this.sold(this.shift.take(slot));
        this.sendNight(true);
        break;
      case 'again': if (this.shift.night.phase === 'over') this.again(); break;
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

  /** The full boxes standing on a doormat. */
  private onMat(at: number) {
    const a = ADDRESSES[at];
    return this.world.held.flatMap((h, id) => {
      const [x, y, z] = this.box(id), p = this.making.line.packs[id];
      return h < 0 && y < 1.6 && !this.gone.has(id) && packed(p) && Math.hypot(x - a.x, z - a.z) < NIGHT.mat ? [{ id, q: p.q / p.n }] : [];
    });
  }
  /** The customer takes these boxes. Empty ones appear back in the warehouse. */
  private sold(ids: number[]) {
    if (!ids.length) return;
    for (const id of ids) { const [x, , z] = this.box(id); this.making.emptied(id); this.gone.set(id, [x, z]); }
    this.slots[this.world.host]?.link?.send({ t: 'put', boxes: ids.map(homeOf) });
    this.sendLine();
  }

  tick(dt: number) {
    if (this.world.paused || !this.connected) return;
    const w = this.world, before = Math.round(w.air * 50);
    w.air = Math.min(1, Math.max(0, w.air + (w.fans ? dt / AIR.clearSeconds : -dt / AIR.foulSeconds) - this.making.tick(dt, w.fans)));
    if (Math.round(w.air * 50) !== before) this.send({ t: 'world', world: w });
    this.sendLine();
    // The phone only rings where someone can hear it.
    const inside = this.slots.some((s, i) => s.link && this.where(i)[0] > DOOR.x - 0.5);
    this.sold(this.shift.tick(dt, this.connected, inside));
    if (this.shift.night.phase === 'over') { this.updatePause(); this.send({ t: 'world', world: w }); }
    this.sendNight();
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
