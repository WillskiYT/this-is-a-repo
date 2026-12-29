import * as THREE from 'three';
import { buildings, LIMITS, PARK } from '../../../shared/town';

/** A fixed lamp. `power` is candela, as in three.js. */
export interface Source { x: number; y: number; z: number; color: THREE.Color; power: number; radius: number }
/** Anything that stops light: a footprint and how tall it is. */
export interface Occluder { x0: number; x1: number; z0: number; z1: number; h: number }

const TEXEL = 0.25, X0 = LIMITS.x0 - 1, Z0 = LIMITS.z0 - 1;
const NX = Math.round((-11 - X0) / TEXEL), NZ = Math.round((LIMITS.z1 + 1 - Z0) / TEXEL);
/** Direction towards the moon. */
export const MOON = new THREE.Vector3(-0.5, 0.86, 0.62).normalize();

/** Where the ground segment p to q runs over a footprint, as a share of its length. Null when it misses. */
function crossing(px: number, pz: number, qx: number, qz: number, o: Occluder) {
  let a = 0, b = 1;
  const dx = qx - px, dz = qz - pz;
  if (Math.abs(dx) < 1e-6) { if (px < o.x0 || px > o.x1) return null; }
  else { const s = (o.x0 - px) / dx, t = (o.x1 - px) / dx; a = Math.max(a, Math.min(s, t)); b = Math.min(b, Math.max(s, t)); }
  if (Math.abs(dz) < 1e-6) { if (pz < o.z0 || pz > o.z1) return null; }
  else { const s = (o.z0 - pz) / dz, t = (o.z1 - pz) / dz; a = Math.max(a, Math.min(s, t)); b = Math.min(b, Math.max(s, t)); }
  return a < b ? a : null;
}

/**
 * The street lights never change, so their light is worked out once, seen from above:
 * map A holds the light colour reaching the ground and how open the sky is, map B holds where that
 * light comes from (an offset to the main lamp) and the height above which the moon is visible.
 */
