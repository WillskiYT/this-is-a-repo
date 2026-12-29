import * as THREE from 'three';
import { SHOPS } from '../../../shared/town';
import { canvasTexture } from '../../textures';
import type { Uv } from './geo';

const COND = '"Barlow Condensed", "Arial Narrow", sans-serif';
type G = CanvasRenderingContext2D;
let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const rect = (g: G, c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const fitText = (g: G, s: string, x: number, y: number, max: number, size: number, color: string, font = COND, weight = 700, align: CanvasTextAlign = 'center') => {
  g.font = `${weight} ${size}px ${font}`; const w = g.measureText(s).width;
  if (w > max) g.font = `${weight} ${Math.floor((size * max) / w)}px ${font}`;
  g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(s, x, y);
};
const grime = (g: G, x: number, y: number, w: number, h: number, n: number) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(20,16,10,${rnd() * 0.12})`; const a = x + rnd() * w; g.fillRect(a, y + rnd() * h * 0.5, 1 + rnd() * 3, Math.min(h, 10 + rnd() * h * 0.5)); } };

/** Every sign in town on one sheet, so they all draw together. */
export class SignSheet {
  private c = document.createElement('canvas'); private g: G; private x = 4; private y = 4; private row = 0; private seen = new Map<string, Uv>();
  constructor(readonly size = 2048) { this.c.width = this.c.height = size; this.g = this.c.getContext('2d')!; this.g.fillStyle = '#222'; this.g.fillRect(0, 0, size, size); }
  add(key: string, w: number, h: number, draw: (g: G, w: number, h: number) => void): Uv {
    const had = this.seen.get(key);
    if (had) return had;
    if (this.x + w + 4 > this.size) { this.x = 4; this.y += this.row + 6; this.row = 0; }
    if (this.y + h > this.size) throw new Error('The sign sheet is full');
    const { x, y } = this, g = this.g;
    g.save(); g.beginPath(); g.rect(x - 2, y - 2, w + 4, h + 4); g.clip(); g.translate(x, y); draw(g, w, h); g.restore();
    this.x += w + 6; this.row = Math.max(this.row, h);
    const s = this.size, uv = { u0: x / s, u1: (x + w) / s, v0: 1 - (y + h) / s, v1: 1 - y / s };
    this.seen.set(key, uv);
    return uv;
  }
  texture() { const t = new THREE.CanvasTexture(this.c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }

  shop(i: number) {
    const s = SHOPS[i];
    return this.add('shop' + i, 660, 92, (g, w, h) => {
      rect(g, s.bg, -4, -4, w + 8, h + 8); g.strokeStyle = s.fg; g.globalAlpha = 0.5; g.lineWidth = 2; g.strokeRect(6, 6, w - 12, h - 12); g.globalAlpha = 1;
      fitText(g, s.name, w / 2, h * 0.41, w * 0.7, 60, s.fg); fitText(g, s.sub, w / 2, h * 0.82, w * 0.6, 21, s.fg, COND, 600); grime(g, 0, 0, w, h, 40);
    });
  }
  street(name: string) {
    return this.add('st' + name, 330, 66, (g, w, h) => { rect(g, '#123c6d', -4, -4, w + 8, h + 8); g.strokeStyle = '#eef1ea'; g.lineWidth = 3; g.strokeRect(5, 5, w - 10, h - 10); fitText(g, name.toUpperCase(), w / 2, h * 0.54, w - 40, 48, '#f3f5ee'); });
  }
  number(n: string) {
    return this.add('no' + n, 74, 46, (g, w, h) => { rect(g, '#15181c', -4, -4, w + 8, h + 8); g.strokeStyle = '#d9cfae'; g.lineWidth = 2; g.strokeRect(3, 3, w - 6, h - 6); fitText(g, n, w / 2, h * 0.55, w - 14, 36, '#f4ecd2'); });
  }
  plate(key: string, lines: string[], bg: string, fg: string, w: number, h: number, sizes?: number[], font = COND) {
    return this.add(key, w, h, (g) => {
      rect(g, bg, -4, -4, w + 8, h + 8); g.strokeStyle = fg; g.lineWidth = Math.max(2, h * 0.02); g.strokeRect(6, 6, w - 12, h - 12);
      const s = sizes ?? lines.map(() => (h * 0.72) / lines.length), sum = s.reduce((a, b) => a + b, 0); let y = (h - sum) / 2;
      lines.forEach((l, i) => { fitText(g, l, w / 2, y + s[i] * 0.54, w - 34, s[i] * 0.92, fg, font); y += s[i]; });
      grime(g, 0, 0, w, h, w / 14);
    });
  }
}

/** Upstairs windows: 4 by 4 panes. Row 0 to 1 have someone home. */
export const PANES: [number, number] = [4, 4];
export const paneSheet = () => canvasTexture(1024, 1024, (g) => {
  const S = 256;
  const cell = (i: number, f: () => void) => { g.save(); g.translate((i % 4) * S, Math.floor(i / 4) * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); f(); g.restore(); };
  const room = (wall: string, top: string) => { const r = g.createRadialGradient(128, 60, 10, 128, 100, 230); r.addColorStop(0, top); r.addColorStop(1, wall); g.fillStyle = r; g.fillRect(0, 0, S, S); };
  const curtain = (c: string, l: number, r: number) => { for (const [a, b] of [[0, l], [S - r, S]]) for (let x = a; x < b; x += 9) { g.fillStyle = c; g.fillRect(x, 0, 9, S); g.fillStyle = `rgba(0,0,0,${0.1 + 0.28 * Math.abs(Math.sin(x * 0.21))})`; g.fillRect(x, 0, 9, S); } };
  const blinds = (c: string, to: number) => { for (let y = 0; y < to; y += 10) { rect(g, c, 0, y, S, 8); rect(g, 'rgba(0,0,0,.35)', 0, y + 7, S, 3); } };
  // Lit
  cell(0, () => { room('#8a6238', '#ffe2b0'); rect(g, '#5c4128', 150, 150, 80, 106); curtain('#c9a574', 52, 50); });
  cell(1, () => { room('#a07a46', '#fff0cc'); rect(g, '#6d3d2a', 40, 60, 54, 40); rect(g, '#d8c79c', 46, 66, 42, 28); g.fillStyle = '#2c1d12'; g.beginPath(); g.arc(170, 168, 22, 0, 7); g.fill(); g.fillRect(140, 186, 62, 80); });
  cell(2, () => { room('#b08a58', '#ffe9c4'); blinds('#e4c792', 256); });
  cell(3, () => { room('#c49a62', '#ffd9a0'); curtain('#e8b878', 128, 128); });
  cell(4, () => { room('#1d2c4c', '#5f86d8'); rect(g, '#bcd2ff', 96, 128, 74, 44); rect(g, '#0a0f1a', 0, 200, S, 56); curtain('#1a2236', 40, 60); });            // someone else is awake: television
  cell(5, () => { room('#94703e', '#ffe6b6'); rect(g, '#4b3a22', 0, 200, S, 60); for (let i = 0; i < 6; i++) rect(g, ['#5b7a3c', '#7b8f45'][i % 2], 60 + i * 20, 150 - (i % 3) * 18, 16, 60); rect(g, '#7a4a2a', 60, 200, 130, 30); });
  cell(6, () => { room('#a37e50', '#fff0d2'); blinds('#f0dcb2', 120); rect(g, '#6b5136', 60, 180, 140, 80); });
  cell(7, () => { room('#7c5530', '#ffd08c'); curtain('#9c4f3a', 84, 84); });
  // Dark
  for (let i = 8; i < 16; i++) cell(i, () => {
    const r = g.createLinearGradient(0, 0, S, S); r.addColorStop(0, '#2a313c'); r.addColorStop(1, '#0b0e13'); g.fillStyle = r; g.fillRect(0, 0, S, S);
    if (i % 4 === 0) curtain('#59564f', 60, 58); if (i % 4 === 1) blinds('#6a6862', 256); if (i % 4 === 2) curtain('#4a4238', 128, 128); if (i === 11) blinds('#5f5d58', 110);
    if (i === 15) { for (const [x, y, rot] of [[128, 90, 0.5], [128, 150, -0.4]] as const) { g.save(); g.translate(x, y); g.rotate(rot); rect(g, '#6d5636', -160, -17, 320, 34); g.restore(); } }
  });
});

/** Back walls of the shops, painted flat. The window shader turns them into rooms with depth. */
export const SHOP_ROWS = 9;
export const shopSheet = () => canvasTexture(512, 256 * SHOP_ROWS, (g) => {
  const W = 512, H = 256;
  const at = (i: number, bg: string, f: () => void) => { g.save(); g.translate(0, i * H); g.beginPath(); g.rect(0, 0, W, H); g.clip(); rect(g, bg, 0, 0, W, H); f(); const s = g.createLinearGradient(0, 0, 0, H); s.addColorStop(0, 'rgba(255,255,255,.12)'); s.addColorStop(0.5, 'rgba(0,0,0,0)'); s.addColorStop(1, 'rgba(0,0,0,.45)'); g.fillStyle = s; g.fillRect(0, 0, W, H); g.restore(); };
  const shelves = (x: number, w: number, y0: number, rows: number, hues: string[]) => { rect(g, '#3a3630', x, y0, w, rows * 40); for (let r = 0; r < rows; r++) { const y = y0 + r * 40; for (let i = x; i < x + w - 6;) { const b = 4 + rnd() * 9, h = 15 + rnd() * 15; rect(g, hues[Math.floor(rnd() * hues.length)], i, y + 34 - h, b - 1, h); rect(g, `rgba(30,24,18,${0.25 + rnd() * 0.45})`, i, y + 34 - h, b - 1, h); rect(g, 'rgba(255,250,235,.4)', i + 1, y + 34 - h * 0.62, b - 3, h * 0.2); i += b; } rect(g, '#d8d5cc', x, y + 34, w, 4); } };
  at(0, '#bcd3d3', () => { rect(g, '#2d7f95', 0, 60, W, 14); for (let i = 0; i < 9; i++) { const x = 10 + i * 56; rect(g, '#eef1f1', x, 112, 50, 130); rect(g, '#aeb8ba', x, 112, 50, 22); g.fillStyle = '#7e8a8d'; g.beginPath(); g.arc(x + 25, 180, 19, 0, 7); g.fill(); g.fillStyle = i === 4 ? '#2b62ff' : '#1a2529'; g.beginPath(); g.arc(x + 25, 180, 14, 0, 7); g.fill(); rect(g, '#d2402f', x + 36, 118, 7, 7); } fitText(g, 'DO NOT ASK WHAT IS IN MACHINE 5', 256, 32, 470, 28, '#1d4c5a'); });
  at(1, '#8c2f2a', () => { rect(g, '#f0e2c2', 0, 0, W, 96); for (let i = 0; i < 4; i++) { rect(g, '#1e1b18', 14 + i * 126, 12, 112, 70); for (let l = 0; l < 5; l++) rect(g, '#e9dcb8', 22 + i * 126, 22 + l * 11, 40 + rnd() * 50, 4); } rect(g, '#cfd4d6', 0, 150, W, 14); rect(g, '#a7adb0', 0, 164, W, 92); for (let i = 0; i < 9; i++) { rect(g, '#c23a33', 20 + i * 56, 186, 34, 12); rect(g, '#d9dcdd', 34 + i * 56, 198, 6, 60); } rect(g, '#2b2b2b', 330, 112, 40, 38); rect(g, '#e8b44c', 100, 120, 60, 30); });
  at(2, '#57503f', () => { shelves(0, W, 14, 2, ['#8a6a35', '#b38b45', '#4e5b63', '#7b3b2b', '#c9b27a']); for (let i = 0; i < 4; i++) { rect(g, '#15171a', 20 + i * 126, 116, 92, 60); rect(g, '#2d3b4a', 26 + i * 126, 122, 72, 48); } for (let i = 0; i < 5; i++) { g.fillStyle = ['#a7531f', '#742618', '#c98d2f'][i % 3]; g.beginPath(); g.ellipse(50 + i * 100, 218, 18, 24, 0, 0, 7); g.fill(); rect(g, '#2a1a10', 47 + i * 100, 150, 6, 60); } });
  at(3, '#c9cdd6', () => { for (let i = 0; i < 6; i++) { rect(g, '#f3f3f0', 12 + i * 84, 60, 74, 180); rect(g, '#aeb9cc', 12 + i * 84, 60, 74, 10); for (let y = 90; y < 230; y += 26) rect(g, '#d9dce2', 14 + i * 84, y, 70, 3); } fitText(g, 'EVERYTHING MUST GO (AGAIN)', 256, 30, 480, 34, '#b3222c'); });
  at(4, '#e9b9c9', () => { shelves(20, 470, 20, 2, ['#e0457f', '#7d2de0', '#f2c230', '#2bb3c0', '#f26a3d', '#d0202f']); for (let i = 0; i < 4; i++) { rect(g, '#3b2c33', 30 + i * 122, 150, 70, 60); rect(g, '#f7f1ee', 22 + i * 122, 196, 86, 12); rect(g, '#5a4650', 60 + i * 122, 208, 8, 48); } });
  at(5, '#e4e2d6', () => shelves(0, W, 8, 6, ['#d8302c', '#f0b71f', '#1f7a45', '#2467c4', '#e8772e', '#7a3fa0', '#f2f0e8']));
  at(6, '#2c1846', () => { shelves(0, W, 20, 3, ['#9b4dff', '#3fe0c5', '#ff4fa3', '#ffd84d', '#4d8bff']); rect(g, '#b77bff', 0, 4, W, 6); rect(g, '#1a1029', 0, 170, W, 90); rect(g, '#7af2d8', 0, 168, W, 4); });
  at(7, '#a69c84', () => { for (let i = 0; i < 5; i++) { rect(g, '#6e7568', 10 + i * 60, 90, 52, 160); for (let y = 0; y < 4; y++) { rect(g, '#565c52', 14 + i * 60, 96 + y * 38, 44, 33); rect(g, '#b7bbae', 30 + i * 60, 110 + y * 38, 12, 4); } } rect(g, '#5b3d22', 330, 170, 170, 90); rect(g, '#efeada', 350, 150, 60, 20); rect(g, '#efeada', 430, 140, 44, 30); });
  at(8, '#dfe3e2', () => { shelves(0, 330, 8, 6, ['#d8302c', '#f0b71f', '#1f7a45', '#2467c4', '#e8772e', '#f2f0e8']); rect(g, '#1b1e20', 350, 20, 150, 200); for (let y = 0; y < 4; y++) for (let i = 0; i < 9; i++) rect(g, ['#4aa3d9', '#d94a4a', '#58b368', '#e9c34a'][(i + y) % 4], 356 + i * 16, 34 + y * 46, 11, 32); });
});

/** Front doors: four paint jobs side by side. */
export const doorSheet = () => canvasTexture(1024, 512, (g) => {
  ['#3b4a3e', '#5b2622', '#22364f', '#3d3027'].forEach((c, i) => {
    g.save(); g.translate(i * 256, 0); rect(g, c, 0, 0, 256, 512);
    const panel = (x: number, y: number, w: number, h: number) => { rect(g, 'rgba(0,0,0,.45)', x, y, w, h); rect(g, 'rgba(255,255,255,.13)', x + 4, y + 4, w - 4, h - 4); rect(g, c, x + 5, y + 5, w - 12, h - 12); rect(g, 'rgba(0,0,0,.12)', x + 5, y + 5, w - 12, h - 12); };
    if (i < 3) { rect(g, '#0d1116', 40, 40, 176, 90); rect(g, '#46525e', 46, 46, 76, 78); rect(g, '#333d47', 132, 46, 78, 78); } else panel(36, 40, 184, 90);
    panel(36, 160, 84, 130); panel(136, 160, 84, 130); panel(36, 330, 84, 140); panel(136, 330, 84, 140);
    rect(g, '#b99a4c', 92, 300, 72, 14); g.fillStyle = '#d9bd70'; g.beginPath(); g.arc(224, 312, 9, 0, 7); g.fill();
    for (let k = 0; k < 160; k++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.16})`; g.fillRect(rnd() * 256, rnd() * 512, 1.5, rnd() * 60); }
    const s = g.createLinearGradient(0, 400, 0, 512); s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(1, 'rgba(0,0,0,.4)'); g.fillStyle = s; g.fillRect(0, 400, 256, 112);
    g.restore();
  });
});

