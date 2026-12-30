import * as THREE from 'three';
import { BOXES, DOOR, POSTS, STATIONS, VENT_SWITCH } from '../../shared/config';
import type { WorldState } from '../../shared/protocol';
import type { Assets } from '../assets';
import { GROUP, type Physics } from '../physics';
import type { Graphics } from '../settings';
import { canvasTexture } from '../textures';
import { HANDS } from '../render';
import { Builder } from './build';
import { StripCurtain, type Pusher } from './curtain';
import { drawClock, hazardStripes, incidentBoard, label, permit, poster } from './signs';

const X = 12, Z = 9, H = 5.6;                       // half-width, half-depth, height
const ROOM = { x0: 2, z1: 1, h: 3.1 };              // clean room fills the corner from here to +X, -Z
const DOOR_W = { z0: -2.6, z1: 0.2 }, DOOR_S = { x0: 6.8, x1: 9.2 };
const COLD = 0xd6e6ff, WARM = 0xffb469;

const glow = (color: number, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: true });

export class Warehouse {
  readonly scene = new THREE.Scene();
  readonly curtains: StripCurtain[] = [];
  readonly fanSpots = [new THREE.Vector3(5, 4.1, -Z), new THREE.Vector3(9.2, 4.1, -Z)];
  readonly vatSpot = new THREE.Vector3(4.2, 1, -6.9);
  readonly clockSpot = new THREE.Vector3(1.9, 2.95, -1.2);
  /** 0..1 fan speed; it takes a moment to spin up and down. */
  spin = 1;
  air = 1;

  private fans: THREE.Object3D[] = [];
  private lever = new THREE.Group();
  private lamp!: { green: THREE.MeshBasicMaterial; red: THREE.MeshBasicMaterial };
  private flicker!: { light: THREE.SpotLight; tube: THREE.MeshBasicMaterial; base: number };
  private clock!: { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; mat: THREE.MeshBasicMaterial; light: THREE.PointLight };
  private clockKey = '';
  private shadowLights: THREE.SpotLight[] = [];
  /** Lights that only add polish. Low graphics goes without them: every light costs time on every pixel. */
  private extraLights: THREE.Light[] = [];
  private hazeUniforms = { uTime: { value: 0 }, uHaze: { value: 0.3 } };
  private liquid!: THREE.MeshPhysicalMaterial; private surface!: THREE.Mesh; private glowBlue!: THREE.PointLight;
  /** What the vat looks like: how full, how blue, how hot and how burnt, each 0 to 1. The production line sets it. */
  readonly vat = { level: 0, blue: 0, heat: 0, burnt: 0 };
  private shown = { level: 0, blue: 0, heat: 0, burnt: 0 };
  /** Pictures from the fluid simulation, and how blue and burnt the vat is as a whole. */
  readonly syrupMaps = { uDye: { value: null as THREE.Texture | null }, uWave: { value: null as THREE.Texture | null }, uPrs: { value: null as THREE.Texture | null }, uBurnt: { value: 0 }, uCell: { value: 1 / 96 } };
  /** Size and height of the syrup right now. */
  get vatRadius() { return 0.77 * this.surface.scale.x; }
  get vatTop() { return Math.max(0.6, this.surface.position.y); }
  private dust!: THREE.Points; private steam!: THREE.InstancedMesh; private cones: THREE.Mesh[] = [];
  private t = 0;
  private stainless = brushedSteel();
  private dummy = new THREE.Object3D();

  constructor(assets: Assets, private physics: Physics) {
    const s = this.scene, b = new Builder(assets, physics);
    s.background = new THREE.Color(0x05070a);
    s.environment = assets.env;
    s.environmentIntensity = 0.26;
    s.fog = new THREE.FogExp2(0x1a2128, 0.016);

    this.shell(b);
    this.cleanRoom(b);
    this.production(b);
    this.storage(b);
    this.office(b);
    this.bay(b);
    this.ducts(b);
    this.lights();
    b.finish();
    s.add(b.group);
    this.atmosphere();
    s.traverse((o) => { if ((o as THREE.Light).isLight) o.layers.enable(HANDS); });
  }

  // ---- building ----
  private shell(b: Builder) {
    const floor = b.pbr('concrete_floor_worn_001', { color: 0xa9adb0, metal: 0, rough: 0.72 });
    const wall = b.pbr('concrete_wall_008', { color: 0xaeb9c4, metal: 0 }), tin = b.pbr('corrugated_iron_02', { color: 0xaebcc2, metal: 0.5 });
    const steel = b.pbr('rusty_painted_metal', { color: 0x59636b }), dark = b.pbr('corrugated_iron_02', { color: 0x6c757b, metal: 0.5 });
    b.box(floor, 0, -0.2, 0, X * 2 + 0.6, 0.2, Z * 2 + 0.6, { tile: 3.4, solid: true, shadow: false });
    b.box(dark, 0, H, 0, X * 2 + 0.6, 0.15, Z * 2 + 0.6, { tile: 2.4, solid: true });
    const lower = 2.6;
    for (const [x, z, w, d] of [[0, Z + 0.15, X * 2 + 0.6, 0.3], [X + 0.15, 0, 0.3, Z * 2], [0, -Z - 0.15, X * 2 + 0.6, 0.3]]) {
      b.box(wall, x, 0, z, w, lower, d, { tile: 2.6 });
      const north = z < -Z;
      if (!north) b.box(tin, x, lower, z, w, H - lower, d, { tile: 2 });
      b.physics.box(x, H / 2, z, w, H, d);
    }
    // West wall, with a hole for the roller door.
    const dw = DOOR.halfWidth, side = Z - dw, wx = -X - 0.15;
    for (const s of [-1, 1]) {
      const z = s * (dw + side / 2);
      b.box(wall, wx, 0, z, 0.3, lower, side, { tile: 2.6 }); b.box(tin, wx, lower, z, 0.3, H - lower, side, { tile: 2 });
      b.physics.box(wx, H / 2, z, 0.3, H, side);
    }
    b.box(tin, wx, DOOR.height, 0, 0.3, H - DOOR.height, dw * 2, { tile: 2, solid: true });
    // North wall is built around the two fan openings.
    const holes = this.fanSpots.map((f) => f.x), r = 0.86, y0 = 4.1 - r, y1 = 4.1 + r;
    b.box(tin, 0, lower, -Z - 0.15, X * 2 + 0.6, y0 - lower, 0.3, { tile: 2 });
    b.box(tin, 0, y1, -Z - 0.15, X * 2 + 0.6, H - y1, 0.3, { tile: 2 });
    let from = -X - 0.3;
    for (const hx of [...holes, Infinity]) {
      const to = Math.min(hx - r, X + 0.3);
      b.box(tin, (from + to) / 2, y0, -Z - 0.15, to - from, y1 - y0, 0.3, { tile: 2 });
      from = hx + r;
    }
    // Columns and roof trusses.
    for (const x of [-X + 0.2, -4, 4, X - 0.2]) for (const z of [-Z + 0.15, Z - 0.15]) {
      b.box(steel, x, 0, z, 0.08, H, 0.26); b.box(steel, x, 0, z - 0.12, 0.26, H, 0.03); b.box(steel, x, 0, z + 0.12, 0.26, H, 0.03);
    }
    for (const x of [-8, -4, 0, 4, 8]) {
      b.box(steel, x, H - 0.16, 0, 0.12, 0.12, Z * 2); b.box(steel, x, H - 0.72, 0, 0.1, 0.1, Z * 2);
      const n = 12, len = (Z * 2) / n;
      const g = new THREE.BoxGeometry(0.05, 0.05, Math.hypot(len, 0.5)), web = new THREE.InstancedMesh(g, steel, n), m = new THREE.Object3D();
      for (let i = 0; i < n; i++) { m.position.set(x, H - 0.4, -Z + (i + 0.5) * len); m.rotation.x = (i % 2 ? 1 : -1) * Math.atan2(0.5, len); m.updateMatrix(); web.setMatrixAt(i, m.matrix); }
      web.castShadow = true; web.computeBoundingSphere(); b.group.add(web);
    }
    // Frosted night windows along the south wall.
    const pane = new THREE.MeshBasicMaterial({ color: 0x18263a }), frame = steel;
    for (const x of [-9, -5.5, -2, 1.5, 5, 8.5]) {
      b.mesh(new THREE.PlaneGeometry(2.4, 0.9), pane, x, 4.3, Z - 0.02, Math.PI, false);
      for (const dx of [-1.2, -0.4, 0.4, 1.2]) b.box(frame, x + dx, 3.82, Z - 0.04, 0.05, 0.96, 0.06, { shadow: false });
      for (const dy of [3.82, 4.73]) b.box(frame, x, dy, Z - 0.04, 2.45, 0.05, 0.06, { shadow: false });
    }
  }

