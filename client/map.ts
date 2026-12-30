import { ADDRESSES, addressOf, buildings, EW_ROADS, GAS, HUT, LIMITS, NS_ROADS, PARK, ROAD_W, TOWN, trees, WALK_W } from '../shared/town';

export interface MapSpot { x: number; z: number; yaw: number }
export interface MapMarkers { van: MapSpot; me: MapSpot; friend: MapSpot | null; targets: { x: number; z: number; label: string }[] }

const K = 7.6, PAD = 34, FOOT = 92;                 // canvas pixels per metre, margin, title strip
const W = Math.round((LIMITS.x1 - LIMITS.x0) * K) + PAD * 2, H = Math.round((LIMITS.z1 - LIMITS.z0) * K) + PAD * 2 + FOOT;
const X = (x: number) => PAD + (x - LIMITS.x0) * K, Y = (z: number) => PAD + (z - LIMITS.z0) * K;
const COND = '"Barlow Condensed", "Arial Narrow", sans-serif', TYPE = '"Courier Prime", "Courier New", monospace';
const INK = '#29405c', BLOCK = '#d9d0b4', PAPER = '#ece5cf', PEN = '#c3202b';

/** The folded paper map in the van. The print is drawn once; only the pen marks and markers move. */
export class TownMap {
  private g: CanvasRenderingContext2D;
  constructor(print: HTMLCanvasElement, marks: HTMLCanvasElement) {
    for (const c of [print, marks]) { c.width = W; c.height = H; }
    draw(print.getContext('2d')!);
    this.g = marks.getContext('2d')!;
  }

  draw(m: MapMarkers) {
    const g = this.g;
    g.clearRect(0, 0, W, H);
    m.targets.forEach((t) => this.cross(t));
    this.van(m.van);
    if (m.friend) this.person(m.friend, '#b8860b', '#f2b10a');
    this.person(m.me, '#0f3488', '#2f6bff');
  }
  /** A shaky pen cross with a ring, and the address written next to it. */
  private cross(t: MapMarkers['targets'][number]) {
    const g = this.g, x = X(t.x), y = Y(t.z);
    g.strokeStyle = PEN; g.lineCap = 'round'; g.lineWidth = 8;
    g.beginPath(); g.moveTo(x - 17, y - 15); g.quadraticCurveTo(x + 2, y - 2, x + 16, y + 18); g.moveTo(x + 18, y - 17); g.quadraticCurveTo(x + 1, y + 2, x - 15, y + 16); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.ellipse(x, y, 40, 36, 0.3, -0.4, 5.75); g.stroke();
    g.font = `700 42px ${TYPE}`;
    const w = g.measureText(t.label).width, left = x + 54 + w > W - PAD, tx = left ? x - 54 - w : x + 54, ty = Math.min(H - FOOT - PAD, Math.max(PAD + 40, y + 13));
    g.fillStyle = 'rgba(236,229,207,.88)'; g.fillRect(tx - 8, ty - 36, w + 16, 48);
    g.fillStyle = PEN; g.fillText(t.label, tx, ty);
  }
  private van(v: MapSpot) {
    const g = this.g;
    g.save(); g.translate(X(v.x), Y(v.z)); g.rotate(-v.yaw);
    g.fillStyle = '#fff'; g.strokeStyle = '#17181a'; g.lineWidth = 5;
    g.lineJoin = 'round'; g.fillRect(-15, -34, 30, 66); g.strokeRect(-15, -34, 30, 66);
    g.fillStyle = '#17181a'; g.beginPath(); g.moveTo(-10, -13); g.lineTo(-8, -23); g.lineTo(8, -23); g.lineTo(10, -13); g.fill();
    g.restore();
  }
  private person(p: MapSpot, edge: string, fill: string) {
    const g = this.g;
    g.save(); g.translate(X(p.x), Y(p.z)); g.rotate(-p.yaw);
    g.beginPath(); g.moveTo(0, -29); g.lineTo(18, 17); g.lineTo(0, 8); g.lineTo(-18, 17); g.closePath();
    g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.lineWidth = 11; g.stroke(); g.strokeStyle = edge; g.lineWidth = 5; g.stroke(); g.fillStyle = fill; g.fill();
    g.restore();
  }
}