function bake(sources: Source[], occluders: Occluder[], contacts: Occluder[]) {
  const n = NX * NZ, A = new Float32Array(n * 4), P = new Float32Array(n * 4), moonH = new Float32Array(n);
  const inside = new Uint8Array(n);
  const cells = (x0: number, x1: number, z0: number, z1: number, f: (i: number, x: number, z: number) => void) => {
    const i0 = Math.max(0, Math.floor((x0 - X0) / TEXEL)), i1 = Math.min(NX - 1, Math.ceil((x1 - X0) / TEXEL)), j0 = Math.max(0, Math.floor((z0 - Z0) / TEXEL)), j1 = Math.min(NZ - 1, Math.ceil((z1 - Z0) / TEXEL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * NX + i, X0 + (i + 0.5) * TEXEL, Z0 + (j + 0.5) * TEXEL);
  };
  for (const o of occluders) if (o.h > 5) cells(o.x0, o.x1, o.z0, o.z1, (i, x, z) => { if (x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1) inside[i] = 1; });

  for (const s of sources) {
    const R = s.radius, near = occluders.filter((o) => o.x1 > s.x - R && o.x0 < s.x + R && o.z1 > s.z - R && o.z0 < s.z + R && !(s.x > o.x0 && s.x < o.x1 && s.z > o.z0 && s.z < o.z1));
    cells(s.x - R, s.x + R, s.z - R, s.z + R, (i, x, z) => {
      if (inside[i]) return;
      const flat = (x - s.x) ** 2 + (z - s.z) ** 2, r = Math.sqrt(flat) / R;
      if (r >= 1) return;
      for (const o of near) { const t = crossing(x, z, s.x, s.z, o); if (t !== null && s.y * t < o.h) return; }
      const e = (s.power * (1 - r ** 4) ** 2) / (flat + s.y * s.y), k = i * 4;
      A[k] += s.color.r * e; A[k + 1] += s.color.g * e; A[k + 2] += s.color.b * e;
      const w = e * e;
      P[k] += s.x * w; P[k + 1] += s.y * w; P[k + 2] += s.z * w; P[k + 3] += w;
    });
  }

  // Soften the lamp shadows too. Colour and position are blurred alike, so they stay in step.
  for (const map of [A, P]) for (const step of [1, NX]) {
    const src = map.slice();
    for (let i = step; i < n - step; i++) {
      if (inside[i]) continue;
      const a = inside[i - step] ? i : i - step, b = inside[i + step] ? i : i + step;
      for (let c = 0; c < 4; c++) map[i * 4 + c] = src[a * 4 + c] * 0.25 + src[i * 4 + c] * 0.5 + src[b * 4 + c] * 0.25;
    }
  }

  // Moon: how high up you must be, at each spot, to see it over the roofs.
  const flat = Math.hypot(MOON.x, MOON.z), mx = MOON.x / flat, mz = MOON.z / flat, tan = MOON.y / flat;
  for (const o of occluders) {
    const reach = o.h / tan;
    cells(Math.min(o.x0, o.x0 - mx * reach), Math.max(o.x1, o.x1 - mx * reach), Math.min(o.z0, o.z0 - mz * reach), Math.max(o.z1, o.z1 - mz * reach), (i, x, z) => {
      const t = crossing(x, z, x + mx * reach, z + mz * reach, o);
      if (t !== null) moonH[i] = Math.max(moonH[i], o.h - t * reach * tan);
    });
  }

  // Blur the outline of the moon shadows, or their edges show the grid.
  for (let pass = 0; pass < 2; pass++) for (const step of [1, NX]) {
    const src = moonH.slice();
    for (let i = step; i < n - step; i++) if (!inside[i]) { const a = inside[i - step] ? src[i] : src[i - step], b = inside[i + step] ? src[i] : src[i + step]; moonH[i] = (a + src[i] * 2 + b) / 4; }
  }

  // Open sky, on a coarse grid: eight compass directions, how high the roofs reach in each.
  const S = 6, cx = Math.ceil(NX / S) + 1, cz = Math.ceil(NZ / S) + 1, sky = new Float32Array(cx * cz), tall = occluders.filter((o) => o.h > 5);
  for (let j = 0; j < cz; j++) for (let i = 0; i < cx; i++) {
    const x = X0 + i * S * TEXEL, z = Z0 + j * S * TEXEL;
    let open = 0;
    for (let d = 0; d < 8; d++) {
      const a = (d / 8) * Math.PI * 2 + 0.2, dx = Math.cos(a) * 30, dz = Math.sin(a) * 30;
      let best = 0;
      for (const o of tall) { const t = crossing(x, z, x + dx, z + dz, o); if (t !== null) best = Math.max(best, o.h / Math.max(0.8, t * 30)); }
      open += 1 / (1 + best * best);                                            // cos² of the horizon angle
    }
    sky[j * cx + i] = open / 8;
  }
  const contact = new Float32Array(n).fill(1);
  for (const o of contacts) cells(o.x0 - 0.6, o.x1 + 0.6, o.z0 - 0.6, o.z1 + 0.6, (i, x, z) => {
    const dx = Math.max(o.x0 - x, x - o.x1, 0), dz = Math.max(o.z0 - z, z - o.z1, 0), k = Math.min(1, Math.hypot(dx, dz) / 0.6);
    contact[i] = Math.min(contact[i], 0.2 + 0.8 * k);
  });

  const a16 = new Uint16Array(n * 4), b16 = new Uint16Array(n * 4), H = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i, k = c * 4, u = i / S, v = j / S, iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv, at = (p: number, q: number) => sky[q * cx + p];
    const s = (at(iu, iv) * (1 - fu) + at(iu + 1, iv) * fu) * (1 - fv) + (at(iu, iv + 1) * (1 - fu) + at(iu + 1, iv + 1) * fu) * fv;
    a16[k] = H(A[k]); a16[k + 1] = H(A[k + 1]); a16[k + 2] = H(A[k + 2]); a16[k + 3] = H((0.25 + 0.75 * s) * contact[c]);
    const w = P[k + 3], x = X0 + (i + 0.5) * TEXEL, z = Z0 + (j + 0.5) * TEXEL;
    if (w > 0) { b16[k] = H(P[k] / w - x); b16[k + 1] = H(P[k + 1] / w); b16[k + 2] = H(P[k + 2] / w - z); } else b16[k + 1] = H(3.6);
    b16[k + 3] = H(moonH[c]);
  }
  const tex = (d: Uint16Array<ArrayBuffer>) => {
    const t = new THREE.DataTexture(d, NX, NZ, THREE.RGBAFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    return t;
  };
  return { a: tex(a16), b: tex(b16) };
}

/** A box that throws a soft shadow on the ground: the van, a person. Half sizes in metres. */
export interface Caster { x: number; y: number; z: number; yaw: number; hx: number; hy: number; hz: number }
export const REFLECTIONS = 8, CASTERS = 3;

export interface OutdoorOptions {
  /** Wet asphalt with road markings and puddles. */
  road?: boolean;
  /** Lamps mirror in the surface. */
  wet?: boolean;
  /** Grass with gravel paths. */
  park?: boolean;
  /** Per-vertex light strength (`aGlow`) and lamp id (`aId`): shop signs, number plates. */
  glow?: boolean;
  /** Window panes picked from an atlas by `aCell`. */
  panes?: [number, number];
}

const PARS = /* glsl */`
  varying vec3 vWP, vWN;
  uniform sampler2D uLA, uLB; uniform vec4 uMap; uniform vec4 uExtraP[2]; uniform vec4 uExtraC[2];
  uniform vec4 uCastP[${CASTERS}], uCastS[${CASTERS}];
  uniform vec4 uRefP[${REFLECTIONS}]; uniform vec3 uRefC[${REFLECTIONS}]; uniform int uRefN; uniform sampler2D uNoise;
  // How much of the ray from p towards d is inside the box, softened: 1 is clear, 0 is blocked.
  float clearOf(vec3 p, vec3 d, vec4 c, vec4 s) {
    s.xz += .16;
    float cs = cos(c.w), sn = sin(c.w); vec3 q = p - c.xyz;
    q = vec3(cs*q.x - sn*q.z, q.y, sn*q.x + cs*q.z); vec3 r = vec3(cs*d.x - sn*d.z, d.y, sn*d.x + cs*d.z);
    r += step(abs(r), vec3(1e-4)) * 1e-4;
    vec3 a = (-s.xyz - q) / r, b = (s.xyz - q) / r, lo = min(a, b), hi = max(a, b);
    float t0 = max(max(lo.x, lo.y), max(lo.z, 0.)), t1 = min(min(hi.x, hi.y), hi.z);
    if (t1 <= t0) return 1.;
    vec2 edge = s.xz - abs((q + r * (t0 + t1) * .5).xz);                        // near the rim of the box the shadow fades as well
    return 1. - smoothstep(0., .4 + .55 * t0, t1 - t0) * smoothstep(0., .34 + .12 * t0, min(edge.x, edge.y)) * .92;
  }
  float noise2(vec2 p) { return texture2D(uNoise, p).r; }
`;
const ROAD = /* glsl */`
  uniform vec3 uNS, uEW; uniform vec4 uTown;
  float band(float d, float w, float f) { return 1. - smoothstep(w - f, w + f, abs(d)); }
  /** White paint: centre dashes, crossings and stop lines, all worked out from the street plan. */
  float paint(vec2 p) {
    float m = 0., f = max(fwidth(p.x), fwidth(p.y)) * .7 + .004;
    if (p.x < uTown.x || p.x > uTown.y || p.y < uTown.z || p.y > uTown.w) return 0.;
    vec3 ax = abs(vec3(p.x) - uNS), az = abs(vec3(p.y) - uEW);
    float nx = min(ax.x, min(ax.y, ax.z)), nz = min(az.x, min(az.y, az.z));
    float along = nx < 4.6 ? p.y : p.x, far = nx < 4.6 ? nz : nx, across = nx < 4.6 ? nx : nz;
    if (nx < 4.6 && nz < 4.6) return 0.;                                       // inside a crossing
    float t = abs(fract(along / 5.) - .5) * 5.;
    if (far > 11.) m = max(m, band(across, .07, f) * (1. - smoothstep(1.1 - f, 1.1 + f, t)));
    float lane = nx < 4.6 ? p.x - (ax.x < 4.6 ? uNS.x : ax.y < 4.6 ? uNS.y : uNS.z) : p.y - (az.x < 4.6 ? uEW.x : az.y < 4.6 ? uEW.y : uEW.z);
    if (across < 4.2) {
      float s = abs(fract(lane / 1.05 + .5) - .5) * 1.05;
      m = max(m, band(far - 6.9, 1.15, f) * (1. - smoothstep(.27 - f, .27 + f, s)));    // zebra
      m = max(m, band(far - 9.2, .15, f) * step(across, 4.1));
    }
    return m;
  }
`;
const beginLights = THREE.ShaderChunk.lights_fragment_begin
  .replace('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0')
  .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= moonSeen;');
const LIGHT = /* glsl */`
  vec2 mapAt = vWP.xz + normalize(vWN).xz * .45;
  vec4 bA = texture2D(uLA, (mapAt - uMap.xy) / uMap.zw), bB = texture2D(uLB, (mapAt - uMap.xy) / uMap.zw);
  float moonSeen = smoothstep(bB.w - .55, bB.w + .55, vWP.y + .55);
  float openSky = bA.a;
  for (int i = 0; i < ${CASTERS}; i++) if (uCastS[i].w > 0.) {
    openSky *= mix(1., clearOf(vWP, vec3(0., 1., 0.), uCastP[i], uCastS[i] + vec4(.12, 0., .12, 0.)), .75); moonSeen *= clearOf(vWP, vec3(${MOON.toArray().map((v) => v.toFixed(4)).join(', ')}), uCastP[i], uCastS[i]); }
  ${beginLights}
  {
    vec3 lamp = vec3(mapAt.x + bB.x, bB.y, mapAt.y + bB.z), L = lamp - vWP; float d2 = dot(L, L);
    float k = clamp((bB.x*bB.x + bB.y*bB.y + bB.z*bB.z) / max(d2, .25), 0., 5.);
    k *= mix(1., .3, smoothstep(lamp.y - .2, lamp.y + 2.5, vWP.y));              // lanterns have lids
    vec3 dir = L / sqrt(max(d2, 1e-4)); float seen = 1.;
    for (int i = 0; i < ${CASTERS}; i++) if (uCastS[i].w > 0.) seen *= clearOf(vWP + vec3(0., .02, 0.), dir, uCastP[i], uCastS[i]);
    directLight.color = bA.rgb * k * seen; directLight.direction = normalize((viewMatrix * vec4(dir, 0.)).xyz); directLight.visible = true;
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    for (int i = 0; i < 2; i++) if (uExtraC[i].w > 0.) {
      vec3 e = uExtraP[i].xyz - vWP; if (i == 0) e.z = clamp(vWP.z, -1.9, 1.9) - vWP.z;   // 0 is the open roller door, 1 the porch light
      float q = dot(e, e); vec3 ed = e / sqrt(max(q, 1e-3));
      float cone = i == 0 ? pow(max(0., ed.x), .8) * smoothstep(-12.2, -12.6, vWP.x) : 1.;
      directLight.color = uExtraC[i].rgb * cone / (q + .6); directLight.direction = normalize((viewMatrix * vec4(ed, 0.)).xyz);
      RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    }
    reflectedLight.indirectDiffuse += bA.rgb * .055 * mix(1., .25, smoothstep(3., 12., vWP.y)) * material.diffuseColor;     // bounced
  }
`;
const MIRROR = /* glsl */`
  if (uRefN > 0) {
    vec3 wn = inverseTransformDirection(normal, viewMatrix); wn = normalize(mix(vec3(0., 1., 0.), wn, .35 + .4 * roughnessFactor));
    vec3 v = normalize(vWP - cameraPosition), r = reflect(v, wn); float rl = length(r.xz), rough = roughnessFactor;
    float fres = .03 + .97 * pow(1. - clamp(-v.y, 0., 1.), 5.); vec3 sum = vec3(0.);
    float sa = .025 + .2 * rough * rough, se = .1 + .8 * rough;
    for (int i = 0; i < ${REFLECTIONS}; i++) {
      if (i >= uRefN) break;
      vec3 t = uRefP[i].xyz - vWP; float tl = length(t.xz);
      float az = length(r.xz / rl - t.xz / tl) , el = atan(t.y, tl) - atan(r.y, rl);
      sum += uRefC[i] * exp(-az*az/(sa*sa) - el*el/(se*se)) / (sa * se * 90.);
    }
    reflectedLight.directSpecular += sum * fres * (1. - rough * .55);
  }
`;

/** Shared night lighting for everything in town that never moves. */
export class OutdoorLight {
  readonly uniforms: Record<string, THREE.IUniform>;
  constructor(sources: Source[], occluders: Occluder[], contacts: Occluder[], ns: number[], ew: number[], town: THREE.Vector4) {
    const { a, b } = bake(sources, occluders, contacts), v4 = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
    this.uniforms = {
      uLA: { value: a }, uLB: { value: b }, uMap: { value: new THREE.Vector4(X0, Z0, NX * TEXEL, NZ * TEXEL) },
      uExtraP: { value: v4(2) }, uExtraC: { value: v4(2) }, uCastP: { value: v4(CASTERS) }, uCastS: { value: v4(CASTERS) },
      uRefP: { value: v4(REFLECTIONS) }, uRefC: { value: Array.from({ length: REFLECTIONS }, () => new THREE.Color(0)) }, uRefN: { value: 0 },
      uNoise: { value: noise() }, uNS: { value: new THREE.Vector3(...ns) }, uEW: { value: new THREE.Vector3(...ew) }, uTown: { value: town },
      uTarget: { value: -1 }, uTime: { value: 0 }, uPark: { value: new THREE.Vector2((PARK.x0 + PARK.x1) / 2, (PARK.z0 + PARK.z1) / 2) },
    };
  }

  patch<M extends THREE.MeshStandardMaterial>(m: M, o: OutdoorOptions = {}): M {
    m.customProgramCacheKey = () => 'town' + JSON.stringify(o);
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      const attrs = (o.glow ? 'attribute float aGlow, aId; varying float vGlow, vId;' : '') + (o.panes ? 'attribute vec4 aCell; varying vec4 vCell; varying vec2 vPane;' : '');
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vWP, vWN;\n${attrs}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          { vec4 wp = vec4(transformed, 1.); vec3 wn = objectNormal;
            #ifdef USE_INSTANCING
              wp = instanceMatrix * wp; wn = mat3(instanceMatrix) * wn;
            #endif
            vWP = (modelMatrix * wp).xyz; vWN = mat3(modelMatrix) * wn; }
          ${o.glow ? 'vGlow = aGlow; vId = aId;' : ''}${o.panes ? 'vCell = aCell; vPane = uv;' : ''}`);
      let f = s.fragmentShader.replace('#include <common>', `#include <common>\n${PARS}${o.road ? ROAD : ''}
        ${o.glow ? 'varying float vGlow, vId; uniform float uTarget, uTime;' : ''}${o.panes ? 'varying vec4 vCell; varying vec2 vPane;' : ''}`);
      f = f.replace('#include <lights_fragment_begin>', LIGHT);
      f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= openSky; reflectedLight.indirectSpecular *= openSky;
        ${o.wet || o.road ? MIRROR : ''}`);
      if (o.glow) f = f.replace('#include <emissivemap_fragment>', `
        float glow = vGlow; if (vId >= 0.) glow = abs(vId - uTarget) < .5 ? 1.6 + .5 * sin(uTime * 3.) : .1;
        totalEmissiveRadiance += diffuseColor.rgb * glow;`);
      if (o.panes) f = f.replace('#include <map_fragment>', `vec4 pane = texture2D(map, (floor(vCell.xy) + mix(vec2(.02), vec2(.98), vPane)) / vec2(${o.panes[0]}., ${o.panes[1]}.)); diffuseColor.rgb = pane.rgb * mix(.22, .6, vCell.z);`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += pane.rgb * vCell.z * mix(vec3(1.), vec3(1., .72, .42), vCell.w);');
      if (o.road) f = f.replace('#include <map_fragment>', `#include <map_fragment>
          float big = noise2(vWP.xz * .012), mid = noise2(vWP.zx * .061 + .3), fine = noise2(vWP.xz * .37);
          diffuseColor.rgb *= mix(.55, 1.05, big * .6 + mid * .4);
          float white = paint(vWP.xz) * step(vWP.y, .05); white *= smoothstep(.2, .5, fine * .55 + mid * .6);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .61, .56), white * .8);
          float puddle = smoothstep(.6, .72, big * .55 + mid * .5 + fine * .06) * (1. - white * .5);
          diffuseColor.rgb *= mix(1., .45, puddle);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(clamp(roughnessFactor * .55, .28, .8), .07, puddle);`)
        .replace('#include <normal_fragment_maps>', `vec3 flatN = normal;\n#include <normal_fragment_maps>\nnormal = normalize(mix(normal, flatN, puddle * .94));`);
      if (o.park) f = f.replace('#include <map_fragment>', `#include <map_fragment>
          { vec2 c = vWP.xz - uPark.xy; vec2 w = vec2(noise2(vWP.xz * .11), noise2(vWP.zx * .11)) - .5; vec2 q = c + w * .7;
            float d = min(min(abs(q.x), abs(q.y)) - 1.6, abs(length(q) - 4.6) - 1.5); float path = 1. - smoothstep(-.12, .22, d);
            diffuseColor.rgb *= mix(vec3(.55, .75, .5), vec3(1.), noise2(vWP.xz * .02)) ;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.25, .22, .175) * (.65 + .6 * noise2(vWP.xz * .9)), path); }`).replace(PARS, PARS + 'uniform vec2 uPark;');
      s.fragmentShader = f;
    };
    return m;
  }
}

