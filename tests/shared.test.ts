import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIR, BOXES, DOOR_BUTTONS, NIGHT, PHONE, SPAWNS, VAN, VENT_SWITCH } from '../shared/config';
import { SnapshotBuffer, wrapAngle } from '../shared/interp';
import { FLAG, pack, parseClientMsg, SIM_LENGTH, SIM_VAN, unpack, type Placement, type PlayerState, type ServerMsg } from '../shared/protocol';
import { homeOf, startFrame } from '../shared/start';
import { ADDRESSES, buildings, CURB, EW_ROADS, LIMITS, NS_ROADS, ROAD_W, TOWN } from '../shared/town';
import { Room, Rooms, type Link } from '../server/rooms';

const state = (o: Partial<PlayerState> = {}): PlayerState => ({ t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, flags: 0, ...o });

describe('messages from players', () => {
  it('survives a round trip', () => {
    const s = state({ t: 1234, x: 1.5, z: -2.25, yaw: 0.5, flags: 5 });
    expect(unpack(pack(s))).toEqual(s);
    expect(parseClientMsg(JSON.stringify({ t: 's', s: pack(s) }))).toEqual({ t: 's', s: pack(s) });
  });
  it.each([
    ['not json', '{'], ['null', 'null'], ['a number', '5'], ['unknown type', '{"t":"money","v":999}'],
    ['too few numbers', '{"t":"s","s":[1,2,3]}'], ['text in a position', '{"t":"s","s":[0,"1",0,0,0,0,0,0,0]}'],
    ['outside the map', '{"t":"s","s":[0,500,0,0,0,0,0,0,0]}'], ['too fast', '{"t":"s","s":[0,0,0,0,0,0,99,0,0]}'],
    ['unknown emote', '{"t":"emote","e":"floss"}'], ['a mark in space', '{"t":"mark","p":[0,900,0]}'], ['fans maybe', '{"t":"fans","on":"yes"}'],
    ['a seat that does not exist', '{"t":"seat","seat":7}'], ['a box that does not exist', '{"t":"grab","id":99}'], ['a box thrown into orbit', '{"t":"drop","at":[0,0,1,0,0,900,0]}'],
    ['half a physics frame', '{"t":"sim","f":[1,2,3]}'], ['a made-up van order', '{"t":"van","do":"fly"}'],
    ['a prank call', '{"t":"phone","do":"prank"}'], ['a needle off the bar', '{"t":"haggle","do":"push","v":7}'], ['a nameless order', '{"t":"knock"}'],
  ])('refuses %s', (_n, raw) => expect(parseClientMsg(raw)).toBeNull());
  it('cleans names and codes', () => {
    expect(parseClientMsg('{"t":"join","code":" ab-cd ","name":"<b>Walt</b>   W."}')).toMatchObject({ code: 'ABCD', name: 'bWaltb W.' });
    expect(parseClientMsg('{"t":"create","name":""}')).toMatchObject({ name: 'Employee' });
  });
});

