/**
 * The town plan: plain numbers shared by the server (deliveries), the client (scenery, collisions) and the paper map.
 * The warehouse sits at the origin and its roller door opens west onto Market St. North is -Z.
 */
export type Side = 'n' | 's' | 'e' | 'w';
export const OUT: Record<Side, [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };

export const ROAD_W = 9, WALK_W = 2.6, CURB = 0.14;
const HALF = ROAD_W / 2, EDGE = HALF + WALK_W;
export const NS_ROADS = [{ x: -32, name: 'Mill St' }, { x: -92, name: 'Maple St' }, { x: -152, name: 'Gravel St' }];
export const EW_ROADS = [{ z: -62, name: 'North Ave' }, { z: 0, name: 'Market St' }, { z: 62, name: 'South Ave' }];
export const TOWN = { x0: NS_ROADS[2].x - HALF, x1: NS_ROADS[0].x + HALF, z0: EW_ROADS[0].z - HALF, z1: EW_ROADS[2].z + HALF };
/** Everything outside this is closed off by buildings. */
export const LIMITS = { x0: TOWN.x0 - WALK_W - 13, x1: 12.4, z0: TOWN.z0 - WALK_W - 13, z1: TOWN.z1 + WALK_W + 13 };

export type Style = 'brick' | 'factory' | 'plaster' | 'dark' | 'beige' | 'grey';
export interface Shop { name: string; sub: string; bg: string; fg: string; open: boolean }
export interface Building {
  id: number; x: number; z: number; w: number; d: number; floors: number; style: Style;
  /** The side with the door. */
  face: Side;
  /** Sides people can see, so nothing is spent on hidden walls. */
  seen: Side[];
  shop?: Shop;
}
export interface Address { id: number; label: string; x: number; z: number; face: Side; building: number }
export interface Spot { x: number; z: number; yaw: number }

let seed = 20213;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

const STYLES: Style[] = ['brick', 'factory', 'plaster', 'dark', 'beige', 'grey'];
export const SHOPS: Shop[] = [
  { name: 'SUDS', sub: 'coin laundry, no questions', bg: '#1c6f8c', fg: '#f3f7f7', open: true },
  { name: "DEB'S DINER", sub: 'open late, sorry', bg: '#a3262a', fg: '#fff1d6', open: true },
  { name: 'PAWN & GONE', sub: 'cash for your cousin’s stuff', bg: '#d9a514', fg: '#17181a', open: false },
  { name: 'MATTRESS TOWN', sub: 'closing down since 1998', bg: '#2f4e8f', fg: '#ffffff', open: false },
  { name: 'NAILS', sub: 'the finger kind', bg: '#d85c8a', fg: '#ffffff', open: false },
  { name: 'KWIK SNAX', sub: 'our candy is worse', bg: '#1f7a45', fg: '#fff8dc', open: true },
  { name: 'VAPE CASTLE', sub: 'your majesty', bg: '#5b3a8e', fg: '#e7ffd9', open: true },
  { name: 'TAXES?', sub: 'we can talk', bg: '#e9e2cf', fg: '#22201a', open: false },
];

export const buildings: Building[] = [];
let shopAt = 0;
/** A terrace of buildings from `a` to `b` along a street. `line` is the front wall. */
function row(face: Side, line: number, a: number, b: number, depth: number, o: { shops?: number; seen?: Side[]; min?: number; max?: number } = {}) {
  const along = b - a, n = Math.max(1, Math.round(along / 11.5));
  const cuts = [0]; let sum = 0;
  const widths = Array.from({ length: n }, () => 0.8 + rnd() * 0.4), total = widths.reduce((p, v) => p + v, 0);
  for (const w of widths) cuts.push((sum += (w / total) * along));
  let last: Style | null = null;
  for (let i = 0; i < n; i++) {
    const c = a + (cuts[i] + cuts[i + 1]) / 2, w = cuts[i + 1] - cuts[i], ns = face === 'n' || face === 's';
    const mid = line - (ns ? OUT[face][1] : OUT[face][0]) * (depth / 2);
    let style = pick(STYLES); while (style === last) style = pick(STYLES);
    last = style;
    buildings.push({
      id: buildings.length, x: ns ? c : mid, z: ns ? mid : c, w: ns ? w : depth, d: ns ? depth : w,
      floors: (o.min ?? 2) + Math.floor(rnd() * ((o.max ?? 4) - (o.min ?? 2) + 1)), style, face, seen: o.seen ?? [face],
      shop: rnd() < (o.shops ?? 0) ? SHOPS[shopAt++ % SHOPS.length] : undefined,
    });
  }
}