/** Soft tileable noise in one channel, for puddles and worn paint. */
function noise() {
  const n = 256, d = new Uint8Array(n * n * 4);
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const h = new Float32Array(n * n);
  for (let o = 0, amp = 0.5; o < 5; o++, amp *= 0.55) {
    const c = 5 << o, g = Float32Array.from({ length: c * c }, rnd);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = (x / n) * c, fy = (y / n) * c, x0 = Math.floor(fx), y0 = Math.floor(fy); let u = fx - x0, v = fy - y0; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const a = g[y0 * c + x0], b = g[y0 * c + ((x0 + 1) % c)], e = g[((y0 + 1) % c) * c + x0], f = g[((y0 + 1) % c) * c + ((x0 + 1) % c)];
      h[y * n + x] += amp * (a + (b - a) * u + (e - a) * v + (a - b - e + f) * u * v);
    }
  }
  let lo = 9, hi = -9; for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  h.forEach((v, i) => { const k = ((v - lo) / (hi - lo)) * 255; d.set([k, k, k, 255], i * 4); });
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Building footprints, as light sees them. */
export const buildingOccluders = (height: (id: number) => number): Occluder[] =>
  buildings.map((b) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, z0: b.z - b.d / 2, z1: b.z + b.d / 2, h: height(b.id) }));
/** Is there a building between two spots? */
export function buildingBetween(ax: number, az: number, bx: number, bz: number, list: Occluder[]) { return list.some((o) => crossing(ax, az, bx, bz, o) !== null); }
