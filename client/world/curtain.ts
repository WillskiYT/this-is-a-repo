import * as THREE from 'three';

const STRIP = 0.21, STEP = 0.165;
export interface Pusher { x: number; y: number; z: number; vx: number; vz: number }

/** A doorway of hanging plastic strips. Each strip is a damped pendulum that people push aside. */
export class StripCurtain {
  readonly mesh: THREE.InstancedMesh;
  private n: number;
  private a: Float32Array;               // per strip: swing through the doorway, swing along it
  private v: Float32Array;
  private rest: Float32Array;
  private attr: THREE.InstancedBufferAttribute;
  private inv = new THREE.Matrix4();
  private p = new THREE.Vector3(); private d = new THREE.Vector3();
  private quiet = 0;
  /** 0..1, how much the strips are moving. */
  energy = 0;

  constructor(readonly width: number, readonly height: number, mat: THREE.MeshStandardMaterial) {
    this.n = Math.floor((width - STRIP) / STEP) + 1;
    this.a = new Float32Array(this.n * 2);
    this.v = new Float32Array(this.n * 2);
    this.rest = Float32Array.from({ length: this.n }, (_, i) => (i % 2 ? 0.012 : -0.012));
    const g = new THREE.PlaneGeometry(STRIP, height, 2, 14);
    g.translate(0, -height / 2, 0);
    this.attr = new THREE.InstancedBufferAttribute(this.a, 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSwing', this.attr);
    this.mesh = new THREE.InstancedMesh(g, mat, this.n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.n; i++) this.mesh.setMatrixAt(i, m.makeTranslation(this.x(i), height, this.rest[i]));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  private x(i: number) { return -this.width / 2 + STRIP / 2 + i * ((this.width - STRIP) / (this.n - 1)); }

  static material() {
    const m = new THREE.MeshPhysicalMaterial({
      color: 0xdfe6d2, transparent: true, opacity: 0.34, roughness: 0.16, metalness: 0, side: THREE.DoubleSide, depthWrite: false,
      specularIntensity: 1, envMapIntensity: 2.2,
    });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aSwing;')
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float hang = clamp(-position.y / 2.5, 0.0, 1.0);
          objectNormal = normalize(vec3(position.x * 1.6, aSwing.x * hang * 1.4, 1.0));`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float curve = pow(hang, 1.45) * 2.5;
          transformed.z += sin(aSwing.x) * curve + position.x * position.x * 1.2;
          transformed.x += sin(aSwing.y) * curve;
          transformed.y += (1.0 - cos(aSwing.x)) * curve * 0.75;`);
    };
    return m;
  }

  update(dt: number, people: Pusher[]) {
    this.mesh.updateWorldMatrix(true, false);
    this.inv.copy(this.mesh.matrixWorld).invert();
    let active = false;
    const near: { x: number; z: number; dir: number }[] = [];
    for (const q of people) {
      this.p.set(q.x, q.y, q.z).applyMatrix4(this.inv);
      if (Math.abs(this.p.z) > 1.1 || Math.abs(this.p.x) > this.width / 2 + 0.5) continue;
      this.d.set(q.vx, 0, q.vz).transformDirection(this.inv);
      const fast = Math.hypot(q.vx, q.vz) > 0.2;
      near.push({ x: this.p.x, z: this.p.z, dir: fast && Math.abs(this.d.z) > 0.15 ? Math.sign(this.d.z) : 0 });
      active = true;
    }
    if (!active && (this.quiet += dt) > 6) { this.energy = 0; return; }
    if (active) this.quiet = 0;

    const steps = Math.max(1, Math.ceil(dt / 0.012)), h = dt / steps;
    let e = 0;
    for (let i = 0; i < this.n; i++) {
      const sx = this.x(i), j = i * 2;
      for (let k = 0; k < steps; k++) {
        this.v[j] += (-this.a[j] * 13 - this.v[j] * 1.5) * h;
        this.v[j + 1] += (-this.a[j + 1] * 16 - this.v[j + 1] * 2.2) * h;
        for (const q of near) {
          const dx = sx - q.x, side = Math.abs(dx);
          if (side > 0.44) continue;
          // Where the body is, the strip at chest height must be on the far side of it.
          const press = 1 - side / 0.44, chest = 1.05;
          const lead = q.dir || Math.sign(q.z) || 1, reach = q.z + lead * 0.34;
          if (reach * lead > 0 && q.z * lead < 0.75) {
            const want = Math.atan2(reach, chest) * Math.min(1, press * 2.2);
            if (this.a[j] * lead < want * lead) { this.v[j] += (want - this.a[j]) * 260 * h - this.v[j] * 14 * h; }
          }
          this.v[j + 1] += Math.sign(dx || 1) * press * (Math.abs(q.z) < 0.4 ? 5 : 0) * h;
        }
        this.a[j] = THREE.MathUtils.clamp(this.a[j] + this.v[j] * h, -1.15, 1.15);
        this.a[j + 1] = THREE.MathUtils.clamp(this.a[j + 1] + this.v[j + 1] * h, -0.3, 0.3);
      }
      e += Math.abs(this.v[j]);
    }
    this.energy = Math.min(1, e / this.n / 1.2);
    this.attr.needsUpdate = true;
  }
  /** Largest swing right now, for tests. */
  get maxSwing() { return this.a.reduce((m, x, i) => (i % 2 ? m : Math.max(m, Math.abs(x))), 0); }
}
