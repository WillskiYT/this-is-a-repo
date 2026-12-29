import { cleanCode, type JoinError, type PeerInfo } from '../shared/protocol';
import { onSettings, setSetting, settings, type Quality } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ERRORS: Record<JoinError | 'unreachable' | 'replaced', string> = {
  not_found: 'No warehouse has that code. Check it with your friend.',
  full: 'That warehouse already has two people on shift.',
  busy: 'Too many warehouses are open. Try again in a bit.',
  bad_request: 'That code did not work. Codes are four letters.',
  unreachable: 'Could not reach the game server. Is it still running?',
  replaced: 'You opened this shift in another tab, so this one clocked out.',
};

/** The address friends use, when the launcher opened this page on the host's own computer. */
const publicParam = new URLSearchParams(location.search).get('public') ?? '';
export const PUBLIC = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(publicParam) ? publicParam : null;

export class Ui {
  onCreate: (name: string) => void = () => {};
  onJoin: (name: string, code: string) => void = () => {};
  onResume = () => {};
  onLeave = () => {};
  private noticeTimer = 0;

  constructor() {
    const name = $<HTMLInputElement>('name'), code = $<HTMLInputElement>('code');
    name.value = settings.name;
    code.value = cleanCode(new URLSearchParams(location.search).get('room'));
    name.onchange = () => setSetting('name', name.value.trim());
    code.oninput = () => { code.value = cleanCode(code.value); this.error(''); };
    $('create').onclick = () => { setSetting('name', name.value.trim()); this.onCreate(name.value); };
    $('card').onsubmit = (e) => {
      e.preventDefault();
      if ($('clockin').hidden) return;
      setSetting('name', name.value.trim());
      if (code.value.length === 4) this.onJoin(name.value, code.value);
      else if (document.activeElement === name && !code.value) this.onCreate(name.value);
      else { this.error(ERRORS.bad_request); code.focus(); }
    };
    $('resume').onclick = () => this.onResume();
    $('leave').onclick = () => this.onLeave();
    $('copy').onclick = async () => {
      const url = `${PUBLIC ?? location.origin}/?room=${$('roomcode').textContent}`;
      let ok = false;
      try { await navigator.clipboard.writeText(url); ok = true; } catch { /* shown below */ }
      $('copy').textContent = ok ? 'Copied' : 'Read out the code';
      setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1800);
    };

    const range = (id: string, key: 'sensitivity' | 'fov' | 'volume', show: (v: number) => string) => {
      const el = $<HTMLInputElement>(id), out = el.nextElementSibling as HTMLOutputElement;
      const paint = () => { el.value = String(settings[key]); out.textContent = show(settings[key]); };
      el.oninput = () => setSetting(key, Number(el.value));
      onSettings(paint); paint();
    };
    range('s-sens', 'sensitivity', (v) => v.toFixed(2));
    range('s-fov', 'fov', (v) => `${v}°`);
    range('s-vol', 'volume', (v) => `${Math.round(v * 100)}%`);
    const q = $<HTMLSelectElement>('s-quality'); q.value = settings.quality; q.onchange = () => { setSetting('autoQuality', false); setSetting('quality', q.value as Quality); };
    onSettings(() => { q.value = settings.quality; });
    for (const [id, key] of [['s-shake', 'shake'], ['s-invert', 'invertY']] as const) {
      const el = $<HTMLInputElement>(id); el.checked = settings[key]; el.onchange = () => setSetting(key, el.checked);
    }
  }

  progress(k: number) { $('bar').style.setProperty('--p', `${Math.round(k * 100)}%`); $('loadtext').textContent = k < 0.5 ? 'Unlocking the warehouse' : k < 1 ? 'Dusting the gummy bears' : 'Letting your eyes adjust'; }
  loadFailed(msg: string) { $('loadtext').textContent = msg; }
  error(s: string) { $('error').textContent = s; }
  fail(e: keyof typeof ERRORS) { this.busy(false); this.error(ERRORS[e]); }
  busy(b: boolean) { for (const id of ['create', 'join']) $<HTMLButtonElement>(id).disabled = b; }

  screen(s: 'loading' | 'clockin' | 'paused' | 'playing') {
    $('desk').hidden = s === 'playing';
    $('hud').hidden = s !== 'playing';
    $('loading').hidden = s !== 'loading';
    $('clockin').hidden = s !== 'clockin';
    $('paused').hidden = s !== 'paused';
    $('settings').hidden = $('controls').hidden = s === 'loading';
    if (s === 'clockin') this.busy(false);
  }
  room(code: string, peers: PeerInfo[], me: number) {
    $('roomcode').textContent = code;
    const list = $('crew');
    list.replaceChildren(...[0, 1].map((i) => {
      const p = peers.find((x) => x.slot === i), li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
      a.textContent = p ? p.name : 'Open position'; b.textContent = !p ? 'send the code' : i === me ? 'you' : p.connected ? 'on shift' : 'reconnecting';
      li.append(a, b);
      return li;
    }));
  }
  prompt(key: string, text: string) {
    const el = $('prompt'), want = key + text;
    if (el.dataset.v === want) return;
    el.dataset.v = want;
    el.replaceChildren();
    if (!text) return;
    const b = document.createElement('b'); b.textContent = key; el.append(b, text);
  }
  line(s: string) { const el = $('line'); if (el.textContent !== s) el.textContent = s; }
  notice(s: string, seconds = 3) {
    const el = $('notice'); el.textContent = s; el.classList.add('on');
    clearTimeout(this.noticeTimer); this.noticeTimer = window.setTimeout(() => el.classList.remove('on'), seconds * 1000);
  }
  tag(cls: string) { const d = document.createElement('div'); d.className = cls; d.style.display = 'none'; $('tags').append(d); return d; }
}
