import { RepeatWrapping } from 'three';
import { canvasTexture } from '../textures';

const paper = (g: CanvasRenderingContext2D, w: number, h: number, tone = '#e9e2cf') => {
  g.fillStyle = tone; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(90,70,30,${Math.random() * 0.05})`; g.fillRect(Math.random() * w, Math.random() * h, Math.random() * 40, 1); }
};
const text = (g: CanvasRenderingContext2D, s: string, x: number, y: number, font: string, color = '#22201a', align: CanvasTextAlign = 'center') => {
  g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y);
};
const COND = '"Barlow Condensed", "Arial Narrow", sans-serif', TYPE = '"Courier Prime", "Courier New", monospace';

export const permit = () => canvasTexture(512, 660, (g, w, h) => {
  paper(g, w, h);
  g.strokeStyle = '#2b4a3a'; g.lineWidth = 10; g.strokeRect(22, 22, w - 44, h - 44); g.lineWidth = 2; g.strokeRect(36, 36, w - 72, h - 72);
  text(g, 'CANDY PERMIT', w / 2, 120, `700 66px ${COND}`, '#2b4a3a');
  text(g, '(REAL)', w / 2, 168, `600 40px ${COND}`, '#2b4a3a');
  const rows = ['HOLDER:  Blue Bear Candy Co.', 'PRODUCT: Candy', 'IS IT CANDY?  [x] yes  [ ] no', 'HOURS:   2:13 AM only', 'ISSUED BY: The Government', 'VALID:   Very'];
  rows.forEach((r, i) => text(g, r, 64, 250 + i * 44, `400 24px ${TYPE}`, '#22201a', 'left'));
  g.save(); g.translate(360, 560); g.rotate(-0.24); g.strokeStyle = g.fillStyle = '#a3262a'; g.globalAlpha = 0.8; g.lineWidth = 5;
  g.strokeRect(-110, -42, 220, 70); text(g, 'APPROVED-ISH', 0, 12, `700 38px ${COND}`, '#a3262a'); g.restore();
});
export const poster = (big: string[], small: string, bg: string, fg = '#f3ead2') => canvasTexture(512, 720, (g, w, h) => {
  paper(g, w, h, bg);
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, h * 0.72, w, h * 0.28);
  big.forEach((l, i) => text(g, l, w / 2, 170 + i * 108, `700 112px ${COND}`, fg));
  g.font = `600 34px ${COND}`;
  const words = small.split(' '); let line = ''; let y = h * 0.8;
  for (const word of words) { if (g.measureText(line + word).width > w - 90) { text(g, line.trim(), w / 2, y, `600 34px ${COND}`, fg); line = ''; y += 42; } line += word + ' '; }
  text(g, line.trim(), w / 2, y, `600 34px ${COND}`, fg);
});
export const incidentBoard = () => canvasTexture(900, 420, (g, w, h) => {
  g.fillStyle = '#e8e9e4'; g.fillRect(0, 0, w, h); g.fillStyle = '#1d5c3b'; g.fillRect(0, 0, w, 96);
  text(g, 'WORKPLACE SAFETY', w / 2, 70, `700 68px ${COND}`, '#fff');
  text(g, 'DAYS SINCE LAST INCIDENT', 48, 190, `600 48px ${COND}`, '#222', 'left');
  text(g, 'DAYS SINCE LAST INSPECTION', 48, 330, `600 48px ${COND}`, '#222', 'left');
  for (const [y, v] of [[126, '0'], [266, 'what']] as const) { g.fillStyle = '#16181a'; g.fillRect(640, y, 210, 96); text(g, v, 745, y + 72, `700 76px ${COND}`, '#f2c230'); }
});
export const label = (lines: string[], bg: string, fg: string, w = 512, h = 256) => canvasTexture(w, h, (g) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = fg; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
  const size = Math.min(96, (h - 70) / lines.length);
  lines.forEach((l, i) => {
    g.font = `700 ${size}px ${COND}`;
    const fit = Math.floor(size * Math.min(1, (w - 70) / g.measureText(l).width));
    text(g, l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.02 + fit * 0.34, `700 ${fit}px ${COND}`, fg);
  });
});
export const hazardStripes = () => {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#d9a514'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#17181a';
    for (let i = -1; i < 3; i++) { g.beginPath(); g.moveTo(i * 64, 128); g.lineTo(i * 64 + 32, 128); g.lineTo(i * 64 + 160, 0); g.lineTo(i * 64 + 128, 0); g.fill(); }
    for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(110,105,95,${Math.random() * 0.5})`; g.fillRect(Math.random() * 128, Math.random() * 128, Math.random() * 7, 1.5); }
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
};

/** Seven-segment display. Bits a..g. */
const SEG: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
export function drawClock(g: CanvasRenderingContext2D, minutes: number, colon: boolean) {
  const { width: w, height: h } = g.canvas;
  g.fillStyle = '#080303'; g.fillRect(0, 0, w, h);
  const hr = Math.floor(minutes / 60) % 24, mi = Math.floor(minutes) % 60, h12 = hr % 12 || 12;
  const digit = (ch: string, x: number) => {
    const W = 74, H = 148, y = 34, t = 17, s: Record<string, number[]> = {
      a: [x + t, y, W - 2 * t, t], g: [x + t, y + H / 2 - t / 2, W - 2 * t, t], d: [x + t, y + H - t, W - 2 * t, t],
      f: [x, y + t * 0.6, t, H / 2 - t * 0.9], b: [x + W - t, y + t * 0.6, t, H / 2 - t * 0.9], e: [x, y + H / 2 + t * 0.3, t, H / 2 - t * 0.9], c: [x + W - t, y + H / 2 + t * 0.3, t, H / 2 - t * 0.9],
    };
    for (const k of 'abcdefg') { g.fillStyle = SEG[ch]?.includes(k) ? '#ff3a22' : '#1f0705'; const [a, b, c, d] = s[k]; g.fillRect(a, b, c, d); }
  };
  if (h12 >= 10) digit('1', 26); else digit(' ', 26);
  digit(String(h12 % 10), 124);
  g.fillStyle = colon ? '#ff3a22' : '#1f0705'; g.fillRect(218, 78, 18, 18); g.fillRect(218, 124, 18, 18);
  digit(String(Math.floor(mi / 10)), 256); digit(String(mi % 10), 354);
  text(g, hr < 12 ? 'AM' : 'PM', 476, 180, `700 48px ${COND}`, '#ff3a22');
}
