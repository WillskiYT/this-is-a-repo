import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Bears in a lane: columns and rows, how far apart they lie, and how much bigger they are than the model. */
export const COLS = 4, ROWS = 6, LANE = 0.265, PITCH = { x: 0.062, z: 0.081 }, BEAR = 1.3;
/** Heights in a mould: the face the cavities are cut into, and how deep they go. */
export const FACE = 0.034;

type P = [x: number, y: number, z: number, nx: number, ny: number, nz: number];
const geometry = (pos: number[], nor: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); return g; };

/** The front half of a bear, cut off flat like real gummy bears, and the outline of the cut. */
export function halve(mesh: THREE.Mesh): { front: P[][]; outline: THREE.Vector2[] } {
  mesh.updateWorldMatrix(true, false);
  const g = mesh.geometry, at = g.attributes.position, no = g.attributes.normal, idx = g.index!, m = mesh.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), n = new THREE.Vector3();
  const box = new THREE.Box3().setFromBufferAttribute(at as THREE.BufferAttribute).applyMatrix4(m), mid = (box.min.y + box.max.y) / 2;
  const point = (i: number): P => { v.fromBufferAttribute(at, i).applyMatrix4(m); n.fromBufferAttribute(no, i).applyMatrix3(nm).normalize(); return [v.x * BEAR, (v.y - mid) * BEAR, v.z * BEAR, n.x, n.y, n.z]; };
  const mix = (a: P, b: P): P => { const t = a[2] / (a[2] - b[2]); return a.map((q, i) => (i === 2 ? 0 : q + (b[i] - q) * t)) as P; };
  const front: P[][] = [], next = new Map<string, { key: string; at: THREE.Vector2 }>(), key = (p: P) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  for (let i = 0; i < idx.count; i += 3) {
    const tri = [0, 1, 2].map((k) => point(idx.getX(i + k))), out: P[] = [], cut: P[] = [];
    tri.forEach((a, k) => { const b = tri[(k + 1) % 3]; if (a[2] > 0) out.push(a); if (a[2] > 0 !== b[2] > 0) { const c = a[2] > 0 ? mix(a, b) : mix(b, a); out.push(c); cut.push(c); } });
    for (let k = 2; k < out.length; k++) front.push([out[0], out[k - 1], out[k]]);
    // Walk the cut in one direction: from where the triangle leaves the front to where it comes back.
    if (cut.length === 2) { const [a, b] = tri[0][2] > 0 ? cut : [cut[1], cut[0]]; if (key(a) !== key(b)) next.set(key(a), { key: key(b), at: new THREE.Vector2(a[0], a[1]) }); }
  }
  // The longest closed loop is the bear.
  let outline: THREE.Vector2[] = [];
  while (next.size) {
    const loop: THREE.Vector2[] = []; let k: string | undefined = next.keys().next().value;
    while (k !== undefined && next.has(k)) { const e: { key: string; at: THREE.Vector2 } = next.get(k)!; next.delete(k); loop.push(e.at); k = e.key; }
    if (loop.length > outline.length) outline = loop;
  }
  if (THREE.ShapeUtils.isClockWise(outline)) outline.reverse();
  return { front, outline };
}

/** A flat shape facing up. Outline x stays x, outline y becomes depth. */
function sheet(contour: THREE.Vector2[], holes: THREE.Vector2[][], y: number) {
  const all = [...contour, ...holes.flat()], pos: number[] = [], nor: number[] = [];
  for (const f of THREE.ShapeUtils.triangulateShape(contour, holes)) {
    const [a, b, c] = f.map((i) => all[i]), up = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y) > 0;
    for (const p of up ? [a, b, c] : [a, c, b]) { pos.push(p.x, y, p.y); nor.push(0, 1, 0); }
  }
  return geometry(pos, nor);
}

/** Middle of every cavity, lane by lane. The syrup spreads from the middle of a lane, so `far` says how late each one fills. */
export const CELLS = (() => {
  const out: { lane: number; x: number; z: number; far: number }[] = [];
  for (let lane = 0; lane < 3; lane++) for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    const x = (c - (COLS - 1) / 2) * PITCH.x, z = (r - (ROWS - 1) / 2) * PITCH.z;
    out.push({ lane, x: (lane - 1) * LANE + x, z, far: Math.hypot(x, z) / Math.hypot(1.5 * PITCH.x, 2.5 * PITCH.z) });
  }
  return out;
})();

/** Everything made from the bear: the mould with real cavities, the syrup in one cavity, and the bear that comes out of it. */
export function mouldKit(src: THREE.Mesh) {
  const { front, outline } = halve(src);
  let depth = 0; for (const t of front) for (const p of t) depth = Math.max(depth, p[2]);
  // Face down in the mould: the front of the bear points at the bottom. Seen from inside, so everything is turned inside out.
  const pos: number[] = [], nor: number[] = [];
  for (const [a, b, c] of front) for (const p of [a, c, b]) { pos.push(p[0], FACE - p[2], p[1]); nor.push(-p[3], p[5], -p[4]); }
  const half = [PITCH.x / 2, PITCH.z / 2], cell = mergeGeometries([geometry(pos, nor), sheet([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector2(x * half[0], z * half[1])), [outline], FACE)]);
  // Darker towards the bottom, where little light gets in.
  const at = cell.attributes.position, shade = new Float32Array(at.count * 3).map((_, i) => { const k = (at.getY(Math.floor(i / 3)) - FACE + depth) / depth; return 0.38 + 0.62 * Math.min(1, Math.max(0, k)) ** 0.8; });
  cell.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  const rubber = mergeGeometries(CELLS.map((c) => cell.clone().translate(c.x, 0, c.z)));
  const bar = (x: number, z: number, w: number, d: number, h = 0.046) => new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z);
  const ex = LANE + 2 * PITCH.x, ez = 3 * PITCH.z;
  const frame = mergeGeometries([bar(0, 0, 2 * ex, 2 * ez, 0.006), bar(0, ez + 0.0085, 2 * ex + 0.034, 0.017), bar(0, -ez - 0.0085, 2 * ex + 0.034, 0.017), bar(ex + 0.0085, 0, 0.017, 2 * ez), bar(-ex - 0.0085, 0, 0.017, 2 * ez), bar(LANE / 2, 0, LANE - 4 * PITCH.x, 2 * ez), bar(-LANE / 2, 0, LANE - 4 * PITCH.x, 2 * ez)]);
  // A little wider than the cut: the walls of the cavity hide what is too much.
  const pool = sheet(outline.map((p) => p.clone().multiplyScalar(1.02)), [], 0);
  // On its flat back, looking up.
  const bp: number[] = [], bn: number[] = [];
  for (const t of front) for (const p of t) { bp.push(p[0], p[2] - depth / 2, -p[1]); bn.push(p[3], p[5], -p[4]); }
  const back = sheet(outline.map((p) => new THREE.Vector2(p.x, -p.y)), [], 0), q = back.attributes.position, flat: number[] = [], down: number[] = [];
  for (let i = 0; i < q.count; i += 3) for (const k of [i, i + 2, i + 1]) { flat.push(q.getX(k), -depth / 2, q.getZ(k)); down.push(0, -1, 0); }
  return { rubber, frame, pool, bear: mergeGeometries([geometry(bp, bn), geometry(flat, down)]), depth, outline };
}
export type Kit = ReturnType<typeof mouldKit>;