function draw(g: CanvasRenderingContext2D) {
  const rect = (x0: number, z0: number, x1: number, z1: number) => g.fillRect(X(x0), Y(z0), (x1 - x0) * K, (z1 - z0) * K);
  const text = (s: string, x: number, y: number, font: string, color: string, turn = 0, align: CanvasTextAlign = 'center') => {
    g.save(); g.translate(x, y); g.rotate(turn); g.font = font; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, 0, 0); g.restore();
  };
  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  // Blocks, then roads in white with a printed edge.
  g.fillStyle = BLOCK; rect(LIMITS.x0, LIMITS.z0, LIMITS.x1, LIMITS.z1);
  const half = ROAD_W / 2, edge = half + WALK_W;
  for (const [pad, color] of [[edge, '#c4b994'], [half, '#fbf8ee']] as const) {
    g.fillStyle = color;
    for (const r of NS_ROADS) rect(r.x - pad, TOWN.z0 - (pad - half), r.x + pad, TOWN.z1 + (pad - half));
    for (const r of EW_ROADS) rect(TOWN.x0 - (pad - half), r.z - pad, TOWN.x1 + (pad - half), r.z + pad);
  }
  g.fillStyle = '#fbf8ee'; rect(TOWN.x1, -3.2, -12, 3.2);                                             // driveway
  g.fillStyle = '#b9c79a'; rect(PARK.x0, PARK.z0, PARK.x1, PARK.z1);
  g.strokeStyle = '#e9e2c6'; g.lineWidth = 16; const cx = X((PARK.x0 + PARK.x1) / 2), cy = Y((PARK.z0 + PARK.z1) / 2);
  g.beginPath(); g.moveTo(cx, Y(PARK.z0)); g.lineTo(cx, Y(PARK.z1)); g.moveTo(X(PARK.x0), cy); g.lineTo(X(PARK.x1), cy); g.stroke();
  g.fillStyle = '#8fa56c'; for (const t of trees) { g.beginPath(); g.arc(X(t.x), Y(t.z), 13 * t.scale, 0, 7); g.fill(); }

  // Buildings with their numbers, so an address can be found without asking.
  const homes = new Set(ADDRESSES.map((a) => a.building));
  g.lineWidth = 2; g.strokeStyle = '#8f8467';
  for (const b of buildings) {
    g.fillStyle = b.shop ? '#c8b98f' : homes.has(b.id) ? '#bfae83' : '#cbbf9c';
    const x = X(b.x - b.w / 2), y = Y(b.z - b.d / 2);
    g.fillRect(x, y, b.w * K, b.d * K); g.strokeRect(x, y, b.w * K, b.d * K);
  }
  for (const b of buildings) {
    const bx = X(b.x), by = Y(b.z);
    if (b.shop) {
      // The last word drops to a second line: names have to fit a small house.
      const cut = b.shop.name.lastIndexOf(' '), lines = cut < 0 ? [b.shop.name] : [b.shop.name.slice(0, cut), b.shop.name.slice(cut + 1)];
      g.font = `700 30px ${COND}`;
      const size = Math.min(30, (30 * (b.w * K - 8)) / Math.max(...lines.map((l) => g.measureText(l).width)));
      lines.forEach((l, i) => text(l, bx, by + (i - (lines.length - 1) / 2) * size, `700 ${size}px ${COND}`, '#6b1f22'));
    } else text(addressOf(b).split(' ')[0], bx, by, `600 32px ${COND}`, '#51492f');
  }
  g.fillStyle = '#bfae83'; g.fillRect(X(HUT.x - HUT.w / 2), Y(HUT.z - HUT.d / 2), HUT.w * K, HUT.d * K); g.strokeRect(X(HUT.x - HUT.w / 2), Y(HUT.z - HUT.d / 2), HUT.w * K, HUT.d * K);
  text('GAS', X(HUT.x), Y(HUT.z), `700 34px ${COND}`, '#6b1f22');
  g.setLineDash([9, 7]); g.strokeRect(X(GAS.cx) - 46, Y(GAS.cz) - 34, 92, 68); g.setLineDash([]);
  text('Maple Park', cx, cy - 74, `600 38px ${COND}`, '#4d6130');

  // The warehouse: the only thing printed in blue.
  g.fillStyle = '#1746a0'; rect(-12.3, -9.3, 12.3, 9.3);
  text('BLUE BEAR', X(0), Y(0) - 17, `700 38px ${COND}`, '#f4f0df'); text('CANDY CO.', X(0), Y(0) + 20, `700 38px ${COND}`, '#f4f0df');

  // Street names sit in the road, twice, between the crossings.
  for (const r of NS_ROADS) for (const z of [-31, 31]) text(r.name, X(r.x), Y(z), `600 44px ${COND}`, INK, -Math.PI / 2);
  for (const r of EW_ROADS) for (const x of [-62, -122]) text(r.name, X(x), Y(r.z), `600 44px ${COND}`, INK);

  // Margin: frame, title, scale, north.
  g.strokeStyle = INK; g.lineWidth = 4; g.strokeRect(PAD, PAD, W - PAD * 2, H - PAD * 2 - FOOT);
  const base = H - FOOT / 2 - 14;
  text('Town map', PAD, base, `700 60px ${COND}`, INK, 0, 'left');
  text('Numbers go up heading south and west', PAD + 236, base + 5, `400 28px ${TYPE}`, INK, 0, 'left');
  const sx = W - PAD - 130 - 50 * K;
  g.fillStyle = INK; g.fillRect(sx, base - 5, 50 * K, 4); g.fillRect(sx, base - 14, 4, 22); g.fillRect(sx + 50 * K, base - 14, 4, 22);
  text('50 m', sx + 25 * K, base + 18, `400 26px ${TYPE}`, INK);
  g.save(); g.translate(W - PAD - 40, base); g.beginPath(); g.moveTo(0, -36); g.lineTo(17, 26); g.lineTo(0, 13); g.lineTo(-17, 26); g.fill(); g.restore();
  text('N', W - PAD - 78, base, `700 44px ${COND}`, INK);

  // Folds and wear.
  const fold = (x0: number, y0: number, x1: number, y1: number, w: number, h: number) => {
    const s = g.createLinearGradient(x0, y0, x1, y1);
    s.addColorStop(0, 'rgba(60,45,15,0)'); s.addColorStop(0.47, 'rgba(60,45,15,.17)'); s.addColorStop(0.5, 'rgba(255,253,240,.75)'); s.addColorStop(0.53, 'rgba(60,45,15,.1)'); s.addColorStop(1, 'rgba(60,45,15,0)');
    g.fillStyle = s; g.fillRect(x0, y0, w, h);
  };
  for (const k of [0.25, 0.5, 0.75]) fold(W * k - 34, 0, W * k + 34, 0, 68, H);
  fold(0, H / 2 - 34, 0, H / 2 + 34, W, 68);
  let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 2600; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(90,70,30,.05)' : 'rgba(255,255,245,.08)'; g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 26, 1.5); }
  g.strokeStyle = 'rgba(110,75,30,.13)'; g.lineWidth = 9; g.beginPath(); g.arc(W * 0.86, H * 0.8, 88, 0.3, 5.6); g.stroke();   // coffee
}
