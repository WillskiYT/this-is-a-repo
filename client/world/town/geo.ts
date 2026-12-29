import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Assets, PropName } from '../../assets';
import { OUT, type Building, type Side } from '../../../shared/town';

type V = readonly [number, number, number];
export interface Uv { u0: number; v0: number; u1: number; v1: number }

/** One face of a building: `u` runs to the right as seen from the street, `y` up, `out` away from the wall. */
export class Face {
  readonly n: V; readonly r: V;
  constructor(readonly ox: number, readonly oz: number, readonly side: Side, readonly width: number) {
    const [x, z] = OUT[side];
    this.n = [x, 0, z]; this.r = [z, 0, -x];
  }
  static of(b: Building, side: Side) {
    const [x, z] = OUT[side], w = z ? b.w : b.d, r = [z, -x];
    return new Face(b.x + x * b.w / 2 - r[0] * w / 2, b.z + z * b.d / 2 - r[1] * w / 2, side, w);
  }
  at(u: number, y: number, out = 0): V { return [this.ox + this.r[0] * u + this.n[0] * out, y, this.oz + this.r[2] * u + this.n[2] * out]; }
  /** Turn for a model whose front faces +Z. */
  get yaw() { return Math.atan2(this.n[0], this.n[2]); }
  /** Horizontal texture coordinate, so that bricks line up along a street. */
  along(u: number) { return this.r[0] ? this.ox * this.r[0] + u : this.oz * this.r[2] + u; }
}

/** Collects flat pieces that share a surface into one mesh. */
export class Pieces {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private col: number[] = []; private index: number[] = [];
  private extra = new Map<string, { size: number; data: number[] }>();
  /** Extra values for the next pieces, for example the light strength of a sign. */
  attrs: Record<string, number[]> = {};
  color = new THREE.Color(1, 1, 1);
  constructor(readonly tile = 1) {}
  get empty() { return !this.index.length; }

