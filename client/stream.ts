import * as THREE from 'three';

/** What comes out of a container. `lumps` and `beat` match the rules, so the stream gulps when the scale does. */
export interface Pourable { color: number; radius: number; powder?: boolean; glow?: number; lumps?: number; beat?: number }

const FALL = `uniform vec3 uTop, uVel; uniform float uFall, uS, uEnd, uBeat, uLumps, uRadius;
  vec3 path(float t){ return uTop + uVel * t + vec3(0., -4.9 * t * t, 0.); }
  float force(float t){ float s = uS - t; return s < 0. || s > uEnd ? 0. : max(0., 1. - uLumps * cos(uBeat * s)); }`;

/** Powder or liquid falling from a container to a surface: a solid core, and loose grains around it for powder. */
export class Stream {
  readonly root = new THREE.Group();
  /** Where it lands, and how hard, 0 when nothing arrives. */
  readonly hit = new THREE.Vector3(); force = 0;
  private u = { uTop: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uFall: { value: 0.3 }, uS: { value: 0 }, uEnd: { value: 1e6 }, uBeat: { value: 1 }, uLumps: { value: 0 }, uRadius: { value: 0.02 }, uH: { value: 700 }, uGrain: { value: new THREE.Color() }, uTime: { value: 0 } };
  private core: THREE.MeshStandardMaterial; private grains: THREE.Points; private running = false;

  constructor() {
    this.core = new THREE.MeshStandardMaterial({ roughness: 0.15 });
    this.core.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${FALL}`).replace('#include <begin_vertex>', `
        float t = clamp((1. - position.y) * uFall, max(0., uS - uEnd), min(uFall, max(uS, 0.))), k = force(clamp(t, uS - uEnd + .001, uS - .001));
        float r = uRadius * sqrt(k) / sqrt(1. + t * 7.) * (1. + .16 * sin(t * 60. - uS * 34.));
        vec3 transformed = path(t) + vec3(position.x, 0., position.z) * r;`);
    };
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10, 20, true).translate(0, 0.5, 0), this.core); tube.frustumCulled = false;
    const n = 300, seed = new Float32Array(n * 4).map(() => Math.random()), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    this.grains = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: `${FALL} uniform float uH, uTime; attribute vec4 seed; varying float vA;
        void main(){ float life = uFall + .55, t = fract(seed.x + uTime / life) * life, a = seed.y * 6.283; vec3 dir = vec3(cos(a), 0., sin(a)), p; float k = force(min(t, uFall) + 0.), size;
          if (t < uFall) { p = path(t) + dir * (uRadius * .7 + t * .07) * sqrt(seed.z); size = .0035 + seed.w * .004; vA = .95; }
          else { float q = t - uFall; p = path(uFall) + dir * (.03 + q * .22) * (.3 + seed.z) + vec3(0., q * .16 - q * q * .1, 0.); size = .03 + q * .1; vA = .1 * (1. - q / .55); }      // a puff where it lands
          if (seed.w > k * 1.1 || k <= 0.) vA = 0.;
          vec4 m = modelViewMatrix * vec4(p, 1.); gl_Position = vA > 0. ? projectionMatrix * m : vec4(2., 2., 2., 1.); gl_PointSize = clamp(size * uH * projectionMatrix[1][1] * .5 / -m.z, 1., 60.); }`,
      fragmentShader: 'uniform vec3 uGrain; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(uGrain, vA * smoothstep(.5, .2, d)); }',
    }));
    this.grains.frustumCulled = false; this.grains.renderOrder = 5;
    const size = new THREE.Vector2(); this.grains.onBeforeRender = (gl) => { const t = gl.getRenderTarget(); this.u.uH.value = t ? t.height : gl.getDrawingBufferSize(size).y; };
    this.root.add(tube, this.grains); this.root.visible = false;
  }
  /** `on`: tipped far enough to pour. `top`: the lip, `out`: which way it leaves, `floor`: height where it lands. */
  update(dt: number, on: boolean, what: Pourable, top: THREE.Vector3, out: THREE.Vector3, floor: number) {
    const u = this.u;
    if (on && !this.running) {
      u.uS.value = 0; u.uEnd.value = 1e6; u.uBeat.value = what.beat ?? 1; u.uLumps.value = what.lumps ?? 0; u.uRadius.value = what.radius;
      this.core.color.set(what.color); this.core.emissive.set(what.color).multiplyScalar(what.glow ?? 0); this.core.roughness = what.powder ? 1 : 0.12;
      u.uGrain.value.set(what.color).multiplyScalar(0.55); this.grains.visible = !!what.powder;
    }
    u.uS.value += dt; u.uTime.value = (u.uTime.value + dt) % 1000;
    if (!on && this.running) u.uEnd.value = u.uS.value;
    this.running = on;
    if (on) { u.uTop.value.copy(top); u.uVel.value.copy(out); const h = Math.max(0.01, top.y - floor); u.uFall.value = (out.y + Math.sqrt(out.y * out.y + 19.6 * h)) / 9.8; }
    const T = u.uFall.value, s = u.uS.value - T;
    this.root.visible = on || u.uS.value - u.uEnd.value < T + 0.55;
    this.force = this.root.visible && s > 0 && s < u.uEnd.value ? Math.max(0, 1 - u.uLumps.value * Math.cos(u.uBeat.value * s)) : 0;
    this.hit.copy(u.uTop.value).addScaledVector(u.uVel.value, T); this.hit.y = floor;
  }
}