// ---- outer ring: closes the town off ----
const ex = NS_ROADS[0].x + EDGE, wx = NS_ROADS[2].x - EDGE, nz = EW_ROADS[0].z - EDGE, sz = EW_ROADS[2].z + EDGE;
row('s', nz, wx - 12, -12, 12, { shops: 0.2 });
row('n', sz, wx - 12, -12, 12, { shops: 0.2 });
row('e', wx, nz, sz, 12, { shops: 0.25 });
row('w', ex, nz, -15, 12, { seen: ['w', 's'], shops: 0.2 });
row('w', ex, 15, sz, 12, { seen: ['w', 'n'], shops: 0.2 });

// ---- the four blocks ----
const block = (i: number, j: number) => ({ x0: NS_ROADS[i + 1].x + EDGE, x1: NS_ROADS[i].x - EDGE, z0: EW_ROADS[j].z + EDGE, z1: EW_ROADS[j + 1].z - EDGE });
const all: Side[] = ['n', 's', 'e', 'w'], D = 11, ALLEY = 5.5;
{ // North-east: shops around a yard with one alley in.
  const b = block(0, 0), m = (b.x0 + b.x1) / 2;
  row('s', b.z1, b.x0, m - ALLEY / 2, D, { shops: 1, seen: all }); row('s', b.z1, m + ALLEY / 2, b.x1, D, { shops: 1, seen: all });
  row('n', b.z0, b.x0, b.x1, D, { seen: ['n', 's', 'e', 'w'] });
  row('e', b.x1, b.z0 + D, b.z1 - D, D, { seen: ['e', 'w'] });
}
{ // South-east: apartments with an alley straight through.
  const b = block(0, 1), m = (b.z0 + b.z1) / 2;
  row('n', b.z0, b.x0, b.x1, D, { shops: 0.5, seen: all, min: 3 });
  row('s', b.z1, b.x0, b.x1, D, { seen: all, min: 3 });
  row('e', b.x1, b.z0 + D, m - ALLEY / 2, D, { seen: all }); row('e', b.x1, m + ALLEY / 2, b.z1 - D, D, { seen: all });
  row('w', b.x0, b.z0 + D, m - ALLEY / 2, D, { seen: all }); row('w', b.x0, m + ALLEY / 2, b.z1 - D, D, { seen: all });
}
{ // South-west: the park, with a few houses at the far end.
  const b = block(1, 1);
  row('w', b.x0, b.z0 + 6, b.z1 - 6, 10, { seen: all, min: 1, max: 2 });
}
/** Petrol station lot, north-west block. */
export const GAS = (() => { const b = block(1, 0); return { ...b, cx: (b.x0 + b.x1) / 2 + 4, cz: b.z1 - 17 }; })();
{ const b = block(1, 0); row('n', b.z0, b.x0, b.x1, D, { seen: all }); row('w', b.x0, b.z0 + D, b.z1 - 16, D, { seen: all, max: 3 }); }
export const PARK = (() => { const b = block(1, 1); return { x0: b.x0 + 11, x1: b.x1, z0: b.z0, z1: b.z1 }; })();
/** Clerk's hut at the petrol station. */
export const HUT = { x: GAS.cx - 2, z: GAS.z0 + D + 5.5, w: 12, d: 7, h: 3.6 };

