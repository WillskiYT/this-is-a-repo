import type { PlayerState } from './protocol';

export const wrapAngle = (a: number) => a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));
/** A jump this long is a teleport (respawn, rejoin), not movement. */
const TELEPORT = 3;
const CORRECT_MS = 200;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * Smooths another player's movement. Samples carry the sender's clock, so uneven network
 * delivery does not become uneven motion: only the fastest recent trip sets the clock offset.
 */
export class SnapshotBuffer {
  private buf: PlayerState[] = [];
  private offset = Infinity;
  /** Distance between where the player was drawn and where new data puts them. Fades out instead of snapping. */
  private err = { x: 0, y: 0, z: 0, at: 0 };

  constructor(private delay: number, private maxExtrapolate: number) {}

  clear() { this.buf.length = 0; this.offset = Infinity; this.err = { x: 0, y: 0, z: 0, at: 0 }; }
  get latest() { return this.buf[this.buf.length - 1]; }

  push(s: PlayerState, now: number) {
    let before = this.sample(now);
    const last = this.latest;
    if (last && s.t <= last.t) {
      if (last.t - s.t < 2000) return;      // late duplicate
      this.clear();                         // the sender reloaded: their clock started again
      before = null;
    }
    const o = now - s.t;
    // Follow faster trips at once and slower ones gradually, so a lasting change in lag is absorbed.
    this.offset = o < this.offset ? o : lerp(this.offset, o, 0.02);
    this.buf.push(s);
    while (this.buf.length > 60) this.buf.shift();
    const after = this.raw(now);
    if (!before || !after) return;
    const dx = before.x - after.x, dy = before.y - after.y, dz = before.z - after.z;
    this.err = Math.hypot(dx, dy, dz) < TELEPORT ? { x: dx, y: dy, z: dz, at: now } : { x: 0, y: 0, z: 0, at: now };
  }

  /** Rewrites what is stored when positions start being measured from something else, like the van. */
  rebase(change: (s: PlayerState) => PlayerState) { this.buf = this.buf.map(change); this.err.at = -Infinity; }

  sample(now: number): PlayerState | null {
    const s = this.raw(now);
    if (!s) return null;
    const k = Math.exp(-Math.max(0, now - this.err.at) / CORRECT_MS);
    s.x += this.err.x * k; s.y += this.err.y * k; s.z += this.err.z * k;
    return s;
  }

  private raw(now: number): PlayerState | null {
    const b = this.buf;
    if (!b.length) return null;
    const t = now - this.offset - this.delay;
    if (t <= b[0].t) return { ...b[0] };
    for (let i = b.length - 1; i > 0; i--) {
      const a = b[i - 1], c = b[i];
      if (t >= a.t && t <= c.t) {
        if (Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z) > TELEPORT) return { ...c };   // teleport: do not slide
        const k = (t - a.t) / (c.t - a.t);
        return {
          t, x: lerp(a.x, c.x, k), y: lerp(a.y, c.y, k), z: lerp(a.z, c.z, k),
          yaw: a.yaw + wrapAngle(c.yaw - a.yaw) * k, pitch: lerp(a.pitch, c.pitch, k),
          vx: lerp(a.vx, c.vx, k), vz: lerp(a.vz, c.vz, k), flags: c.flags,
        };
      }
    }
    const l = b[b.length - 1], over = t - l.t;
    const dt = Math.min(over, this.maxExtrapolate) / 1000;
    const stopped = over > this.maxExtrapolate * 2;
    return { ...l, x: l.x + l.vx * dt, z: l.z + l.vz * dt, vx: stopped ? 0 : l.vx, vz: stopped ? 0 : l.vz };
  }
}

export interface Pose { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }
const nlerp = (a: number[], b: number[], i: number, k: number, out: Pose) => {
  out.x = lerp(a[i], b[i], k); out.y = lerp(a[i + 1], b[i + 1], k); out.z = lerp(a[i + 2], b[i + 2], k);
  const s = a[i + 3] * b[i + 3] + a[i + 4] * b[i + 4] + a[i + 5] * b[i + 5] + a[i + 6] * b[i + 6] < 0 ? -1 : 1;
  const x = lerp(a[i + 3], s * b[i + 3], k), y = lerp(a[i + 4], s * b[i + 4], k), z = lerp(a[i + 5], s * b[i + 5], k), w = lerp(a[i + 6], s * b[i + 6], k);
  const l = Math.hypot(x, y, z, w) || 1;
  out.qx = x / l; out.qy = y / l; out.qz = z / l; out.qw = w / l;
};

/** The same smoothing for the van and boxes. Frames are flat number lists whose first entry is the host's clock. */
export class FrameBuffer {
  private buf: number[][] = [];
  private offset = Infinity;
  constructor(private delay: number, private maxExtrapolate: number) {}
  clear() { this.buf.length = 0; this.offset = Infinity; }
  get latest() { return this.buf[this.buf.length - 1]; }

  push(f: number[], now: number) {
    const last = this.latest;
    if (last && f[0] <= last[0]) { if (last[0] - f[0] < 2000) return; this.clear(); }
    const o = now - f[0];
    this.offset = o < this.offset ? o : lerp(this.offset, o, 0.02);
    this.buf.push(f);
    while (this.buf.length > 40) this.buf.shift();
  }
  /** The two frames around `now`, and how far between them. `over` is seconds past the newest one. */
  find(now: number): { a: number[]; b: number[]; k: number; over: number } | null {
    const b = this.buf;
    if (!b.length) return null;
    const t = now - this.offset - this.delay;
    if (t <= b[0][0]) return { a: b[0], b: b[0], k: 0, over: 0 };
    for (let i = b.length - 1; i > 0; i--) if (t >= b[i - 1][0] && t <= b[i][0]) return { a: b[i - 1], b: b[i], k: (t - b[i - 1][0]) / (b[i][0] - b[i - 1][0]), over: 0 };
    const l = b[b.length - 1];
    return { a: l, b: l, k: 0, over: Math.min(t - l[0], this.maxExtrapolate) / 1000 };
  }
  /** Reads one pose starting at index `i`. Long jumps are teleports and are not slid across. */
  static pose(f: { a: number[]; b: number[]; k: number }, i: number, out: Pose) {
    const far = Math.hypot(f.a[i] - f.b[i], f.a[i + 1] - f.b[i + 1], f.a[i + 2] - f.b[i + 2]) > TELEPORT;
    nlerp(f.a, f.b, i, far ? 1 : f.k, out);
    return out;
  }
}