  /** Corners run counter-clockwise seen from the front, starting bottom left. */
  quad(a: V, b: V, c: V, d: V, n: V, uv: number[]) {
    const i = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d); this.uv.push(...uv);
    for (let k = 0; k < 4; k++) {
      this.nor.push(...n); this.col.push(this.color.r, this.color.g, this.color.b);
      for (const [name, v] of Object.entries(this.attrs)) { let e = this.extra.get(name); if (!e) this.extra.set(name, (e = { size: v.length, data: [] })); e.data.push(...v); }
    }
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** A rectangle on a wall, textured at real size. */
  wall(f: Face, u0: number, y0: number, u1: number, y1: number, out = 0, uv?: Uv) {
    const t = this.tile, a = f.along(u0) / t, b = f.along(u1) / t;
    this.quad(f.at(u0, y0, out), f.at(u1, y0, out), f.at(u1, y1, out), f.at(u0, y1, out), f.n,
      uv ? [uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1] : [a, y0 / t, b, y0 / t, b, y1 / t, a, y1 / t]);
  }
  /** A block standing proud of a wall. The hidden back is left out. */
  proud(f: Face, u0: number, y0: number, u1: number, y1: number, out1: number, out0 = 0) {
    const t = this.tile, l: V = [-f.r[0], 0, -f.r[2]], w = (u1 - u0) / t, h = (y1 - y0) / t, d = (out1 - out0) / t;
    this.wall(f, u0, y0, u1, y1, out1);
    this.quad(f.at(u1, y0, out1), f.at(u1, y0, out0), f.at(u1, y1, out0), f.at(u1, y1, out1), f.r, [0, 0, d, 0, d, h, 0, h]);
    this.quad(f.at(u0, y0, out0), f.at(u0, y0, out1), f.at(u0, y1, out1), f.at(u0, y1, out0), l, [0, 0, d, 0, d, h, 0, h]);
    this.quad(f.at(u0, y1, out1), f.at(u1, y1, out1), f.at(u1, y1, out0), f.at(u0, y1, out0), [0, 1, 0], [0, 0, w, 0, w, d, 0, d]);
    if (y0 > 0.02) this.quad(f.at(u0, y0, out0), f.at(u1, y0, out0), f.at(u1, y0, out1), f.at(u0, y0, out1), [0, -1, 0], [0, 0, w, 0, w, d, 0, d]);
  }
  /** Upright block, centred on x and z, standing on y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, bottom = y > 0.3) {
    const c = Math.cos(yaw), s = Math.sin(yaw), p = (a: number, b: number, e: number): V => [x + a * c + e * s, y + b, z - a * s + e * c], n = (a: number, e: number): V => [a * c + e * s, 0, -a * s + e * c];
    const W = w / 2, D = d / 2, t = this.tile;
    this.quad(p(-W, 0, D), p(W, 0, D), p(W, h, D), p(-W, h, D), n(0, 1), [0, 0, w / t, 0, w / t, h / t, 0, h / t]);
    this.quad(p(W, 0, -D), p(-W, 0, -D), p(-W, h, -D), p(W, h, -D), n(0, -1), [0, 0, w / t, 0, w / t, h / t, 0, h / t]);
    this.quad(p(W, 0, D), p(W, 0, -D), p(W, h, -D), p(W, h, D), n(1, 0), [0, 0, d / t, 0, d / t, h / t, 0, h / t]);
    this.quad(p(-W, 0, -D), p(-W, 0, D), p(-W, h, D), p(-W, h, -D), n(-1, 0), [0, 0, d / t, 0, d / t, h / t, 0, h / t]);
    this.quad(p(-W, h, D), p(W, h, D), p(W, h, -D), p(-W, h, -D), [0, 1, 0], [0, 0, w / t, 0, w / t, d / t, 0, d / t]);
    if (bottom) this.quad(p(-W, 0, -D), p(W, 0, -D), p(W, 0, D), p(-W, 0, D), [0, -1, 0], [0, 0, w / t, 0, w / t, d / t, 0, d / t]);
  }
  /** Flat ground between two corners, textured by its place in the world. */
  floor(x0: number, z0: number, x1: number, z1: number, y: number, slope: [number, number, number, number] = [y, y, y, y]) {
    const t = this.tile;
    this.quad([x0, slope[0], z1], [x1, slope[1], z1], [x1, slope[2], z0], [x0, slope[3], z0], [0, 1, 0], [x0 / t, -z1 / t, x1 / t, -z1 / t, x1 / t, -z0 / t, x0 / t, -z0 / t]);
  }
  /** Round bar between two points. */
  bar(a: V, b: V, r: number, sides = 6) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A).normalize(), x = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize(), y = d.clone().cross(x);
    const ring = (o: THREE.Vector3, k: number): [V, V] => { const t = (k / sides) * Math.PI * 2, n = x.clone().multiplyScalar(Math.cos(t)).addScaledVector(y, Math.sin(t)); return [[o.x + n.x * r, o.y + n.y * r, o.z + n.z * r], [n.x, n.y, n.z]]; };
    for (let k = 0; k < sides; k++) { const [p, n] = ring(A, k), [q] = ring(A, k + 1), [s] = ring(B, k + 1), [e] = ring(B, k); this.quad(p, q, s, e, n, [0, 0, 1, 0, 1, 1, 0, 1]); }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    for (const [n, e] of this.extra) g.setAttribute(n, new THREE.Float32BufferAttribute(e.data, e.size));
    g.setIndex(this.index);
    return g;
  }
}

