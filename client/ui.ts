import { LINE } from '../shared/config';
import type { Task } from '../shared/line';
import { cleanCode, type JoinError, type PeerInfo } from '../shared/protocol';
import { DIRECT } from './net';
import { TownMap, type MapMarkers } from './map';
import { onSettings, setGraphics, setPreset, setSetting, settings, type Graphics, type Quality } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, from: ParentNode = document) => [...from.querySelectorAll<T>(sel)];
function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', props: object = {}): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  return Object.assign(el, props);
}
const show = (el: HTMLElement, on: boolean) => { if (el.hidden === on) el.hidden = !on; };
const write = (el: Element, s: string) => { if (el.textContent !== s) el.textContent = s; };

const ERRORS: Record<JoinError | 'unreachable' | 'replaced', string> = {
  not_found: 'No warehouse has that code. Check it with your friend.',
  full: 'That warehouse already has two people on shift.',
  busy: 'Too many warehouses are open. Try again in a bit.',
  bad_request: 'That code did not work. Codes are four letters.',
  unreachable: DIRECT ? 'Could not connect. Check your internet and try again. Some school and work networks block it.' : 'Could not reach the game server. Is it still running?',
  ended: 'The night is over: your friend closed the game.',
  replaced: 'You opened this shift in another tab, so this one clocked out.',
};

/** The address friends use, when the launcher opened this page on the host's own computer. */
const publicParam = new URLSearchParams(location.search).get('public') ?? '';
export const PUBLIC = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(publicParam) ? publicParam : null;

export type Screen = 'loading' | 'clockin' | 'paused' | 'playing';
export interface Job { address: string; done: number; need: number; total: number }
export interface Meter { title: string; value?: number; from?: number; to?: number; lanes?: number[]; lane?: number; text?: string }
type Panel = 'shift' | 'settings' | 'controls';