describe('smoothing the other player', () => {
  const walk = (b: SnapshotBuffer, arrive: (i: number) => number, n = 60) => {
    const ev = Array.from({ length: n }, (_, i) => ({ at: arrive(i), s: state({ t: 5000 + i * 33, x: i * 33 * 0.003, vx: 3 }) })).sort((a, c) => a.at - c.at);
    const xs: number[] = [];
    let e = 0;
    for (let now = 300; now < n * 33; now += 16) { while (e < ev.length && ev[e].at <= now) b.push(ev[e].s, ev[e++].at); xs.push(b.sample(now)!.x); }
    return xs.slice(20).map((x, i, a) => (i ? x - a[i - 1] : 0.048)).slice(1);
  };
  it('moves evenly on a steady line', () => {
    for (const d of walk(new SnapshotBuffer(100, 120), (i) => i * 33 + 100)) expect(d).toBeCloseTo(0.048, 2);
  });
  it('moves evenly when messages arrive in bunches', () => {
    // Five at a time every 165 ms would need a longer buffer; three at a time is a normal bad connection.
    for (const d of walk(new SnapshotBuffer(100, 120), (i) => Math.ceil((i + 1) / 3) * 99 + 100)) { expect(d).toBeGreaterThan(0.03); expect(d).toBeLessThan(0.066); }
  });
  it('turns the short way round', () => {
    const b = new SnapshotBuffer(0, 120);
    b.push(state({ t: 0, yaw: 3.1 }), 0); b.push(state({ t: 100, yaw: -3.1 }), 100);
    expect(Math.abs(wrapAngle(b.sample(50)!.yaw))).toBeGreaterThan(3.1);
  });
  it('stops when updates stop, and does not slide across the map on a teleport', () => {
    const b = new SnapshotBuffer(0, 120);
    b.push(state({ t: 0, x: 0, vx: 3 }), 0);
    expect(b.sample(5000)!.x).toBeCloseTo(0.36); expect(b.sample(5000)!.vx).toBe(0);
    b.push(state({ t: 33, x: 9 }), 33);
    expect(b.sample(16)!.x).toBe(9);
  });
  it('blends a correction in when the sender froze, instead of snapping back', () => {
    const b = new SnapshotBuffer(100, 120);
    let max = 0, prev = NaN, sent = 0, x = 0;
    for (let now = 0; now < 3000; now += 16) {
      // Walks at 3 m/s, freezes for 400 ms, then carries on from where it froze.
      const frozen = now > 1000 && now < 1400;
      if (!frozen) x += 0.048;
      if (!frozen && now - sent >= 33) { b.push(state({ t: now, x, vx: 3 }), now + 1); sent = now; }
      const s = b.sample(now + 2);
      if (s) { if (now > 300) max = Math.max(max, Math.abs(s.x - prev)); prev = s.x; }
    }
    expect(max).toBeLessThan(0.09);                 // one normal step is 0.048
    expect(b.sample(3000)!.x).toBeCloseTo(x - 0.3, 1);
  });
  it('starts over when the sender reloads the page', () => {
    const b = new SnapshotBuffer(50, 120);
    b.push(state({ t: 90_000, x: 1 }), 100); b.push(state({ t: 40, x: 2 }), 200);
    expect(b.sample(1000)!.x).toBe(2);
  });
});

describe('rooms', () => {
  const link = () => { const got: ServerMsg[] = []; return { got, closed: false, send(m: ServerMsg) { got.push(structuredClone(m)); }, close() { this.closed = true; } }; };
  const last = (l: ReturnType<typeof link>, t: string) => l.got.filter((m) => m.t === t).at(-1) as never as Record<string, never>;
  let r: Room;
  beforeEach(() => { r = new Room('ABCD'); });
  const seat = (l: Link, name = 'A', token?: string, takeover = false) => r.add(l, name, token, takeover);

  it('seats two and turns a third away', () => {
    expect([seat(link()), seat(link()), seat(link())]).toEqual([0, 1, 'full']);
  });
  it('gives the same seat and position back after a drop', () => {
    const a = link(), b = link(); seat(a); seat(b, 'B');
    r.handle(1, { t: 's', s: pack(state({ x: 3 })) });
    const token = last(b, 'joined').token;
    r.drop(1, b);
    expect(last(a, 'world').world).toMatchObject({ paused: true });
    const b2 = link();
    expect(seat(b2, 'B', token)).toBe(1);
    expect(last(b2, 'joined').last[1]).toBe(3);
    expect(last(a, 'world').world).toMatchObject({ paused: false });
  });
  it('replaces a dead connection from the same tab, and ignores its late close', () => {
    const a = link(), a2 = link(); seat(a);
    expect(seat(a2, 'A', last(a, 'joined').token, true)).toBe(0);
    expect(a.closed).toBe(true); expect(last(a, 'replaced')).toBeTruthy();
    r.drop(0, a);
    expect(r.connected).toBe(1);
  });
  it('treats a second tab in the same browser as a second person', () => {
    const a = link(); seat(a);
    expect(seat(link(), 'B', last(a, 'joined').token, false)).toBe(1);
  });
  it('lets a friend take their empty seat from another computer', () => {
    const b = link(); seat(link()); seat(b); r.drop(1, b);
    expect(seat(link(), 'B')).toBe(1);
  });
  it('only lets someone at the switch change the fans', () => {
    const a = link(), b = link(); seat(a); seat(b);
    r.handle(0, { t: 'fans', on: false });
    expect(r.world.fans).toBe(true);
    r.handle(0, { t: 's', s: pack(state({ x: VENT_SWITCH.x - 1, z: VENT_SWITCH.z })) });
    r.handle(0, { t: 'fans', on: false });
    expect(r.world.fans).toBe(false); expect(last(b, 'world')).toMatchObject({ by: 0 });
    expect(Math.hypot(SPAWNS[0].x - VENT_SWITCH.x, SPAWNS[0].z - VENT_SWITCH.z)).toBeGreaterThan(VENT_SWITCH.reach + 1);
  });
  it('fouls the air with the fans off, clears it with them on, and waits while paused', () => {
    const b = link(); seat(link()); seat(b);
    r.world.fans = false; r.tick(AIR.foulSeconds / 2); expect(r.world.air).toBeCloseTo(0.5);
    r.drop(1, b); r.tick(10); expect(r.world.air).toBeCloseTo(0.5);
    seat(b); r.world.fans = true; r.tick(AIR.clearSeconds); expect(r.world.air).toBe(1);
  });
  it('makes unique four-letter codes and clears out abandoned rooms', () => {
    vi.useFakeTimers();
    const all = new Rooms(), codes = new Set(Array.from({ length: 40 }, () => all.create()!.code));
    expect(codes.size).toBe(40); for (const c of codes) expect(c).toMatch(/^[A-Z]{4}$/);
    vi.advanceTimersByTime(31 * 60_000); all.sweep(); expect(all.map.size).toBe(0);
    vi.useRealTimers();
  });
});

