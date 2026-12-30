import type { Vector3 } from 'three';
import { DOOR, STATIONS } from '../shared/config';
import type { Note } from '../shared/line';
import { spoken, voiceId } from '../shared/voices';

type Vec = { x: number; y: number; z: number };

/** Everything but the customers' voices is synthesised. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode; private noise!: AudioBuffer;
  private fans: { gain: GainNode; tone: OscillatorNode; filter: BiquadFilterNode }[] = [];
  private breath!: { gain: GainNode; filter: BiquadFilterNode }; private room!: GainNode; private flap!: GainNode[];
  private house!: GainNode; private wind!: GainNode; private shutter!: GainNode;
  private van!: { pan: PannerNode; bus: GainNode; low: OscillatorNode; mid: OscillatorNode; engine: GainNode; tone: BiquadFilterNode; road: { gain: GainNode; filter: BiquadFilterNode }; tyres: { gain: GainNode; filter: BiquadFilterNode }; horn: GainNode };
  private gas!: GainNode; private motor!: GainNode; private pour!: GainNode; private powder!: GainNode; private simmer = 0;
  private breathT = 0; private volume = 0.7; private muffle!: BiquadFilterNode;

  constructor(private spots: { fans: Vec[]; vat: Vec; clock: Vec; curtains: Vec[] }) {}

  /** Browsers only allow sound after a click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext());
    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.out = c.createGain(); this.out.gain.value = this.volume;
    const limit = c.createDynamicsCompressor(); limit.threshold.value = -12;
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 18000;
    this.muffle.connect(limit).connect(this.out).connect(c.destination);

    this.house = c.createGain(); this.house.connect(this.muffle);
    this.room = this.loop('lowpass', 180, 0.5, 0.05, this.house).gain;
    this.wind = this.loop('lowpass', 420, 0.6, 0).gain;
    for (const f of this.spots.fans) {
      const pan = this.panner(f, 2.2, 1.1, this.house), gain = c.createGain(); gain.gain.value = 0; gain.connect(pan);
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.8 + Math.random() * 0.2;
      const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420; n.connect(filter).connect(gain); n.start();
      const tone = c.createOscillator(); tone.type = 'sawtooth'; tone.frequency.value = 58; const tg = c.createGain(); tg.gain.value = 0.16;
      const tf = c.createBiquadFilter(); tf.type = 'lowpass'; tf.frequency.value = 190; tone.connect(tf).connect(tg).connect(gain); tone.start();
      this.fans.push({ gain, tone, filter });
    }
    // Bubbling vat.
    const vat = this.panner(this.spots.vat, 1, 1.6, this.house);
    const blub = () => {
      if (!this.ctx) return;
      if (c.state === 'running' && this.simmer > 0.12) {
        const o = c.createOscillator(), g = c.createGain(), t = c.currentTime, f = 120 + Math.random() * 260;
        o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.1, t + 0.09);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 + Math.random() * 0.1, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(g).connect(vat); o.start(t); o.stop(t + 0.14);
        o.onended = () => g.disconnect();
      }
      setTimeout(blub, (60 + Math.random() * 230) / (0.35 + this.simmer * 1.3));
    };
    blub();
    // The line: gas hiss, stirring motor, syrup running, powder pouring.
    const S = STATIONS;
    this.gas = this.loop('highpass', 2600, 0.6, 0, this.panner(S.vat, 1, 1.6, this.house)).gain;
    this.pour = this.loop('bandpass', 520, 1.4, 0, this.panner(S.spout, 1, 1.6, this.house)).gain;
    this.powder = this.loop('bandpass', 3400, 0.7, 0, this.panner(S.vat, 1, 1.6, this.house)).gain;
    this.motor = c.createGain(); this.motor.gain.value = 0; const mf = c.createBiquadFilter(), mo = c.createOscillator(); mf.type = 'lowpass'; mf.frequency.value = 340; mo.type = 'sawtooth'; mo.frequency.value = 74;
    mo.connect(mf).connect(this.motor).connect(this.panner(S.motor, 1, 1.6, this.house)); mo.start();
    // Mains hum from the clock.
    const hum = c.createOscillator(), hg = c.createGain(); hum.type = 'square'; hum.frequency.value = 120; hg.gain.value = 0.012; hum.connect(hg).connect(this.panner(this.spots.clock, 0.8, 1.8, this.house)); hum.start();
    this.flap = this.spots.curtains.map((p) => { const l = this.loop('bandpass', 2300, 0.7, 0, this.panner({ ...p, y: 1.2 }, 1.2, 1.3)); return l.gain; });
    this.breath = this.loop('bandpass', 700, 1.1, 0);
    this.shutter = this.loop('bandpass', 640, 2.2, 0, this.panner({ x: DOOR.x, y: 2.4, z: 0 }, 3, 1)).gain;

    // The van: a tired diesel, tyres, road noise and a horn, all in one place that moves.
    const pan = this.panner({ x: 0, y: 1, z: 0 }, 3, 1), bus = c.createGain(); bus.connect(pan);
    const engine = c.createGain(), tone = c.createBiquadFilter(), low = c.createOscillator(), mid = c.createOscillator(), chug = c.createGain();
    engine.gain.value = 0; tone.type = 'lowpass'; tone.frequency.value = 300; tone.Q.value = 1.2;
    low.type = 'sawtooth'; mid.type = 'square'; chug.gain.value = 0.35;
    low.connect(tone); mid.connect(chug).connect(tone); tone.connect(engine).connect(bus); low.start(); mid.start();
    const horn = c.createGain(), hf = c.createBiquadFilter(); horn.gain.value = 0; hf.type = 'lowpass'; hf.frequency.value = 2400;
    for (const f of [392, 494]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(hf); o.start(); }
    hf.connect(horn).connect(pan);
    this.van = { pan, bus, low, mid, engine, tone, horn, road: this.loop('lowpass', 260, 0.7, 0, bus), tyres: this.loop('bandpass', 1500, 5, 0, bus) };
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  private panner(p: Vec, ref: number, roll: number, to: AudioNode = this.muffle) {
    const n = this.ctx!.createPanner(); n.panningModel = 'HRTF'; n.distanceModel = 'inverse'; n.refDistance = ref; n.rolloffFactor = roll;
    n.positionX.value = p.x; n.positionY.value = p.y; n.positionZ.value = p.z; n.connect(to); return n;
  }
  private loop(type: BiquadFilterType, freq: number, q: number, level: number, to?: AudioNode) {
    const c = this.ctx!, s = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
    s.buffer = this.noise; s.loop = true; filter.type = type; filter.frequency.value = freq; filter.Q.value = q; gain.gain.value = level;
    s.connect(filter).connect(gain).connect(to ?? this.muffle); s.start(); return { gain, filter };
  }
  /** Short burst of filtered noise. */
  private burst(type: BiquadFilterType, freq: number, q: number, level: number, len: number, at?: Vec) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), out = at ? this.panner(at, 1.4, 1.5) : this.muffle;
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(out); s.start(t, Math.random() * 2, len + 0.05);
    s.onended = () => { g.disconnect(); if (at) out.disconnect(); };
  }
  private tone(freq: number, to: number, level: number, len: number, type: OscillatorType = 'sine', at?: Vec, delay = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(), out = at ? this.panner(at, 1.6, 1.2) : this.muffle;
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
    o.onended = () => { g.disconnect(); if (at) out.disconnect(); };
  }
  step(speed: number, at?: Vec) {
    const k = Math.min(1, speed / 5), v = (at ? 0.5 : 0.22) * (0.4 + k);
    this.burst('lowpass', 210 + Math.random() * 70, 1, v, 0.1, at); this.burst('bandpass', 1500 + Math.random() * 700, 1.4, v * 0.22, 0.07, at);
  }
  land(k: number, at?: Vec) { this.burst('lowpass', 130, 1, 0.3 + k * 0.5, 0.18, at); }
  lever(at: Vec) { this.burst('bandpass', 900, 3, 0.8, 0.07, at); this.tone(170, 60, 0.6, 0.16, 'square', at); this.burst('highpass', 3500, 1, 0.25, 0.05, at); }
  ping(at: Vec) { this.tone(880, 880, 0.35, 0.16, 'sine', at); this.tone(1320, 1320, 0.3, 0.28, 'sine', at, 0.09); }
  mask(on: boolean) { this.burst('bandpass', on ? 1100 : 1900, 0.8, 0.3, 0.24); this.tone(on ? 160 : 230, on ? 80 : 300, 0.12, 0.12, 'triangle'); }
  crash(k: number, at: Vec) { this.burst('lowpass', 320, 0.8, 0.5 + k, 0.35, at); this.burst('bandpass', 1900, 1.2, 0.35 * k, 0.22, at); this.tone(95, 42, 0.5 * k, 0.3, 'square', at); }
  clunk(at: Vec, shut: boolean) { this.burst('lowpass', shut ? 260 : 420, 1, shut ? 0.9 : 0.5, 0.13, at); this.burst('bandpass', 1400, 4, 0.3, 0.05, at); if (shut) this.tone(120, 60, 0.4, 0.14, 'triangle', at); }
  /** Cardboard. */
  box(k: number, at: Vec) { this.burst('lowpass', 480, 0.9, 0.2 + k * 0.6, 0.12, at); this.burst('bandpass', 1200, 0.8, 0.12 + k * 0.2, 0.09, at); }
  toss(k: number) { this.burst('bandpass', 700, 0.7, 0.12 + k * 0.2, 0.2); }
  button(at: Vec) { this.tone(660, 520, 0.2, 0.07, 'square', at); this.burst('bandpass', 1800, 3, 0.3, 0.04, at); }
  /** The burner: two warbles and a rattle on the desk. */
  ring(at: Vec) {
    for (const start of [0, 0.7]) for (let i = 0; i < 8; i++) this.tone(i % 2 ? 1180 : 940, i % 2 ? 1180 : 940, 0.3, 0.07, 'square', at, start + i * 0.062);
    for (let i = 0; i < 12; i++) setTimeout(() => this.burst('bandpass', 240, 5, 0.5, 0.04, at), i * 100);
  }
  hangUp(at?: Vec) { this.burst('bandpass', 1500, 3, 0.4, 0.05, at); this.tone(425, 425, 0.12, 0.18, 'sine', at, 0.1); this.tone(425, 425, 0.12, 0.18, 'sine', at, 0.4); }
  /** Knuckles on a door, the latch, and the hinge. */
  knock(at: Vec) { for (const t of [0, 150, 300]) setTimeout(() => { this.burst('lowpass', 330, 2, 0.9, 0.08, at); this.tone(150, 90, 0.4, 0.07, 'triangle', at); }, t); }
  frontDoor(at: Vec, open: boolean, slam: boolean) {
    if (open) { this.burst('bandpass', 1300, 4, 0.5, 0.06, at); this.tone(290, 410, 0.05, 0.4, 'sawtooth', at, 0.08); return; }
    this.burst('lowpass', slam ? 420 : 260, 1, slam ? 1.5 : 0.7, slam ? 0.28 : 0.14, at); this.tone(slam ? 110 : 140, 50, slam ? 1 : 0.4, 0.2, 'triangle', at);
  }
  // ---- voices ----
  private recorded: Promise<Set<string>> | null = null; private takes = new Map<string, AudioBuffer>(); private asked = new Set<number>();
  /** One voice at the door and one on the phone: with two players both can talk at once. */
  private talking: Partial<Record<'door' | 'phone', { src: AudioBufferSourceNode; gain: GainNode; ear: AnalyserNode }>> = {}; private wave = new Float32Array(512);
  /** Fetches what someone may say, as soon as they ring. */
  async cast(who: number) {
    if (!this.ctx || this.asked.has(who)) return;
    const c = this.ctx; this.asked.add(who);
    const list = await (this.recorded ??= fetch('./assets/voices/index.json').then(async (r) => new Set<string>(r.ok ? await r.json() : []), () => new Set<string>()));
    await Promise.all(spoken(who).filter((l) => list.has(l.id)).map(async ({ id }) => {
      try { const r = await fetch(`./assets/voices/${id}.mp3`); if (r.ok) this.takes.set(id, await c.decodeAudioData(await r.arrayBuffer())); } catch { this.asked.delete(who); }      // tried again next time
    }));
  }
  /** Says a line, at a place or right in your ear. Returns how many seconds it takes. */
  say(line: 'door' | 'phone', who: number, text: string, at: Vec | null, level = 1): number {
    const take = this.takes.get(voiceId(who, text)), guess = 0.5 + text.length * 0.045;
    this.hush(line);
    if (!this.ctx || this.ctx.state !== 'running') return take?.duration ?? guess;
    if (!take) { this.mumble(who, guess, at ?? undefined, at ? level : level * 0.5); return guess; }
    const c = this.ctx, src = c.createBufferSource(), gain = c.createGain(), ear = c.createAnalyser(), out = at ? this.panner(at, 1.8, 1.1) : this.muffle;
    src.buffer = take; ear.fftSize = 512; gain.gain.value = level * 1.5; src.connect(ear);
    let last: AudioNode = ear; const extra: AudioNode[] = [];
    if (line === 'phone') for (const [type, f] of [['highpass', 420], ['lowpass', 3100], ['peaking', 1500]] as const) { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; if (type === 'peaking') b.gain.value = 7; last.connect(b); last = b; extra.push(b); }
    last.connect(gain).connect(out); src.start();
    src.onended = () => { [src, ear, gain, ...extra].forEach((n) => n.disconnect()); if (at) out.disconnect(); if (this.talking[line]?.src === src) delete this.talking[line]; };
    this.talking[line] = { src, gain, ear };
    return take.duration;
  }
  /** Cuts whoever is talking short. */
  hush(line: 'door' | 'phone') {
    const t = this.talking[line]; delete this.talking[line];
    if (t && this.ctx) { t.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015); t.src.stop(this.ctx.currentTime + 0.09); }
  }
  /** How loud a voice is right now, 0 to 1. Null when nobody talks, or only mumbles. */
  loud(line: 'door' | 'phone'): number | null {
    const t = this.talking[line];
    if (!t) return null;
    t.ear.getFloatTimeDomainData(this.wave);
    let sum = 0; for (const v of this.wave) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this.wave.length) * 5);
  }
  /** Stands in for a missing recording. `who` sets the pitch. */
  private mumble(who: number, seconds: number, at: Vec | undefined, level: number) {
    const base = [104, 236, 128, 142, 98, 214][who] ?? 130, n = Math.min(26, Math.floor(seconds / 0.13));
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.14) continue;                                    // a breath
      const f = base * (0.88 + Math.random() * 0.3) * (1 + 0.1 * Math.sin(i * 0.7));
      this.tone(f, f * (0.86 + Math.random() * 0.26), 0.3 * level, 0.11, 'sawtooth', at, i * 0.13); this.tone(f * 3.1, f * 2.7, 0.07 * level, 0.09, 'triangle', at, i * 0.13);
    }
  }
  /** While haggling: you hit the zone, hit it perfectly, missed, or that was their last word. */
  haggle(k: 'hit' | 'great' | 'miss' | 'final') {
    if (k === 'miss') { this.tone(190, 120, 0.22, 0.22, 'square'); return; }
    (k === 'hit' ? [660, 880] : [660, 880, 1320]).forEach((f, i) => this.tone(f, f, 0.13, 0.12, 'triangle', undefined, i * 0.07));
  }
  /** Paper money, counted onto a palm, then the till. */
  cash() { for (let i = 0; i < 5; i++) setTimeout(() => this.burst('highpass', 2600 + Math.random() * 900, 1, 0.2, 0.05), i * 75); [1318, 1760].forEach((f, i) => this.tone(f, f, 0.16, 0.45, 'triangle', undefined, 0.42 + i * 0.09)); }
  morning(won: boolean) { (won ? [392, 494, 587, 784] : [392, 370, 330, 247]).forEach((f, i) => this.tone(f, f, 0.18, 0.5, 'triangle', undefined, i * 0.19)); }
  notify(good: boolean) { this.tone(good ? 520 : 420, good ? 780 : 210, 0.16, 0.24, 'triangle'); }

  /** The nth bear drops into a bag: the fuller the bag, the higher the note. */
  bear(n: number, at: Vec) { const f = 520 * 2 ** (Math.min(30, n) / 24); this.tone(f * (0.98 + Math.random() * 0.04), f * 0.72, 0.13, 0.07, 'sine', at); this.burst('bandpass', 2600 + Math.random() * 900, 2, 0.12, 0.035, at); }
  /** Plastic: twisting a bag shut, and dropping it onto shredded paper. */
  bagShut(at: Vec) { for (let i = 0; i < 4; i++) setTimeout(() => this.burst('highpass', 3200 + Math.random() * 1800, 1, 0.22, 0.045, at), i * 48); }
  bagLand(at: Vec) { this.tone(150, 62, 0.55, 0.14, 'sine', at); this.burst('lowpass', 900, 0.8, 0.5, 0.12, at); this.burst('highpass', 3800, 0.8, 0.2, 0.09, at); }
  carton(k: 'flap' | 'tape' | 'stamp', at: Vec) {
    if (k === 'flap') { this.burst('lowpass', 620, 0.9, 0.55, 0.11, at); this.burst('bandpass', 1500, 1, 0.2, 0.06, at); }
    else if (k === 'tape') for (let i = 0; i < 9; i++) setTimeout(() => this.burst('bandpass', 1500 + i * 150, 1.6, 0.42, 0.075, at), i * 62);
    else { this.tone(190, 55, 0.8, 0.13, 'triangle', at); this.burst('lowpass', 420, 1, 0.7, 0.09, at); this.tone(1047, 1047, 0.1, 0.3, 'triangle', at, 0.06); this.tone(1568, 1568, 0.08, 0.4, 'triangle', at, 0.13); }
  }
  /** Short sounds from the production line. */
  line(k: Note | 'gloves' | 'take' | 'tip' | 'tray' | 'pull', at: Vec) {
    const beep = (f: number, n: number, gap = 0.16, level = 0.3) => { for (let i = 0; i < n; i++) this.tone(f, f, level, 0.11, 'square', at, i * gap); };
    switch (k) {
      case 'gloves': this.burst('bandpass', 1700, 1.2, 0.5, 0.12, at); this.tone(300, 900, 0.18, 0.09, 'triangle', at, 0.1); this.burst('highpass', 2500, 1, 0.35, 0.05, at); break;
      case 'take': case 'pull': this.burst('lowpass', 700, 0.8, 0.35, 0.14, at); break;
      case 'tip': this.burst('bandpass', 900, 0.8, 0.5, 0.45, at); this.tone(180, 90, 0.35, 0.2, 'sine', at, 0.12); break;
      case 'tray': this.burst('bandpass', 2400, 5, 0.6, 0.12, at); this.tone(740, 690, 0.12, 0.2, 'triangle', at); break;
      case 'boil': this.burst('lowpass', 900, 0.7, 1.2, 1.4, at); beep(620, 6, 0.2, 0.35); break;
      case 'jam': this.tone(90, 40, 0.6, 0.3, 'square', at); beep(480, 3); break;
      case 'cooked': beep(988, 2, 0.14); break;
      case 'ready': beep(1318, 3, 0.12); break;
      case 'hard': beep(560, 4, 0.13); break;
      case 'spill': this.burst('lowpass', 1200, 0.9, 0.7, 0.35, at); break;
      case 'bag': case 'packed': break;                                       // heard when the bag lands and the box shuts
      case 'vial': this.tone(1760, 1740, 0.14, 0.3, 'sine', at); this.tone(2637, 2620, 0.08, 0.22, 'sine', at, 0.03); break;
      case 'fizz': this.burst('highpass', 2200, 0.7, 0.9, 1.1, at); this.tone(260, 70, 0.4, 0.5, 'sawtooth', at); break;
      case 'brewed': [523, 622, 784].forEach((f, i) => this.tone(f, f, 0.15, 0.32, 'triangle', at, i * 0.09)); break;
      case 'batch': this.tone(523, 659, 0.14, 0.2, 'triangle', at); break;
      default: this.tone(300, 210, 0.2, 0.18, 'square', at);
    }
  }
  /** The van warns everyone behind it. */
  reverse(at: Vec) { this.tone(1080, 1080, 0.12, 0.34, 'square', at); }

  update(dt: number, s: { pos: Vector3; dir: Vector3; spin: number; mask: number; effort: number; foul: number; flap: number[];
    /** 0 outside, 1 inside the warehouse; how far the roller door is open and whether it moves. */
    indoors: number; door: number; doorMoving: boolean;
    line: { heat: number; gas: number; motor: number; pour: number; powder: number; slosh: number };
    van: { pos: Vec; speed: number; gas: number; skid: number; running: boolean; horn: boolean; aboard: boolean } }) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime, l = c.listener;
    if (l.positionX) {
      l.positionX.setTargetAtTime(s.pos.x, t, 0.02); l.positionY.setTargetAtTime(s.pos.y, t, 0.02); l.positionZ.setTargetAtTime(s.pos.z, t, 0.02);
      l.forwardX.setTargetAtTime(s.dir.x, t, 0.02); l.forwardY.setTargetAtTime(s.dir.y, t, 0.02); l.forwardZ.setTargetAtTime(s.dir.z, t, 0.02);
    } else { l.setPosition(s.pos.x, s.pos.y, s.pos.z); l.setOrientation(s.dir.x, s.dir.y, s.dir.z, 0, 1, 0); }
    for (const f of this.fans) {
      f.gain.gain.setTargetAtTime(0.62 * s.spin * s.spin, t, 0.1); f.tone.frequency.setTargetAtTime(16 + 44 * s.spin, t, 0.1); f.filter.frequency.setTargetAtTime(120 + 330 * s.spin, t, 0.1);
    }
    this.simmer = s.line.heat;
    this.gas.gain.setTargetAtTime(s.line.gas * 0.22, t, 0.08); this.motor.gain.setTargetAtTime(s.line.motor * 0.2, t, 0.06); this.pour.gain.setTargetAtTime(Math.min(1, s.line.pour + s.line.slosh * 0.8) * 0.5, t, 0.04); this.powder.gain.setTargetAtTime(s.line.powder * 0.2, t, 0.03);
    s.flap.forEach((e, i) => this.flap[i]?.gain.setTargetAtTime(Math.min(0.6, e * 0.7), t, 0.03));
    this.muffle.frequency.setTargetAtTime(18000 - s.mask * 9500 - s.foul * 6000, t, 0.12);
    // Breathing: in, out, pause. Louder and faster with effort.
    const rate = 0.24 + s.effort * 0.5; this.breathT = (this.breathT + dt * rate) % 1;
    const p = this.breathT, env = p < 0.4 ? Math.sin((p / 0.4) * Math.PI) * 0.75 : p < 0.88 ? Math.sin(((p - 0.4) / 0.48) * Math.PI) : 0;
    this.breath.gain.gain.setTargetAtTime(env * (0.05 + s.effort * 0.13) * (0.12 + 0.88 * s.mask), t, 0.03);
    this.breath.filter.frequency.setTargetAtTime(p < 0.4 ? 1250 : 520, t, 0.05);
    this.room.gain.setTargetAtTime(0.05, t, 0.2);
    this.house.gain.setTargetAtTime(s.indoors ? 1 : 0.12 + 0.45 * s.door, t, 0.25);
    this.wind.gain.setTargetAtTime((s.indoors ? 0.02 + 0.05 * s.door : 0.1) * (0.8 + 0.3 * Math.sin(t * 0.37) * Math.sin(t * 0.13)) * (s.van.aboard ? 0.5 : 1), t, 0.4);
    this.shutter.gain.setTargetAtTime(s.doorMoving ? 0.9 : 0, t, 0.05);
    const v = this.van, a = Math.abs(s.van.speed), p3 = v.pan;
    p3.positionX.setTargetAtTime(s.van.pos.x, t, 0.02); p3.positionY.setTargetAtTime(s.van.pos.y + 1, t, 0.02); p3.positionZ.setTargetAtTime(s.van.pos.z, t, 0.02);
    // Three gears, each climbing from a growl to a whine.
    const top = [8, 15, 27], gear = a < top[0] ? 0 : a < top[1] ? 1 : 2, from = gear ? top[gear - 1] * 0.55 : 0;
    const rev = Math.min(1, (a - from) / (top[gear] - from)) * 0.8 + s.van.gas * 0.2, hz = 27 + rev * 62;
    v.low.frequency.setTargetAtTime(hz, t, 0.07); v.mid.frequency.setTargetAtTime(hz * 1.5, t, 0.07);
    v.tone.frequency.setTargetAtTime(210 + rev * 520 + s.van.gas * 380, t, 0.08);
    v.engine.gain.setTargetAtTime(s.van.running ? 0.22 + s.van.gas * 0.2 + rev * 0.1 : 0, t, 0.12);
    v.road.gain.gain.setTargetAtTime(Math.min(0.55, a * 0.025), t, 0.1); v.road.filter.frequency.setTargetAtTime(180 + a * 26, t, 0.1);
    v.tyres.gain.gain.setTargetAtTime(s.van.skid > 0.12 ? s.van.skid * 0.85 : 0, t, 0.04); v.tyres.filter.frequency.setTargetAtTime(900 + Math.min(a, 20) * 38, t, 0.05);
    v.horn.gain.setTargetAtTime(s.van.horn ? 0.42 : 0, t, 0.012);
  }
  /** 0..1 position in the breath, so the visor fogs on the way out. */
  get exhaling() { return this.breathT > 0.4 && this.breathT < 0.88; }
}