export interface Spot3 { x: number; y?: number; z: number; yaw?: number; scale?: number; pitch?: number }
/** A downloaded prop as few instanced meshes as it has surfaces. `parts` keeps only the named pieces, `centre` moves them to the origin ('across' keeps their back at 0, for things on a wall). */
export function instances(assets: Assets, prop: PropName, at: Spot3[], material: (m: THREE.MeshStandardMaterial) => THREE.Material, o: { parts?: RegExp; centre?: boolean | 'across' } = {}) {
  const src = assets.props.get(prop)!.scene, sets = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>(), v = new THREE.Vector3(), nm = new THREE.Matrix3();
  src.updateMatrixWorld(true);
  src.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    if (o.parts) { let p: THREE.Object3D | null = m; while (p && !o.parts.test(p.name)) p = p.parent; if (!p) return; }
    // Downloaded models store packed numbers: unpack them so that pieces can be joined.
    const g = m.geometry, out = new THREE.BufferGeometry(), P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, n = P.count, p3 = new Float32Array(n * 3), n3 = new Float32Array(n * 3), u2 = new Float32Array(n * 2);
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld).toArray(p3, i * 3); v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(n3, i * 3);
      if (U) { u2[i * 2] = U.getX(i); u2[i * 2 + 1] = U.getY(i); }
    }
    out.setAttribute('position', new THREE.BufferAttribute(p3, 3)); out.setAttribute('normal', new THREE.BufferAttribute(n3, 3)); out.setAttribute('uv', new THREE.BufferAttribute(u2, 2));
    out.setIndex(g.index ? Array.from(g.index.array) : Array.from({ length: n }, (_, i) => i));
    const mat = m.material as THREE.MeshStandardMaterial;
    sets.set(mat, [...(sets.get(mat) ?? []), out]);
  });
  const box = new THREE.Box3();
  for (const l of sets.values()) for (const g of l) { g.computeBoundingBox(); box.union(g.boundingBox!); }
  const c = box.getCenter(new THREE.Vector3()), meshes: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (const [mat, list] of sets) {
    const g = mergeGeometries(list);
    if (o.centre) g.translate(-c.x, 0, o.centre === 'across' ? -box.min.z : -c.z);
    const inst = new THREE.InstancedMesh(g, material(mat), at.length);
    at.forEach((s, i) => inst.setMatrixAt(i, m4.compose(v.set(s.x, s.y ?? 0, s.z), q.setFromEuler(e.set(s.pitch ?? 0, s.yaw ?? 0, 0, 'YXZ')), new THREE.Vector3().setScalar(s.scale ?? 1))));
    inst.computeBoundingSphere();
    meshes.push(inst);
  }
  return { meshes, size: box.getSize(new THREE.Vector3()) };
}

/** A bare winter tree: branches that fork and thin out. Two calls with different seeds give different trees. */
export function tree(seed: number) {
  const p = new Pieces(1), rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const grow = (a: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, depth: number) => {
    const mid = a.clone().addScaledVector(dir, len * 0.5).add(new THREE.Vector3(rnd() - 0.5, 0, rnd() - 0.5).multiplyScalar(len * 0.09)), b = mid.clone().addScaledVector(dir, len * 0.5), sides = depth > 3 ? 7 : depth > 2 ? 4 : 3;
    if (depth < 3) taper(p, a, b, r, r * 0.66, sides); else { taper(p, a, mid, r, r * 0.84, sides); taper(p, mid, b, r * 0.84, r * 0.68, sides); }
    if (!depth) return;
    const kids = depth > 3 ? 3 : rnd() < 0.45 ? 3 : 2, spin = rnd() * 6.28;
    for (let i = 0; i < kids; i++) {
      const t = spin + (i / kids) * 6.28 + rnd() * 0.7, spread = 0.42 + rnd() * 0.4, side = new THREE.Vector3(Math.cos(t), 0, Math.sin(t));
      const d = dir.clone().multiplyScalar(Math.cos(spread)).addScaledVector(side, Math.sin(spread)); d.y += 0.16; d.normalize();
      grow(i ? a.clone().lerp(b, 0.72 + rnd() * 0.25) : b, d, len * (0.64 + rnd() * 0.18), r * (0.5 + rnd() * 0.16), depth - 1);
    }
  };
  grow(new THREE.Vector3(0, -0.1, 0), new THREE.Vector3(0.03, 1, 0.02).normalize(), 2.1, 0.15, 5);
  return p.geometry();
}
function taper(p: Pieces, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides: number) {
  const d = b.clone().sub(a).normalize(), x = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize(), y = d.clone().cross(x);
  const pt = (o: THREE.Vector3, r: number, k: number): V => { const t = (k / sides) * Math.PI * 2; return [o.x + (x.x * Math.cos(t) + y.x * Math.sin(t)) * r, o.y + (x.y * Math.cos(t) + y.y * Math.sin(t)) * r, o.z + (x.z * Math.cos(t) + y.z * Math.sin(t)) * r]; };
  for (let k = 0; k < sides; k++) { const t = ((k + 0.5) / sides) * Math.PI * 2, n: V = [x.x * Math.cos(t) + y.x * Math.sin(t), x.y * Math.cos(t) + y.y * Math.sin(t), x.z * Math.cos(t) + y.z * Math.sin(t)]; p.quad(pt(a, ra, k), pt(a, ra, k + 1), pt(b, rb, k + 1), pt(b, rb, k), n, [0, 0, 0.3, 0, 0.3, 1, 0, 1]); }
}