  private cleanRoom(b: Builder) {
    const post = new THREE.MeshStandardMaterial({ color: 0xc9ced1, roughness: 0.35, metalness: 0.85 });
    const { x0, z1, h } = ROOM;
    const poly = new THREE.MeshPhysicalMaterial({
      color: 0xdfe8e2, transparent: true, opacity: 0.3, roughness: 0.24, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.4,
      normalMap: canvasTexture(8, 256, (g, w, ht) => { for (let y = 0; y < ht; y++) { const n = Math.sin(y * 0.4) * Math.sin(y * 0.09) * 40; g.fillStyle = `rgb(${128 + n * 0.3},${128 + n},255)`; g.fillRect(0, y, w, 1); } }, false),
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
    const header = b.pbr('blue_metal_plate', { color: 0xd4dadd, rough: 0.7 });
    const run = (ax: 'x' | 'z', at: number, from: number, to: number, sheet: boolean) => {
      const len = to - from, mid = (from + to) / 2, wx = ax === 'x';
      if (sheet) {
        const m = b.mesh(new THREE.PlaneGeometry(len, 2.5), poly, wx ? mid : at, 1.25, wx ? at : mid, wx ? 0 : Math.PI / 2, false);
        m.renderOrder = 1;
        b.box(post, wx ? mid : at, 0, wx ? at : mid, wx ? len : 0.06, 0.09, wx ? 0.06 : len);
        b.physics.box(wx ? mid : at, h / 2, wx ? at : mid, wx ? len : 0.1, h, wx ? 0.1 : len);
        const n = Math.max(1, Math.round(len / 1.7));
        for (let i = 0; i <= n; i++) { const p = from + (len * i) / n; b.box(post, wx ? p : at, 0, wx ? at : p, 0.07, h, 0.07); }
      }
      b.box(header, wx ? mid : at, 2.5, wx ? at : mid, wx ? len : 0.1, h - 2.5, wx ? 0.1 : len, { tile: 1.5 });
    };
    run('z', x0, -Z, DOOR_W.z0, true); run('z', x0, DOOR_W.z0, DOOR_W.z1, false); run('z', x0, DOOR_W.z1, z1, true);
    run('x', z1, x0, DOOR_S.x0, true); run('x', z1, DOOR_S.x0, DOOR_S.x1, false); run('x', z1, DOOR_S.x1, X, true);

    const strips = StripCurtain.material();
    const west = new StripCurtain(DOOR_W.z1 - DOOR_W.z0 - 0.06, 2.5, strips);
    west.mesh.position.set(x0, 0, (DOOR_W.z0 + DOOR_W.z1) / 2); west.mesh.rotation.y = Math.PI / 2;
    const south = new StripCurtain(DOOR_S.x1 - DOOR_S.x0 - 0.06, 2.5, strips);
    south.mesh.position.set((DOOR_S.x0 + DOOR_S.x1) / 2, 0, z1);
    this.curtains.push(west, south);
    this.scene.add(west.mesh, south.mesh);
    for (const [x, z, w, d] of [[x0, (DOOR_W.z0 + DOOR_W.z1) / 2, 0.55, 2.8], [(DOOR_S.x0 + DOOR_S.x1) / 2, z1, 2.4, 0.55]]) this.stripes(b, x, z, w, d);

    // Ventilation breaker beside the west doorway.
    const v = VENT_SWITCH;
    b.box(post, x0 - 0.06, 0.95, v.z, 0.05, 1.1, 0.85);
    b.prop('power_box_01', { x: x0 - 0.1, y: v.y + 0.3, z: v.z, yaw: -Math.PI / 2, scale: 0.8 }, { parts: ['power_box_01_box'] });
    const base = new THREE.Group();
    base.position.set(v.x + 0.12, v.y - 0.23, v.z);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.34), new THREE.MeshStandardMaterial({ color: 0xc4a018, roughness: 0.5, metalness: 0.3 }));
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 10).translate(0, 0.1, 0), post);
    const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.09, 4, 12), new THREE.MeshStandardMaterial({ color: 0xb3161a, roughness: 0.35 }));
    grip.position.y = 0.23;
    this.lever.add(arm, grip);
    this.lever.position.set(-0.06, 0, 0.06);
    this.lamp = { green: glow(0x1aff5a), red: glow(0xff2a1a) };
    const bulb = new THREE.SphereGeometry(0.018, 12, 8);
    const g1 = new THREE.Mesh(bulb, this.lamp.green), g2 = new THREE.Mesh(bulb, this.lamp.red);
    g1.position.set(-0.055, 0.06, -0.09); g2.position.set(-0.055, -0.03, -0.09);
    base.add(plate, this.lever, g1, g2);
    this.scene.add(base);
    this.sign(b, label(['VENTILATION', 'KEEP ON. SERIOUSLY.'], '#d9a514', '#17181a', 640, 200), x0 - 0.06, 2.3, v.z, -Math.PI / 2, 0.8, 0.25);

    // The clock over the west doorway.
    const cv = document.createElement('canvas'); cv.width = 540; cv.height = 216;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    b.box(new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.4, metalness: 0.4 }), x0 - 0.1, 2.68, -1.2, 0.1, 0.52, 1.22);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 0.456), mat);
    face.position.set(x0 - 0.155, 2.94, -1.2); face.rotation.y = -Math.PI / 2;
    const light = new THREE.PointLight(0xff3018, 1.4, 4, 2);
    light.position.set(x0 - 0.5, 2.85, -1.2);
    this.scene.add(face, light);
    this.clock = { ctx: cv.getContext('2d')!, tex, mat, light };
  }

  private table(b: Builder, x: number, z: number, w: number, d: number) {
    const top = this.stainless, leg = this.stainless;
    b.box(top, x, 0.86, z, w, 0.04, d, { tile: 1.6 });
    b.box(top, x, 0.22, z, w - 0.1, 0.025, d - 0.1, { tile: 1.6 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(leg, x + sx * (w / 2 - 0.05), 0, z + sz * (d / 2 - 0.05), 0.045, 0.86, 0.045);
    b.physics.box(x, 0.45, z, w, 0.9, d);
  }

  private production(b: Builder) {
    const S = STATIONS;
    // The packing table, a side table with yesterday's extremely normal gummy bears, and the ingredient bench.
    this.table(b, 7.3, -3.9, 3.0, 1.0);
    this.table(b, 10.9, -3.4, 1.0, 3.2);
    this.table(b, 7.6, -8.35, 3.4, 0.9);
    const tray = new THREE.MeshStandardMaterial({ color: 0xbfc5c9, roughness: 0.3, metalness: 0.9 });
    const spots: THREE.Matrix4[] = [], o = new THREE.Object3D();
    const trays = [[10.9, -4.3, Math.PI / 2], [10.9, -3.4, Math.PI / 2 + 0.06]];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) % 10000) / 10000;
    for (const [tx, tz, yaw] of trays) {
      b.box(tray, tx, 0.9, tz, 0.82, 0.008, 0.56, { yaw });
      for (const [dx, dz, w, d] of [[0, 0.28, 0.84, 0.012], [0, -0.28, 0.84, 0.012], [0.415, 0, 0.012, 0.56], [-0.415, 0, 0.012, 0.56]]) {
        b.box(tray, tx + dx * Math.cos(yaw) + dz * Math.sin(yaw), 0.9, tz - dx * Math.sin(yaw) + dz * Math.cos(yaw), w, 0.035, d, { yaw });
      }
      for (let i = 0; i < 12; i++) for (let j = 0; j < 7; j++) {
        if (rnd() < 0.06) continue;
        const dx = (i - 5.5) * 0.064, dz = (j - 3) * 0.072;
        o.position.set(tx + dx * Math.cos(yaw) + dz * Math.sin(yaw), 0.909, tz - dx * Math.sin(yaw) + dz * Math.cos(yaw));
        o.rotation.set(0, yaw + (rnd() - 0.5) * 0.5, 0);
        if (rnd() < 0.08) { o.position.y += 0.012; o.rotation.x = -Math.PI / 2; }
        o.scale.setScalar(1.02 + rnd() * 0.1);
        o.updateMatrix(); spots.push(o.matrix.clone());
      }
    }
    // One giant display bear, for morale.
    o.position.set(10.95, 0.9, -2.35); o.rotation.set(0, -1.9, 0); o.scale.setScalar(6.5); o.updateMatrix(); spots.push(o.matrix.clone());
    const src = b.assets.props.get('gummy')!.scene, jelly = gummyMaterial(), big = spots.pop()!;
    src.updateMatrixWorld(true);
    for (const [name, at] of [['GummyBearLow', spots], ['GummyBear', [big]]] as const) {
      const m = src.getObjectByName(name) as THREE.Mesh, bears = new THREE.InstancedMesh(m.geometry, jelly, at.length);
      at.forEach((t, i) => bears.setMatrixAt(i, t.multiply(m.matrixWorld)));
      bears.castShadow = bears.receiveShadow = true;
      bears.computeBoundingSphere();
      b.group.add(bears);
    }

    // Mixing vat.
    const steel = new THREE.MeshStandardMaterial({ color: 0xcdd3d6, roughness: 0.24, metalness: 0.95 });
    const vx = this.vatSpot.x, vz = this.vatSpot.z;
    const prof = [[0.02, 0.34], [0.5, 0.36], [0.76, 0.52], [0.8, 0.66], [0.8, 1.16], [0.84, 1.18], [0.84, 1.21], [0.77, 1.21], [0.76, 0.7], [0.02, 0.42]].map(([r, y]) => new THREE.Vector2(r, y));
    b.mesh(new THREE.LatheGeometry(prof, 48), steel, vx, 0, vz);
    for (let i = 0; i < 4; i++) { const a = (i + 0.5) * (Math.PI / 2); b.box(steel, vx + Math.cos(a) * 0.62, 0, vz + Math.sin(a) * 0.62, 0.07, 0.6, 0.07, { yaw: -a }); }
    b.physics.cylinder(vx, 0.65, vz, 0.84, 1.3);
    b.box(steel, vx, 1.21, vz, 1.7, 0.05, 0.1);
    this.liquid = this.syrup();
    const disc = new THREE.RingGeometry(0.001, 0.77, 72, 30).rotateX(-Math.PI / 2), at = disc.attributes.position, uv = disc.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / 1.54 + 0.5, at.getZ(i) / 1.54 + 0.5);
    const top = new THREE.Mesh(disc, this.liquid); top.receiveShadow = true;
    top.position.set(vx, 1.02, vz);
    this.surface = top;
    this.scene.add(top);
    this.sign(b, label(['VAT 1', 'IT IS JUST SUGAR'], '#e9e9e4', '#a3262a'), vx, 0.92, vz + 0.815, 0, 0.42, 0.21);

    this.piping(b, steel);

    // Ingredients. Regret Extract is distilled on site.
    b.prop('chemistry_set', { x: S.regret.x + 0.52, y: 0.9, z: -8.5 }, { shadow: true, parts: ['clamp', 'clamp_stand', 'bunsen_burner', 'test_tube_stand_a'].map((n) => `chemistry_set_${n}`) });
    b.prop('industrial_pastic_container', { x: S.wobble.x, y: 0.9, z: -8.35, yaw: Math.PI / 2 + 0.08, scale: 0.85 }, { parts: ['industrial_pastic_container'], shadow: false });
    const powder = new THREE.MeshStandardMaterial({ color: 0xe9e4f2, roughness: 1 });
    b.mesh(new THREE.BoxGeometry(0.46, 0.02, 0.3), powder, S.wobble.x, 1.17, -8.35, 0.08, false);
    b.prop('clipboard', { x: 9.0, y: 0.905, z: -3.62, yaw: 0.5 });
    b.prop('rubber_duck_toy', { x: 9.2, y: 0.9, z: -8.1, yaw: -0.5, scale: 0.7 });
    for (let i = 0; i < 9; i++) b.prop('cement_bag', { x: 10.78 + (i % 3 === 2 ? 0.05 : -0.04), y: 0.18 * Math.floor(i / 2), z: -6.68 + (i % 2) * 0.52 + (i === 8 ? 0.26 : 0), yaw: Math.PI / 2 + ((i * 7) % 5 - 2) * 0.03 }, { shadow: i > 5 });
    b.physics.box(S.sugar.x, 0.4, S.sugar.z, 0.72, 0.8, 1.05);
    b.prop('industrial_pastic_container', { x: S.bin.x, y: 0.02, z: S.bin.z, yaw: 0.2, scale: 1.25, solid: true }, { parts: ['industrial_pastic_container'] });
    b.prop('propane_tank', { x: 2.55, z: -8.4, solid: true }); b.prop('propane_tank', { x: 2.95, z: -8.55, yaw: 1, solid: true });

    // Barrels of Blue No. 7.
    const tag = label(['BLUE No. 7', 'FOOD GRADE*'], '#1746a0', '#f2f4f8');
    for (const [x, z, yaw] of [[2.7, -7.2, 1.3], [2.65, -6.45, 1.7], [2.7, -5.7, 1.5]]) {
      b.prop('barrel_03', { x, z, yaw, solid: true });
      this.decal(b, tag, x, 0.5, z, 0.325, 0.42, 0.3, Math.PI / 2);
    }
    const name = (lines: string[], bg: string, fg: string, x: number, y: number, z: number, w = 0.62, h = 0.24, yaw = 0) => this.sign(b, label(lines, bg, fg, 512, Math.round((512 * h) / w)), x, y, z, yaw, w, h);
    name(['SUGAR', 'mostly'], '#e9e2cf', '#22201a', 11.97, 1.4, S.sugar.z, 0.8, 0.36, -Math.PI / 2);
    name(['WOBBLE POWDER'], '#5b3f8c', '#f2f4f8', S.wobble.x, 1.62, -8.97); name(['REGRET EXTRACT'], '#a3262a', '#f2f4f8', S.regret.x, 1.62, -8.97);
    name(['MOULDS'], '#e9e9e4', '#17181a', S.mould.x, 1.62, -8.97, 0.5); name(['COOLING', 'KEEP THE FANS ON'], '#1d5c3b', '#f2f4f8', 10.05, 2.15, -8.97, 0.8, 0.32);
    name(['MISTAKES'], '#17181a', '#f2c230', 11.97, 1.15, S.bin.z, 0.6, 0.24, -Math.PI / 2);
    name(['250 g', 'A BAG'], '#e9e9e4', '#a3262a', 7.3, 0.72, -3.395, 0.36, 0.2);
    this.rack(b, tray); this.changing(b);
    this.sign(b, label(['RESPIRATORS ON', 'IT IS FOR THE FLAVOR'], '#d9a514', '#17181a', 640, 256), 11.97, 2.0, -3.4, -Math.PI / 2, 1.3, 0.52);
    this.sign(b, poster(['WASH', 'YOUR', 'HANDS'], 'and forget what you saw', '#2c5f73'), 11.97, 1.75, -7.75, -Math.PI / 2, 0.75, 1.05);
  }

  /** Gas line and valve, the tap with its spout, and the rail the tray slides on. */
  private piping(b: Builder, steel: THREE.Material) {
    const S = STATIONS, gas = new THREE.MeshStandardMaterial({ color: 0xb98a12, roughness: 0.45, metalness: 0.5 }), dark = new THREE.MeshStandardMaterial({ color: 0x5a656b, roughness: 0.55, metalness: 0.5 });
    const pipe = (mat: THREE.Material, r: number, from: number[], to: number[]) => {
      const a = new THREE.Vector3(...from), c = new THREE.Vector3(...to), m = b.mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(c), 12), mat, 0, 0, 0);
      m.position.copy(a).add(c).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.sub(a).normalize());
    };
    const v = POSTS.valve.at, x = 2.16;
    pipe(gas, 0.022, [2.55, 0.62, -8.4], [x, 0.62, -8.4]); pipe(gas, 0.022, [x, 0.62, -8.42], [x, 0.62, v.z]); pipe(gas, 0.022, [x, 0.62, v.z], [x, 1.75, v.z]);
    pipe(gas, 0.022, [x, 0.12, v.z + 0.12], [x, 1.0, v.z + 0.12]); pipe(gas, 0.022, [x, 0.12, v.z + 0.12], [3.7, 0.12, v.z - 1.5]); pipe(gas, 0.022, [3.7, 0.12, v.z - 1.5], [S.vat.x, 0.12, S.vat.z]);
    b.box(dark, x - 0.06, 0.95, v.z, 0.03, 1.0, 0.62); b.mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 14).rotateZ(Math.PI / 2), gas, x + 0.08, v.y, v.z);
    b.mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 32).rotateZ(Math.PI / 2), dark, x + 0.02, 1.68, v.z);
    b.mesh(new THREE.TorusGeometry(0.3, 0.025, 8, 28).rotateX(Math.PI / 2), dark, S.vat.x, 0.2, S.vat.z);                    // burner ring
    b.physics.box(x + 0.02, 1, v.z, 0.16, 2, 0.6);
    // Tap and spout.
    const sp = S.spout, tap = POSTS.tap.at;
    pipe(steel, 0.045, [S.vat.x + 0.7, 0.98, sp.z], [sp.x, 0.98, sp.z]); pipe(steel, 0.045, [sp.x, 1.02, sp.z], [sp.x, 0.86, sp.z]);
    b.mesh(new THREE.SphereGeometry(0.075, 16, 12), steel, S.vat.x + 0.92, 0.98, sp.z);
    b.box(steel, tap.x - 0.12, 1.06, tap.z - 0.14, 0.06, 0.1, 0.06, { yaw: 0.8 });
    // Rail for the tray.
    for (const dx of [-0.2, 0.2]) b.box(steel, sp.x + dx, 0.56, sp.z, 0.03, 0.035, 1.5);
    for (const dz of [-0.7, 0.7]) { b.box(steel, sp.x, 0.53, sp.z + dz, 0.46, 0.03, 0.04); for (const dx of [-0.2, 0.2]) b.box(steel, sp.x + dx, 0, sp.z + dz, 0.035, 0.56, 0.035); }
    b.physics.box(sp.x, 0.3, sp.z, 0.46, 0.6, 1.5);
  }
  private rack(b: Builder, metal: THREE.Material) {
    const S = STATIONS.rack, x = S[0].x, z = -8.5;
    for (const dx of [-0.47, 0.47]) for (const dz of [-0.28, 0.28]) b.box(metal, x + dx, 0, z + dz, 0.035, 1.95, 0.035);
    for (const s of S) { for (const dx of [-0.42, 0.42]) b.box(metal, x + dx, s.y - 0.1, z, 0.07, 0.02, 0.56); b.box(metal, x, s.y - 0.1, z - 0.27, 0.9, 0.02, 0.03); }
    b.box(metal, x, 1.93, z, 0.98, 0.02, 0.6);
    b.physics.box(x, 1, z, 0.98, 2, 0.6);
  }
  /** Where you suit up, on the outside of the clean-room wall. */
  private changing(b: Builder) {
    const s = STATIONS.suit, wall = ROOM.x0 - 0.06, board = new THREE.MeshStandardMaterial({ color: 0xdfe3e4, roughness: 0.6 }), blue = new THREE.MeshStandardMaterial({ color: 0x2f7fd0, roughness: 0.7 });
    b.box(board, wall, 0.95, s.z, 0.04, 0.95, 1.15);
    for (const [dz, y] of [[-0.3, 1.3], [0.02, 1.3], [-0.3, 1.02], [0.02, 1.02]]) {
      b.box(blue, wall - 0.075, y, s.z + dz, 0.11, 0.2, 0.28);
      this.sign(b, this.gloveTex ??= label(['GLOVES', 'one size'], '#2f7fd0', '#ffffff', 256, 180), wall - 0.132, y + 0.1, s.z + dz, -Math.PI / 2, 0.24, 0.16);
    }
    const hook = new THREE.MeshStandardMaterial({ color: 0x111417, roughness: 0.6 }), rubber = new THREE.MeshStandardMaterial({ color: 0xf2b10a, roughness: 0.5 });
    // A spare suit on a hanger.
    const cut = new THREE.Shape([[-0.055, 0.86], [-0.13, 0.82], [-0.25, 0.42], [-0.19, 0.39], [-0.125, 0.62], [-0.13, 0.05], [-0.15, -0.02], [-0.02, -0.02], [0, 0.3], [0.02, -0.02], [0.15, -0.02], [0.13, 0.05], [0.125, 0.62], [0.19, 0.39], [0.25, 0.42], [0.13, 0.82], [0.055, 0.86], [0, 0.8]].map(([x, y]) => new THREE.Vector2(x, y)));
    const suit = new THREE.ExtrudeGeometry(cut, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.018, bevelSegments: 3 });
    b.mesh(suit, rubber, wall - 0.05, 0.98, s.z + 0.36, -Math.PI / 2); b.box(hook, wall - 0.075, 1.86, s.z + 0.36, 0.012, 0.012, 0.24); b.box(hook, wall - 0.06, 1.86, s.z + 0.36, 0.07, 0.06, 0.012);
    this.sign(b, label(['SUIT UP', 'CLEAN GLOVES BEFORE CANDY'], '#d9a514', '#17181a', 640, 200), wall, 2.25, s.z, -Math.PI / 2, 0.9, 0.28);
  }

  private storage(b: Builder) {
    // Racking on the north wall. The shelf model is authored at ten times life size.
    for (const x of [-10.9, -9.75, -8.6, -7.45, -6.3]) b.prop('steel_frame_shelves_01', { x, z: -8.6, scale: 0.1, solid: true });
    const levels = this.shelfLevels(b);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) % 10000) / 10000;
    for (const x of [-10.9, -9.75, -8.6, -7.45, -6.3]) for (const y of levels) {
      const r = rnd();
      if (r < 0.42) { b.prop('cardboard_box_01', { x: x - 0.24, y, z: -8.6, yaw: Math.PI / 2 + (rnd() - 0.5) * 0.2, scale: 0.85 }); if (rnd() < 0.7) b.prop('cardboard_box_01', { x: x + 0.24, y, z: -8.58, yaw: Math.PI / 2 + (rnd() - 0.5) * 0.3, scale: 0.85 }); }
      else if (r < 0.75) b.prop('plastic_crate_02', { x, y, z: -8.6, yaw: (rnd() - 0.5) * 0.2 });
      else if (r < 0.88) b.prop('cement_bag', { x, y, z: -8.6, yaw: Math.PI / 2, scale: 0.85 });
    }
    b.prop('steel_frame_shelves_03', { x: -3.7, z: -8.5, solid: true });
    this.sign(b, label(['SUGAR', 'mostly'], '#e9e2cf', '#22201a'), -8.6, 2.75, -8.98, 0, 1.1, 0.5);

    b.prop('hand_truck', { x: -1.4, z: -8.2, yaw: 0.3, solid: true });
    b.prop('cardboard_box_01', { x: -0.4, z: -8.3, yaw: 0.2, solid: true }); b.prop('cardboard_box_01', { x: 0.2, z: -8.35, yaw: -0.1, solid: true });
    b.prop('cardboard_box_01', { x: -0.12, y: 0.335, z: -8.32, yaw: 0.5, solid: true });
    b.prop('barrel_03', { x: 1.45, z: -8.4, solid: true }); b.prop('barrel_03', { x: 1.4, z: -7.65, yaw: 2, solid: true });
    b.prop('wooden_crate_02', { x: -5.2, z: -5.4, yaw: 0.25, solid: true }); b.prop('wooden_crate_02', { x: -5.15, y: 0.45, z: -5.35, yaw: 0.05, solid: true });
    b.prop('wooden_crate_02', { x: -5.95, z: -5.1, yaw: 0.12, solid: true });
    // Rack by the clean room, for suits and spares.
    b.prop('metal_tool_chest', { x: 4.2, z: 8.55, yaw: Math.PI, solid: true });
    b.prop('utility_box_01', { x: 5.4, z: 8.7, yaw: Math.PI, solid: true });
    b.prop('portable_generator', { x: 7.2, z: 8.3, yaw: 2.9, solid: true });
    b.prop('old_tyre', { x: 9.3, y: 0.085, z: 8.2, pitch: Math.PI / 2, solid: false }); b.prop('old_tyre', { x: 9.35, y: 0.25, z: 8.18, pitch: Math.PI / 2, yaw: 0.7 }); b.prop('old_tyre', { x: 9.28, y: 0.415, z: 8.22, pitch: Math.PI / 2, yaw: 1.7 });
    b.physics.cylinder(9.3, 0.25, 8.2, 0.32, 0.5);
    b.prop('trashbag', { x: 11.4, z: 8.4, solid: true }); b.prop('trashbag', { x: 10.85, z: 8.55, yaw: 2, scale: 0.9, solid: true });
    b.prop('korean_fire_extinguisher_01', { x: 1.6, z: 0.75, yaw: -Math.PI / 2, solid: true });
    b.prop('WetFloorSign_01', { x: 5.2, z: 3.3, yaw: 0.7, solid: true });
    this.sign(b, incidentBoard(), 0.6, 2.05, Z - 0.02, Math.PI, 1.8, 0.84);
    this.sign(b, poster(['IT IS', 'JUST', 'CANDY'], 'say it like you mean it', '#8c2f2b'), 11.97, 1.75, 4.2, -Math.PI / 2, 0.85, 1.2);
    this.sign(b, poster(['TEAM', 'WORK'], 'if one of us goes down we both hired a clown', '#2f4e3f'), 11.97, 1.75, 6.0, -Math.PI / 2, 0.85, 1.2);
  }

  /** Measures where the shelf boards are, so boxes sit on them. */
  private shelfLevels(b: Builder): number[] {
    const src = b.assets.props.get('steel_frame_shelves_01')!.scene, ray = new THREE.Raycaster(), out: number[] = [];
    src.updateMatrixWorld(true);
    const box = b.bounds('steel_frame_shelves_01'), c = box.getCenter(new THREE.Vector3());
    ray.set(new THREE.Vector3(c.x + 0.7, box.max.y + 1, c.z + 0.3), new THREE.Vector3(0, -1, 0));
    for (const h of ray.intersectObject(src, true)) {
      const y = h.point.y * 0.1;
      if (h.face && h.face.normal.y > 0.2 && out.every((o) => Math.abs(o - y) > 0.2)) out.push(y + 0.003);
    }
    return out.sort((p, q) => p - q);
  }

  private office(b: Builder) {
    b.prop('metal_office_desk', { x: -10.2, z: 8.35, yaw: Math.PI, solid: true });
    b.prop('classic_laptop', { x: -10.3, y: 0.79, z: 8.35, yaw: Math.PI + 0.15, scale: 0.85 });
    b.prop('clipboard', { x: -9.65, y: 0.795, z: 8.2, yaw: 2.7 });
    b.prop('rubber_duck_toy', { x: -9.4, y: 0.79, z: 8.5, yaw: 2.6, scale: 0.55 });
    b.prop('utility_box_01', { x: -7.2, z: 8.7, yaw: Math.PI, solid: true });
    this.sign(b, permit(), -10.9, 1.75, Z - 0.02, Math.PI, 0.58, 0.75);
    this.sign(b, permit(), -10.15, 1.7, Z - 0.02, Math.PI, 0.42, 0.54);
    this.sign(b, poster(['2:13'], 'the early bear gets the bag', '#23344f'), -9.2, 1.8, Z - 0.02, Math.PI, 0.72, 1.0);
    this.sign(b, label(['BLUE BEAR CANDY CO.', 'an absolutely legitimate business'], '#1746a0', '#f2f4f8', 1024, 300), -6.0, 3.05, Z - 0.02, Math.PI, 3.4, 1.0);
    const rug = b.pbr('blue_metal_plate', { color: 0x5c6b66, rough: 0.9, metal: 0.2 });
    b.box(rug, -10, 0, 7.4, 3.4, 0.012, 2.6, { tile: 1.2, shadow: false });
  }

  private bay(b: Builder) {
    // Roller door, wide enough for a van.
    const rail = b.pbr('rusty_painted_metal', { color: 0x59636b });
    for (const z of [-2.02, 2.02]) b.box(rail, -X + 0.09, 0, z, 0.2, 3.5, 0.16);
    b.box(rail, -X + 0.2, 3.3, 0, 0.42, 0.44, 4.3);
    this.stripes(b, -8.2, -2.5, 6.4, 0.16); this.stripes(b, -8.2, 2.5, 6.4, 0.16); this.stripes(b, -5.02, 0, 0.16, 5.0);
    const paint = new THREE.MeshStandardMaterial({
      map: canvasTexture(1024, 256, (g, w, h) => {
        g.clearRect(0, 0, w, h); g.fillStyle = '#d6d2c4'; g.font = '700 190px "Barlow Condensed", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.fillText('VAN', w / 2, 200);
        g.globalCompositeOperation = 'destination-out';
        for (let i = 0; i < 700; i++) { g.globalAlpha = Math.random() * 0.7; g.fillRect(Math.random() * w, Math.random() * h, Math.random() * 22, 2); }
      }), transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const m = b.mesh(new THREE.PlaneGeometry(4, 1).rotateX(-Math.PI / 2), paint, -8.2, 0.004, 0, Math.PI / 2, false); m.renderOrder = 1;
    this.sign(b, label(['LOADING BAY', 'HONK TWICE IF IT IS NOT CANDY'], '#e9e9e4', '#17181a', 800, 220), -X + 0.02, 4.1, 0, Math.PI / 2, 2.2, 0.6);
    // Where finished boxes wait.
    const h = BOXES.home;
    this.stripes(b, h[0].x, (h[0].z + h[h.length - 1].z) / 2 - 1.5, 1.0, 0.1); this.stripes(b, h[0].x, (h[0].z + h[h.length - 1].z) / 2 + 1.5, 1.0, 0.1);
    b.prop('security_camera_01', { x: -X + 0.32, y: 3.7, z: 3.2, yaw: 2.2 });
  }

  private ducts(b: Builder) {
    const zinc = new THREE.MeshStandardMaterial({ color: 0xa9b1b5, roughness: 0.38, metalness: 0.9 });
    // Spiral duct: a tube with raised seams.
    const duct = (r: number, len: number) => {
      const p: THREE.Vector2[] = [], n = Math.round(len / 0.16);
      for (let i = 0; i <= n; i++) { const y = (i / n) * len - len / 2; p.push(new THREE.Vector2(r, y - 0.012), new THREE.Vector2(r + 0.011, y), new THREE.Vector2(r, y + 0.012)); }
      return new THREE.LatheGeometry(p, 28);
    };
    const y = 4.15, r = 0.27;
    const along = (x0: number, z0: number, x1: number, z1: number, rad = r, yy = y) => {
      const len = Math.hypot(x1 - x0, z1 - z0), m = b.mesh(duct(rad, len), zinc, (x0 + x1) / 2, yy, (z0 + z1) / 2);
      m.rotation.set(0, Math.atan2(x1 - x0, z1 - z0), 0); m.rotateX(Math.PI / 2);
    };
    const elbow = (x: number, z: number, rad = r, yy = y) => b.mesh(new THREE.SphereGeometry(rad * 1.04, 24, 16), zinc, x, yy, z);
    along(-10.5, 5.6, 7.1, 5.6); elbow(7.1, 5.6); along(7.1, 5.6, 7.1, -8.4); elbow(-10.5, 5.6);
    along(4.2, -6.9, 7.1, -6.9, 0.2); elbow(4.2, -6.9, 0.2);
    const drop = b.mesh(duct(0.2, 1.75), zinc, 4.2, 3.27, -6.9); drop.castShadow = true;
    const hood = b.mesh(new THREE.CylinderGeometry(0.2, 0.92, 0.5, 4, 1, true).rotateY(Math.PI / 4), new THREE.MeshStandardMaterial({ color: 0xc4cbce, roughness: 0.3, metalness: 0.92, side: THREE.DoubleSide }), 4.2, 2.35, -6.9);
    hood.castShadow = true;
    const strap = new THREE.MeshStandardMaterial({ color: 0x3c4246, roughness: 0.6, metalness: 0.6 });
    for (let x = -9.5; x < 7; x += 2.4) { b.box(strap, x, y, 5.6, 0.03, H - y, 0.012); b.mesh(new THREE.TorusGeometry(r + 0.014, 0.012, 6, 28).rotateY(Math.PI / 2), strap, x, y, 5.6); }
    const grille = new THREE.MeshStandardMaterial({ color: 0x24282b, roughness: 0.6, metalness: 0.5 });
    for (let x = -8.3; x < 6; x += 3.6) { b.box(zinc, x, y - 0.5, 5.6, 0.5, 0.26, 0.34); for (let i = 0; i < 5; i++) b.box(grille, x, y - 0.505, 5.48 + i * 0.06, 0.44, 0.012, 0.03, { shadow: false }); }

    // Exhaust fans in the north wall.
    const frame = b.pbr('rusty_painted_metal', { color: 0x6f7a80 }), blade = new THREE.MeshStandardMaterial({ color: 0x50575c, roughness: 0.5, metalness: 0.7, side: THREE.DoubleSide });
    const sky = new THREE.MeshBasicMaterial({ color: 0x3a5a86 });
    for (const f of this.fanSpots) {
      const R = 0.86;
      b.mesh(new THREE.PlaneGeometry(R * 2.2, R * 2.2), sky, f.x, f.y, -Z - 0.5, 0, false);
      for (const s of [-1, 1]) { b.box(frame, f.x + s * (R + 0.03), f.y - R - 0.08, -Z + 0.02, 0.12, R * 2 + 0.16, 0.42); b.box(frame, f.x, f.y + s * (R + 0.03) - 0.06, -Z + 0.02, R * 2, 0.12, 0.42); }
      b.mesh(new THREE.TorusGeometry(R - 0.05, 0.05, 8, 40), frame, f.x, f.y, -Z + 0.05);
      const corner = new THREE.Shape(); corner.moveTo(-R, -R); corner.lineTo(R, -R); corner.lineTo(R, R); corner.lineTo(-R, R); corner.closePath();
      const hole = new THREE.Path(); hole.absarc(0, 0, R - 0.06, 0, Math.PI * 2); corner.holes.push(hole);
      b.mesh(new THREE.ShapeGeometry(corner, 40), frame, f.x, f.y, -Z + 0.06);
      const rotor = new THREE.Group(); rotor.position.set(f.x, f.y, -Z - 0.05);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.16, 20).rotateX(Math.PI / 2), blade); rotor.add(hub);
      for (let i = 0; i < 5; i++) {
        const g = new THREE.BoxGeometry(0.3, 0.6, 0.012); g.translate(0, 0.42, 0);
        const m = new THREE.Mesh(g, blade), arm = new THREE.Group(); m.rotation.y = 0.55; m.castShadow = true; arm.add(m); arm.rotation.z = (i / 5) * Math.PI * 2; rotor.add(arm);
      }
      this.fans.push(rotor); this.scene.add(rotor);
      for (let i = 1; i < 5; i++) b.mesh(new THREE.TorusGeometry((R - 0.06) * (i / 5), 0.006, 4, 40), strap, f.x, f.y, -Z + 0.14, 0, false);
      for (let i = 0; i < 4; i++) { const m = b.mesh(new THREE.CylinderGeometry(0.007, 0.007, R * 1.9, 5), strap, f.x, f.y, -Z + 0.14, 0, false); m.rotation.z = (i * Math.PI) / 4; }
    }
    // Wall pipes.
    const pipe = b.pbr('rusty_painted_metal', { color: 0x7c8a7e });
    for (const [z, rr] of [[-7.6, 0.06], [-7.35, 0.045], [-7.1, 0.07]]) b.mesh(new THREE.CylinderGeometry(rr, rr, H, 14), pipe, -X + 0.14, H / 2, z);
    for (const yy of [3.1, 3.3]) { const m = b.mesh(new THREE.CylinderGeometry(0.045, 0.045, 13, 12), pipe, -X + 0.14, yy, -0.8 - 1.6); m.rotation.x = Math.PI / 2; }
  }

  // ---- light ----
  private lights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9fb4cc, 0x3d3a35, 0.42));
    const housing = new THREE.MeshStandardMaterial({ color: 0xb9bfc2, roughness: 0.5, metalness: 0.5 });
    const tubeMat = glow(COLD, 2.6), flickMat = glow(COLD, 2.6), coneMat = this.coneMaterial(COLD, 0.05);
    const fixture = (x: number, z: number, y: number, along: 'x' | 'z', mat: THREE.Material) => {
      const g = new THREE.Group(); g.position.set(x, y, z); if (along === 'x') g.rotation.y = Math.PI / 2;
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 1.9), housing); g.add(top);
      for (const dx of [-0.08, 0.08]) { const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 1.7, 3, 8).rotateX(Math.PI / 2), mat); t.position.set(dx, -0.055, 0); g.add(t); }
      for (const dz of [-0.7, 0.7]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, H - y, 4), housing); w.position.set(0, (H - y) / 2, dz); g.add(w); }
      s.add(g);
    };
    const spot = (x: number, y: number, z: number, color: number, power: number, angle: number, shadow: boolean, range = 14) => {
      const l = new THREE.SpotLight(color, power, range, angle, 0.85, 1.7);
      l.position.set(x, y, z); l.target.position.set(x, 0, z);
      if (shadow) { l.shadow.bias = -0.0004; l.shadow.normalBias = 0.025; l.shadow.camera.near = 0.3; l.shadow.radius = 3; this.shadowLights.push(l); }
      s.add(l, l.target);
      return l;
    };
    const Y = 4.55;
    for (const [x, z] of [[-8, -4.5], [-8, 1], [-2, -4.5], [-2, 2.5], [6, 4.6]]) { fixture(x, z, Y, 'z', tubeMat); this.cone(x, Y, z, coneMat, 2.6); }
    for (const [x, z] of [[4.4, -4], [9, -6.2]]) fixture(x, z, Y - 0.2, 'z', tubeMat);
    fixture(9, -1.6, Y - 0.2, 'z', flickMat);
    spot(-2, Y - 0.1, 1.2, COLD, 95, 1.15, true);
    spot(-8, Y - 0.1, -1.6, COLD, 80, 1.15, false);
    spot(7.2, Y - 0.3, -4.6, COLD, 100, 1.12, true);
    this.flicker = { light: spot(9, Y - 0.3, -1.4, COLD, 26, 1.0, false), tube: flickMat, base: 26 };
    spot(6.5, Y - 0.1, 4.8, COLD, 45, 1.1, false);
    this.extraLights.push(this.flicker.light, this.clock.light);
    // Warm lamps: over the packing table and the desk.
    for (const [x, z, y, p, sh] of [[7.3, -3.9, 3.05, 5, true], [-10, 7.9, 3.0, 24, false]] as const) {
      const l = spot(x, y - 0.55, z, WARM, p, 0.92, sh, 7);
      l.shadow.radius = 2;
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.24, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0x23423a, roughness: 0.35, metalness: 0.4, side: THREE.DoubleSide }));
      shade.position.set(x, y - 0.38, z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), glow(WARM, 4)); bulb.position.set(x, y - 0.44, z);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, H - y + 0.3, 5), housing); cord.position.set(x, (H + y - 0.3) / 2, z);
      s.add(shade, bulb, cord);
      this.cone(x, y - 0.45, z, this.coneMaterial(WARM, 0.07), 1.5);
    }
    // Moonlight leaking through the fans, chopped by the blades.
    const moon = new THREE.SpotLight(0x86b0ff, 40, 12, 0.24, 0.6, 1.4);
    moon.position.set(9.2, 5.8, -Z - 2.4); moon.target.position.set(9.2, 0, -5.4);
    s.add(moon, moon.target);
    this.extraLights.push(moon);
    // The syrup lights its corner blue. Perfectly normal.
    const blue = this.glowBlue = new THREE.PointLight(0x1e6bff, 2.2, 4.5, 2); blue.position.set(this.vatSpot.x + 0.5, 1.75, this.vatSpot.z + 0.45); s.add(blue);
  }

  private coneMaterial(color: number, strength: number) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { ...this.hazeUniforms, uColor: { value: new THREE.Color(color) }, uK: { value: strength } },
      vertexShader: 'varying vec3 vN, vV; varying float vY; varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position,1.); vP = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); vY = uv.y; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform vec3 uColor; uniform float uK, uTime, uHaze; varying vec3 vN, vV, vP; varying float vY; void main(){ float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); float n = .75 + .25 * sin(vP.x*2.1 + uTime*.3) * sin(vP.y*2.7 - uTime*.4) * sin(vP.z*1.9 + uTime*.23); gl_FragColor = vec4(uColor * edge * vY * vY * n * uK * uHaze * 3., 1.); }',
    });
  }
  private cone(x: number, y: number, z: number, mat: THREE.ShaderMaterial, r: number) {
    const h = y, m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.12, r, h, 32, 1, true).translate(0, -h / 2, 0), mat);
    m.position.set(x, y, z); m.renderOrder = 3; this.cones.push(m); this.scene.add(m);
  }

  // ---- moving air ----
  private atmosphere() {
    const n = 500, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) p.set([(Math.random() * 2 - 1) * X, Math.random() * 4.5, (Math.random() * 2 - 1) * Z], i * 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.hazeUniforms,
      vertexShader: 'uniform float uTime; varying float vA; void main(){ vec3 q = position; q.x += sin(uTime*.11 + position.z*3.)*.5; q.y += sin(uTime*.17 + position.x*2.)*.3; q.z += cos(uTime*.09 + position.y*4.)*.5; vec4 m = modelViewMatrix * vec4(q,1.); vA = smoothstep(9.,1.5,-m.z) * smoothstep(.3,.9,-m.z); gl_PointSize = clamp(9./-m.z, 1., 4.); gl_Position = projectionMatrix * m; }',
      fragmentShader: 'uniform float uHaze; varying float vA; void main(){ float d = length(gl_PointCoord - .5); gl_FragColor = vec4(vec3(.8,.85,.9) * smoothstep(.5,.1,d) * vA * (.1 + uHaze*.2), 1.); }',
    }));
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
    // Steam rolling off the vat.
    const puff = canvasTexture(128, 128, (c) => { const r = c.createRadialGradient(64, 64, 4, 64, 64, 62); r.addColorStop(0, 'rgba(255,255,255,.55)'); r.addColorStop(0.5, 'rgba(255,255,255,.18)'); r.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = r; c.fillRect(0, 0, 128, 128); });
    this.steam = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: puff, transparent: true, opacity: 0.16, depthWrite: false, color: 0xa9c6ee }), 18);
    this.steam.frustumCulled = false; this.steam.renderOrder = 4;
    this.scene.add(this.steam);
  }

  /** Syrup: height, colour and swirls all come from the fluid simulation. */
  private syrup() {
    const m = new THREE.MeshPhysicalMaterial({ roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.08, envMapIntensity: 1.1, specularIntensity: 0.6 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.syrupMaps);
      const height = `uniform sampler2D uWave, uPrs; uniform float uCell;
        float heightAt(vec2 uv){ float edge = smoothstep(1., .93, length(uv * 2. - 1.)); return (texture2D(uWave, uv).x * .034 + clamp(texture2D(uPrs, uv).x * .02, -.07, .03)) * (.35 + .65 * edge); }`;
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec2 vPool; ${height}`).replace('#include <begin_vertex>', '#include <begin_vertex>\nvPool = uv; transformed.y += heightAt(uv);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vPool; uniform sampler2D uDye; uniform float uBurnt; ${height}`)
        .replace('#include <color_fragment>', `vec4 dye = texture2D(uDye, vPool); float blue = clamp(dye.r, 0., 1.), powder = clamp(dye.g, 0., 1.), regret = clamp(dye.b, 0., 1.), streak = dye.a;
          vec3 syrup = mix(vec3(.40, .38, .34), vec3(.008, .02, .52), pow(blue, .7));
          syrup = mix(syrup, vec3(.28, .004, .03), regret * .92); syrup = mix(syrup, vec3(.74, .72, .78), powder * .85); syrup = mix(syrup, vec3(.05, .025, .012), uBurnt * .8);
          diffuseColor.rgb = syrup * (.3 + 1.15 * streak * streak + .25 * streak);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness + powder * .5 + uBurnt * .4 + (1. - streak) * .06;')
        .replace('#include <normal_fragment_maps>', `{ vec2 e = vec2(uCell, 0.); float w = 2. * uCell * 1.54; vec2 d = vec2(heightAt(vPool + e.xy) - heightAt(vPool - e.xy), heightAt(vPool + e.yx) - heightAt(vPool - e.yx)) / w;
          normal = normalize((viewMatrix * vec4(-d.x, 1., -d.y, 0.)).xyz); }`)
        .replace('#include <clearcoat_normal_fragment_begin>', 'vec3 clearcoatNormal = normal;')
        .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance = vec3(.001, .010, .34) * blue * (1. - powder * .8) * (1. - regret * .9) * (1. - uBurnt * .9) * (.25 + 1.7 * streak * streak * streak) + vec3(.10, .0, .008) * regret * (1. - powder);`);
    };
    return m;
  }

  private sign(b: Builder, map: THREE.Texture, x: number, y: number, z: number, yaw: number, w: number, h: number) {
    b.mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, roughness: 0.75 }), x, y, z, yaw, false);
  }
  private decal(b: Builder, map: THREE.Texture, x: number, y: number, z: number, r: number, w: number, h: number, facing: number) {
    const a = w / r;
    b.mesh(new THREE.CylinderGeometry(r, r, h, 12, 1, true, -a / 2, a), new THREE.MeshStandardMaterial({ map, roughness: 0.6 }), x, y, z, facing, false);
  }
  private stripeTex?: THREE.Texture; private gloveTex?: THREE.Texture;
  private stripes(b: Builder, x: number, z: number, w: number, d: number) {
    this.stripeTex ??= hazardStripes();
    const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * 2.4, uv.getY(i) * d * 2.4);
    b.mesh(g, new THREE.MeshStandardMaterial({ map: this.stripeTex, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }), x, 0.004, z, 0, false);
  }

  setGraphics(q: Graphics) {
    const size = [512, 1024, 1024, 2048][q.shadows], count = [0, 2, 3, 3][q.shadows];
    // Clean room first: that is where the interesting shadows are.
    [...this.shadowLights].sort((a, b) => b.position.x - a.position.x).forEach((l, i) => {
      l.castShadow = i < count;
      l.shadow.mapSize.set(size, size);
      l.shadow.map?.dispose();
      (l.shadow as { map: unknown }).map = null;
    });
    this.extraLights.forEach((l) => { l.visible = q.detail > 0; });
    this.cones.forEach((c) => { c.visible = q.detail > 0; });
    this.dust.visible = q.detail > 0;
  }

  // ---- every frame ----
  update(dt: number, w: WorldState, minutes: number, people: Pusher[], camera: THREE.Camera) {
    const t = (this.t += dt);
    this.spin += Math.sign((w.fans ? 1 : 0) - this.spin) * Math.min(Math.abs((w.fans ? 1 : 0) - this.spin), dt * (w.fans ? 0.5 : 0.28));
    this.air += (w.air - this.air) * (1 - Math.exp(-2 * dt));
    for (const f of this.fans) f.rotation.z -= this.spin * 9 * dt;
    this.lever.rotation.z += ((w.fans ? 0.75 : 2.35) - this.lever.rotation.z) * (1 - Math.exp(-16 * dt));
    this.lamp.green.color.setHex(0x1aff5a).multiplyScalar(w.fans ? 2.5 : 0.06);
    this.lamp.red.color.setHex(0xff2a1a).multiplyScalar(w.fans ? 0.06 : 1.2 + Math.sin(t * 8) * 1.1);

    const foul = 1 - this.air, fog = this.scene.fog as THREE.FogExp2;
    fog.density = 0.016 + foul * 0.12;
    fog.color.setRGB(0.012 + foul * 0.05, 0.017 + foul * 0.075, 0.024 + foul * 0.12);
    this.hazeUniforms.uTime.value = t;
    this.hazeUniforms.uHaze.value = 0.34 + foul * 1.1;

    const v = this.shown, f = 1 - Math.exp(-3 * dt), top = this.surface;
    for (const k of ['level', 'blue', 'heat', 'burnt'] as const) v[k] += (this.vat[k] - v[k]) * f;
    top.visible = v.level > 0.02; top.position.y = 0.6 + v.level * 0.44;
    top.scale.x = top.scale.z = (Math.min(1, 0.72 + Math.max(0, top.position.y - 0.6) * 2.8));
    this.syrupMaps.uBurnt.value = v.burnt;
    this.glowBlue.intensity = 2.2 * v.blue * (0.35 + v.level * 0.65);

    // One tube on its way out.
    const n = Math.sin(t * 1.7) + Math.sin(t * 4.3 + 1) + Math.sin(t * 0.61);
    const k = n > 1.75 ? (Math.sin(t * 61) * Math.sin(t * 37) > 0 ? 1 : 0.12) : 1;
    this.flicker.light.intensity = this.flicker.base * k;
    this.flicker.tube.color.setHex(COLD).multiplyScalar(2.6 * k);

    const colon = Math.floor(t * 2) % 2 === 0, key = `${Math.floor(minutes)}${colon}`;
    if (key !== this.clockKey) { this.clockKey = key; drawClock(this.clock.ctx, minutes, colon); this.clock.tex.needsUpdate = true; }
    const cf = 0.86 + 0.14 * Math.sin(t * 47) * Math.sin(t * 13) - (Math.sin(t * 2.3) * Math.sin(t * 0.77) > 0.93 ? 0.6 : 0);
    this.clock.mat.color.setScalar(1.7 * cf); this.clock.light.intensity = 1.4 * cf;

    for (const c of this.curtains) c.update(dt, people);

    const wet = Math.min(1.25, Math.max(0, v.heat - 0.15) * 1.7), smoke = Math.min(1, v.burnt * 2 * v.heat);
    this.steam.visible = wet > 0.02;
    const cloud = this.steam.material as THREE.MeshBasicMaterial; cloud.opacity = 0.17 * wet + 0.14 * smoke; cloud.color.setRGB(0.4 - smoke * 0.32, 0.56 - smoke * 0.48, 0.85 - smoke * 0.77);
    if (this.steam.visible) for (let i = 0; i < this.steam.count; i++) {
      const life = (t * 0.16 + i / this.steam.count) % 1, a = i * 2.4, up = 1.1 + life * 1.9, o = this.dummy;
      const drift = foul * 1.4 * life, r = 0.42 * (1 - life * (0.6 - foul * 0.6));
      o.position.set(this.vatSpot.x + Math.cos(a + t * 0.2) * r + drift * Math.sin(a), up, this.vatSpot.z + Math.sin(a + t * 0.2) * r + drift * Math.cos(a));
      o.quaternion.copy(camera.quaternion); o.rotateZ(a + t * 0.15);
      o.scale.setScalar(0.35 + life * 1.0 * Math.min(1, (1 - life) * 4 + foul));
      if (life > 0.96) o.scale.multiplyScalar((1 - life) * 25);
      o.updateMatrix(); this.steam.setMatrixAt(i, o.matrix);
    }
    this.steam.instanceMatrix.needsUpdate = true;
  }

  /** Something solid between two points? Used to muffle sound and hide name tags. */
  blocked(a: THREE.Vector3, b: THREE.Vector3) {
    const d = b.clone().sub(a), len = d.length();
    return this.physics.ray(a, d.divideScalar(len || 1), len - 0.2, undefined, GROUP.sight) !== null;
  }
}

/** Food-grade worktop: fine brush marks, no pattern. */
function brushedSteel() {
  const rough = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#787878'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { const v = 90 + Math.random() * 70; g.fillStyle = `rgba(${v},${v},${v},.35)`; g.fillRect(Math.random() * w, Math.random() * h, 40 + Math.random() * 160, 1); }
    for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(170,170,170,.12)'; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 8 + Math.random() * 26, 0, 7); g.fill(); }
  }, false);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  return new THREE.MeshStandardMaterial({ color: 0x9fa6ab, metalness: 0.9, roughness: 0.7, roughnessMap: rough, envMapIntensity: 1.5 });
}

export function gummyMaterial() {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x0b48ff, roughness: 0.16, clearcoat: 0.8, clearcoatRoughness: 0.12, emissive: 0x0530c8, emissiveIntensity: 0.32, envMapIntensity: 2.4,
  });
  // Cheap translucency: thin edges glow lighter, as light passes through jelly.
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { float rim = pow(1. - abs(dot(normalize(vNormal), normalize(vViewPosition))), 1.6); totalEmissiveRadiance += vec3(.03,.26,.95) * rim * .5; }`);
  };
  return m;
}
