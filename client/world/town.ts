import * as THREE from 'three';
import { DOOR, NIGHT } from '../../shared/config';
import {
  ADDRESSES, buildings, CURB, EW_ROADS, front, GAS, houseNumber, HUT, lamps, LIMITS, NS_ROADS, OUT, PARK, parked, ROAD_W, SHOPS, TOWN, trees, WALK_W, type Building, type Side,
} from '../../shared/town';
import type { Assets, TexName } from '../assets';
import type { Physics } from '../physics';
import type { Graphics } from '../settings';
import { doorSheet, HAZE, PANES, paneSheet, shopSheet, SHOP_ROWS, SignSheet, skyLight, skyTexture } from './town/art';
import { Face, instances, Pieces, tree, type Spot3 } from './town/geo';
import { buildingBetween, buildingOccluders, CASTERS, MOON, OutdoorLight, REFLECTIONS, type Caster, type Occluder, type OutdoorOptions, type Source } from './town/light';

const HALF = ROAD_W / 2, EDGE = HALF + WALK_W, GROUND = 3.9, FLOOR = 3.2, YARD_X = LIMITS.x1 - 24.72;     // warehouse front, outside
const SODIUM = new THREE.Color(1, 0.62, 0.3), WHITE = new THREE.Color(0.86, 0.95, 1), LAMP_Y = 3.42;
const SIDES: Side[] = ['n', 's', 'e', 'w'];
const heightOf = (b: Building) => GROUND + (b.floors - 1) * FLOOR + 0.75;
const WALLS: Record<Building['style'], { tex: TexName; tile: number; color: number; trim: number; frame: number; win: number }> = {
  brick: { tex: 'brick_wall_006', tile: 2.4, color: 0xdcc6bc, trim: 0xb8ae9c, frame: 0x8f8c83, win: 0 },
  factory: { tex: 'factory_brick', tile: 2.6, color: 0xdccdc2, trim: 0x8b867c, frame: 0x23282b, win: 2 },
  plaster: { tex: 'painted_plaster_wall', tile: 3, color: 0x9fb0b4, trim: 0xb5b3aa, frame: 0x96948d, win: 1 },
  dark: { tex: 'dark_brick_wall', tile: 2.6, color: 0xd2cecb, trim: 0x9a958a, frame: 0x827e74, win: 0 },
  beige: { tex: 'beige_wall_001', tile: 3, color: 0xc4b089, trim: 0xdcd2b8, frame: 0x3a2c22, win: 1 },
  grey: { tex: 'grey_plaster', tile: 3.2, color: 0xaaa79c, trim: 0x86847b, frame: 0x2e3a3c, win: 0 },
};
const WINDOWS = [{ w: 1.12, h: 1.72, bay: 2.55, cols: 1, rows: 2 }, { w: 1.5, h: 1.45, bay: 3, cols: 2, rows: 1 }, { w: 2.1, h: 1.95, bay: 3.5, cols: 4, rows: 3 }];
const SHOP_LIGHT = [0xbfe8f2, 0xffd0a0, 0xffd9a0, 0xe6ecff, 0xffc4dc, 0xf0fff0, 0xb98cff, 0xffdca8];

let seed = 4242;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

/** Everything outside the roller door. Built once; only a few numbers change while playing. */
export class Town {
  readonly scene = new THREE.Scene();
  /** Doormat of the nearest open order. */
  readonly targetSpot = new THREE.Vector3();
  /** Up to three moving things that should throw a shadow under the lamps (van first). Fill in every frame. */
  readonly casters: Caster[] = [];

  private light!: OutdoorLight;
  private sources: Source[] = [];
  private occluders: Occluder[];
  private contacts: Occluder[] = [];
  private pool: THREE.PointLight[] = [];
  private porch!: THREE.InstancedMesh; private porchOf: number[] = [];
  private beams: THREE.Mesh[] = []; private rings: THREE.Mesh[] = [];
  /** The front door at each address: middle of the doorstep against the wall, and which of the painted doors it is. */
  readonly frontDoors = new Map<number, { x: number; z: number; yaw: number; kind: number }>();
  readonly doorArt = doorSheet();
  /** Light falling out of an open front door. */
  readonly doorLight: Source = { x: 0, y: 1.9, z: 0, color: new THREE.Color(1, 0.72, 0.42), power: 0, radius: 6 };
  private sky!: THREE.Mesh;
  private clutter = new THREE.Group();
  private target = -1; private targets = ''; private t = 0; private lookT = 0;
  private reflect: { p: THREE.Vector4; c: THREE.Color; seen: number }[] = [];
  private refs: THREE.Vector4[]; private refColors: THREE.Color[];

  private walls = new Map<string, Pieces>();
  private trim = new Pieces(2.2); private road = new Pieces(3.2); private pave = new Pieces(2.4); private grass = new Pieces(2.6); private tin = new Pieces(2.2);
  /** Painted things in plain colours: poles, frames, railings, pumps. */
  private paint = new Pieces(1); private extras = new Pieces(1);
  private signs = new Pieces(1); private doors = new Pieces(1); private shopGlass = new Pieces(1); private sheet = new SignSheet();
  private panes: { m: THREE.Matrix4; cell: number[] }[][] = WINDOWS.map(() => []); private frames: { m: THREE.Matrix4; c: THREE.Color }[][] = WINDOWS.map(() => []);
  private halos: { p: THREE.Vector3; c: THREE.Color; s: number }[] = [];

  constructor(private assets: Assets, private physics: Physics) {
    this.occluders = buildingOccluders((id) => heightOf(buildings[id]));
    this.occluders.push({ x0: YARD_X, x1: 13, z0: -9.4, z1: 9.4, h: 6.6 });
    this.ground();
    buildings.forEach((b) => this.building(b));
    this.warehouseFront();
    this.petrol();
    this.park();
    this.yard();
    this.signposts();
    this.edges();
    const props = this.props();
    this.lampSources();

    this.light = new OutdoorLight(this.sources, this.occluders, this.contacts, NS_ROADS.map((r) => r.x), EW_ROADS.map((r) => r.z), new THREE.Vector4(TOWN.x0, TOWN.x1, TOWN.z0, TOWN.z1));
    this.refs = this.light.uniforms.uRefP.value as THREE.Vector4[]; this.refColors = this.light.uniforms.uRefC.value as THREE.Color[];
    this.assemble();
    props();
    this.atmosphere();
    this.scene.traverse((o) => { if (o !== this.sky && !this.rings.includes(o as THREE.Mesh) && !this.beams.includes(o as THREE.Mesh) && !(o as THREE.Light).isLight) { o.updateMatrix(); o.matrixAutoUpdate = false; } });
  }

