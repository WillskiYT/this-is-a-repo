import * as THREE from 'three';

/** What stirs the syrup this frame. Places are in the vat: -1 to 1 across, z down the texture. */
export interface Stir {
  paddle: { x: number; z: number; vx: number; vz: number };
  heat: number; blue: number; draining: number;
}
type Kind = 'sugar' | 'wobble' | 'blue' | 'regret';
/** The first two are for whatever people are pouring, the rest for splashes and bubbles. */
const DROPS = 8, POURS = 2;
const HEAD = `precision highp float; precision highp sampler2D; varying vec2 vUv; uniform vec2 uPx; uniform float uDt;
  #define IN(p) (length(p) < .985 ? 1. : 0.)
  vec2 keep(vec2 uv){ vec2 p = uv * 2. - 1.; float r = length(p); return r > .97 ? (p / r * .97) * .5 + .5 : uv; }`;

/**
 * The syrup in the vat: incompressible flow on a grid (Stam's stable fluids) that carries colour, and waves on top.
 * It runs on the graphics card in a couple of dozen tiny passes.
 */
export class Fluid {
  /** Colour carried along: r blue, g powder, b Regret Extract, a streaks. */
  readonly dye = { value: null as THREE.Texture | null };
  /** r: height of the waves. */
  readonly wave = { value: null as THREE.Texture | null };
  readonly pressure = { value: null as THREE.Texture | null };
  get size() { return this.n; }
  private n = 0; private rounds = 14;
  private t: Record<'vel' | 'prs' | 'dye' | 'wave', [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]> | null = null; private div!: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene(); private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private quad: THREE.Mesh;
  private pass: Record<'flow' | 'divide' | 'press' | 'project' | 'carry' | 'ripple', THREE.ShaderMaterial>;
  private drops: { at: THREE.Vector4; kind: Kind | 'bubble'; life: number }[] = [];
  private clock = 0; private due = 0; private fresh = true;
  private pours = Array.from({ length: POURS }, () => ({ kind: 'sugar' as Kind, x: 0, z: 0, k: 0 }));

