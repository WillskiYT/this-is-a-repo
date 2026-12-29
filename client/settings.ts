export type Quality = 'low' | 'medium' | 'high';
export interface Graphics {
  /** Pixels drawn, as a share of the screen. */
  scale: number;
  /** Lights that cast shadows: none, a few, more, all with fine edges. */
  shadows: number;
  /** Edge smoothing samples. */
  aa: number;
  /** Glow around bright things. */
  bloom: boolean;
  /** Extra lights, dust, light beams and street clutter: 0 bare, 1 normal, 2 everything. */
  detail: number;
  /** How far the town is drawn, in metres. */
  view: number;
}
export const PRESETS: Record<Quality, Graphics> = {
  low: { scale: 0.7, shadows: 0, aa: 0, bloom: false, detail: 0, view: 90 },
  medium: { scale: 1, shadows: 1, aa: 2, bloom: true, detail: 1, view: 150 },
  high: { scale: 1.5, shadows: 3, aa: 4, bloom: true, detail: 2, view: 240 },
};
export interface Settings extends Graphics {
  name: string; sensitivity: number; fov: number; volume: number; shake: boolean; invertY: boolean; showFps: boolean;
  quality: Quality | 'custom';
  /** Lower the graphics by itself when the game runs slowly. Off once the player picks a level. */
  autoQuality: boolean;
}
const KEY = 'bbcc.settings';
const DEFAULTS: Settings = {
  name: '', sensitivity: 1, fov: 78, volume: 0.7, shake: true, invertY: false, showFps: false, quality: 'medium', autoQuality: true, ...PRESETS.medium,
};

function load(): Settings {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k];
    }
  } catch { /* unreadable settings: use the defaults */ }
  if (!['low', 'medium', 'high', 'custom'].includes(out.quality)) out.quality = 'medium';
  if (out.quality !== 'custom') Object.assign(out, PRESETS[out.quality]);
  return out;
}
export const settings = load();
const listeners: (() => void)[] = [];
export const onSettings = (f: () => void) => { listeners.push(f); };
function store() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window */ }
  listeners.forEach((f) => f());
}
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) { settings[k] = v; store(); }
/** Switch to a ready-made graphics level. */
export function setPreset(q: Quality, auto = false) { Object.assign(settings, PRESETS[q], { quality: q, autoQuality: auto }); store(); }
/** Change one graphics option by hand. Matching a level again selects that level. */
export function setGraphics<K extends keyof Graphics>(k: K, v: Graphics[K]) {
  const g: Graphics = settings;
  g[k] = v;
  settings.autoQuality = false;
  settings.quality = (Object.keys(PRESETS) as Quality[]).find((q) => (Object.keys(PRESETS[q]) as (keyof Graphics)[]).every((n) => PRESETS[q][n] === g[n])) ?? 'custom';
  store();
}
