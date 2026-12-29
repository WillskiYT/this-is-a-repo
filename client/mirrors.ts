import * as THREE from 'three';
import { VAN } from '../shared/config';
import type { Graphics } from './settings';

/** Only the reversing camera sees this layer: its guide lines on the ground. */
const GUIDES = 3;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const WHEELBASE = VAN.wheel.rear - VAN.wheel.front, BUMPER = 2.88;

interface View { cam: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget; face: THREE.Mesh; at: THREE.Vector3; turn: THREE.Quaternion; shape: [w: number, h: number]; drawn: boolean }

/** Both side mirrors, and a screen on the dashboard that shows what is behind while reversing. At most one picture per frame, taken in turns. */
export class Mirrors {
  private views: View[] = [];
  private turn = 0; private frame = 0; private every = 2;
  private guides: { mesh: THREE.Mesh; from: number; to: number; side: number }[] = [];
  private screen: THREE.MeshBasicMaterial; private idle: THREE.Texture;
  /** Seconds the reversing picture stays on after shifting out of reverse. */
  private linger = 0;
  /** Are the side mirrors showing anything? */
  get on() { return this.views[0].face.visible; }
  /** Is the reversing camera on? */
  reversing = false;

  constructor(private van: THREE.Group) {
    const view = (w: number, h: number, fov: number, at: THREE.Vector3, face: THREE.Vector3, turn: THREE.Euler, mirror: boolean): View => {
      const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 2 });
      const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv as THREE.BufferAttribute;
      if (mirror) for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));                 // left and right swap places in a mirror
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: target.texture }));
      mesh.position.copy(face); mesh.visible = false; van.add(mesh);
      const cam = new THREE.PerspectiveCamera(fov, w / h, 0.08, 160);
      const v = { cam, target, face: mesh, at, turn: new THREE.Quaternion().setFromEuler(turn), shape: [w, h] as [number, number], drawn: false };
      this.views.push(v);
      return v;
    };
    // The glass faces the driver, as modelled in tools/build_van.py. The picture looks straight back and a little out, with a strip of our own van for reference.
    for (const [s, a] of [[-1, 0.22], [1, -0.55]]) {
      const m = view(0.215, 0.345, 46, V(s * 1.26, 1.62, -1.4), V(s * 1.17 + 0.0586 * Math.sin(a), 1.62, -1.52 + 0.0586 * Math.cos(a)), new THREE.Euler(-0.09, Math.PI + s * 0.13, 0, 'YXZ'), true);
      m.face.rotation.y = a;
    }
    const rear = view(0.25, 0.15, 68, V(0, 2.3, 2.92), V(0.02, 1.515, -1.4), new THREE.Euler(-0.62, Math.PI, 0, 'YXZ'), true);
    rear.cam.layers.enable(GUIDES);
    rear.face.rotation.set(-0.1, -0.22, 0, 'YXZ');
    const casing = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.022), new THREE.MeshStandardMaterial({ color: 0x101214, roughness: 0.6 }));
    casing.position.set(0, 0, -0.0125);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.03), casing.material); foot.position.set(0, -0.11, -0.02);
    rear.face.visible = true; rear.face.add(casing, foot);
    this.screen = rear.face.material as THREE.MeshBasicMaterial;
    this.idle = new THREE.DataTexture(new Uint8Array([2, 3, 5, 255]), 1, 1); this.idle.needsUpdate = true;
    this.screen.map = this.idle;

    // Where the van will go: red is close, green is far.
    for (const [from, to, color] of [[0.15, 0.8, 0xff2a1a], [0.85, 2.1, 0xffc21a], [2.15, 4, 0x37e05a]]) for (const side of [-1, 1]) {
      const g = new THREE.PlaneGeometry(1, 1, 1, 8), mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.8), depthTest: false, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      mesh.layers.set(GUIDES); mesh.renderOrder = 20; mesh.frustumCulled = false; van.add(mesh);
      this.guides.push({ mesh, from, to, side });
    }
  }

  setGraphics(q: Graphics) {
    const k = q.scale < 1 ? 0.7 : q.scale > 1 ? 1.35 : 1;
    this.every = 3 - Math.min(2, Math.max(0, q.detail));        // a new picture every frame on high, every third on low
    for (const v of this.views) {
      const h = Math.round((v === this.views[2] ? 210 : 300) * k);
      v.target.setSize(Math.round((h * v.shape[0]) / v.shape[1]), h);
      v.target.samples = q.aa ? 4 : 0; v.target.dispose();
      v.cam.far = Math.min(q.view, 160); v.cam.updateProjectionMatrix(); v.drawn = false;
    }
  }

  /** Bends the guide lines with the front wheels. */
  private bend(steer: number) {
    const k = Math.tan(steer) / WHEELBASE;
    for (const { mesh, from, to, side } of this.guides) {
      const p = mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i <= 8; i++) {
        const s = BUMPER - VAN.wheel.rear + from + ((to - from) * i) / 8, a = s * k, x = Math.abs(k) < 1e-4 ? 0 : -(1 - Math.cos(a)) / k, z = VAN.wheel.rear + (Math.abs(k) < 1e-4 ? s : Math.sin(a) / k);
        for (const e of [0, 1]) { const off = side * 1.02 + (e - 0.5) * 0.09; p.setXYZ(i * 2 + e, x + off * Math.cos(a), 0.03, z + off * Math.sin(a)); }
      }
      p.needsUpdate = true;
    }
  }

  /** `seated`: we sit in the van. `reverse`: it rolls backwards, or is about to. `scenes` as on the main picture, farthest first. */
  draw(dt: number, gl: THREE.WebGLRenderer, scenes: THREE.Scene[], eye: THREE.Camera, seated: boolean, reverse: boolean, steer: number) {
    this.linger = reverse && seated ? 1.2 : Math.max(0, this.linger - dt);
    const on = this.linger > 0 && seated;
    if (on !== this.reversing) { this.reversing = on; this.views[2].drawn = false; }
    this.views[0].face.visible = this.views[1].face.visible = seated;
    if (!seated) { this.views.forEach((v) => { v.drawn = false; }); this.screen.map = this.idle; return; }
    if (on) this.bend(steer);
    else this.screen.map = this.idle;
    const see = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices((eye as THREE.PerspectiveCamera).projectionMatrix, eye.matrixWorldInverse)), ball = new THREE.Sphere();
    const wanted = this.views.filter((v, i) => (i < 2 || on) && see.intersectsSphere(ball.set(v.face.getWorldPosition(V()), 0.2)));
    if (!wanted.length || (++this.frame % this.every && wanted.every((v) => v.drawn))) return;
    const v = wanted.find((x) => !x.drawn) ?? wanted[++this.turn % wanted.length], c = v.cam;
    this.van.updateWorldMatrix(true, false);
    c.position.copy(v.at).applyMatrix4(this.van.matrixWorld);
    c.quaternion.copy(this.van.quaternion).multiply(v.turn); c.updateMatrixWorld();

    const auto = gl.autoClear, shadows = gl.shadowMap.autoUpdate, target = gl.getRenderTarget(), faces = this.views.map((x) => x.face.visible);
    this.views.forEach((x) => { x.face.visible = false; });                              // no picture inside its own picture
    gl.autoClear = false; gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(v.target); gl.clear();
    scenes.forEach((s, i) => { const bg = s.background; if (i) s.background = null; gl.render(s, c); s.background = bg; });
    gl.setRenderTarget(target); gl.autoClear = auto; gl.shadowMap.autoUpdate = shadows;
    this.views.forEach((x, i) => { x.face.visible = faces[i]; });
    v.drawn = true;
    if (v === this.views[2]) this.screen.map = v.target.texture;
  }
}