describe('the van, the boxes and the doorstep', () => {
  const link = () => { const got: ServerMsg[] = []; return { got, send(m: ServerMsg) { got.push(structuredClone(m)); }, close() {} }; };
  const last = (l: ReturnType<typeof link>, t: string) => l.got.filter((m) => m.t === t).at(-1);
  const count = (l: ReturnType<typeof link>, t: string) => l.got.filter((m) => m.t === t).length;
  const at = (r: Room, slot: number, x: number, z: number) => r.handle(slot, { t: 's', s: pack(state({ x, z })) });
  const frame = (box?: [number, number, number, number]) => { const f = startFrame(); f[0] = 1; if (box) f.splice(SIM_VAN + box[0] * 7, 3, box[1], box[2], box[3]); return f; };
  const pair = (random = () => 0) => { const r = new Room('ABCD', false, random), a = link(), b = link(); r.add(a, 'A', undefined, false); r.add(b, 'B', undefined, false); return { r, a, b }; };
  const DRIVER = [VAN.home.x + VAN.doors[0].z, 1.6] as const, OTHER = [VAN.home.x + VAN.doors[1].z, -1.6] as const;

  it('starts with a frame of the right length', () => expect(startFrame()).toHaveLength(SIM_LENGTH));
  it('lets one person into each seat, from close by, and gives the driver the physics', () => {
    const { r } = pair();
    r.handle(1, { t: 'seat', seat: 0 }); expect(r.world.seats).toEqual([-1, -1]);
    at(r, 1, ...DRIVER); r.handle(1, { t: 'seat', seat: 0 }); expect(r.world).toMatchObject({ seats: [1, -1], host: 1 });
    at(r, 0, ...DRIVER); r.handle(0, { t: 'seat', seat: 0 }); expect(r.world.seats).toEqual([1, -1]);
    at(r, 0, ...OTHER); r.handle(0, { t: 'seat', seat: 1 }); expect(r.world.seats).toEqual([1, 0]);
    r.handle(1, { t: 'seat', seat: -1 }); expect(r.world).toMatchObject({ seats: [-1, 0], host: 1 });
  });
  it('frees the seat, drops the box and hands over the physics when someone disconnects', () => {
    const { r, a, b } = pair();
    at(r, 1, BOXES.home[0].x - 1, BOXES.home[0].z); r.handle(1, { t: 'grab', id: 1 }); expect(r.world.held[1]).toBe(1);
    r.drop(1, b); expect(r.world.held[1]).toBe(-1); expect(last(a, 'put')).toMatchObject({ boxes: [[1, BOXES.home[0].x - 1, 0.8, BOXES.home[0].z, 0, 0, 0]] });
    r.add(b, 'B', undefined, false); at(r, 1, ...DRIVER); r.handle(1, { t: 'seat', seat: 0 }); expect(r.world.host).toBe(1);
    r.drop(1, b); expect(r.world).toMatchObject({ host: 0, seats: [-1, -1], paused: true });
  });
  it('gives a box to one pair of hands at a time', () => {
    const { r } = pair(), h = BOXES.home[0];
    r.handle(0, { t: 'grab', id: 0 }); expect(r.world.held[0]).toBe(-1);                       // too far
    at(r, 0, h.x - 1, h.z); at(r, 1, h.x - 1, h.z);
    r.handle(0, { t: 'grab', id: 0 }); r.handle(1, { t: 'grab', id: 0 }); r.handle(0, { t: 'grab', id: 1 });
    expect(r.world.held.slice(0, 2)).toEqual([0, -1]);
    const drop: Placement = [0, h.x, 1, h.z, 0, 0, 5]; r.handle(1, { t: 'drop', at: drop }); expect(r.world.held[0]).toBe(0);
    r.handle(0, { t: 'drop', at: drop }); expect(r.world.held[0]).toBe(-1);
  });
  it('believes physics only from the player who runs it, and passes it on', () => {
    const { r, a, b } = pair();
    r.handle(1, { t: 'sim', f: frame() }); expect(count(a, 'sim')).toBe(0);
    r.handle(0, { t: 'sim', f: frame() }); expect(count(b, 'sim')).toBe(1); expect(count(a, 'sim')).toBe(0);
  });
  it('takes an order from the desk, sells a box at the right door, and sends the empty one home', () => {
    const { r, a } = pair(() => 0.4);
    r.handle(0, { t: 'phone', do: 'answer' }); expect(r.shift.night.call).toBeNull();
    for (let t = 0; t < NIGHT.phone.first + 1; t++) r.tick(1);
    expect(r.shift.night.call).toMatchObject({ by: -1 });
    at(r, 1, 6, 0); r.handle(1, { t: 'phone', do: 'answer' }); expect(r.shift.night.call!.by).toBe(-1);                     // too far
    at(r, 0, PHONE.x, PHONE.z - 1); r.handle(0, { t: 'phone', do: 'answer' }); r.handle(1, { t: 'phone', do: 'yes' }); expect(r.shift.night.orders).toHaveLength(0);
    r.handle(0, { t: 'phone', do: 'yes' });
    const o = r.shift.night.orders[0], to = ADDRESSES[o.at], full = r.making.line.packs.findIndex((p) => p.n === 4), on: [number, number, number] = [to.x, CURB + 0.24, to.z];
    r.handle(0, { t: 'sim', f: frame([full, ...on]) });
    r.handle(0, { t: 'knock', order: o.id }); expect(r.shift.night.deal).toBeNull();                                        // still in the warehouse
    at(r, 0, to.x, to.z); r.handle(0, { t: 'knock', order: o.id }); expect(r.shift.night.deal).toMatchObject({ by: 0, boxes: 1 });
    at(r, 1, to.x, to.z); r.handle(1, { t: 'grab', id: full }); expect(r.world.held[full]).toBe(-1);                        // hands off while they look at it
    r.handle(1, { t: 'haggle', do: 'take', v: 0 }); expect(r.shift.night.cash).toBe(0);
    r.handle(0, { t: 'haggle', do: 'take', v: 0 }); expect(r.shift.night.cash).toBeGreaterThan(0);
    expect(last(a, 'put')).toMatchObject({ boxes: [homeOf(full)] }); expect(r.making.line.packs[full].n).toBe(0);
    expect(last(a, 'event')).toMatchObject({ k: 'sold', who: o.who }); expect(last(a, 'night')).toMatchObject({ night: { orders: [], deal: null } });
    r.handle(1, { t: 'grab', id: full }); expect(r.world.held[full]).toBe(-1);
    r.handle(0, { t: 'sim', f: frame() }); at(r, 1, BOXES.home[full].x, BOXES.home[full].z); r.handle(1, { t: 'grab', id: full }); expect(r.world.held[full]).toBe(1);
  });
  it('ends at six, stands still, and starts over for both', () => {
    const { r, a, b } = pair(() => 0.4);
    at(r, 0, PHONE.x, PHONE.z - 1);
    for (let t = 0; t < 6; t++) r.tick(1);
    r.handle(0, { t: 'phone', do: 'answer' }); r.handle(0, { t: 'phone', do: 'yes' });
    r.handle(0, { t: 'again' }); expect(r.shift.night.n).toBe(1);
    r.handle(0, { t: 'fans', on: false }); r.world.lights = true;
    for (let t = 0; t < NIGHT.seconds + 2; t++) r.tick(1);
    expect(r.world.paused).toBe(true); expect(last(b, 'night')).toMatchObject({ night: { phase: 'over', minutes: 360, stood: 1 } });
    r.drop(1, b); r.add(b, 'B', undefined, false); expect(last(b, 'joined')).toMatchObject({ night: { phase: 'over' } });
    r.handle(1, { t: 'again' });
    expect(r.world).toMatchObject({ paused: false, lights: false, fans: true }); expect(last(a, 'night')).toMatchObject({ night: { n: 2, phase: 'wait', minutes: 133, cash: 0, target: NIGHT.target.duo } });
    expect(last(a, 'put')).toMatchObject({ van: 'home' });
  });
  it('works the roller door only from its buttons, and the back doors from the back', () => {
    const { r } = pair();
    r.handle(0, { t: 'door', on: true }); r.handle(0, { t: 'van', do: 'back' }); expect(r.world).toMatchObject({ door: false, back: false });
    at(r, 0, DOOR_BUTTONS[0].x + 1, DOOR_BUTTONS[0].z); r.handle(0, { t: 'door', on: true }); expect(r.world.door).toBe(true);
    at(r, 0, VAN.home.x + VAN.back.z + 1, 0); r.handle(0, { t: 'van', do: 'back' }); expect(r.world.back).toBe(true);
  });
  it('measures from the van for someone riding in it', () => {
    const { r } = pair();
    r.handle(0, { t: 's', s: pack(state({ x: 0, y: 0.64, z: 2.2, flags: FLAG.aboard })) });
    r.handle(0, { t: 'van', do: 'back' }); expect(r.world.back).toBe(true);
    r.handle(0, { t: 's', s: pack(state({ x: 90, z: 2, flags: FLAG.aboard })) }); expect(r.slots[0].last![1]).toBe(0);
  });
  it('keeps solo rooms to yourself, really pauses them, and opens them on request', () => {
    const r = new Room('ABCD', true), a = link(), b = link();
    r.add(a, 'A', undefined, false); expect(r.add(b, 'B', undefined, false)).toBe('full');
    r.handle(0, { t: 'pause', on: true }); expect(r.world.paused).toBe(true);
    r.world.fans = false; r.tick(5); expect(r.world.air).toBe(1);
    r.handle(0, { t: 'pause', on: false }); expect(r.world.paused).toBe(false);
    r.handle(0, { t: 'open' }); expect(r.add(b, 'B', undefined, false)).toBe(1);
    r.handle(0, { t: 'pause', on: true }); expect(r.world.paused).toBe(false);                  // two players: menus do not stop the night
  });
});

