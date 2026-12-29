import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Assets, PropName, TexName } from '../assets';
import type { Physics } from '../physics';

export interface Placement { x: number; y?: number; z: number; yaw?: number; scale?: number; pitch?: number; roll?: number; solid?: boolean }

/** Collects scenery, then draws repeated props together so the GPU gets few, large jobs. */
export class Builder {
  readonly group = new THREE.Group();
  private queue = new Map<string, { prop: PropName; parts?: string[]; at: THREE.Matrix4[]; shadow: boolean }>();
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private boxes = new Map<PropName, THREE.Box3>();

  constructor(readonly assets: Assets, readonly physics: Physics) {}

  pbr(name: TexName, opts: { color?: number; rough?: number; metal?: number; normal?: number } = {}) {
    const key = name + JSON.stringify(opts);
    let m = this.mats.get(key);
    if (!m) {
      const t = this.assets.tex.get(name)!;
      m = new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, roughnessMap: t.arm, metalnessMap: t.arm, color: opts.color ?? 0xffffff,
        roughness: opts.rough ?? 1, metalness: opts.metal ?? 1,
      });
      m.normalScale.setScalar(opts.normal ?? 1);
      this.mats.set(key, m);
    }
    return m;
  }

  /** Box centred on x, z and standing on y. Textures repeat every `tile` metres. */
  box(mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, o: { tile?: number; solid?: boolean; yaw?: number; shadow?: boolean } = {}) {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv as THREE.BufferAttribute, tile = o.tile ?? 2;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let i = 0; i < 24; i++) { const [u, v] = dims[i >> 2]; uv.setXY(i, (uv.getX(i) * u) / tile, (uv.getY(i) * v) / tile); }
    return this.mesh(g, mat, x, y + h / 2, z, o.yaw ?? 0, o.shadow ?? true, o.solid ? [w, h, d] : undefined);
  }
  mesh(g: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, yaw = 0, shadow = true, solid?: number[]) {
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    m.castShadow = shadow;
    m.receiveShadow = true;
    this.group.add(m);
    if (solid) this.physics.box(x, y, z, solid[0], solid[1], solid[2], yaw);
    return m;
  }

  bounds(prop: PropName) {
    let b = this.boxes.get(prop);
    if (!b) {
      const s = this.assets.props.get(prop)!.scene;
      s.updateMatrixWorld(true);
      this.boxes.set(prop, (b = new THREE.Box3().setFromObject(s, true)));
    }
    return b;
  }

  /** Place a downloaded prop. `parts` keeps only the named pieces of a kit. */
  prop(prop: PropName, p: Placement, o: { parts?: string[]; shadow?: boolean } = {}) {
    const k = prop + (o.parts?.join() ?? '') + (o.shadow ?? true), s = p.scale ?? 1;
    let q = this.queue.get(k);
    if (!q) this.queue.set(k, (q = { prop, parts: o.parts, at: [], shadow: o.shadow ?? true }));
    q.at.push(new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, p.y ?? 0, p.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(p.pitch ?? 0, p.yaw ?? 0, p.roll ?? 0, 'YXZ')),
      new THREE.Vector3(s, s, s),
    ));
    if (p.solid) {
      const b = this.bounds(prop), c = b.getCenter(new THREE.Vector3()).multiplyScalar(s), d = b.getSize(new THREE.Vector3()).multiplyScalar(s);
      const yaw = p.yaw ?? 0;
      this.physics.box(p.x + c.x * Math.cos(yaw) + c.z * Math.sin(yaw), (p.y ?? 0) + c.y, p.z - c.x * Math.sin(yaw) + c.z * Math.cos(yaw), d.x, d.y, d.z, yaw);
    }
  }

  /** Static pieces with the same surface become one mesh. */
  private merge() {
    const sets = new Map<string, THREE.Mesh[]>();
    for (const o of this.group.children) {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || (m.material as THREE.Material).transparent) continue;
      const k = `${(m.material as THREE.Material).uuid}|${m.castShadow}|${m.renderOrder}`;
      sets.set(k, [...(sets.get(k) ?? []), m]);
    }
    for (const list of sets.values()) {
      if (list.length < 2) continue;
      const parts = list.map((m) => {
        m.updateMatrix();
        const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const n of Object.keys(src.attributes)) if (!['position', 'normal', 'uv'].includes(n)) src.deleteAttribute(n);
        return src.applyMatrix4(m.matrix);
      });
      const out = new THREE.Mesh(mergeGeometries(parts), list[0].material);
      out.castShadow = list[0].castShadow; out.receiveShadow = true; out.renderOrder = list[0].renderOrder;
      list.forEach((m) => { m.removeFromParent(); m.geometry.dispose(); });
      parts.forEach((g) => g.dispose());
      this.group.add(out);
    }
  }

  finish() {
    this.merge();
    const m4 = new THREE.Matrix4();
    for (const { prop, parts, at, shadow } of this.queue.values()) {
      const src = this.assets.props.get(prop)!.scene;
      src.updateMatrixWorld(true);
      src.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (parts) {
          let n: THREE.Object3D | null = m;
          while (n && !parts.includes(n.name)) n = n.parent;
          if (!n) return;
        }
        const inst = new THREE.InstancedMesh(m.geometry, m.material, at.length);
        at.forEach((t, i) => inst.setMatrixAt(i, m4.multiplyMatrices(t, m.matrixWorld)));
        inst.castShadow = shadow && !(m.material as THREE.Material).transparent;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        this.group.add(inst);
      });
    }
    this.queue.clear();
    // Nothing here moves: skip recomputing its place every frame.
    this.group.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
  }
}