  constructor() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g); this.quad.frustumCulled = false; this.scene.add(this.quad);
    const make = (uniforms: Record<string, unknown>, body: string) => new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, uniforms: { uPx: { value: new THREE.Vector2() }, uDt: { value: 0 }, ...Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, { value: v }])) },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: HEAD + body,
    });
    const drops = () => Array.from({ length: DROPS }, () => new THREE.Vector4()), v2 = () => new THREE.Vector2();
    this.pass = {
      flow: make({ uVel: null, uPad: v2(), uPush: v2(), uDrop: drops(), uThick: 1, uDrain: 0, uHeat: 0, uT: 0 }, `
        uniform sampler2D uVel; uniform vec2 uPad, uPush; uniform vec4 uDrop[${DROPS}]; uniform float uThick, uDrain, uHeat, uT;
        void main(){ vec2 p = vUv * 2. - 1.; vec2 v = texture2D(uVel, keep(vUv - texture2D(uVel, vUv).xy * uDt * .5)).xy * exp(-uThick * uDt);
          float d = length(p - uPad); v = mix(v, uPush, exp(-d*d / .016) * min(1., length(uPush) * 4.));
          for (int i = 0; i < ${DROPS}; i++) { vec2 o = p - uDrop[i].xy; v += o / (uDrop[i].z + .001) * exp(-dot(o, o) / (uDrop[i].z * uDrop[i].z)) * uDrop[i].w * 6. * uDt; }
          // Hot syrup turns over by itself: up in the middle of slow cells, down between them.
          v += uHeat * uDt * .5 * vec2(sin(p.y * 7. + uT * .7) * cos(p.x * 4. - uT * .3), -sin(p.x * 6. - uT * .5) * cos(p.y * 5. + uT * .4));
          vec2 o = vec2(.93, 0.) - p; v += uDrain * uDt * 1.6 * o / (dot(o, o) * 3. + .25);
          float r = length(p); if (r > .9) { vec2 n = p / r; v -= n * max(0., dot(v, n)) * smoothstep(.9, .98, r); }
          gl_FragColor = vec4(v * IN(p), 0., 1.); }`),
      divide: make({ uVel: null }, `uniform sampler2D uVel; void main(){ float l = texture2D(uVel, vUv - vec2(uPx.x, 0.)).x, r = texture2D(uVel, vUv + vec2(uPx.x, 0.)).x, b = texture2D(uVel, vUv - vec2(0., uPx.y)).y, t = texture2D(uVel, vUv + vec2(0., uPx.y)).y; gl_FragColor = vec4(.5 * (r - l + t - b), 0., 0., 1.); }`),
      press: make({ uPrs: null, uDiv: null, uKeep: 1 }, `uniform sampler2D uPrs, uDiv; uniform float uKeep; void main(){ float s = texture2D(uPrs, keep(vUv - vec2(uPx.x, 0.))).x + texture2D(uPrs, keep(vUv + vec2(uPx.x, 0.))).x + texture2D(uPrs, keep(vUv - vec2(0., uPx.y))).x + texture2D(uPrs, keep(vUv + vec2(0., uPx.y))).x; gl_FragColor = vec4((s * uKeep - texture2D(uDiv, vUv).x) * .25, 0., 0., 1.); }`),
      project: make({ uVel: null, uPrs: null }, `uniform sampler2D uVel, uPrs; void main(){ vec2 g = vec2(texture2D(uPrs, keep(vUv + vec2(uPx.x, 0.))).x - texture2D(uPrs, keep(vUv - vec2(uPx.x, 0.))).x, texture2D(uPrs, keep(vUv + vec2(0., uPx.y))).x - texture2D(uPrs, keep(vUv - vec2(0., uPx.y))).x); gl_FragColor = vec4((texture2D(uVel, vUv).xy - .5 * g) * IN(vUv * 2. - 1.), 0., 1.); }`),
      carry: make({ uVel: null, uDye: null, uDrop: drops(), uInk: drops(), uMean: 0, uStart: 0, uT: 0 }, `
        uniform sampler2D uVel, uDye; uniform vec4 uDrop[${DROPS}], uInk[${DROPS}]; uniform float uMean, uStart, uT;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y); }
        void main(){ vec2 p = vUv * 2. - 1., v = texture2D(uVel, vUv).xy; vec4 c = texture2D(uDye, keep(vUv - v * uDt * .5));
          float mixing = .06 + min(1., length(v) * 1.6) * .75, grain = smoothstep(.25, .75, noise(p * 5. + uT * .06) * .65 + noise(p * 13. - uT * .04) * .35);
          c.r += (uMean - c.r) * (1. - exp(-mixing * uDt)); c.gb *= exp(-(mixing * .7) * uDt); c.a += (grain - c.a) * (1. - exp(-.22 * uDt));
          for (int i = 0; i < ${DROPS}; i++) { vec2 o = p - uDrop[i].xy; c += uInk[i] * uDt * exp(-dot(o, o) / (uDrop[i].z * uDrop[i].z)) * (.55 + .9 * noise(p * 16. + float(i) * 7.)); }
          gl_FragColor = uStart > .5 ? vec4(uMean, 0., 0., grain) : clamp(c, 0., 1.4); }`),
      ripple: make({ uWave: null, uVel: null, uPad: v2(), uPush: v2(), uDrop: drops() }, `
        uniform sampler2D uWave, uVel; uniform vec2 uPad, uPush; uniform vec4 uDrop[${DROPS}];
        void main(){ vec2 p = vUv * 2. - 1., at = keep(vUv - texture2D(uVel, vUv).xy * uDt * .3), w = texture2D(uWave, at).xy;
          float around = texture2D(uWave, keep(at - vec2(uPx.x, 0.))).x + texture2D(uWave, keep(at + vec2(uPx.x, 0.))).x + texture2D(uWave, keep(at - vec2(0., uPx.y))).x + texture2D(uWave, keep(at + vec2(0., uPx.y))).x;
          float k = uDt * 60.; w.y += (around * .25 - w.x) * .85 * k; w.y *= exp(-2.6 * uDt); w.y -= w.x * 1.1 * uDt;
          // The paddle piles syrup up in front and leaves a trough behind.
          vec2 o = p - uPad; w.y += dot(o, uPush) * exp(-dot(o, o) / .014) * 2.4 * uDt * 6.;
          for (int i = 0; i < ${DROPS}; i++) { vec2 q = p - uDrop[i].xy; w.y += uDrop[i].w * exp(-dot(q, q) / (uDrop[i].z * uDrop[i].z)) * uDt * 5.; }
          w.x += w.y * k; gl_FragColor = vec4(clamp(w, -1.5, 1.5) * .9995, 0., 1.); }`),
    };
  }

  /** Low: a coarser grid, and fewer rounds to even out the pressure. */
  setDetail(detail: number) {
    const n = detail === 0 ? 64 : detail === 1 ? 96 : 128; this.rounds = detail === 0 ? 8 : 14;
    if (n === this.n) return;
    this.n = n; this.fresh = true;
    if (this.t) for (const x of [...Object.values(this.t).flat(), this.div]) x.dispose();
    const one = (s: number) => new THREE.WebGLRenderTarget(s, s, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), two = (s: number): [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] => [one(s), one(s)];
    this.t = { vel: two(n), prs: two(n), dye: two(n * 2), wave: two(n) }; this.div = one(n);
  }
  /** Someone pours at this spot. `k`: how hard, 0 to stop. */
  pour(slot: number, kind: Kind, x: number, z: number, k: number) { Object.assign(this.pours[slot], { kind, x, z, k }); }
  /** Something lands in the vat. */
  drop(kind: Kind, x: number, z: number) { for (let i = 0; i < 2; i++) this.drops.push({ at: new THREE.Vector4(x + (Math.random() - 0.5) * 0.2, z + (Math.random() - 0.5) * 0.2, 0.13 + Math.random() * 0.07, -1.6), kind, life: 0.4 + i * 0.15 }); }
  /** The next batch starts clean. */
  reset() { this.fresh = true; this.drops = []; }

  step(dt: number, gl: THREE.WebGLRenderer, s: Stir) {
    if (!this.t) return;
    dt = Math.min(dt, 1 / 30); this.clock += dt;
    // Bubbles rise where it is hot, and leave a ring when they burst.
    this.due -= dt * Math.max(0, s.heat - 0.3) * 22;
    if (this.due < 0) { this.due = Math.random() * 1.4; const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 0.85; this.drops.push({ at: new THREE.Vector4(Math.cos(a) * r, Math.sin(a) * r, 0.05 + Math.random() * 0.06, 1.3 + s.heat), kind: 'bubble', life: 0.12 }); }
    this.drops = this.drops.filter((d) => d.life > 0);
    const P = this.pass, live = [...this.pours.map((p) => (p.k > 0 ? { at: new THREE.Vector4(p.x, p.z, p.kind === 'regret' ? 0.09 : 0.13, -0.9 * p.k), kind: p.kind as Kind | 'bubble', life: 1 } : undefined)), ...this.drops.slice(0, DROPS - POURS)], t = this.t, px = (m: THREE.ShaderMaterial, n: number) => { m.uniforms.uPx.value.set(1 / n, 1 / n); m.uniforms.uDt.value = dt; return m.uniforms; };
    for (let i = 0; i < DROPS; i++) {
      const d = live[i], ink = P.carry.uniforms.uInk.value[i] as THREE.Vector4;
      for (const m of [P.flow, P.carry, P.ripple]) { const u = m.uniforms.uDrop.value[i] as THREE.Vector4; if (d) u.copy(d.at); else u.set(9, 9, 0.1, 0); }
      const k = i < POURS ? 4 * (this.pours[i].k) : 8; ink.set(0, 0, 0, 0); if (d?.kind === 'blue') ink.x = k; else if (d?.kind === 'regret') ink.z = k; else if (d && d.kind !== 'bubble') ink.y = k;
      if (d) d.life -= dt;
    }
    const was = { target: gl.getRenderTarget(), clear: gl.autoClear, shadow: gl.shadowMap.autoUpdate };
    gl.autoClear = false; gl.shadowMap.autoUpdate = false;
    const run = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => { this.quad.material = m; gl.setRenderTarget(to); gl.render(this.scene, this.cam); };
    const flip = (k: keyof NonNullable<Fluid['t']>, m: THREE.ShaderMaterial) => { run(m, t[k][1]); t[k].reverse(); };
    if (this.fresh) { gl.setRenderTarget(null); const c = gl.getClearColor(new THREE.Color()), a = gl.getClearAlpha(); gl.setClearColor(0, 0); for (const x of [...t.vel, ...t.prs, ...t.wave]) { gl.setRenderTarget(x); gl.clear(true, false, false); } gl.setClearColor(c, a); }

    let u = px(P.flow, this.n); u.uVel.value = t.vel[0].texture; u.uPad.value.set(s.paddle.x, s.paddle.z); u.uPush.value.set(s.paddle.vx, s.paddle.vz).clampLength(0, 4); u.uThick.value = 0.9 - s.heat * 0.35; u.uDrain.value = s.draining; u.uHeat.value = Math.max(0, s.heat - 0.25); u.uT.value = this.clock; flip('vel', P.flow);
    u = px(P.divide, this.n); u.uVel.value = t.vel[0].texture; run(P.divide, this.div);
    u = px(P.press, this.n); u.uDiv.value = this.div.texture;
    for (let i = 0; i < this.rounds; i++) { u.uPrs.value = t.prs[0].texture; u.uKeep.value = i ? 1 : 0.85; flip('prs', P.press); }
    u = px(P.project, this.n); u.uVel.value = t.vel[0].texture; u.uPrs.value = t.prs[0].texture; flip('vel', P.project);
    u = px(P.carry, t.dye[0].width); u.uVel.value = t.vel[0].texture; u.uDye.value = t.dye[0].texture; u.uMean.value = s.blue; u.uStart.value = this.fresh ? 1 : 0; u.uT.value = this.clock; flip('dye', P.carry);
    u = px(P.ripple, t.wave[0].width); const waves = Math.ceil(dt * 60 - 0.01); u.uVel.value = t.vel[0].texture; u.uPad.value.copy(P.flow.uniforms.uPad.value); u.uPush.value.copy(P.flow.uniforms.uPush.value); u.uDt.value = dt / waves; for (let i = 0; i < waves; i++) { u.uWave.value = t.wave[0].texture; flip('wave', P.ripple); }
    this.fresh = false; this.dye.value = t.dye[0].texture; this.wave.value = t.wave[0].texture; this.pressure.value = t.prs[0].texture;
    gl.setRenderTarget(was.target); gl.autoClear = was.clear; gl.shadowMap.autoUpdate = was.shadow;
  }
}