  // ---- surfaces ----
  private wallOf(style: Building['style']) { let p = this.walls.get(style); if (!p) this.walls.set(style, (p = new Pieces(WALLS[style].tile))); return p; }
  private pbr(name: TexName, color: number, rough = 1, normal = 1, o: OutdoorOptions = {}, metal = 0) {
    const t = this.assets.tex.get(name)!, m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.arm, metalnessMap: metal ? t.arm : null, color, roughness: rough, metalness: metal, vertexColors: true });
    m.normalScale.setScalar(normal);
    return this.light.patch(m, o);
  }
  private add(p: Pieces, m: THREE.Material, to: THREE.Object3D = this.scene, order = 0) {
    if (p.empty) return null;
    const mesh = new THREE.Mesh(p.geometry(), m); mesh.renderOrder = order; to.add(mesh);
    return mesh;
  }
  private assemble() {
    for (const [style, p] of this.walls) { const w = WALLS[style as Building['style']]; this.add(p, this.pbr(w.tex, w.color, 1, 1.1)); }
    this.add(this.trim, this.pbr('concrete_wall_008', 0xffffff, 1, 0.6));
    this.add(this.tin, this.pbr('corrugated_iron_02', 0xffffff, 1, 1, {}, 0.4));
    this.add(this.road, this.pbr('asphalt_02', 0x8f9297, 1, 1, { road: true }));
    this.add(this.pave, this.pbr('concrete_pavement', 0xa7a49d, 0.75, 1, { wet: true }));
    this.add(this.grass, this.pbr('leafy_grass', 0xb8bfa8, 1, 1.2, { park: true }));
    const paint = this.light.patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }));
    this.add(this.paint, paint); this.add(this.extras, paint, this.clutter);
    this.scene.add(this.clutter);
    const flat = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
    this.add(this.signs, this.light.patch(new THREE.MeshStandardMaterial({ map: this.sheet.texture(), roughness: 0.5, ...flat }), { glow: true }));
    this.add(this.doors, this.light.patch(new THREE.MeshStandardMaterial({ map: this.doorArt, roughness: 0.45, ...flat })));
    this.add(this.shopGlass, shopMaterial(this.light.uniforms));
    // Upstairs windows.
    const glass = this.light.patch(new THREE.MeshStandardMaterial({ map: paneSheet(), roughness: 0.12, envMapIntensity: 2.2, ...flat }), { panes: PANES }), wood = this.light.patch(new THREE.MeshStandardMaterial({ roughness: 0.6 }));
    WINDOWS.forEach((w, i) => {
      const n = this.panes[i].length;
      if (!n) return;
      const pg = new THREE.PlaneGeometry(w.w, w.h), cells = new Float32Array(n * 4);
      this.panes[i].forEach((p, k) => cells.set(p.cell, k * 4));
      pg.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 4));
      const a = new THREE.InstancedMesh(pg, glass, n), b = new THREE.InstancedMesh(frameGeometry(w), wood, n);
      this.panes[i].forEach((p, k) => a.setMatrixAt(k, p.m)); this.frames[i].forEach((p, k) => { b.setMatrixAt(k, p.m); b.setColorAt(k, p.c); });
      a.frustumCulled = b.frustumCulled = false;
      this.scene.add(b, a);
    });
  }

  // ---- ground ----
  private ground() {
    const r = this.road, p = this.pave, ph = this.physics, L = LIMITS;
    r.floor(L.x0, L.z0, YARD_X - 0.02, L.z1, 0);
    ph.box((L.x0 + YARD_X) / 2 - 2, -0.5, 0, YARD_X - L.x0 + 4, 1, L.z1 - L.z0 + 8);
    /** A pavement along a road. `side` is where the road is; gaps are dropped kerbs that vehicles roll over. */
    const strip = (side: Side, x0: number, z0: number, x1: number, z1: number, gaps: [number, number][] = [], ends = false) => {
      const ns = side === 'n' || side === 's', a0 = ns ? x0 : z0, a1 = ns ? x1 : z1, K = 0.2;
      const kerb = (a: number, b: number) => {
        this.trim.color.setHex(0x9b9890);
        const w = b - a, m = (a + b) / 2, line = side === 'n' ? z0 + K / 2 : side === 's' ? z1 - K / 2 : side === 'e' ? x1 - K / 2 : x0 + K / 2;
        this.trim.box(ns ? m : line, 0, ns ? line : m, ns ? w : K, CURB, ns ? K : w);
        if (ns) p.floor(a, side === 'n' ? z0 + K : z0, b, side === 's' ? z1 - K : z1, CURB); else p.floor(side === 'w' ? x0 + K : x0, a, side === 'e' ? x1 - K : x1, b, CURB);
        ph.box(ns ? m : (x0 + x1) / 2, CURB / 2, ns ? (z0 + z1) / 2 : m, ns ? w : x1 - x0, CURB, ns ? z1 - z0 : w);
        if (ends) for (const e of [a, b]) if (e !== a0 && e !== a1) this.trim.box(ns ? e : (x0 + x1) / 2, 0, ns ? (z0 + z1) / 2 : e, ns ? 0.12 : x1 - x0, CURB + 0.004, ns ? z1 - z0 : 0.12);
      };
      let from = a0;
      for (const [g0, g1] of gaps) {
        kerb(from, g0);
        if (!ends) {
          // Ramp: road height at the kerb line, pavement height at the back.
          const y = (x: number, z: number) => CURB * (side === 'n' ? (z - z0) / (z1 - z0) : side === 's' ? (z1 - z) / (z1 - z0) : side === 'e' ? (x1 - x) / (x1 - x0) : (x - x0) / (x1 - x0));
          const [a, b, c, d] = ns ? [g0, z0, g1, z1] : [x0, g0, x1, g1];
          p.floor(a, b, c, d, 0, [y(a, d) + 0.004, y(c, d) + 0.004, y(c, b) + 0.004, y(a, b) + 0.004]);
          for (const e of [g0, g1]) { const s = e === g0 ? -1 : 1; this.trim.box(ns ? e + s * 0.05 : (x0 + x1) / 2, 0, ns ? (z0 + z1) / 2 : e + s * 0.05, ns ? 0.1 : x1 - x0, CURB + 0.003, ns ? z1 - z0 : 0.1); }
          const tilt = Math.atan2(CURB, WALK_W), axis = ns ? new THREE.Vector3(side === 'n' ? -1 : 1, 0, 0) : new THREE.Vector3(0, 0, side === 'e' ? -1 : 1), q = new THREE.Quaternion().setFromAxisAngle(axis, tilt);
          const ramp = ph.box((a + c) / 2, CURB / 2 - 0.1, (b + d) / 2, c - a, 0.2, d - b); ramp.setRotation(q);
        }
        from = g1;
      }
      kerb(from, a1);
    };
    // Around the outside.
    const { x0, x1, z0, z1 } = TOWN, W = WALK_W;
    strip('s', x0 - W, z0 - W, x1 + W, z0); strip('n', x0 - W, z1, x1 + W, z1 + W);
    strip('e', x0 - W, z0, x0, z1); strip('w', x1, z0, x1 + W, z1, [[-4.4, 4.4]], true);
    // The four blocks.
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const bx0 = NS_ROADS[i + 1].x + HALF, bx1 = NS_ROADS[i].x - HALF, bz0 = EW_ROADS[j].z + HALF, bz1 = EW_ROADS[j + 1].z - HALF, k = `${i}${j}`;
      strip('n', bx0, bz0, bx1, bz0 + W); strip('s', bx0, bz1 - W, bx1, bz1, k === '10' ? [[-139, -132], [-113, -106]] : []);
      strip('w', bx0, bz0 + W, bx0 + W, bz1 - W, k === '00' ? [[-35, -27]] : []); strip('e', bx1 - W, bz0 + W, bx1, bz1 - W, k === '10' ? [[-25, -17]] : []);
      const a = [bx0 + W, bz0 + W, bx1 - W, bz1 - W] as const;
      (k === '11' ? this.grass : r).floor(a[0], a[1], a[2], a[3], CURB);
      ph.box((a[0] + a[2]) / 2, CURB / 2, (a[1] + a[3]) / 2, a[2] - a[0], CURB, a[3] - a[1]);
    }
    // Forecourt edge behind the pavement.
    this.trim.color.setHex(0x9b9890);
  }

  // ---- buildings ----
  private roofAt(x: number, z: number, not: number) { for (const b of buildings) if (b.id !== not && Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2) return heightOf(b); return 0; }

  private building(b: Building) {
    const W = WALLS[b.style], H = heightOf(b), wall = this.wallOf(b.style), trimC = new THREE.Color(W.trim);
    this.physics.box(b.x, 12, b.z, b.w, 24, b.d);
    const shade = new THREE.Color().setHSL(0, 0, 0.86 + rnd() * 0.24); wall.color.copy(shade);
    const lit = 0.13 + rnd() * 0.16;
    for (const side of SIDES) {
      const f = Face.of(b, side), roofs = Array.from({ length: 9 }, (_, i) => { const p = f.at(((i + 0.5) / 9) * f.width, 0, 0.4); return this.roofAt(p[0], p[2], b.id); });
      const base = Math.min(...roofs), seen = b.seen.includes(side);
      if (!seen && !base) continue;                                              // faces away from town
      if (base >= H) continue;
      wall.wall(f, 0, base, f.width, H, 0);
      this.trim.color.copy(trimC);
      const ends = roofs[0] < H - 0.5 ? -0.14 : 0, ende = roofs[8] < H - 0.5 ? 0.14 : 0;
      if (Math.max(...roofs) < H - 0.6) { this.trim.proud(f, ends, H - 0.85, f.width + ende, H - 0.55, 0.22); this.trim.proud(f, 0, H - 0.06, f.width, H + 0.05, 0.05); }
      if (base || !seen) continue;
      const main = side === b.face;
      if (main && b.shop) this.shop(b, f);
      if (main) this.trim.proud(f, 0, GROUND - 0.12, f.width, GROUND + 0.1, b.shop ? 0.16 : 0.1);
      if (!(main && b.shop)) this.trim.proud(f, 0, 0, f.width, main ? 0.55 : 0.4, 0.05);
      if (main && !b.shop) this.frontDoor(b, f);
      this.windows(b, f, main, W, lit);
      if (!main && rnd() < 0.75) { const u = 0.5 + rnd() * 0.4; this.paint.color.setHex(0x2f3336); this.paint.bar(f.at(u, 0.1, 0.1), f.at(u, H - 0.8, 0.1), 0.055); }
      if (!main && b.floors >= 3 && f.width > 7 && this.isYard(f)) this.fireEscape(b, f);
      if (!main && this.isYard(f)) for (let i = 0; i < 2; i++) if (rnd() < 0.26) this.aircon.push(this.onWall(f, 1.2 + rnd() * (f.width - 2.4), 2.5 + Math.floor(rnd() * (b.floors - 1)) * FLOOR + 0.35, 0.26));
    }
  }
  private aircon: Spot3[] = [];
  private onWall(f: Face, u: number, y: number, out: number, scale = 1): Spot3 { const p = f.at(u, y, out); return { x: p[0], y, z: p[2], yaw: f.yaw, scale }; }
  /** Behind the shops, where the air conditioners and fire escapes live. */
  private isYard(f: Face) { const p = f.at(f.width / 2, 0, 5); return p[0] > -90 && p[0] < -40 && Math.abs(p[2]) > 8 && Math.abs(p[2]) < 54; }

  private windows(b: Building, f: Face, main: boolean, W: (typeof WALLS)['brick'], lit: number) {
    const t = WINDOWS[W.win], n = Math.max(1, Math.floor((f.width - 1.1) / t.bay)), gap = f.width / n, frame = new THREE.Color(W.frame), yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.yaw);
    for (let fl = 0; fl < b.floors; fl++) for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * gap, ground = fl === 0;
      if (ground && main && (b.shop || Math.abs(u - f.width / 2) < 1.5 + t.w / 2)) continue;
      if (ground && !main && rnd() < 0.55) continue;
      if (!ground && !main && rnd() < 0.12) continue;
      const y = (ground ? 1.15 : GROUND + (fl - 1) * FLOOR + 0.85) + t.h / 2, p = f.at(u, y, 0), q = f.at(u, 0, 0.5);
      if (this.roofAt(q[0], q[2], b.id) > y - 1.2) continue;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), yaw, new THREE.Vector3(1, 1, 1));
      const on = rnd() < (ground ? lit * 0.7 : lit), dark = pick([8, 9, 10, 11, 12, 13, 14, ground ? 15 : 9]), cell = on ? Math.floor(rnd() * 8) : dark;
      this.frames[W.win].push({ m, c: frame });
      this.panes[W.win].push({ m: m.clone().setPosition(...f.at(u, y, 0.025)), cell: [cell % 4 + 0.5, 3.5 - Math.floor(cell / 4), on ? 0.75 + rnd() * 0.5 : 0, rnd() < 0.8 ? rnd() * 0.7 : 0] });
    }
  }

  private frontDoor(b: Building, f: Face) {
    const c = f.width / 2, kind = Math.floor(rnd() * 4), t = this.trim;
    t.proud(f, c - 0.78, 0, c - 0.55, 2.75, 0.14); t.proud(f, c + 0.55, 0, c + 0.78, 2.75, 0.14); t.proud(f, c - 0.92, 2.75, c + 0.92, 2.95, 0.34);
    this.doors.wall(f, c - 0.55, CURB, c + 0.55, 2.36, 0.05, { u0: kind / 4 + 0.004, u1: kind / 4 + 0.246, v0: 0, v1: 1 });
    this.paint.color.setHex(0x14181c); this.paint.wall(f, c - 0.55, 2.36, c + 0.55, 2.75, 0.045);
    // Number plate, brass and black, over every door.
    const a = ADDRESSES.find((x) => x.building === b.id);
    this.signs.attrs = { aGlow: [0.12], aId: [a ? a.id : -1] };
    this.signs.wall(f, c - 0.24, 2.4, c + 0.24, 2.7, 0.06, this.sheet.number(String(houseNumber(b))));
    if (!a) return;
    const [mx, mz] = front(b, 0.62), step = f.at(c, 0, 0);
    this.frontDoors.set(a.id, { x: step[0], z: step[2], yaw: f.yaw, kind });
    this.signs.attrs = { aGlow: [0.02], aId: [-1] };
    const mat = this.sheet.add('mat', 150, 90, (g, w, h) => { g.fillStyle = '#4a3a26'; g.fillRect(-4, -4, w + 8, h + 8); for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '20,14,8' : '140,110,70'},.35)`; g.fillRect(rnd() * w, rnd() * h, 2, 5); } g.strokeStyle = '#1c150c'; g.lineWidth = 5; g.strokeRect(8, 8, w - 16, h - 16); g.fillStyle = '#1c150c'; g.font = '700 26px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.fillText('OH. YOU.', w / 2, h / 2 + 9); });
    const [nx, nz] = OUT[b.face], rx = nz, rz = -nx, y = CURB + 0.022, hw = 0.5, hd = 0.3, at = (u: number, o: number): [number, number, number] => [mx + rx * u + nx * o, y, mz + rz * u + nz * o];
    this.signs.quad(at(-hw, hd), at(hw, hd), at(hw, -hd), at(-hw, -hd), [0, 1, 0], [mat.u0, mat.v0, mat.u1, mat.v0, mat.u1, mat.v1, mat.u0, mat.v1]);
    this.porchSpots.push(this.onWall(f, c - 1.16, 1.95, 0.02, 0.5)); this.porchOf.push(a.id);
  }
  private porchSpots: Spot3[] = [];

  private shop(b: Building, f: Face) {
    const s = b.shop!, i = SHOPS.indexOf(s), W = f.width, frame = new THREE.Color(s.bg).lerp(new THREE.Color(0x4a4a48), 0.35).multiplyScalar(0.5), p = this.paint, L = new THREE.Color(SHOP_LIGHT[i]);
    const y0 = 0.55, y1 = 2.85, bright = s.open ? 1 : i === 7 ? 0.22 : 0.05;
    p.color.copy(frame);
    p.proud(f, 0.06, 0, 0.5, 3.75, 0.2); p.proud(f, W - 0.5, 0, W - 0.06, 3.75, 0.2); p.proud(f, 0.5, 2.85, W - 0.5, 3.72, 0.26);
    const door = W * (i % 2 ? 0.68 : 0.3), d0 = door - 0.55, d1 = door + 0.55;
    for (const [a, c] of [[0.5, d0], [d1, W - 0.5]]) {
      if (c - a < 0.3) continue;
      p.color.copy(frame); p.proud(f, a, 0, c, y0, 0.14); p.proud(f, a, y1 - 0.07, c, y1, 0.12);
      const n = Math.max(1, Math.round((c - a) / 1.7));
      for (let k = 0; k <= n; k++) { const x = a + ((c - a) * k) / n; p.proud(f, x - 0.035, y0, x + 0.035, y1, 0.12); }
      this.pane(f, a, y0, c, y1, W, i, bright, L);
    }
    p.color.copy(frame); for (const x of [d0, d1]) p.proud(f, x - 0.05, 0, x + 0.05, y1, 0.12); p.proud(f, d0, CURB, d1, CURB + 0.24, 0.08); p.proud(f, d0, 1.12, d1, 1.2, 0.09);
    this.pane(f, d0, CURB, d1, y1, W, i, bright, L);
    const sw = Math.min(W - 1.1, 5.6), c = W / 2;
    this.signs.attrs = { aGlow: [s.open ? 0.85 : 0.05], aId: [-1] };
    this.signs.wall(f, c - sw / 2, 3.28 - (sw * 92) / 1320, c + sw / 2, 3.28 + (sw * 92) / 1320, 0.275, this.sheet.shop(i));
    const card = s.open ? this.sheet.plate('open', ['OPEN'], '#160507', '#ff5a3c', 150, 64) : this.sheet.plate('closed', ['CLOSED', 'you know why'], '#e9e2cf', '#7a1d1d', 150, 90, [44, 20]);
    this.signs.attrs = { aGlow: [s.open ? 2.2 : 0.02], aId: [-1] };
    this.signs.wall(f, door - 0.27, 1.5, door + 0.27, 1.5 + (s.open ? 0.23 : 0.324), 0.062, card);
    if (s.open) {
      const q = f.at(c, 2.3, 0.9); this.sources.push({ x: q[0], y: 2.1, z: q[2], color: L, power: 9, radius: 10 });
      const h = f.at(c, 3.28, 0.5); this.halos.push({ p: new THREE.Vector3(h[0], h[1], h[2]), c: new THREE.Color(s.bg).lerp(L, 0.45).multiplyScalar(0.16), s: 3.4 });
      if (i !== 5) { // striped awning
        const n = Math.floor(sw / 0.4); for (let k = 0; k < n; k++) { p.color.set(k % 2 ? '#d8d2c2' : s.bg).multiplyScalar(0.8); const a = c - sw / 2 + (k * sw) / n, e = a + sw / n; const u = f.at(a, 2.86, 0.27), v = f.at(e, 2.86, 0.27), w = f.at(e, 2.5, 1.15), x = f.at(a, 2.5, 1.15), nrm = [f.n[0] * 0.38, 0.92, f.n[2] * 0.38] as const, dn = [-nrm[0], -0.92, -nrm[2]] as const;
          p.quad(x, w, v, u, nrm, [0, 0, 1, 0, 1, 1, 0, 1]); p.quad(u, v, w, x, dn, [0, 0, 1, 0, 1, 1, 0, 1]); p.wall(f, a, 2.36, e, 2.5, 1.15); }
      }
    } else if (i === 2 || i === 4) for (let u = 0.98; u < W - 0.6; u += 1.08) if (Math.abs(u - door) > 1.05) (rnd() < 0.5 ? this.shutters : this.tagged).push(this.onWall(f, u, 0.5, 0.125));
  }
  private shutters: Spot3[] = []; private tagged: Spot3[] = [];
  /** A shop window you can look into. */
  private pane(f: Face, u0: number, y0: number, u1: number, y1: number, W: number, shop: number, bright: number, L: THREE.Color, H = 2.95) {
    const g = this.shopGlass;
    g.color.copy(L).multiplyScalar(bright); g.attrs = { aRoom: [W, H, shop], aRight: [...f.r] };
    g.wall(f, u0, y0, u1, y1, 0.045, { u0: u0 / 10, v0: (y0 - 0.1) / 10, u1: u1 / 10, v1: (y1 - 0.1) / 10 });
  }

  private fireEscape(b: Building, f: Face) {
    const c = f.width / 2, w = 1.5, d = 1.05, p = this.extras; p.color.setHex(0x22282b);
    const rail = (y: number) => {
      for (const h of [0.5, 1]) { p.bar(f.at(c - w, y + h, d), f.at(c + w, y + h, d), 0.022, 4); for (const s of [-w, w]) p.bar(f.at(c + s, y + h, 0), f.at(c + s, y + h, d), 0.022, 4); }
      for (let i = 0; i <= 10; i++) p.bar(f.at(c - w + (i / 10) * 2 * w, y, d), f.at(c - w + (i / 10) * 2 * w, y + 1, d), 0.012, 3);
    };
    for (let i = 1; i < b.floors; i++) {
      const y = GROUND + (i - 1) * FLOOR + 0.35;
      p.proud(f, c - w, y - 0.07, c + w, y, d); rail(y);
      for (const s of [-w, w]) p.bar(f.at(c + s, y - 0.9, 0.02), f.at(c + s, y - 0.05, d), 0.025, 4);
      const s = i % 2 ? 1 : -1, lo = i === 1 ? y - 1.7 : y - FLOOR; // stairs between landings, a short drop ladder at the bottom
      const a = i === 1 ? c + s * 1.1 : c - s * 1.1, e = c + s * 1.1;
      for (const o of [0.25, 0.75]) p.bar(f.at(a, lo, o), f.at(e, y, o), 0.03, 4);
      const n = i === 1 ? 6 : 11; for (let k = 0; k < n; k++) { const t = (k + 0.5) / n, u = a + (e - a) * t; p.bar(f.at(u, lo + (y - lo) * t, 0.25), f.at(u, lo + (y - lo) * t, 0.75), 0.022, 3); }
    }
  }

  // ---- our own front ----
  private warehouseFront() {
    const z = (v: number) => v + 9.4;     // on a west face `u` runs towards +Z
    const g = new Face(YARD_X, -9.4, 'w', 18.8), H = 6.55, t = this.tin, lower = this.wallOf('factory');
    const W = DOOR.halfWidth, D = DOOR.height;
    lower.color.setScalar(0.8); t.color.setHex(0x7f93a0);
    for (const [a, b] of [[0, z(-W)], [z(W), 18.8]]) { lower.wall(g, a, 0, b, 2.3); t.wall(g, a, 2.3, b, H); }
    t.wall(g, z(-W), D, z(W), H);
    this.trim.color.setHex(0x8b867c); for (const [a, b] of [[0, z(-W) - 0.22], [z(W) + 0.22, 18.8]]) this.trim.proud(g, a, 2.24, b, 2.36, 0.07);
    this.paint.color.setHex(0x303a42); this.paint.proud(g, -0.06, H - 0.1, 18.86, H + 0.14, 0.16);
    // Steel frame around the opening, with the yellow and black everyone ignores.
    this.paint.color.setHex(0x2c3338); for (const s of [-1, 1]) { const a = z(s * W), b = z(s * (W + 0.2)); this.paint.proud(g, Math.min(a, b), 0, Math.max(a, b), D + 0.2, 0.1, -0.35); } this.paint.proud(g, z(-W - 0.2), D, z(W + 0.2), D + 0.22, 0.12, -0.35);
    for (const s of [-1, 1]) for (let i = 0; i < 8; i++) { this.paint.color.setHex(i % 2 ? 0x17181a : 0xd9a514); const a = z(s * (W + 0.02)), b = z(s * (W + 0.18)); this.paint.proud(g, Math.min(a, b), i * 0.16, Math.max(a, b), (i + 1) * 0.16, 0.112, 0.1); }
    for (const x of [1.2, 4.9, 13.9, 17.6]) { this.paint.color.setHex(0x59656d); this.paint.proud(g, x - 0.06, 2.36, x + 0.06, H - 0.1, 0.09); }
    // Sides, seen over the fence.
    for (const s of ['n', 's'] as const) { const e = new Face(s === 's' ? YARD_X : 13, s === 's' ? 9.4 : -9.4, s, 25.4); t.color.setHex(0x7f93a0); t.wall(e, 0, 0, 25.4, H); }
    // Sign, lamps, small print.
    this.signs.attrs = { aGlow: [0.05], aId: [-1] };
    this.signs.wall(g, z(-3.6), 4.05, z(3.6), 5.6, 0.1, this.sheet.plate('bbcc', ['BLUE BEAR CANDY CO.', 'AN ABSOLUTELY LEGITIMATE BUSINESS'], '#1746a0', '#f2f4f8', 1000, 215, [132, 40]));
    this.signs.attrs = { aGlow: [0.03], aId: [-1] };
    const plate = (key: string, l: string[], bg: string, fg: string, u: number, y: number, w: number, h: number, sizes?: number[]) => this.signs.wall(g, z(u) - w / 2, y, z(u) + w / 2, y + h, 0.02, this.sheet.plate(key, l, bg, fg, 240, Math.round((240 * h) / w), sizes));
    plate('visit', ['NO VISITORS', 'NO SAMPLES', 'NO QUESTIONS'], '#e9e2cf', '#22201a', -4.6, 1.25, 0.9, 0.62);
    plate('deliv', ['DELIVERIES', 'knock twice, then leave'], '#e9e9e4', '#a3262a', 4.6, 1.35, 0.9, 0.5, [70, 28]);
    plate('hours', ['OPEN', '2:13 AM TO LATE'], '#1746a0', '#f2f4f8', -4.6, 0.72, 0.9, 0.45, [58, 34]);
    for (const u of [-6.7, 0, 6.7]) {
      const y = u ? 4.3 : 5.95; this.paint.color.setHex(0x20262a); this.paint.bar(g.at(z(u), y, 0), g.at(z(u), y + 0.25, 0.75), 0.03); this.paint.box(YARD_X - 0.85, y + 0.12, u, 0.5, 0.12, 0.42);
      this.sources.push({ x: YARD_X - 0.95, y, z: u, color: WHITE, power: u ? 26 : 20, radius: 17 });
      this.halos.push({ p: new THREE.Vector3(YARD_X - 0.9, y + 0.08, u), c: WHITE.clone().multiplyScalar(0.45), s: 1.7 });
      this.bulbs.push(new THREE.Vector3(YARD_X - 0.85, y + 0.1, u));
    }
    // Brick walls close the gap to the neighbours.
    for (const s of [-1, 1]) {
      const wall = this.wallOf('factory'); wall.color.setScalar(0.85);
      wall.box(YARD_X - 0.3, 0, s * 12.2, 0.3, 3, 5.6); this.trim.color.setHex(0x8b867c); this.trim.box(YARD_X - 0.3, 3, s * 12.2, 0.42, 0.12, 5.6);
      this.physics.box(YARD_X - 0.3, 6, s * 12.2, 0.3, 12, 5.6);
      this.occluders.push({ x0: YARD_X - 0.45, x1: YARD_X - 0.15, z0: s * 12.2 - 2.8, z1: s * 12.2 + 2.8, h: 3 });
    }
    // The front wall itself; the opening belongs to the roller door.
    for (const s of [-1, 1]) this.physics.box(YARD_X + 0.15, 4, s * (W + (9.4 - W) / 2), 0.3, 8, 9.4 - W);
    this.physics.box(YARD_X + 0.15, D + 2.5, 0, 0.3, 5, W * 2);
  }
  private bulbs: THREE.Vector3[] = [];

  // ---- petrol station ----
  private petrol() {
    const { cx, cz } = GAS, p = this.paint, ph = this.physics, Y = CURB, top = 4.7;
    // Canopy on four posts, high enough for a van with ambitions.
    const w = 17, d = 9.5;
    p.color.setHex(0xd8dcdb); p.box(cx, top, cz, w, 0.75, d); p.color.setHex(0x5a5e60); p.box(cx, top - 0.004, cz, w - 0.1, 0.02, d - 0.1); p.color.setHex(0xb3222c); p.box(cx, top + 0.42, cz, w + 0.08, 0.2, d + 0.08, 0, true);
    for (const x of [-3.6, 3.6]) {
      this.trim.color.setHex(0xa9a69c); this.trim.box(cx + x, Y, cz, 1.25, 0.16, 6.4); ph.box(cx + x, Y + 0.08, cz, 1.25, 0.16, 6.4);
      for (const z of [-3, 3]) { p.color.setHex(0xc9cdcc); p.box(cx + x, Y, cz + z, 0.34, top - Y, 0.34); ph.box(cx + x, top / 2, cz + z, 0.34, top, 0.34); this.occluders.push({ x0: cx + x - 0.17, x1: cx + x + 0.17, z0: cz + z - 0.17, z1: cz + z + 0.17, h: top }); }
      for (const z of [-1.15, 1.15]) this.pump(cx + x, Y + 0.16, cz + z);
      for (const z of [-2.6, 0, 2.6]) { this.lightPanel(cx + x * 1.35, top, cz + z); }
      for (const z of [-2.4, 2.4]) this.sources.push({ x: cx + x * 1.3, y: top - 0.45, z: cz + z, color: WHITE, power: 34, radius: 20 });
    }
    this.signs.attrs = { aGlow: [0.9], aId: [-1] };
    const brand = this.sheet.plate('gas', ['LAST CHANCE FUEL', 'there are other chances'], '#b3222c', '#fff4dc', 620, 90, [52, 20]);
    for (const s of ['s', 'n', 'e', 'w'] as const) { const [ox, oz] = OUT[s], half = oz ? w / 2 : d / 2, f = new Face(cx + ox * w / 2 - oz * half, cz + oz * d / 2 + ox * half, s, half * 2); this.signs.wall(f, half - 2.35, top + 0.03, half + 2.35, top + 0.71, 0.06, brand); }
    // Shop: a real little box with a lit window.
    const H = HUT, hut = { id: -1, x: H.x, z: H.z, w: H.w, d: H.d } as Building, wall = this.wallOf('plaster'), f = Face.of(hut, 's'), L = new THREE.Color(0xf4fbff);
    wall.color.setScalar(1.05);
    for (const s of SIDES) { const e = Face.of(hut, s); wall.wall(e, 0, Y, e.width, H.h); p.color.setHex(0xb3222c); p.proud(e, -0.08, H.h - 0.35, e.width + 0.08, H.h, 0.1); }
    this.trim.color.setHex(0x77756e); this.trim.floor(H.x - H.w / 2, H.z - H.d / 2, H.x + H.w / 2, H.z + H.d / 2, H.h - 0.05);
    ph.box(H.x, 6, H.z, H.w, 12, H.d); this.occluders.push({ x0: H.x - H.w / 2, x1: H.x + H.w / 2, z0: H.z - H.d / 2, z1: H.z + H.d / 2, h: H.h });
    p.color.setHex(0x3a4044); p.proud(f, 1, 0.5, 11, 0.62, 0.12); for (const u of [1, 3.2, 5.4, 6.6, 8.8, 11]) p.proud(f, u - 0.04, Y, u + 0.04, 2.7, 0.11); p.proud(f, 1, 2.62, 11, 2.72, 0.11);
    this.pane(f, 1, 0.6, 5.4, 2.65, 12, 8, 1.1, L); this.pane(f, 5.4, Y, 6.6, 2.65, 12, 8, 1.1, L); this.pane(f, 6.6, 0.6, 11, 2.65, 12, 8, 1.1, L);
    this.signs.attrs = { aGlow: [0.25], aId: [-1] }; this.signs.wall(f, 3.6, 2.78, 8.4, 3.2, 0.05, this.sheet.plate('hut', ['SNACKS, ICE, SILENCE'], '#f3efe2', '#b3222c', 520, 46));
    this.signs.attrs = { aGlow: [0.05], aId: [-1] }; this.signs.wall(f, 6.75, 1.45, 7.55, 1.95, 0.07, this.sheet.plate('night', ['CLERK IS ASLEEP', 'pay whatever feels right'], '#e9e2cf', '#22201a', 240, 150, [54, 34]));
    this.sources.push({ x: H.x, y: 2.2, z: H.z + H.d / 2 + 1.7, color: L, power: 13, radius: 13 });
    // Price sign on the corner.
    const tx = GAS.x1 - 1.6, tz = GAS.z1 - 1.6; p.color.setHex(0x3a4044);
    for (const s of [-0.55, 0.55]) p.box(tx + s, Y, tz - s * 0, 0.14, 2.2, 0.14); p.box(tx, 2.3, tz, 1.76, 3, 0.3); ph.box(tx, 3, tz, 1.8, 6, 0.34); this.occluders.push({ x0: tx - 0.9, x1: tx + 0.9, z0: tz - 0.17, z1: tz + 0.17, h: 5.3 });
    this.signs.attrs = { aGlow: [0.42], aId: [-1] };
    const price = this.sheet.plate('price', ['LAST CHANCE', 'UNLEADED  4.19', 'DIESEL  4.69', 'REGRET  FREE'], '#f3efe2', '#a31e27', 300, 500, [84, 74, 74, 74]);
    for (const s of ['n', 's'] as const) { const e = new Face(tx + (s === 's' ? -0.88 : 0.88), tz + (s === 's' ? 0.15 : -0.15), s, 1.76); this.signs.wall(e, 0.06, 2.36, 1.7, 5.24, 0.015, price); }
    this.sources.push({ x: tx, y: 3.4, z: tz + 0.6, color: new THREE.Color(1, 0.85, 0.75), power: 8, radius: 9 });
    this.halos.push({ p: new THREE.Vector3(tx, 3.8, tz), c: new THREE.Color(0.2, 0.12, 0.1), s: 5 });
    // Low wall around the lot, open at the three driveways.
    const low = (x0: number, z0: number, x1: number, z1: number) => { const X = Math.abs(x1 - x0) > Math.abs(z1 - z0), l = X ? x1 - x0 : z1 - z0; this.trim.color.setHex(0x8f8c84); this.trim.box((x0 + x1) / 2, Y, (z0 + z1) / 2, X ? l : 0.25, 0.55, X ? 0.25 : l); ph.box((x0 + x1) / 2, Y + 0.27, (z0 + z1) / 2, X ? l : 0.25, 0.55, X ? 0.25 : l); };
    const z = GAS.z1 - 0.2, x = GAS.x1 - 0.2; low(GAS.x0 + 0.1, z, -139, z); low(-132, z, -113, z); low(-106, z, x - 2.9, z); low(x, -43.7, x, -25); low(x, -17, x, z - 2.9);
    low(GAS.x0 + 0.2, -22.9, GAS.x0 + 0.2, z);
  }
  private lightPanel(x: number, y: number, z: number) { this.signs.attrs = { aGlow: [2.6], aId: [-1] }; const u = this.sheet.add('white', 16, 16, (g, w, h) => { g.fillStyle = '#eaf4ff'; g.fillRect(-4, -4, w + 8, h + 8); }); this.signs.quad([x - 0.5, y - 0.01, z - 0.32], [x + 0.5, y - 0.01, z - 0.32], [x + 0.5, y - 0.01, z + 0.32], [x - 0.5, y - 0.01, z + 0.32], [0, -1, 0], [u.u0, u.v0, u.u1, u.v0, u.u1, u.v1, u.u0, u.v1]); this.halos.push({ p: new THREE.Vector3(x, y - 0.08, z), c: WHITE.clone().multiplyScalar(0.2), s: 1.5 }); }
  private pump(x: number, y: number, z: number) {
    const p = this.paint, uv = this.sheet.add('pump', 130, 230, (g, w, h) => {
      g.fillStyle = '#dcdfdd'; g.fillRect(-4, -4, w + 8, h + 8); g.fillStyle = '#b3222c'; g.fillRect(0, 0, w, 34); g.fillStyle = '#10181a'; g.fillRect(16, 48, w - 32, 56);
      g.fillStyle = '#7dffb0'; g.font = '700 22px "Courier Prime", monospace'; g.textAlign = 'center'; g.fillText('00.00', w / 2, 72); g.fillText('SOON', w / 2, 96); g.fillStyle = '#fff'; g.font = '700 24px "Barlow Condensed", sans-serif'; g.fillText('LAST CHANCE', w / 2, 26);
      ['#1f7a45', '#d9a514', '#17181a'].forEach((c, i) => { g.fillStyle = c; g.fillRect(16 + i * 34, 120, 28, 34); }); g.fillStyle = '#9aa09e'; g.fillRect(16, 168, w - 32, 50);
    });
    p.color.setHex(0xd2d6d4); p.box(x, y, z, 0.62, 1.75, 0.95); p.color.setHex(0x33393c); p.box(x, y + 1.75, z, 0.66, 0.1, 1);
    for (const s of ['e', 'w'] as const) { const f = Face.of({ x, z, w: 0.62, d: 0.95 } as Building, s); this.signs.attrs = { aGlow: [0.25], aId: [-1] }; this.signs.wall(f, 0.05, y + 0.12, 0.9, y + 1.68, 0.012, uv); p.color.setHex(0x101214); p.proud(f, 0.93, y + 0.75, 1.0, y + 1.1, 0.12); const hose = [f.at(0.96, y + 1.05, 0.08), f.at(1.06, y + 0.45, 0.16), f.at(0.99, y + 0.25, 0.1), f.at(0.94, y + 1.5, 0.02)]; for (let i = 0; i < 3; i++) p.bar(hose[i], hose[i + 1], 0.018, 5); }
    this.physics.box(x, y + 0.9, z, 0.66, 1.85, 1); this.contacts.push({ x0: x - 0.3, x1: x + 0.3, z0: z - 0.45, z1: z + 0.45, h: 1 });
  }

  // ---- park ----
  private park() {
    const cx = (PARK.x0 + PARK.x1) / 2, cz = (PARK.z0 + PARK.z1) / 2, x0 = PARK.x0 - 11, p = this.paint, ph = this.physics, Y = CURB;
    const rail = (ax: number, az: number, bx: number, bz: number) => {
      const len = Math.hypot(bx - ax, bz - az); if (len < 0.4) return;
      p.color.setHex(0x1b2124); const n = Math.max(1, Math.round(len / 0.34)), X = Math.abs(bx - ax) > Math.abs(bz - az), at = (t: number, y: number): [number, number, number] => [ax + (bx - ax) * t, y, az + (bz - az) * t];
      for (const y of [0.28, 1.0]) p.bar(at(0, Y + y), at(1, Y + y), 0.022, 4);
      for (let i = 0; i <= n; i++) { const big = i % 7 === 0 || i === n; p.bar(at(i / n, Y), at(i / n, Y + (big ? 1.22 : 1.1)), big ? 0.032 : 0.011, big ? 5 : 3); }
      ph.box((ax + bx) / 2, Y + 0.6, (az + bz) / 2, X ? len : 0.1, 1.25, X ? 0.1 : len);
    };
    const gap = 2.3, i = 0.12;
    for (const z of [PARK.z0 + i, PARK.z1 - i]) { rail(x0 + i, z, cx - gap, z); rail(cx + gap, z, PARK.x1 - i, z); }
    rail(PARK.x1 - i, PARK.z0 + i, PARK.x1 - i, cz - gap); rail(PARK.x1 - i, cz + gap, PARK.x1 - i, PARK.z1 - i);
    rail(x0 + i, PARK.z0 + i, x0 + i, PARK.z0 + 5.9); rail(x0 + i, PARK.z1 - 5.9, x0 + i, PARK.z1 - i);
    // The founder. In bronze.
    this.trim.color.setHex(0xb3aea2); this.trim.box(cx, Y, cz, 2.6, 0.25, 2.6); this.trim.box(cx, Y + 0.25, cz, 1.7, 1.35, 1.7); this.trim.box(cx, Y + 1.6, cz, 1.95, 0.14, 1.95);
    ph.box(cx, Y + 0.12, cz, 2.6, 0.25, 2.6); ph.box(cx, Y + 1.9, cz, 1.8, 3.8, 1.8);
    this.occluders.push({ x0: cx - 0.9, x1: cx + 0.9, z0: cz - 0.9, z1: cz + 0.9, h: 3 });
    this.signs.attrs = { aGlow: [0.06], aId: [-1] };
    const uv = this.sheet.plate('founder', ['OUR FOUNDER', 'He was delicious'], '#6b5426', '#f3e3b0', 300, 130, [56, 34]);
    for (const s of ['e', 'n', 's', 'w'] as const) this.signs.wall(Face.of({ x: cx, z: cz, w: 1.7, d: 1.7 } as Building, s), 0.25, Y + 0.65, 1.45, Y + 1.17, 0.015, uv);
    for (const [x, z] of [[cx - 6.4, cz - 2.4], [cx + 6.4, cz + 2.4], [cx + 2.4, cz - 6.4], [cx - 2.4, cz + 6.4]]) this.lampPosts.push({ x, z, y: Y });
    for (const [x, z, yaw] of [[cx - 4.6, cz + 6.2, 2.5], [cx + 4.6, cz - 6.2, -0.64], [cx + 9, cz - 2.4, 0], [cx - 9, cz + 2.4, Math.PI]]) this.benches.push({ x, z, y: Y, yaw });
  }
  private lampPosts: Spot3[] = []; private benches: Spot3[] = [];

  // ---- the car park behind the shops ----
  private yard() {
    const x = NS_ROADS[1].x + EDGE + 0.15, Y = CURB, wall = this.wallOf('brick'); wall.color.setScalar(0.85);
    for (const [a, b] of [[-43.9, -35.2], [-26.8, -18.1]]) {
      const m = (a + b) / 2; wall.box(x, Y, m, 0.28, 1.25, b - a); this.trim.color.setHex(0x9a958a); this.trim.box(x, Y + 1.25, m, 0.4, 0.1, b - a);
      this.physics.box(x, Y + 0.7, m, 0.28, 1.4, b - a); this.occluders.push({ x0: x - 0.14, x1: x + 0.14, z0: a, z1: b, h: 1.4 });
    }
    this.signs.attrs = { aGlow: [0.05], aId: [-1] };
    const f = new Face(x - 0.14, -43.9, 'w', 8.7); this.signs.wall(f, 5.6, Y + 0.3, 7.4, Y + 1.1, 0.02, this.sheet.plate('park', ['PRIVATE PARKING', 'we will know', 'we always know'], '#e9e2cf', '#a3262a', 300, 134, [58, 26, 26]));
    this.sources.push({ x: -50.8, y: 4.4, z: -31, color: WHITE, power: 60, radius: 30 }); this.wallLight(new Face(-50.1, -31 + 0.5, 'w', 1), 4.5);
    this.sources.push({ x: -73.2, y: 4.4, z: 24.5, color: SODIUM, power: 48, radius: 26 }); this.sources.push({ x: -50.9, y: 4.4, z: 36, color: SODIUM, power: 42, radius: 24 });
    this.wallLight(new Face(-73.9, 25, 'e', 1), 4.5, SODIUM); this.wallLight(new Face(-50.1, 35.5, 'w', 1), 4.5, SODIUM);
    this.sources.push({ x: -62, y: 4.2, z: -18.9, color: SODIUM, power: 40, radius: 24 }); this.wallLight(new Face(-61.5, -18.1, 'n', 1), 4.3, SODIUM);
  }
  private wallLight(f: Face, y: number, c = WHITE) { this.paint.color.setHex(0x20262a); this.paint.proud(f, 0.3, y - 0.1, 0.7, y + 0.14, 0.3); const p = f.at(0.5, y - 0.12, 0.2); this.bulbs.push(new THREE.Vector3(...p)); this.halos.push({ p: new THREE.Vector3(...f.at(0.5, y - 0.1, 0.35)), c: c.clone().multiplyScalar(0.6), s: 1.7 }); }

  // ---- street names ----
  private signposts() {
    const p = this.paint;
    for (const a of NS_ROADS) for (const b of EW_ROADS) {
      // On the south-west corner, or whichever corner has pavement.
      const sx = a.x === NS_ROADS[2].x ? 1 : -1, sz = b.z === EW_ROADS[2].z ? -1 : 1, x = a.x + sx * (HALF + 0.75), z = b.z + sz * (HALF + 0.75);
      p.color.setHex(0x4a5257); p.bar([x, CURB, z], [x, 3.2, z], 0.045, 8); this.physics.cylinder(x, 1.6, z, 0.07, 3.2);
      this.signs.attrs = { aGlow: [0.55], aId: [-1] };
      const blade = (name: string, s1: Side, s2: Side, y: number) => { for (const s of [s1, s2]) { const [ox, oz] = OUT[s], w = 1.35, f = new Face(x + ox * 0.03 - oz * w / 2, z + oz * 0.03 + ox * w / 2, s, w); this.signs.wall(f, 0, y, w, y + 0.27, 0.02, this.sheet.street(name)); } p.color.setHex(0x123c6d); const ns = s1 === 'n'; p.box(x, y - 0.01, z, ns ? 1.38 : 0.09, 0.29, ns ? 0.09 : 1.38); };
      blade(b.name, 'n', 's', 2.92); blade(a.name, 'e', 'w', 2.56);
    }
  }

  /** Nobody leaves. */
  private edges() {
    const L = LIMITS, h = 12, mx = (L.x0 + L.x1) / 2, mz = 0;
    this.physics.box(L.x0 + 0.5, h, mz, 1, h * 2, L.z1 - L.z0); this.physics.box(mx, h, L.z0 + 0.5, L.x1 - L.x0, h * 2, 1); this.physics.box(mx, h, L.z1 - 0.5, L.x1 - L.x0, h * 2, 1);
  }

  // ---- things on the street ----
  private props() {
    const ph = this.physics, Y = CURB, post = this.lampPosts, hydrants: Spot3[] = [], bins: Spot3[] = [], rusty: Spot3[] = [], cabinets: Spot3[] = [], holes: Spot3[] = [];
    for (const l of lamps) post.push({ x: l.x, z: l.z, y: Y, yaw: l.yaw });
    const taken: [number, number, number][] = [...post.map((l) => [l.x, l.z, 1.6] as [number, number, number]), ...ADDRESSES.map((a) => [a.x, a.z, 2.6] as [number, number, number])];
    const free = (x: number, z: number, r: number) => taken.every(([a, b, c]) => Math.hypot(a - x, b - z) > r + c * 0.5) && (taken.push([x, z, r]), true);
    // Along the walls and the kerbs.
    for (const b of buildings) {
      if (Math.abs(front(b, 1)[0] + 92) > 70 || rnd() > 0.5) continue;
      const w = b.face === 'n' || b.face === 's' ? b.w : b.d, u = (rnd() < 0.5 ? -1 : 1) * (w / 2 - 0.9), k = rnd();
      const [x, z] = k < 0.45 || b.shop ? front(b, WALK_W - 0.62, u) : front(b, 0.42, u);
      if (!free(x, z, 1.2)) continue;
      const yaw = Math.atan2(...OUT[b.face]);
      if (k < 0.2 && hydrants.length < 3) hydrants.push({ x, z, y: Y, yaw }); else if (k < 0.45 || b.shop) (rnd() < 0.5 ? bins : rusty).push({ x, z, y: Y, yaw: rnd() * 6 }); else if (k < 0.7) cabinets.push({ x, z, y: Y, yaw });
      else { bins.push({ x, z, y: Y, yaw: rnd() * 6 }); const [a, c] = front(b, 0.42, u - Math.sign(u) * 0.75); if (free(a, c, 0.2)) rusty.push({ x: a, z: c, y: Y, yaw: rnd() * 6 }); }
    }
    for (const [x, z] of [[-73.2, 24], [-73.3, 24.8], [-51, 41.5], [-51.6, 42.8], [-84.2, -19], [-83.4, -18.8], [-54, -18.8], [-53.2, -18.8], [-13.4, 8.4], [-13.4, 7.6], [-39.8, 28.9], [-58.2, -9]] as const) (rnd() < 0.5 ? bins : rusty).push({ x, z, y: x > -14 ? 0 : Y, yaw: rnd() * 6 });
    cabinets.push({ x: -13.2, z: -8.4, y: 0, yaw: -Math.PI / 2 });
    for (const r of NS_ROADS) for (const z of [-40, 22]) holes.push({ x: r.x + 2, z, y: -0.012 }); for (const r of EW_ROADS) for (const x of [-70]) holes.push({ x, z: r.z - 1.8, y: -0.012 });
    for (const l of post) { ph.cylinder(l.x, 2, l.z, 0.13, 4); this.contacts.push({ x0: l.x - 0.12, x1: l.x + 0.12, z0: l.z - 0.12, z1: l.z + 0.12, h: 1 }); }
    for (const c of parked) { const across = Math.abs(Math.sin(c.yaw)) > 0.7, w = across ? 4.3 : 1.72, d = across ? 1.72 : 4.3, y = this.isStreet(c.x, c.z) ? 0 : Y; ph.box(c.x, y + 0.7, c.z, 1.72, 1.4, 4.3, c.yaw); this.occluders.push({ x0: c.x - w / 2, x1: c.x + w / 2, z0: c.z - d / 2, z1: c.z + d / 2, h: 1.25 }); this.contacts.push(this.occluders[this.occluders.length - 1]); }
    for (const s of hydrants) { ph.cylinder(s.x, Y + 0.4, s.z, 0.16, 0.8); this.contacts.push({ x0: s.x - 0.12, x1: s.x + 0.12, z0: s.z - 0.12, z1: s.z + 0.12, h: 1 }); }
    for (const s of [...bins, ...rusty]) { ph.cylinder(s.x, s.y! + 0.46, s.z, 0.3, 0.92); this.contacts.push({ x0: s.x - 0.25, x1: s.x + 0.25, z0: s.z - 0.25, z1: s.z + 0.25, h: 1 }); }
    for (const t of trees) { ph.cylinder(t.x, 2, t.z, 0.17 * t.scale, 4); this.contacts.push({ x0: t.x - 0.1, x1: t.x + 0.1, z0: t.z - 0.1, z1: t.z + 0.1, h: 1 }); }
    for (const s of this.benches) { ph.box(s.x, Y + 0.4, s.z, 1.9, 0.8, 0.62, s.yaw); this.contacts.push({ x0: s.x - 0.8, x1: s.x + 0.8, z0: s.z - 0.5, z1: s.z + 0.5, h: 1 }); }

    return () => {
      const own = new Map<THREE.Material, THREE.Material>(), S = this.scene, A = this.assets;
      const mat = (m: THREE.MeshStandardMaterial) => { let c = own.get(m); if (!c) { own.set(m, (c = this.light.patch(m.clone()))); if (/car/.test(m.name)) (c as THREE.MeshStandardMaterial).color.setScalar(2.2); } return c; };
      const place = (name: Parameters<typeof instances>[1], at: Spot3[], o: { parts?: RegExp; centre?: boolean | 'across' } = {}, to: THREE.Object3D = S, m: (m: THREE.MeshStandardMaterial) => THREE.Material = mat) => { if (!at.length) return null; const r = instances(A, name, at, m, o); to.add(...r.meshes); return r; };
      const glassOn = new THREE.MeshBasicMaterial({ color: SODIUM.clone().multiplyScalar(5) });
      place('street_lamp_01', post, {}, S, (m) => (/glass/.test(m.name) ? glassOn : mat(m)));
      const porchGlass = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const porch = place('street_lamp_02', this.porchSpots, {}, S, (m) => (/glass/.test(m.name) ? porchGlass : mat(m)))!;
      this.porch = porch.meshes.find((m) => m.material === porchGlass)!;
      for (let i = 0; i < this.porchSpots.length; i++) this.porch.setColorAt(i, new THREE.Color(0x0b0d10));
      place('covered_car', parked.map((c) => ({ x: c.x, z: c.z, yaw: c.yaw, y: this.isStreet(c.x, c.z) ? 0 : Y })));
      place('fire_hydrant', hydrants, { parts: /^fire_hydrant(?!.*aged)/, centre: true }, this.clutter);
      place('metal_trash_can', bins, { parts: /^metal_trash_can(?!.*rust)(?!_lid)/, centre: true }, this.clutter);
      place('metal_trash_can', rusty, { parts: /^metal_trash_can_rust(?!_lid)/, centre: true }, this.clutter);
      place('utility_box_02', cabinets, {}, this.clutter);
      place('water_manhole_cover', holes.filter((_, i) => i % 2 === 0), {}, this.clutter);
      place('exterior_aircon_unit', this.aircon, { parts: /rusted/, centre: true }, this.clutter);
      place('rollershutter_door', this.shutters, { parts: /^rollershutter_door$/, centre: 'across' }); place('rollershutter_door', this.tagged, { parts: /graffiti/, centre: 'across' });
      place('modular_street_seating', this.benches, { parts: /^(legs_single|legs_double|crossbar|seat|seat_back|back_support_r|back_support_l|arm_rest_01)$/, centre: true });
      const bark = this.light.patch(new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.95 }));
      for (let v = 0; v < 2; v++) {
        const list = trees.filter((_, i) => i % 2 === v), m = new THREE.InstancedMesh(tree(77 + v * 31), bark, list.length), o = new THREE.Object3D();
        list.forEach((t, i) => { o.position.set(t.x, Y, t.z); o.rotation.y = t.yaw; o.scale.setScalar(t.scale); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.computeBoundingSphere(); S.add(m);
      }
      const cx = (PARK.x0 + PARK.x1) / 2, cz = (PARK.z0 + PARK.z1) / 2, bronze = this.light.patch(new THREE.MeshStandardMaterial({ color: 0x8a6a34, roughness: 0.42, metalness: 0.75, envMapIntensity: 2 }));
      const bear = instances(A, 'gummy', [{ x: cx, z: cz, y: Y + 1.74, yaw: 0.6, scale: 60 }], () => bronze, { parts: /^GummyBear$/, centre: true });
      const h = bear.size.y * 60; bear.meshes.forEach((m) => { const k = 2 / h; m.setMatrixAt(0, new THREE.Matrix4().compose(new THREE.Vector3(cx, Y + 1.74, cz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.6), new THREE.Vector3().setScalar(60 * k))); m.computeBoundingSphere(); S.add(m); });
      const bulb = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.05, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 4.2, 4.4) }), this.bulbs.length); this.bulbs.forEach((b, i) => bulb.setMatrixAt(i, new THREE.Matrix4().setPosition(b))); bulb.computeBoundingSphere(); S.add(bulb);
    };
  }
  private isStreet(x: number, z: number) { return NS_ROADS.some((r) => Math.abs(r.x - x) < HALF) || EW_ROADS.some((r) => Math.abs(r.z - z) < HALF); }
  private lampSources() {
    for (const l of this.lampPosts) {
      this.sources.push({ x: l.x, y: LAMP_Y + l.y!, z: l.z, color: SODIUM, power: 50, radius: 25 });
      this.halos.push({ p: new THREE.Vector3(l.x, LAMP_Y + l.y!, l.z), c: SODIUM.clone().multiplyScalar(0.62), s: 2.5 });
    }
  }

  // ---- sky, glow, moving lights ----
  private atmosphere() {
    const s = this.scene; s.environment = skyLight(MOON); s.environmentIntensity = 0.55; s.fog = new THREE.Fog(HAZE, 40, 170);
    const map = skyTexture(MOON); map.wrapS = THREE.RepeatWrapping; map.minFilter = THREE.LinearFilter; map.generateMipmaps = false;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(8, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { map: { value: map }, uHaze: { value: HAZE } },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.)).xyww; }',      // at the far end, so the inside of the warehouse stays in front
      fragmentShader: `uniform sampler2D map; uniform vec3 uHaze; varying vec3 vD; void main(){ vec3 d = normalize(vD); vec3 c = texture2D(map, vec2(fract(atan(d.z, d.x) / 6.2831853), clamp(asin(clamp(d.y, 0., 1.)) / 1.5707963, .002, .998))).rgb; c = mix(uHaze, c, smoothstep(-.005, .012, d.y)); gl_FragColor = vec4(c, 1.); #include <tonemapping_fragment>\n #include <colorspace_fragment>\n }`.replace(/#include/g, '\n#include'),
    }));
    this.sky.renderOrder = -100; this.sky.frustumCulled = false; s.add(this.sky);

    const moon = new THREE.DirectionalLight(0x9db8ea, 0.8); moon.position.copy(MOON).multiplyScalar(50);
    s.add(new THREE.HemisphereLight(0x6a80a8, 0x3a342c, 1.15), moon);
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffffff, 0, 26, 2); this.pool.push(l); s.add(l); }

    // Glow around lamps and signs.
    const n = this.halos.length, g = new THREE.InstancedBufferGeometry(); g.index = new THREE.PlaneGeometry(1, 1).index; g.setAttribute('position', new THREE.PlaneGeometry(1, 1).attributes.position);
    const p = new Float32Array(n * 4), c = new Float32Array(n * 3); this.halos.forEach((h, i) => { p.set([h.p.x, h.p.y, h.p.z, h.s], i * 4); h.c.toArray(c, i * 3); });
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(p, 4)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(c, 3)); g.instanceCount = n;
    const halo = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute vec4 aP; attribute vec3 aC; varying vec2 vQ; varying vec3 vC; void main(){ vec4 m = viewMatrix * vec4(aP.xyz, 1.); float d = -m.z; vQ = position.xy * 2.; vC = aC * exp(-d * .009); m.xyz *= 1. - min(.35, .3 * d) / max(d, .01); m.xy += position.xy * aP.w * (1. + d * .012); gl_Position = projectionMatrix * m; }',
      fragmentShader: 'varying vec2 vQ; varying vec3 vC; void main(){ float r = length(vQ); if (r > 1.) discard; float f = 1. - r; gl_FragColor = vec4(vC * (f * f * f * .5 + pow(f, 12.) * 1.3), 1.); }',
    }));
    halo.frustumCulled = false; halo.renderOrder = 5; s.add(halo);

    // Where the customer lives.
    const glow = new THREE.Color(0x4f8dff);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 9, 28, 1, true).translate(0, 4.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uC: { value: glow }, uT: this.light.uniforms.uTime },
      vertexShader: 'varying vec3 vN, vV; varying float vY; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz; vY = uv.y; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec3 uC; uniform float uT; varying vec3 vN, vV; varying float vY; void main(){ float e = pow(abs(dot(normalize(vN.xz), normalize(vV.xz))), 1.6); gl_FragColor = vec4(uC * e * smoothstep(3., 9., length(vV.xz)) * pow(1. - vY, 1.7) * (.13 + .03 * sin(uT * 2.4)), 1.); }',
    }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.95, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(1.6), transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
    beam.renderOrder = 6; ring.renderOrder = 4;
    for (let i = 0; i < NIGHT.phone.open.duo; i++) { this.beams.push(beam.clone()); this.rings.push(ring.clone()); }
    s.add(...this.beams, ...this.rings);
    for (let i = 0; i < REFLECTIONS; i++) this.reflect.push({ p: new THREE.Vector4(), c: new THREE.Color(0), seen: 0 });
  }

  setGraphics(g: Graphics) {
    const f = this.scene.fog as THREE.Fog; f.near = g.view * 0.22; f.far = g.view * 1.08;
    this.light.uniforms.uRefN.value = [0, 5, REFLECTIONS][Math.min(2, Math.max(0, g.detail))];
    this.clutter.visible = g.detail > 0;
  }

  /** Marks the doors of the open orders. The nearest one also gets a real lamp. */
  private setTargets(ids: number[], eye: THREE.Vector3) {
    const key = ids.join(), spot = (id: number) => front(buildings[ADDRESSES[id].building], 0.62);
    if (key !== this.targets) {
      this.targets = key;
      this.beams.forEach((b, i) => {
        const id = ids[i]; b.visible = this.rings[i].visible = id !== undefined;
        if (id !== undefined) { const [x, z] = spot(id); b.position.set(x, CURB, z); this.rings[i].position.set(x, CURB + 0.03, z); }
      });
      this.porchOf.forEach((o, i) => this.porch.setColorAt(i, ids.includes(o) ? new THREE.Color(5, 3.3, 1.7) : new THREE.Color(0x0b0d10)));
      this.porch.instanceColor!.needsUpdate = true;
      this.target = -2;
    }
    const far = (id: number) => Math.hypot(ADDRESSES[id].x - eye.x, ADDRESSES[id].z - eye.z), id = ids.length ? ids.reduce((a, b) => (far(b) < far(a) ? b : a)) : -1;
    if (id === this.target) return;
    this.target = id;
    const p = (this.light.uniforms.uExtraP.value as THREE.Vector4[])[1], c = (this.light.uniforms.uExtraC.value as THREE.Vector4[])[1];
    this.light.uniforms.uTarget.value = id;
    if (id < 0) { c.set(0, 0, 0, 0); return; }
    const lamp = this.porchSpots[this.porchOf.indexOf(id)], [nx, nz] = OUT[ADDRESSES[id].face], [x, z] = spot(id);
    this.targetSpot.set(x, CURB, z);
    p.set(lamp.x + nx * 0.45, lamp.y! + 0.32, lamp.z + nz * 0.45, 0); c.set(6.5, 4.2, 2.1, 1);
  }

  update(dt: number, targets: number[], view: { eye: THREE.Vector3; door: number }) {
    const u = this.light.uniforms, eye = view.eye; this.t += dt; u.uTime.value = this.t % 1000;
    this.setTargets(targets, eye);
    this.sky.position.copy(eye);
    this.rings.forEach((r) => r.scale.setScalar(1 + 0.06 * Math.sin(this.t * 2.4)));
    (u.uExtraP.value as THREE.Vector4[])[0].set(YARD_X + 0.1, 0.4 + view.door * 1.6, 0, 0); (u.uExtraC.value as THREE.Vector4[])[0].set(13 * view.door, 14.5 * view.door, 16 * view.door, view.door > 0.01 ? 1 : 0);
    const cp = u.uCastP.value as THREE.Vector4[], cs = u.uCastS.value as THREE.Vector4[];
    for (let i = 0; i < CASTERS; i++) { const c = this.casters[i]; if (c) { cp[i].set(c.x, c.y, c.z, c.yaw); cs[i].set(c.hx, c.hy, c.hz, 1); } else cs[i].w = 0; }

    // Real lights for the few things that move: the three nearest lamps, faded so that swaps never show.
    const near = this.sources.map((s) => ({ s, d: Math.hypot(s.x - eye.x, s.z - eye.z) / Math.sqrt(s.power / 60) })).sort((a, b) => a.d - b.d), limit = near[this.pool.length].d;
    if (this.doorLight.power > 0 && Math.hypot(this.doorLight.x - eye.x, this.doorLight.z - eye.z) < 24) near.unshift({ s: this.doorLight, d: 0 });
    this.pool.forEach((l, i) => { const { s, d } = near[i]; l.position.set(s.x, s.y, s.z); l.color.copy(s.color); l.intensity = s.power * 0.9 * Math.min(1, (limit - d) / 5); });

    // Lamps that shine back from the wet road: the nearest ones not hidden behind a building.
    const N = u.uRefN.value as number;
    if (N && (this.lookT -= dt) < 0) {
      this.lookT = 0.12;
      const tall = this.occluders.filter((o) => o.h > 5);
      const list = this.halos.filter((h) => Math.hypot(h.p.x - eye.x, h.p.z - eye.z) < 75 && !buildingBetween(eye.x, eye.z, h.p.x + Math.sign(eye.x - h.p.x) * 0.1, h.p.z + Math.sign(eye.z - h.p.z) * 0.1, tall))
        .map((h) => ({ h, d: h.p.distanceTo(eye) })).sort((a, b) => a.d - b.d).slice(0, N);
      // Keep a lamp in its slot while it lasts; fade the others out before reusing theirs.
      for (const r of this.reflect) r.p.w = list.some((l) => l.h.p.x === r.p.x && l.h.p.z === r.p.z && l.h.p.y === r.p.y) ? 1 : 0;
      for (const { h } of list) if (!this.reflect.some((r) => r.p.x === h.p.x && r.p.z === h.p.z && r.p.y === h.p.y)) { const slot = this.reflect.slice(0, N).find((r) => !r.p.w && r.seen < 0.02); if (slot) { slot.p.set(h.p.x, h.p.y, h.p.z, 1); slot.c.copy(h.c).multiplyScalar(Math.sqrt(h.s)); slot.seen = 0; } }
    }
    this.reflect.forEach((r, i) => { r.seen += (r.p.w - r.seen) * (1 - Math.exp(-6 * dt)); const d = Math.hypot(r.p.x - eye.x, r.p.z - eye.z); this.refs[i].copy(r.p); this.refColors[i].copy(r.c).multiplyScalar(r.seen * Math.max(0, 1 - d / 75)); });
  }
}