// ---- addresses ----
/** Middle of a building's front, `out` metres in front of the wall. */
export function front(b: Building, out: number, along = 0): [number, number] {
  const [ox, oz] = OUT[b.face];
  return [b.x + ox * (b.w / 2 + out) + Math.abs(oz) * along, b.z + oz * (b.d / 2 + out) + Math.abs(ox) * along];
}
export const DOOR_ALONG = 0;
function street(b: Building) {
  const [x, z] = front(b, WALK_W + HALF);
  let best = '', far = Infinity;
  if (b.face === 'e' || b.face === 'w') for (const r of NS_ROADS) { const d = Math.abs(r.x - x); if (d < far) { far = d; best = r.name; } }
  else for (const r of EW_ROADS) { const d = Math.abs(r.z - z); if (d < far) { far = d; best = r.name; } }
  return best;
}
/** House number: rises going south or west, odd on one side and even on the other, as on the map. */
export function houseNumber(b: Building) {
  const ns = b.face === 'e' || b.face === 'w', along = ns ? b.z - LIMITS.z0 : LIMITS.x1 - b.x;
  return Math.max(1, Math.floor(along / 6)) * 2 + (b.face === 'e' || b.face === 's' ? 1 : 0);
}
export const addressOf = (b: Building) => `${houseNumber(b)} ${street(b)}`;

export const ADDRESSES: Address[] = (() => {
  const homes = buildings.filter((b) => !b.shop && front(b, 1)[0] > wx && front(b, 1)[0] < ex), out: Address[] = [], used = new Set<string>();
  // Spread them out: take the farthest building from those already chosen each time.
  let next = homes.reduce((p, b) => (Math.hypot(b.x + 50, b.z + 30) < Math.hypot(p.x + 50, p.z + 30) ? b : p));
  while (out.length < 10) {
    const [x, z] = front(next, 0.9), label = addressOf(next);
    if (!used.has(label)) { used.add(label); out.push({ id: out.length, label, x, z, face: next.face, building: next.id }); }
    const taken = out.map((a) => a);
    next = homes.filter((b) => !taken.some((a) => a.building === b.id) && !used.has(addressOf(b)))
      .reduce((p, b) => { const s = (q: Building) => Math.min(...taken.map((a) => Math.hypot(a.x - q.x, a.z - q.z))); return s(b) > s(p) ? b : p; });
  }
  return out;
})();

// ---- street furniture ----
export interface Lamp extends Spot { post: boolean }
export const lamps: Lamp[] = [];
const nearCross = (v: number, list: number[], r: number) => list.some((c) => Math.abs(c - v) < r);
const nsx = NS_ROADS.map((r) => r.x), ewz = EW_ROADS.map((r) => r.z), CURBSIDE = HALF + 0.55;
for (const r of NS_ROADS) {
  let side = 1;
  for (let z = TOWN.z0 + 13; z < TOWN.z1 - 6; z += 16.5) { if (nearCross(z, ewz, HALF + 2)) continue; side = -side; lamps.push({ x: r.x + side * CURBSIDE, z, yaw: side > 0 ? 0 : Math.PI, post: true }); }
}
for (const r of EW_ROADS) {
  let side = 1;
  for (let x = TOWN.x0 + 13; x < TOWN.x1 - 6; x += 16.5) { if (nearCross(x, nsx, HALF + 2)) continue; side = -side; lamps.push({ x, z: r.z + side * CURBSIDE, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2, post: true }); }
}
/** Covered cars at the kerb. They are all covered. Nobody has asked why. */
export const parked: Spot[] = [];
for (const [x, z, ns] of [[-28.45, -33, 1], [-28.45, 30, 1], [-88.45, -30, 1], [-95.55, 24, 1], [-88.45, 41, 1], [-148.45, -20, 1], [-155.55, 37, 1], [-60, -65.55, 0], [-72, 58.45, 0], [-118, 65.55, 0], [-52, 3.55, 0], [-124, -3.55, 0], [-128, 3.55, 0], [-61, -33, 1]] as const) parked.push({ x, z, yaw: (ns ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.05 });
export const trees: (Spot & { scale: number })[] = [];
for (let i = 0; i < 60 && trees.length < 22; i++) {
  const x = PARK.x0 + 3 + rnd() * (PARK.x1 - PARK.x0 - 6), z = PARK.z0 + 3 + rnd() * (PARK.z1 - PARK.z0 - 6);
  const cx = (PARK.x0 + PARK.x1) / 2, cz = (PARK.z0 + PARK.z1) / 2;
  if (Math.abs(x - cx) < 2.6 || Math.abs(z - cz) < 2.6 || Math.hypot(x - cx, z - cz) < 6 || trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4.5)) continue;
  trees.push({ x, z, yaw: rnd() * 6.28, scale: 0.8 + rnd() * 0.5 });
}
