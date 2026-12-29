import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { Graphics } from './settings';

/** Things drawn right in front of the eyes, on top of everything else. */
export const HANDS = 1;

/** Last step on the finished picture: respirator frame, breath fog, foul-air blur, vignette, grain. */
const LensShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null }, uTime: { value: 0 }, uAspect: { value: 1 }, uMask: { value: 1 },
    uFog: { value: 0 }, uFoul: { value: 0 }, uGrain: { value: 0.045 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uMask, uFog, uFoul, uGrain; varying vec2 vUv;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ return noise(p)*.5 + noise(p*2.1)*.3 + noise(p*4.3)*.2; }
    // One wide visor with a dip for the nose. Negative inside.
    float visor(vec2 p){
      vec2 q = vec2(abs(p.x), p.y);
      vec2 b = vec2(.478 * uAspect, .478); float r = .27;
      vec2 d = abs(q) - b + r; float box = length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r;
      float nose = .12 - length((p - vec2(0., -.56)) * vec2(.7, 1.));
      return max(box, nose);
    }
    void main(){
      vec2 uv = vUv, p = (vUv - .5) * vec2(uAspect, 1.);
      float foul = uFoul;
      uv += foul * .013 * vec2(sin(uTime*1.7 + p.y*7.), cos(uTime*1.3 + p.x*6.));
      vec3 c = texture2D(tDiffuse, uv).rgb;
      if (foul > .01) {
        vec3 s = c; float r = foul * .011;
        for (int i = 0; i < 8; i++) { float a = float(i) * .785 + .3; s += texture2D(tDiffuse, uv + vec2(cos(a) / uAspect, sin(a)) * r * (i%2==0 ? 1. : .55)).rgb; }
        c = s / 9.; float split = foul * .006;
        c.r = mix(c.r, texture2D(tDiffuse, uv + vec2(split, 0.)).r, .6 * foul); c.b = mix(c.b, texture2D(tDiffuse, uv - vec2(split, 0.)).b, .6 * foul);
        c = mix(c, c * vec3(.72, .95, 1.25) + vec3(0., .01, .035), foul * .8);
      }
      c *= 1. - .42 * smoothstep(.35, 1.05, length(p * vec2(.82, 1.05)));
      if (uMask > .001) {
        float slide = (1. - uMask) * 1.25, d = visor(p + vec2(0., slide));
        float breath = uFog * smoothstep(-.42, .02, d) * (.55 + .7 * fbm(p * 5. + vec2(0., uTime * .05)));
        breath += uFog * .35 * smoothstep(.1, -.5, p.y + .2);
        c = mix(c, vec3(.42, .47, .5) * (.35 + dot(c, vec3(.33))), clamp(breath, 0., .82) * step(d, 0.));
        c *= 1. - .5 * smoothstep(-.1, 0., d);
        float streak = smoothstep(.75, .1, abs(fract((p.x + p.y * .55) * 1.1 + .22) - .5) * 9.); c += streak * .012 * step(d, -.02);
        // Rubber seal: a lit lip, then darkness.
        float lip = smoothstep(.0, .006, d);
        float bevel = smoothstep(.05, .0, abs(d - .018)); vec2 n = normalize(p + 1e-4);
        vec3 rubber = vec3(.012, .013, .014) + vec3(.055, .06, .064) * bevel * (.45 + .55 * max(0., dot(-n, vec2(.2, -.95)))) + (noise(p * 210.) - .5) * .006;
        c = mix(c, rubber * smoothstep(.36, .03, d), lip);
      }
      float g = hash(vUv * vec2(1920., 1080.) + fract(uTime) * 61.7) - .5; float l = dot(c, vec3(.3, .6, .1));
      c += g * uGrain * (1. - l * .6);
      gl_FragColor = vec4(c, 1.);
    }`,
};

/** The warehouse and the town have their own lights, so they are drawn one after the other into the same picture. */
class WorldPass extends Pass {
  scenes: THREE.Scene[] = [];
  /** With two scenes, the first is only seen through this opening, so only that part of the picture is drawn. */
  opening: THREE.Box3 | null = null;
  private crop = new THREE.Matrix4();
  private whole = new THREE.Matrix4();
  private corner = new THREE.Vector4();
  /** Points the camera at just the opening. The pixels stay the same, but everything beside it is skipped. */
  private narrow(gl: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget) {
    const c = this.camera, b = this.opening, v = this.corner, w = target.width, h = target.height;
    if (!b) return false;
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z, 1).applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix);
      if (v.w < 0.2) return false;                                   // standing in it
      x0 = Math.min(x0, v.x / v.w); x1 = Math.max(x1, v.x / v.w); y0 = Math.min(y0, v.y / v.w); y1 = Math.max(y1, v.y / v.w);
    }
    const px = (n: number, size: number) => Math.min(size, Math.max(0, ((n + 1) / 2) * size));
    const l = Math.floor(px(x0, w)), r = Math.ceil(px(x1, w)), d = Math.floor(px(y0, h)), u = Math.ceil(px(y1, h));
    if (r - l < 1 || u - d < 1) return false;
    const sx = w / (r - l), sy = h / (u - d);
    this.crop.set(sx, 0, 0, sx - 1 - (2 * l * sx) / w, 0, sy, 0, sy - 1 - (2 * d * sy) / h, 0, 0, 1, 0, 0, 0, 0, 1);
    this.whole.copy(c.projectionMatrix);
    c.projectionMatrix.premultiply(this.crop); c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    target.viewport.set(l, d, r - l, u - d); gl.setRenderTarget(target);
    return true;
  }
  constructor(private camera: THREE.PerspectiveCamera) { super(); this.needsSwap = false; }
  render(gl: THREE.WebGLRenderer, _w: THREE.WebGLRenderTarget, target: THREE.WebGLRenderTarget) {
    const c = this.camera, auto = gl.autoClear, near = c.near, live = gl.shadowMap.autoUpdate;
    gl.setRenderTarget(target);
    gl.autoClear = false;
    gl.clear();
    this.scenes.forEach((s, i) => {
      const bg = s.background;
      if (i) s.background = null;
      gl.shadowMap.autoUpdate = live && !s.userData.still;
      const cut = target && this.scenes.length > 1 && !i && this.narrow(gl, target);
      gl.render(s, c);
      if (cut) { c.projectionMatrix.copy(this.whole); c.projectionMatrixInverse.copy(this.whole).invert(); target.viewport.set(0, 0, target.width, target.height); gl.setRenderTarget(target); }
      s.background = bg;
    });
    // Hands last, with a clean depth buffer, so they never poke through walls.
    const own = this.scenes[this.scenes.length - 1], bg = own.background;
    own.background = null; gl.shadowMap.autoUpdate = false;
    c.layers.set(HANDS); c.near = 0.015; c.updateProjectionMatrix();
    gl.clearDepth();
    gl.render(own, c);
    c.layers.set(0); c.near = near; c.updateProjectionMatrix();
    own.background = bg; gl.shadowMap.autoUpdate = live; gl.autoClear = auto;
  }
}

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(78, 1, 0.07, 420);
  readonly lens: ShaderPass;
  /** Runs right before the picture is drawn, for things that draw into textures. */
  first: ((dt: number) => void) | null = null;
  private composer!: EffectComposer;
  private bloom: UnrealBloomPass;
  private graphics!: Graphics;
  private world: WorldPass;

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.3;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.info.autoReset = false;
    this.gl.localClippingEnabled = true;                            // the roller door slides up into the wall
    this.world = new WorldPass(this.camera);
    this.lens = new ShaderPass(LensShader);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.2, 0.5, 1.5);
    addEventListener('resize', () => this.resize());
  }
  setGraphics(q: Graphics) {
    const old = this.graphics;
    this.graphics = { ...q };
    if (old && old.aa === q.aa && old.bloom === q.bloom) { if (old.scale !== q.scale) this.resize(); return; }
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.aa });
    this.composer?.dispose();
    this.composer = new EffectComposer(this.gl, target);
    this.composer.addPass(this.world);
    if (q.bloom) this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.lens);
    this.resize();
  }
  setFov(horizontalAt169: number) {
    // The setting is a familiar horizontal angle; three.js wants the vertical one.
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(horizontalAt169) / 2) * (9 / 16)));
    this.camera.updateProjectionMatrix();
  }
  private resize() {
    const w = innerWidth, h = Math.max(1, innerHeight), dpr = devicePixelRatio || 1;
    // Up to 1 is a share of ordinary pixels. Above that, only sharp screens gain anything.
    const k = this.graphics?.scale ?? 1, ratio = k <= 1 ? Math.min(dpr, 1) * k : Math.min(dpr, k);
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(w, h, false);
    this.composer?.setPixelRatio(ratio);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.lens.uniforms.uAspect.value = w / h;
  }
  /** `scenes`: farthest first; the camera and hands belong to the last one. */
  render(dt: number, scenes: THREE.Scene[], view: { mask: number; fog: number; foul: number }, opening: THREE.Box3 | null = null) {
    this.world.scenes = scenes; this.world.opening = opening;
    this.first?.(dt);
    const u = this.lens.uniforms;
    u.uTime.value = (u.uTime.value + dt) % 600; u.uMask.value = view.mask; u.uFog.value = view.fog; u.uFoul.value = view.foul;
    this.gl.info.reset();
    this.composer.render(dt);
  }
}