/** Frame, sill and lintel for one kind of window, around its centre and facing +Z. */
function frameGeometry(w: { w: number; h: number; cols: number; rows: number }) {
  const p = new Pieces(1), f = new Face(-w.w / 2, 0, 's', w.w), B = 0.07, out = 0.09, h = w.h / 2;
  const box = (a: number, c: number, b: number, d: number, o: number) => p.proud(f, a, c, b, d, o);
  box(-0.12, -h - 0.12, w.w + 0.12, -h, 0.16); box(-0.08, h, w.w + 0.08, h + 0.16, 0.12);
  box(-0.02, -h, B, h, out); box(w.w - B, -h, w.w + 0.02, h, out); box(B, h - B, w.w - B, h, out); box(B, -h, w.w - B, -h + B * 0.8, out);
  const bar = (a: number, c: number, b: number, d: number) => p.wall(f, a, c, b, d, 0.055);
  for (let i = 1; i < w.cols; i++) { const x = (w.w * i) / w.cols; bar(x - 0.02, -h + B, x + 0.02, h - B); }
  for (let i = 1; i < w.rows; i++) { const y = -h + (w.h * i) / w.rows; bar(B, y - 0.02, w.w - B, y + 0.02); }
  const g = p.geometry(); g.deleteAttribute('color');
  return g;
}

