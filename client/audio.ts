import type { Vector3 } from 'three';

type Vec = { x: number; y: number; z: number };

/** Every sound is synthesised, so there are no audio files to download or credit. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode; private noise!: AudioBuffer;
  private fans: { gain: GainNode; tone: OscillatorNode; filter: BiquadFilterNode }[] = [];
  private breath!: { gain: GainNode; filter: BiquadFilterNode }; private room!: GainNode; private flap!: GainNode[];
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

    this.room = this.loop('lowpass', 180, 0.5, 0.05).gain;
    for (const f of this.spots.fans) {
      const pan = this.panner(f, 2.2, 1.1), gain = c.createGain(); gain.gain.value = 0; gain.connect(pan);
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.8 + Math.random() * 0.2;
      const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420; n.connect(filter).connect(gain); n.start();
      const tone = c.createOscillator(); tone.type = 'sawtooth'; tone.frequency.value = 58; const tg = c.createGain(); tg.gain.value = 0.16;
      const tf = c.createBiquadFilter(); tf.type = 'lowpass'; tf.frequency.value = 190; tone.connect(tf).connect(tg).connect(gain); tone.start();
      this.fans.push({ gain, tone, filter });
    }
    // Bubbling vat.
    const vat = this.panner(this.spots.vat, 1, 1.6);
    const blub = () => {
      if (!this.ctx) return;
      if (c.state === 'running') {
        const o = c.createOscillator(), g = c.createGain(), t = c.currentTime, f = 120 + Math.random() * 260;
        o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.1, t + 0.09);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 + Math.random() * 0.1, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(g).connect(vat); o.start(t); o.stop(t + 0.14);
        o.onended = () => g.disconnect();
      }
      setTimeout(blub, 60 + Math.random() * 230);
    };
    blub();
    // Mains hum from the clock.
    const hum = c.createOscillator(), hg = c.createGain(); hum.type = 'square'; hum.frequency.value = 120; hg.gain.value = 0.012; hum.connect(hg).connect(this.panner(this.spots.clock, 0.8, 1.8)); hum.start();
    this.flap = this.spots.curtains.map((p) => { const l = this.loop('bandpass', 2300, 0.7, 0, this.panner({ ...p, y: 1.2 }, 1.2, 1.3)); return l.gain; });
    this.breath = this.loop('bandpass', 700, 1.1, 0);
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  private panner(p: Vec, ref: number, roll: number) {
    const n = this.ctx!.createPanner(); n.panningModel = 'HRTF'; n.distanceModel = 'inverse'; n.refDistance = ref; n.rolloffFactor = roll;
    n.positionX.value = p.x; n.positionY.value = p.y; n.positionZ.value = p.z; n.connect(this.muffle); return n;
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
  notify(good: boolean) { this.tone(good ? 520 : 420, good ? 780 : 210, 0.16, 0.24, 'triangle'); }

  update(dt: number, s: { pos: Vector3; dir: Vector3; spin: number; mask: number; effort: number; foul: number; flap: number[] }) {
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
    s.flap.forEach((e, i) => this.flap[i]?.gain.setTargetAtTime(Math.min(0.6, e * 0.7), t, 0.03));
    this.muffle.frequency.setTargetAtTime(18000 - s.mask * 9500 - s.foul * 6000, t, 0.12);
    // Breathing: in, out, pause. Louder and faster with effort.
    const rate = 0.24 + s.effort * 0.5; this.breathT = (this.breathT + dt * rate) % 1;
    const p = this.breathT, env = p < 0.4 ? Math.sin((p / 0.4) * Math.PI) * 0.75 : p < 0.88 ? Math.sin(((p - 0.4) / 0.48) * Math.PI) : 0;
    this.breath.gain.gain.setTargetAtTime(env * (0.05 + s.effort * 0.13) * (0.12 + 0.88 * s.mask), t, 0.03);
    this.breath.filter.frequency.setTargetAtTime(p < 0.4 ? 1250 : 520, t, 0.05);
    this.room.gain.setTargetAtTime(0.05, t, 0.2);
  }
  /** 0..1 position in the breath, so the visor fogs on the way out. */
  get exhaling() { return this.breathT > 0.4 && this.breathT < 0.88; }
}