const LEVELS: [Quality | 'auto', string, string][] = [
  ['auto', 'Auto', 'Medium, or low if the game gets slow'], ['low', 'Low', 'Fastest, softer picture'],
  ['medium', 'Medium', 'Fine on most laptops'], ['high', 'High', 'Best looking, wants a strong graphics card'],
];
type Choice = [value: number, name: string];
const OPTIONS: { key: keyof Graphics; name: string; cost: string; choices?: Choice[]; range?: [number, number, number, (v: number) => string] }[] = [
  { key: 'scale', name: 'Sharpness', cost: 'Slows the game down the most', range: [0.5, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`] },
  { key: 'shadows', name: 'Shadows', cost: 'Costs a lot', choices: [[0, 'Off'], [1, 'Some'], [2, 'More'], [3, 'Fine']] },
  { key: 'aa', name: 'Smooth edges', cost: 'Costs some, mostly on older computers', choices: [[0, 'Off'], [2, 'On'], [4, 'Best']] },
  { key: 'view', name: 'View distance', cost: 'Costs some, only outdoors', range: [60, 240, 10, (v) => `${v} m`] },
  { key: 'detail', name: 'Detail', cost: 'Dust, light beams and street clutter. Costs some', choices: [[0, 'Bare'], [1, 'Normal'], [2, 'Full']] },
  { key: 'bloom', name: 'Glow', cost: 'Soft light around lamps. Costs a little' },
];

export class Ui {
  onSolo: (name: string) => void = () => {};
  onCreate: (name: string) => void = () => {};
  onJoin: (name: string, code: string) => void = () => {};
  onResume = () => {};
  onLeave = () => {};
  onInvite = () => {};
  onVanHome = () => {};
  private noticeTimer = 0;
  private current: Screen = 'loading';
  private panel: Panel | null = null;
  private pausedAt = 0;
  private solo = false;
  private leaveTimer = 0;
  private chart: TownMap | null = null;
  private seen = { hint: '', drive: '', job: '', fps: '', todo: '', meter: '' };

  constructor() {
    if (DIRECT) write($('invitebox').querySelector('.note')!, 'Your friend opens the link, or picks Join a friend and types the code. The night runs in this tab, so keep it open.');
    const name = $<HTMLInputElement>('name'), code = $<HTMLInputElement>('code');
    name.value = settings.name;
    code.value = cleanCode(new URLSearchParams(location.search).get('room'));
    const saveName = () => setSetting('name', name.value.trim());
    name.onchange = saveName;
    code.oninput = () => { code.value = cleanCode(code.value); this.error(''); };
    const join = () => {
      saveName();
      if (code.value.length === 4) this.onJoin(name.value, code.value);
      else { this.error(ERRORS.bad_request); code.focus(); }
    };
    $('solo').onclick = () => { saveName(); this.onSolo(name.value); };
    $('create').onclick = () => { saveName(); this.onCreate(name.value); };
    // Enter in the name box only means "done typing", unless an invite link already filled in the code.
    $('card').onsubmit = (e) => {
      e.preventDefault();
      if (this.current !== 'clockin') return;
      if (document.activeElement === name && !code.value) { saveName(); $('solo').focus(); } else join();
    };
    $('resume').onclick = $('continue').onclick = () => this.onResume();
    $('leave').onclick = () => {
      // A solo night is not kept anywhere, so ask once more.
      if (this.solo && !this.leaveTimer) {
        write($('leave'), 'Leave and lose tonight?');
        this.leaveTimer = window.setTimeout(() => this.disarm(), 4000);
        return;
      }
      this.disarm(); this.onLeave();
    };
    $('vanhome').onclick = () => { this.onVanHome(); this.say($('vanhome'), 'It is in the bay'); };
    $('invite').onclick = () => {
      if (this.solo) this.onInvite(); else void this.copy();
      this.open('shift');
      $('copy').focus({ preventScroll: true });
    };
    $('copy').onclick = () => void this.copy();
    for (const b of $$('[data-panel]')) b.onclick = () => {
      const p = b.dataset.panel as Panel;
      this.open(this.panel === p && this.current === 'clockin' ? null : p);
    };
    $('t-video').onclick = () => this.tab('video');
    $('t-game').onclick = () => this.tab('game');
    this.tab('video');
    this.buildGraphics();

    const range = (id: string, key: 'sensitivity' | 'fov' | 'volume', text: (v: number) => string) =>
      this.range($<HTMLInputElement>(id), () => settings[key], (v) => setSetting(key, v), text);
    range('s-sens', 'sensitivity', (v) => v.toFixed(2));
    range('s-fov', 'fov', (v) => `${v}°`);
    range('s-vol', 'volume', (v) => `${Math.round(v * 100)}%`);
    for (const [id, key] of [['s-shake', 'shake'], ['s-invert', 'invertY']] as const) {
      const el = $<HTMLInputElement>(id); el.checked = settings[key]; el.onchange = () => setSetting(key, el.checked);
    }
    addEventListener('keydown', (e) => this.key(e));
  }

  // ---- settings ----
  private range(el: HTMLInputElement, get: () => number, set: (v: number) => void, text: (v: number) => string) {
    const out = el.nextElementSibling as HTMLOutputElement;
    const paint = () => {
      const v = get(), lo = Number(el.min), hi = Number(el.max);
      el.value = String(v); el.setAttribute('aria-valuetext', text(v)); write(out, text(v));
      el.style.setProperty('--p', `${((v - lo) / (hi - lo)) * 100}%`);
    };
    el.oninput = () => set(Math.round(Number(el.value) * 1000) / 1000);
    onSettings(paint); paint();
  }

  private buildGraphics() {
    const levels = $('levels'), pictures: [HTMLCanvasElement, Quality | 'auto'][] = [];
    for (const [id, name, text] of LEVELS) {
      const l = make('label'), i = make('input', '', { type: 'radio', name: 'level', value: id }), pic = make('canvas'), t = make('span');
      t.append(make('b', name), make('small', text));
      i.onchange = () => { if (id === 'auto') setPreset('medium', true); else setPreset(id); };
      l.append(i, pic, t); levels.append(l); pictures.push([pic, id]);
    }
    const rows: (() => void)[] = [];
    for (const o of OPTIONS) {
      const title = make('span', o.name); title.append(make('small', o.cost));
      if (o.range) {
        const [min, max, step, text] = o.range, row = make('label', '', { className: 'opt' }), i = make('input', '', { type: 'range' });
        Object.assign(i, { min: String(min), max: String(max), step: String(step) });
        row.append(title, i, make('output')); $('gfx').append(row);
        this.range(i, () => settings[o.key] as number, (v) => setGraphics(o.key, v as never), text);
      } else if (o.choices) {
        const row = make('div', '', { className: 'opt' }), set = make('div', '', { className: 'seg' });
        set.setAttribute('role', 'radiogroup'); set.setAttribute('aria-label', o.name);
        const radios = o.choices.map(([v, n]) => {
          const l = make('label'), i = make('input', '', { type: 'radio', name: `g-${o.key}`, value: String(v) });
          i.onchange = () => setGraphics(o.key, v as never);
          l.append(i, make('span', n)); set.append(l);
          return [i, v] as const;
        });
        rows.push(() => radios.forEach(([i, v]) => { i.checked = settings[o.key] === v; }));
        row.append(title, set); $('gfx').append(row);
      } else {
        const row = make('label', '', { className: 'opt' }), i = make('input', '', { type: 'checkbox' });
        i.onchange = () => setGraphics(o.key, i.checked as never);
        rows.push(() => { i.checked = !!settings[o.key]; });
        row.append(title, i); $('gfx').append(row);
      }
    }
    const row = make('label', '', { className: 'opt' }), title = make('span', 'FPS counter'), i = make('input', '', { type: 'checkbox', id: 's-fps' });
    title.append(make('small', 'Pictures per second, in the corner. Free')); row.append(title, i); $('gfx').append(row);
    i.onchange = () => setSetting('showFps', i.checked);

    let drawn = '';
    const paint = () => {
      const { quality, autoQuality } = settings, on = quality === 'custom' ? 'custom' : autoQuality ? 'auto' : quality;
      for (const r of $$<HTMLInputElement>('input', levels)) r.checked = r.value === on;
      write($('mix'), on === 'custom' ? 'Custom. You picked your own mix below. Choose a level above to start over.'
        : on === 'auto' ? `Auto is using ${quality} right now.` : 'Change anything below to make your own mix.');
      $('mix').classList.toggle('custom', on === 'custom');
      rows.forEach((f) => f());
      i.checked = settings.showFps;
      const auto = quality === 'custom' ? 'medium' : quality;
      if (drawn !== auto) { drawn = auto; pictures.forEach(([c, id]) => bear(c, id === 'auto' ? auto : id)); }
    };
    onSettings(paint); paint();
  }

  private tab(t: 'video' | 'game') {
    for (const [id, on] of [['video', t === 'video'], ['game', t === 'game']] as const) {
      const b = $(`t-${id}`); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
      show($(`s-${id}`), on);
    }
    // The picture stays clear while you judge the graphics.
    $('desk').dataset.tab = t;
    $('p-settings').scrollTop = 0;
  }

  // ---- menu ----
  private open(p: Panel | null) {
    const was = this.panel;
    this.panel = p;
    show($('panel'), !!p);
    for (const n of ['shift', 'settings', 'controls'] as const) show($(`p-${n}`), n === p);
    $('desk').dataset.panel = p ?? '';
    for (const b of $$('[data-panel]', $('card'))) b.setAttribute('aria-expanded', String(b.dataset.panel === p));
    if (!p || p === was) return;
    $(`p-${p}`).scrollTop = 0;
    if (was && innerWidth <= 840) $('panel').scrollIntoView({ block: 'start' });      // stacked below the list on narrow windows
  }
  private disarm() { clearTimeout(this.leaveTimer); this.leaveTimer = 0; write($('leave'), 'Leave shift'); }
  private say(el: HTMLElement, s: string) {
    const was = (el.dataset.name ??= el.textContent!);
    write(el, s);
    clearTimeout(Number(el.dataset.timer)); el.dataset.timer = String(window.setTimeout(() => write(el, was), 1800));
  }
  private async copy() {
    const url = `${PUBLIC ? PUBLIC + '/' : location.origin + location.pathname}?room=${$('roomcode').textContent}`;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { /* shown below */ }
    this.say($('copy'), ok ? 'Copied' : 'Read out the code');
  }

  /** Arrow keys walk the list and the open sheet. Left and right move between them. */
  private key(e: KeyboardEvent) {
    if (this.current === 'playing' || this.current === 'loading' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (e.repeat) return;
      e.preventDefault();
      if (!$('continue').hidden) { this.resuming(false); return; }
      if (this.current === 'clockin') { const p = this.panel; this.open(null); if (p) $$(`[data-panel=${p}]`, $('clockin'))[0].focus(); return; }
      // The same key press that opened the menu must not close it again.
      if (performance.now() - this.pausedAt > 350) this.onResume();
      return;
    }
    if (e.key === 'Enter' && (e.target as HTMLInputElement).type === 'checkbox') { (e.target as HTMLInputElement).click(); return; }
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 0, ArrowLeft: 0 }[e.key];
    if (step === undefined || !$('continue').hidden) return;
    const at = document.activeElement as HTMLInputElement, inPanel = $('panel').contains(at), typing = at.id === 'name' || at.id === 'code';
    if (step) {
      e.preventDefault();
      const list = this.stops(inPanel ? $('panel') : $('card')), i = list.findIndex((x) => x === at || this.sameGroup(x, at));
      const to = i < 0 ? list[step > 0 ? 0 : list.length - 1] : list[(i + step + list.length) % list.length];
      to?.focus(); to?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (typing || at.type === 'range' || at.type === 'radio') return;
    const right = e.key === 'ArrowRight';
    if (at.getAttribute('role') === 'tab') {
      const other = $(at.id === 't-video' ? 't-game' : 't-video');
      if (right === (at.id === 't-video')) { e.preventDefault(); other.click(); other.focus(); return; }
    }
    if (right && !inPanel) {
      const own = at.dataset?.panel as Panel | undefined;
      if (own) this.open(own);
      const first = this.stops($('panel'))[0];
      if (this.panel && first) { e.preventDefault(); first.focus(); }
    } else if (!right && inPanel) { e.preventDefault(); ($$(`[data-panel=${this.panel}]`, $(this.current)).find((b) => b.offsetParent) ?? $('resume')).focus(); }
  }
  private sameGroup(a: HTMLElement, b: HTMLElement) { return a instanceof HTMLInputElement && b instanceof HTMLInputElement && a.type === 'radio' && b.type === 'radio' && a.name === b.name; }
  /** Everything the arrow keys stop at: a group of choices counts once. */
  private stops(root: HTMLElement) {
    return $$<HTMLInputElement>('button, input', root).filter((x) => x.offsetParent && !x.disabled && x.tabIndex >= 0
      && (x.type !== 'radio' || x.checked || (!root.querySelector(`input[name="${x.name}"]:checked`) && root.querySelector(`input[name="${x.name}"]`) === x)));
  }

  progress(k: number) { $('bar').style.setProperty('--p', `${Math.round(k * 100)}%`); $('loadtext').textContent = k < 0.5 ? 'Unlocking the warehouse' : k < 1 ? 'Dusting the gummy bears' : 'Letting your eyes adjust'; }
  loadFailed(msg: string) { $('loadtext').textContent = msg; }
  error(s: string) { write($('error'), s); }
  fail(e: keyof typeof ERRORS) { this.busy(false); this.error(ERRORS[e]); }
  busy(b: boolean) { for (const id of ['solo', 'create', 'join']) $<HTMLButtonElement>(id).disabled = b; }

  screen(s: Screen) {
    const was = this.current;
    this.current = s;
    show($('desk'), s !== 'playing');
    show($('hud'), s === 'playing');
    show($('loading'), s === 'loading');
    show($('clockin'), s === 'clockin');
    show($('paused'), s === 'paused');
    $('desk').dataset.screen = s;
    this.disarm();
    this.resuming(false);
    if (s === 'playing' || s === was) return;
    this.open(s === 'paused' ? 'shift' : null);
    if (s === 'clockin') {
      this.busy(false);
      ($<HTMLInputElement>('code').value ? $('join') : $('solo')).focus({ preventScroll: true });
    }
    if (s === 'paused') { this.pausedAt = performance.now(); $('resume').focus({ preventScroll: true }); }
  }
  /** The browser holds on to the mouse for about a second after Esc. */
  resuming(on: boolean) {
    if ($('continue').hidden === !on) return;
    show($('continue'), on);
    show($('card'), !on);
    show($('panel'), !on && !!this.panel);
    $('desk').classList.toggle('resuming', on);
    ($(on ? 'continue' : 'resume') as HTMLElement).focus({ preventScroll: true });
  }

  room(code: string, peers: PeerInfo[], me: number, solo: boolean) {
    this.solo = solo;
    write($('roomcode'), solo ? '' : code);
    const others = peers.filter((p) => p.slot !== me), away = others.find((p) => !p.connected), full = others.some((p) => p.connected);
    show($('invitebox'), !solo);
    show($('invite'), !full);
    write($('state'), solo ? 'The night waits until you are back.' : away ? `The night is stopped until ${away.name} is back.`
      : full ? 'The night keeps going while this is open.' : 'Nobody has joined yet. The night keeps going.');
    $('crew').replaceChildren(...(solo ? peers.filter((p) => p.slot === me) : [0, 1].map((i) => peers.find((x) => x.slot === i))).map((p) => {
      const li = make('li');
      if (!p) li.className = 'empty';
      li.append(make('span', p ? p.name : 'Open position'), make('span', !p ? 'send the code' : p.slot === me ? 'you' : p.connected ? 'on shift' : 'reconnecting'));
      return li;
    }));
  }

  // ---- playing ----
  prompt(key: string, text: string) {
    const el = $('prompt'), want = key + text;
    if (el.dataset.v === want) return;
    el.dataset.v = want;
    el.replaceChildren();
    if (text) el.append(make('kbd', key), text);
  }
  line(s: string) { write($('line'), s); }
  notice(s: string, seconds = 3) {
    const el = $('notice'); el.textContent = s; el.classList.add('on');
    clearTimeout(this.noticeTimer); this.noticeTimer = window.setTimeout(() => el.classList.remove('on'), seconds * 1000);
  }
  tag(cls: string) { const d = make('div', '', { className: cls }); d.style.display = 'none'; $('tags').append(d); return d; }

  /** Where the next boxes go. Also fills in the pause menu. */
  job(j: Job | null) {
    const key = JSON.stringify(j);
    if (key === this.seen.job) return;
    const last = this.seen.job;
    this.seen.job = key;
    const el = $('job');
    show(el, !!j);
    show($$('.drop')[0], !!j);
    if (!j) return;
    const total = j.total ? `${j.total} delivered tonight` : 'None delivered yet';
    write(el.querySelector('strong')!, j.address); write($('to'), j.address);
    el.querySelector('.boxes')!.replaceChildren(...Array.from({ length: j.need }, (_, i) => make('i', '', { className: i < j.done ? 'done' : '' })));
    write(el.querySelector('em')!, total);
    write($('count'), `${j.done} of ${j.need} boxes dropped off. ${total}.`);
    if (last && last !== 'null') { el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); }
  }
  /** What the production line needs from you, most urgent first. */
  todo(list: Task[]) {
    const key = list.map((t) => t.level + t.text).join('|');
    if (key === this.seen.todo) return;
    this.seen.todo = key;
    show($('todo'), list.length > 0);
    $('todo').replaceChildren(...list.map((t) => make('li', t.text, { className: ['', 'soon', 'now'][t.level] })));
  }
  /** The one reading that matters at the post you are working: a bar with a green zone, or three lanes. */
  meter(m: Meter | null) {
    const el = $('meter'), pct = (v: number) => `${Math.round(Math.min(1, Math.max(0, v)) * 1000) / 10}%`, key = m ? JSON.stringify(m) : '';
    if (key === this.seen.meter) return;
    this.seen.meter = key;
    show(el, !!m);
    if (!m) return;
    write(el.querySelector('b')!, m.title); write(el.querySelector('span')!, m.text ?? '');
    const bar = el.querySelector('.bar') as HTMLElement, lanes = el.querySelector('.lanes') as HTMLElement;
    show(bar, m.value !== undefined); show(lanes, !!m.lanes);
    if (m.value !== undefined) { bar.style.setProperty('--p', pct(m.value)); bar.style.setProperty('--a', pct(m.from ?? 0)); bar.style.setProperty('--w', pct((m.to ?? 0) - (m.from ?? 0))); }
    m.lanes?.forEach((v, i) => { const l = lanes.children[i] as HTMLElement; l.style.setProperty('--f', pct(v)); l.classList.toggle('here', i === m.lane); l.classList.toggle('ok', v >= LINE.pour.full); });
  }
  drive(d: { kmh: number; reverse: boolean; lights: boolean; seat: 0 | 1 } | null) {
    const v = d ? Math.round(Math.abs(d.kmh)) : 0, key = d ? `${v}|${d.reverse}|${d.lights}|${d.seat}` : '';
    if (key === this.seen.drive) return;
    this.seen.drive = key;
    const el = $('drive');
    show(el, !!d);
    if (!d) return;
    write(el.querySelector('b')!, String(v));
    el.classList.toggle('reverse', d.reverse);
    el.classList.toggle('rider', d.seat === 1);
    const u = el.querySelector('u')!; write(u, d.lights ? 'Lights on' : 'Lights off'); u.classList.toggle('on', d.lights);
  }
  hint(lines: [key: string, text: string][]) {
    const key = lines.join('|');
    if (key === this.seen.hint) return;
    this.seen.hint = key;
    $('hint').replaceChildren(...lines.flatMap(([k, t]) => { const dt = make('dt'); dt.append(make('kbd', k)); return [dt, make('dd', t)]; }));
  }
  charge(k: number) {
    const el = $('charge');
    show(el, k > 0);
    if (k > 0) { el.style.setProperty('--p', `${Math.min(1, k) * 100}%`); el.classList.toggle('full', k >= 1); }
  }
  fps(n: number | null) {
    const s = n === null ? '' : `${Math.round(n)} fps`;
    if (s === this.seen.fps) return;
    this.seen.fps = s; show($('fps'), !!s); write($('fps'), s);
  }
  map(on: boolean, m?: MapMarkers) {
    show($('map'), on); $('job').style.visibility = on ? 'hidden' : '';      // the address is on the map
    if (!on || !m) return;
    this.chart ??= new TownMap(...($$<HTMLCanvasElement>('canvas', $('map')) as [HTMLCanvasElement, HTMLCanvasElement]));
    this.chart.draw(m);
  }
}

/** A gummy bear drawn the way each level would show it: blocky, smooth, or with all the trimmings. */
function bear(c: HTMLCanvasElement, q: Quality) {
  const n = { low: 26, medium: 64, high: 168 }[q], g = c.getContext('2d')!;
  c.width = c.height = n; c.dataset.q = q;
  g.scale(n / 100, n / 100);
  const dot = (x: number, y: number, rx: number, ry = rx) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
  if (q !== 'low') {
    const s = g.createRadialGradient(50, 91, 2, 50, 91, 40);
    s.addColorStop(0, q === 'high' ? 'rgba(20,40,110,.75)' : 'rgba(38,35,27,.4)'); s.addColorStop(1, 'rgba(38,35,27,0)');
    g.save(); g.translate(0, 91); g.scale(1, 0.16); g.translate(0, -91); g.fillStyle = s; g.fillRect(0, 40, 100, 100); g.restore();
  }
  const f = g.createLinearGradient(25, 8, 70, 92);
  f.addColorStop(0, q === 'low' ? '#2b5fd6' : '#4c8dff'); f.addColorStop(0.5, '#1d53dd'); f.addColorStop(1, q === 'high' ? '#2f86ff' : '#143a9e');
  g.fillStyle = f;
  for (const x of [32, 68]) { dot(x, 15, 9); dot(x, 82, 12, 9); }
  dot(28, 53, 9, 7); dot(72, 53, 9, 7); dot(50, 63, 24, 25); dot(50, 28, 23, 20);
  g.fillStyle = 'rgba(8,20,80,.55)'; dot(42, 26, 2.6); dot(58, 26, 2.6); dot(50, 33, 4, 2.8);
  if (q === 'high') {
    g.fillStyle = 'rgba(140,195,255,.5)'; dot(50, 70, 13, 9);
    g.fillStyle = 'rgba(255,255,255,.85)'; dot(39, 17, 6, 3); dot(37, 53, 3.4, 7); dot(30, 11.5, 2.6, 1.8);
  } else if (q === 'medium') { g.fillStyle = 'rgba(255,255,255,.45)'; dot(39, 17, 6, 3); }
}