/** Glass you can look through into a painted room: the walls are worked out per pixel, no geometry needed. */
function shopMaterial(shared: Record<string, THREE.IUniform>) {
  const map = shopSheet();
  return new THREE.ShaderMaterial({
    fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: map }, uNoise: shared.uNoise },
    vertexShader: `attribute vec3 aRoom, aRight, color; varying vec3 vRoom, vL, vW, vR, vN; varying vec2 vB; varying float vY;
      #include <fog_pars_vertex>
      void main(){ vRoom = aRoom; vL = color; vR = aRight; vN = normal; vB = uv * 10.; vW = position; vec4 mvPosition = viewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `uniform sampler2D map, uNoise; varying vec3 vRoom, vL, vW, vR, vN; varying vec2 vB;
      #include <common>
      #include <fog_pars_fragment>
      void main(){
        vec3 v = normalize(vW - cameraPosition); vec3 r = vec3(dot(v, vR), v.y, -dot(v, vN)); r += step(abs(r), vec3(1e-4)) * 1e-4;
        float W = vRoom.x, H = vRoom.y, D = 4.2; vec3 p = vec3(vB, 0.);
        vec3 t = vec3((r.x > 0. ? W - p.x : -p.x) / r.x, (r.y > 0. ? H - p.y : -p.y) / r.y, D / r.z); float m = min(t.x, min(t.y, t.z)); vec3 h = p + r * m, c;
        if (m == t.z) c = texture2D(map, vec2(clamp(h.x / W, .004, .996), 1. - (vRoom.z + 1. - clamp(h.y / H, .01, .99)) / ${SHOP_ROWS}.)).rgb;
        else if (m == t.y && r.y > 0.) { float tube = smoothstep(.2, .14, abs(fract(h.z / 1.4) - .5)) * step(.12, abs(fract(h.x / 2.2) - .5)); c = vec3(.45) + tube * 3.; }
        else if (m == t.y) { vec2 q = step(.5, fract(h.xz * .9)); c = mix(vec3(.2), vec3(.34), abs(q.x - q.y)); }
        else c = texture2D(map, vec2(.02 + .2 * h.z / D, 1. - (vRoom.z + 1. - clamp(h.y / H, .01, .99)) / ${SHOP_ROWS}.)).rgb * .8;
        float depth = 1. - .45 * h.z / D * smoothstep(H, 0., h.y); c *= vL * depth * .62;
        float f = .04 + .96 * pow(1. - max(0., dot(-v, vN)), 5.); float dirt = texture2D(uNoise, vW.xy * .2 + vW.zy * .2).r;
        c = c * (1. - f) + f * vec3(.05, .07, .11) + dirt * .006;
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}