/** Colour of the haze where the street meets the sky. */
export const HAZE = new THREE.Color(0x141c2b);
/** The night all around: stars, thin cloud, a moon and the bigger town nobody can afford to live in. */
export const skyTexture = (moon: THREE.Vector3) => canvasTexture(4096, 1024, (g, w, h) => {
  // Covers the upper half of the sky only: v = 0 at the horizon, 1 straight up.
  const s = g.createLinearGradient(0, h, 0, 0); s.addColorStop(0, '#1b2435'); s.addColorStop(0.1, '#161f31'); s.addColorStop(0.35, '#0c1426'); s.addColorStop(1, '#050a16'); g.fillStyle = s; g.fillRect(0, 0, w, h);
  const gl = g.createLinearGradient(0, h, 0, h * 0.72); gl.addColorStop(0, 'rgba(150,92,48,.3)'); gl.addColorStop(1, 'rgba(150,92,48,0)'); g.fillStyle = gl; g.fillRect(0, h * 0.72, w, h * 0.28);
  for (let i = 0; i < 1500; i++) { const y = rnd() * h * 0.86, r = rnd() ** 6 * 1.5 + 0.45, k = 1 / Math.max(0.12, Math.sin((y / h) * Math.PI * 0.5)); g.fillStyle = `rgba(${200 + rnd() * 55},${210 + rnd() * 40},255,${0.2 + rnd() * 0.75})`; g.beginPath(); g.ellipse(rnd() * w, y, r * Math.min(k, 6), r, 0, 0, 7); g.fill(); }
  const mx = ((Math.atan2(moon.z, moon.x) / (2 * Math.PI) + 1) % 1) * w, my = h * (1 - Math.asin(moon.y) / (Math.PI / 2)), kx = 1 / Math.cos(Math.asin(moon.y)), R = 17;
  g.save(); g.translate(mx, my); g.scale(kx * (w / 4 / h), 1);
  const halo = g.createRadialGradient(0, 0, R, 0, 0, 210); halo.addColorStop(0, 'rgba(150,180,235,.42)'); halo.addColorStop(0.25, 'rgba(110,145,215,.13)'); halo.addColorStop(1, 'rgba(90,130,210,0)'); g.fillStyle = halo; g.fillRect(-220, -220, 440, 440);
  g.fillStyle = '#f2f4ff'; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); g.fillStyle = 'rgba(120,135,170,.4)'; for (const [x, y, r] of [[-5, -4, 5], [6, 2, 4], [-2, 7, 3.4], [4, -9, 2.6]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  g.restore();
  for (let i = 0; i < 46; i++) { const x = rnd() * w, y = h * (0.35 + rnd() * 0.5), l = 160 + rnd() * 460; for (const o of [-w, 0, w]) { const c = g.createRadialGradient(0, 0, 0, 0, 0, l); c.addColorStop(0, `rgba(70,86,118,${0.05 + rnd() * 0.09})`); c.addColorStop(1, 'rgba(70,86,118,0)'); g.save(); g.translate(x + o, y); g.scale(1, 0.1 + rnd() * 0.08); g.fillStyle = c; g.fillRect(-l, -l, l * 2, l * 2); g.restore(); } }
  // Far roofs, in two layers.
  for (const [tone, top, lit] of [['#131b2a', 0.115, 0.05], ['#0c121d', 0.075, 0.09]] as const) for (let x = 0; x < w;) {
    const b = 26 + rnd() * 70, t = h * top * (0.45 + rnd() * 0.75), y = h - t; rect(g, tone, x, y, b + 1, t);
    if (rnd() < 0.2) rect(g, tone, x + b / 2, y - 26, 3, 26);
    if (rnd() < 0.12) { rect(g, tone, x + b * 0.3, y - 22, 4, 22); rect(g, tone, x + b * 0.55, y - 22, 4, 22); g.fillStyle = tone; g.beginPath(); g.ellipse(x + b * 0.45, y - 30, 17, 15, 0, 0, 7); g.fill(); }
    for (let wy = y + 6; wy < h - 4; wy += 8) for (let wx = x + 5; wx < x + b - 5; wx += 8) if (rnd() < lit) rect(g, rnd() < 0.7 ? 'rgba(255,205,130,.75)' : 'rgba(190,215,255,.6)', wx, wy, 3, 4);
    x += b;
  }
});
/** Small copy of the same sky for reflections. */
export function skyLight(moon: THREE.Vector3) {
  const w = 64, h = 32, d = new Float32Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const el = ((j + 0.5) / h - 0.5) * Math.PI, az = ((i + 0.5) / w - 0.5) * Math.PI * 2, y = Math.sin(el), x = Math.cos(el) * Math.cos(az), z = Math.cos(el) * Math.sin(az);
    const up = Math.max(0, y), band = Math.exp(-((el / 0.22) ** 2)), m = Math.max(0, x * moon.x + y * moon.y + z * moon.z) ** 60 * 3;
    const lit = band * (0.35 + 0.65 * Math.max(0, Math.sin(az * 9)) ** 6);
    const c = y > -0.05 ? [0.05 + 0.03 * up + lit * 0.5 + m, 0.075 + 0.05 * up + lit * 0.32 + m, 0.13 + 0.1 * up + lit * 0.18 + m * 1.15] : [0.03, 0.027, 0.024];
    d.set([...c, 1], (j * w + i) * 4);
  }
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
