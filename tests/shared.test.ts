import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIR, SPAWNS, VENT_SWITCH } from '../shared/config';
import { SnapshotBuffer, wrapAngle } from '../shared/interp';
import { pack, parseClientMsg, unpack, type PlayerState, type ServerMsg } from '../shared/protocol';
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