describe('the town', () => {
  it('has ten different addresses, each with a clear way to the door', () => {
    expect(new Set(ADDRESSES.map((a) => a.label)).size).toBe(10);
    for (const a of ADDRESSES) {
      for (const b of buildings) expect(Math.abs(a.x - b.x) < b.w / 2 + 0.3 && Math.abs(a.z - b.z) < b.d / 2 + 0.3, `${a.label} is inside building ${b.id}`).toBe(false);
      const inX = a.x > TOWN.x0 && a.x < TOWN.x1, inZ = a.z > TOWN.z0 && a.z < TOWN.z1;
      const to = [...NS_ROADS.map((r) => (inZ ? Math.abs(r.x - a.x) : 99)), ...EW_ROADS.map((r) => (inX ? Math.abs(r.z - a.z) : 99))];
      expect(Math.min(...to)).toBeGreaterThan(ROAD_W / 2); expect(Math.min(...to)).toBeLessThan(ROAD_W);
    }
  });
  it('keeps buildings off the roads and inside the map', () => {
    for (const b of buildings) {
      expect(b.x - b.w / 2).toBeGreaterThan(LIMITS.x0 - 2); expect(b.x + b.w / 2).toBeLessThan(LIMITS.x1 + 2);
      for (const r of NS_ROADS) if (Math.abs(b.z) < 66) expect(Math.abs(b.x - r.x)).toBeGreaterThanOrEqual(b.w / 2 + ROAD_W / 2);
      for (const r of EW_ROADS) if (b.x < -36.5 && b.x > -147) expect(Math.abs(b.z - r.z)).toBeGreaterThanOrEqual(b.d / 2 + ROAD_W / 2);
    }
  });
});
