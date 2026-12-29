export type Quality = 'low' | 'medium' | 'high';
export interface Settings {
  name: string; sensitivity: number; fov: number; volume: number; quality: Quality; shake: boolean; invertY: boolean;
  /** Lower the graphics by itself when the game runs slowly. Off once the player picks a level. */
  autoQuality: boolean;
}
const KEY = 'bbcc.settings';
const DEFAULTS: Settings = { name: '', sensitivity: 1, fov: 78, volume: 0.7, quality: 'medium', shake: true, invertY: false, autoQuality: true };

function load(): Settings {
  const out = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k];
    }
  } catch { /* unreadable settings: use the defaults */ }
  if (!['low', 'medium', 'high'].includes(out.quality)) out.quality = 'medium';
  return out;
}
export const settings = load();
const listeners: (() => void)[] = [];
export const onSettings = (f: () => void) => { listeners.push(f); };
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window */ }
  listeners.forEach((f) => f());
}
