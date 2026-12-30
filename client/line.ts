import * as THREE from 'three';
import { LINE, POSTS, STATIONS } from '../shared/config';
import { amount, bagWeight, filled, grace, INGREDIENTS, mixing, NAMES, scoops, trayAt, type Ingredient, type Line, type Post } from '../shared/line';
import type { Assets } from './assets';
import { damp } from './avatar';
import { Bagging } from './bagging';
import { Fluid } from './fluid';
import { LabView } from './lab';
import { CELLS, FACE, LANE, mouldKit, type Kit } from './mould';
import { HANDS } from './render';
import { Stream, type Pourable } from './stream';
import { canvasTexture } from './textures';
import { gummyMaterial, type Warehouse } from './world/warehouse';
import { label } from './world/signs';

type Hands = [THREE.Vector3, THREE.Vector3];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const PER_TRAY = CELLS.length;
const FONT = '"Barlow Condensed", sans-serif';

/** How wide the hands are apart for each thing. */
export const ITEM_GRIP: Record<Ingredient | 'tray', number> = { sugar: 0.19, wobble: 0.17, blue: 0.15, regret: 0.09, tray: 0.41 };
/** How each container pours: how far it leans, where its lip is, and what comes out. */
const POUR: Record<Ingredient, { lean: number; lip: [number, number, number]; out: Pourable }> = {
  sugar: { lean: 0.95, lip: [0, 0, -0.25], out: { color: 0xeee9dd, radius: 0.024, powder: true, ...LINE.tip.sugar } },
  wobble: { lean: 1.75, lip: [0, 0.1, -0.14], out: { color: 0xcfc0ee, radius: 0.026, powder: true, ...LINE.tip.wobble } },
  blue: { lean: 1.7, lip: [0, 0.12, -0.13], out: { color: 0x0b3cf0, radius: 0.021, glow: 0.35, ...LINE.tip.blue } },
  regret: { lean: 2.0, lip: [0, 0.2, -0.02], out: { color: 0x9a0c2e, radius: 0.013, glow: 0.25, ...LINE.tip.regret } },
};
/** One container, as a pivot that leans and the thing that gets emptier. */
interface Jar { root: THREE.Group; fill: THREE.Object3D | null; rest: THREE.Vector3 }

/** Everything on the production line that moves. The fixed parts belong to the warehouse. */
export class LineView {
  /** What you carry yourself, for the first-person arms. */
  readonly mine = new THREE.Group();
  readonly bagging: Bagging; readonly lab = new LabView(); readonly fluid = new Fluid();
  private kit: Kit; private frames: THREE.InstancedMesh; private rubbers: THREE.InstancedMesh; private pools: THREE.InstancedMesh; private loose: THREE.InstancedMesh;
  private myTray = new THREE.Group(); private myPools: THREE.InstancedMesh; private looseT = 9; private looseKey = '';
  private items: Record<Ingredient, Jar>[]; private myItems: Record<Ingredient, Jar>; private streams = [new Stream(), new Stream()];
  /** How far each player has tipped what they hold, 0 to 1. */
  readonly tipped = [0, 0];
  private stirred = { x: 0, z: 0, vx: 0, vz: 0 }; private draining = 0;
  private paddle = new THREE.Group(); private rotor = new THREE.Group(); private motorLamp: THREE.MeshBasicMaterial; private spin = 0;
  private wheel = new THREE.Group(); private needle = new THREE.Group(); private flame: THREE.Mesh;
  private lever = new THREE.Group(); private stream: THREE.Mesh; private streamK = 0;
  private lamps: THREE.MeshBasicMaterial[] = [];
  private scoop = new THREE.Group(); private scooped: THREE.Mesh; private turn = 0;
  private screen: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; key: string }; private scale: { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; key: string };
  private keys: string[] = [];
  private at = { x: 0, y: 0.5 }; private slide = 0; private heat = 0; private gas = 0; private t = 0;
  /** When the hopper of the current bag opened, and how much is in it on this screen. */
  private pouring = { on: false, since: 0, grams: 0, done: 0, show: 0, box: -1, slot: 0, next: 0 };
  /** For the sounds. */
  readonly noise = { gas: 0, motor: 0, pour: 0, bears: 0, powder: 0, slosh: 0 };

  constructor(assets: Assets, private house: Warehouse) {
    const s = house.scene, S = STATIONS;
    const steel = new THREE.MeshStandardMaterial({ color: 0xcdd3d6, roughness: 0.28, metalness: 0.92 }), dark = new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 0.55, metalness: 0.5 });
    const red = new THREE.MeshStandardMaterial({ color: 0xb3161a, roughness: 0.4 }), wood = new THREE.MeshStandardMaterial({ color: 0xb98d56, roughness: 0.8 });
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; to.add(o); return o; };

    // Trays and what is in them.
    const metal = new THREE.MeshStandardMaterial({ color: 0xaab1b5, roughness: 0.5, metalness: 0.9 }), rubber = new THREE.MeshStandardMaterial({ color: 0xd3dade, roughness: 0.5, vertexColors: true }), src = assets.props.get('gummy')!.scene, jelly = gummyMaterial(), wet = gummyMaterial();
    wet.roughness = 0.08; wet.emissiveIntensity = 0.42;
    src.updateMatrixWorld(true);
    const kit = this.kit = mouldKit(src.getObjectByName('GummyBearLow') as THREE.Mesh), many = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => { const o = new THREE.InstancedMesh(g, m, n); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; return o; };
    this.frames = many(kit.frame, metal, LINE.trays); this.rubbers = many(kit.rubber, rubber, LINE.trays); this.pools = many(kit.pool, wet, LINE.trays * PER_TRAY); this.loose = many(kit.bear, jelly, PER_TRAY); this.myPools = many(kit.pool, wet, PER_TRAY);
    this.pools.castShadow = this.rubbers.castShadow = false;
    for (const m of [this.pools, this.loose, this.myPools]) m.setColorAt(0, new THREE.Color(1, 1, 1));
    s.add(this.frames, this.rubbers, this.pools, this.loose);
    this.myTray.add(new THREE.Mesh(kit.frame, metal), new THREE.Mesh(kit.rubber, rubber), this.myPools);

    // Sacks, buckets and bottles in people's hands.
    const make = (): Record<Ingredient, Jar> => {
      const g = () => new THREE.Group(), tag = (lines: string[], bg: string, w: number, h: number, r: number, y: number) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 14, 1, true, Math.PI - w / r / 2, w / r).translate(0, y, 0), new THREE.MeshStandardMaterial({ map: label(lines, bg, '#f2f4f8', 256, 160), roughness: 0.6, side: THREE.DoubleSide }));
      const sugar = g(), sack = assets.props.get('cement_bag')!.scene.clone(); sack.scale.setScalar(0.72); sack.position.y = -0.05; sugar.add(sack);
      // Torn open at the far end.
      const torn = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 8).scale(1.25, 0.62, 0.3), new THREE.MeshStandardMaterial({ color: 0xeee9dd, roughness: 1 })); torn.position.set(0, 0.012, 0.243); sugar.add(torn);
      const blue = g(), pail = new THREE.MeshStandardMaterial({ color: 0xe8ebec, roughness: 0.5 });
      blue.add(new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.24, 24, 1, true), Object.assign(pail, { side: THREE.DoubleSide })), tag(['BLUE No. 7'], '#1746a0', 0.2, 0.12, 0.137, 0));
      const base = (r: number, y: number, m: THREE.Material) => new THREE.Mesh(new THREE.CircleGeometry(r, 24).rotateX(Math.PI / 2).translate(0, y, 0), m); blue.add(base(0.12, -0.12, pail));
      const top = new THREE.Mesh(new THREE.CircleGeometry(0.133, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0a2fd8, emissive: 0x0522b0, emissiveIntensity: 0.6, roughness: 0.2 })); top.position.y = 0.09; blue.add(top);
      const wobble = g(); wobble.add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.2, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0x5b3f8c, roughness: 0.55, side: THREE.DoubleSide })), tag(['WOBBLE'], '#2c1c4a', 0.2, 0.1, 0.147, 0));
      wobble.add(base(0.13, -0.1, new THREE.MeshStandardMaterial({ color: 0x5b3f8c, roughness: 0.55, side: THREE.DoubleSide })));
      const heap = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1), new THREE.MeshStandardMaterial({ color: 0xe9e4f2, roughness: 1 })); heap.position.y = 0.07; wobble.add(heap);
      const regret = g(), bottle = new THREE.MeshPhysicalMaterial({ color: 0x8c1230, roughness: 0.12, clearcoat: 1, emissive: 0x3a0412, emissiveIntensity: 0.6 });
      regret.add(new THREE.Mesh(new THREE.LatheGeometry([[0, -0.13], [0.07, -0.13], [0.075, -0.1], [0.075, 0.04], [0.028, 0.1], [0.028, 0.17], [0, 0.17]].map(([r, y]) => new THREE.Vector2(r, y)), 24), bottle), new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.05, 14).translate(0, 0.18, 0), dark), tag(['REGRET', 'EXTRACT'], '#1c0a10', 0.13, 0.09, 0.077, -0.03));
      const jar = (o: THREE.Object3D, fill: THREE.Object3D | null): Jar => { const root = new THREE.Group(); o.rotation.y = Math.PI; root.add(o); return { root, fill, rest: fill ? fill.position.clone() : new THREE.Vector3() }; };
      return { sugar: jar(sugar, null), wobble: jar(wobble, heap), blue: jar(blue, top), regret: jar(regret, null) };
    };
    this.items = [make(), make()]; this.myItems = make();
    for (const set of this.items) for (const i of INGREDIENTS) { const o = set[i].root; o.traverse((x) => { x.castShadow = true; }); o.visible = false; s.add(o); }
    for (const x of this.streams) s.add(x.root);
    for (const i of INGREDIENTS) { const o = this.myItems[i].root; o.visible = false; this.mine.add(o); }
    this.myTray.position.set(0, -0.3, -0.74); this.myTray.rotation.x = 0.3; this.myTray.visible = false; this.mine.add(this.myTray);
    this.mine.traverse((o) => { o.layers.set(HANDS); o.castShadow = false; });

    // Vat: paddle and motor.
    const v = S.vat;
    mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 12).translate(0, 0.5, 0), wood, this.paddle); mesh(new THREE.BoxGeometry(0.2, 0.26, 0.025).translate(0, 0.05, 0), wood, this.paddle);
    s.add(this.paddle);
    mesh(new THREE.BoxGeometry(0.24, 0.38, 0.24), dark, s, v.x, 1.45, v.z); mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.1, 20), steel, s, v.x, 1.69, v.z);
    this.motorLamp = new THREE.MeshBasicMaterial(); mesh(new THREE.SphereGeometry(0.022, 12, 8), this.motorLamp, s, v.x, 1.57, v.z + 0.125).castShadow = false;
    this.rotor.position.set(v.x, 1.12, v.z); mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 12), steel, this.rotor); mesh(new THREE.BoxGeometry(0.44, 0.035, 0.05).translate(0.2, 0.09, 0), steel, this.rotor); mesh(new THREE.BoxGeometry(0.07, 0.08, 0.08).translate(0.42, 0.09, 0), red, this.rotor);
    s.add(this.rotor);
    // Gas: valve wheel, dial, flame.
    const g = POSTS.valve.at;
    this.wheel.position.set(g.x, g.y, g.z); mesh(new THREE.TorusGeometry(0.1, 0.014, 8, 28).rotateY(Math.PI / 2), red, this.wheel);
    for (let i = 0; i < 3; i++) { const spoke = mesh(new THREE.BoxGeometry(0.012, 0.2, 0.016), red, this.wheel); spoke.rotation.x = (i * Math.PI) / 3; }
    s.add(this.wheel);
    const face = canvasTexture(256, 256, (c) => {
      const at = (h: number) => Math.PI * (0.8 + Math.min(1.1, h) * 1.27), arc = (a: number, b: number, col: string) => { c.beginPath(); c.arc(128, 128, 92, at(a), at(b)); c.lineWidth = 26; c.strokeStyle = col; c.stroke(); };
      c.fillStyle = '#f0efe6'; c.beginPath(); c.arc(128, 128, 126, 0, 7); c.fill();
      arc(0, LINE.heat.low, '#9fb6c9'); arc(LINE.heat.low, LINE.heat.high, '#2c9b4b'); arc(LINE.heat.high, 1.1, '#c22a20');
      c.fillStyle = '#17181a'; c.textAlign = 'center'; c.font = `700 30px ${FONT}`; c.fillText('VAT 1', 128, 190); c.font = `600 21px ${FONT}`; c.fillText('green is good', 128, 214);
    });
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.155, 40), new THREE.MeshStandardMaterial({ map: face, roughness: 0.5, emissive: 0xffffff, emissiveMap: face, emissiveIntensity: 0.18 }));
    dial.position.set(2.208, 1.68, g.z); dial.rotation.y = Math.PI / 2; s.add(dial);
    this.needle.position.set(2.216, 1.68, g.z); this.needle.rotation.y = Math.PI / 2;
    this.needle.add(new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.009, 0.002).translate(0.05, 0, 0), red), new THREE.Mesh(new THREE.CircleGeometry(0.014, 16).translate(0, 0, 0.002), dark)); s.add(this.needle);
    this.flame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.24, 28, 1, true), new THREE.MeshBasicMaterial({ color: 0x3f8cff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.flame.position.set(v.x, 0.3, v.z); s.add(this.flame);

    // Tap: lever and stream.
    const tap = POSTS.tap.at;
    this.lever.position.set(tap.x - 0.1, 1.14, tap.z - 0.12); mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 10).translate(0, 0.1, 0), steel, this.lever); mesh(new THREE.CapsuleGeometry(0.024, 0.08, 4, 12), red, this.lever, 0, 0.21, 0); s.add(this.lever);
    this.stream = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.013, 1, 12, 1, true).translate(0, -0.5, 0), new THREE.MeshStandardMaterial({ color: 0x0b3cf0, emissive: 0x0530c8, emissiveIntensity: 0.6, roughness: 0.15 }));
    this.stream.position.set(S.spout.x, 0.88, S.spout.z); s.add(this.stream);
    for (const r of S.rack) { const m = new THREE.MeshBasicMaterial(); this.lamps.push(m); mesh(new THREE.SphereGeometry(0.02, 12, 8), m, s, r.x - 0.47, r.y - 0.02, -8.195).castShadow = false; }

    // Scale, bag and scoop.
    const w = POSTS.scale.at;
    mesh(new THREE.BoxGeometry(0.34, 0.06, 0.3), dark, s, w.x, 0.93, w.z); mesh(new THREE.BoxGeometry(0.3, 0.012, 0.24), steel, s, w.x, 0.966, w.z - 0.02);
    const read = (W: number, H: number) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; return { g: c.getContext('2d')!, tex, key: '' }; };
    this.scale = read(256, 96); this.screen = read(640, 400);
    const post = mesh(new THREE.BoxGeometry(0.025, 0.3, 0.025), dark, s, w.x, 1.08, w.z - 0.17); post.castShadow = false;
    mesh(new THREE.BoxGeometry(0.26, 0.115, 0.035), dark, s, w.x, 1.27, w.z - 0.17); const out = new THREE.Mesh(new THREE.PlaneGeometry(0.235, 0.088), new THREE.MeshBasicMaterial({ map: this.scale.tex })); out.position.set(w.x, 1.27, w.z - 0.15); s.add(out);
    mesh(new THREE.CylinderGeometry(0.062, 0.05, 0.15, 18, 1, true, 0, Math.PI * 1.35), new THREE.MeshStandardMaterial({ color: 0x3a4348, roughness: 0.55, metalness: 0.4, side: THREE.DoubleSide }), this.scoop); mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.11, 10).translate(0, -0.13, 0), dark, this.scoop);
    this.scooped = new THREE.Mesh(kit.bear, jelly); for (const [x, y, z, k] of [[0.012, 0.03, -0.02, 1], [-0.018, 0, -0.024, 2.4], [0.016, -0.03, -0.022, 4], [-0.01, 0.045, -0.01, 5.2]]) { const o = new THREE.Mesh(kit.bear, jelly); o.position.set(x, y, z); o.rotation.set(k, k * 2, k); this.scooped.add(o); } this.scoop.add(this.scooped);
    this.scoop.visible = false; s.add(this.scoop);
    this.bagging = new Bagging(kit, jelly, V(w.x, 0.973, w.z - 0.03)); s.add(this.bagging.root, this.lab.root);
    // The recipe screen behind the vat.
    mesh(new THREE.BoxGeometry(1.24, 0.8, 0.05), dark, s, 4.85, 1.82, -8.95); const mon = new THREE.Mesh(new THREE.PlaneGeometry(1.17, 0.73), new THREE.MeshBasicMaterial({ map: this.screen.tex, color: new THREE.Color(1.5, 1.5, 1.5) })); mon.position.set(4.85, 1.82, -8.92); s.add(mon);
  }

  private drawScreen(l: Line) {
    const short = INGREDIENTS.map((i) => `${amount(l.have[i])}/${l.recipe[i]}`).join(), warn = l.clamp === 'jam' || (l.phase === 'cook' && l.heat > 0.4 && l.stir < LINE.cook.lazy), key = [l.batch, l.phase, mixing(l), short, Math.floor(l.progress * 50), Math.ceil(l.volume * 2), warn && Math.floor(this.t * 3) % 2, l.clamp].join('|');
    if (key === this.screen.key) return;
    this.screen.key = key;
    const g = this.screen.g, text = (s: string, x: number, y: number, size: number, col: string, align: CanvasTextAlign = 'left', weight = 600) => { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = col; g.textAlign = align; g.fillText(s, x, y); };
    g.fillStyle = '#06121c'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#0e2a40'; g.fillRect(0, 0, 640, 66);
    text(`BATCH ${l.batch}`, 28, 48, 46, '#cfe6ff', 'left', 700); text({ mix: 'Mixing', cook: 'Cooking', pour: 'Pouring' }[l.phase], 612, 47, 40, '#7fb0ff', 'right');
    if (mixing(l)) INGREDIENTS.forEach((i, n) => {
      const y = 128 + n * 70, have = Math.round(l.have[i] * 20) / 20, need = l.recipe[i], slack = LINE.recipe.slack, col = have > need + slack ? '#ff6a4d' : have >= need - slack ? '#5dffb0' : '#ffffff';
      text(NAMES[i][0].toUpperCase() + NAMES[i].slice(1), 28, y, 44, col);
      for (let k = 0; k < Math.max(Math.ceil(have - slack), need); k++) { g.fillStyle = k < need ? '#274055' : '#4a231c'; g.fillRect(370 + k * 44, y - 34, 34, 38); g.fillStyle = k < need ? '#5dffb0' : '#ff6a4d'; g.fillRect(370 + k * 44, y - 34, 34 * Math.min(1, Math.max(0, have - k)), 38); }
    });
    else if (l.phase === 'cook') {
      text(`${Math.floor(l.progress * 100)}%`, 320, 220, 150, '#ffffff', 'center', 700);
      g.fillStyle = '#274055'; g.fillRect(40, 256, 560, 34); g.fillStyle = '#5dffb0'; g.fillRect(40, 256, 560 * l.progress, 34);
      text(l.clamp === 'jam' ? 'MOTOR JAMMED' : warn ? 'STIR!' : 'Keep stirring', 320, 360, 54, warn ? (Math.floor(this.t * 3) % 2 ? '#ff6a4d' : '#ffb39f') : '#7fb0ff', 'center', 700);
    } else { text(`${(l.volume / LINE.pour.lanes).toFixed(1)}`, 320, 235, 160, '#ffffff', 'center', 700); text('trays left in the vat', 320, 320, 50, '#7fb0ff', 'center'); }
    this.screen.tex.needsUpdate = true;
  }
  private drawScale(grams: number, done: boolean) {
    const off = Math.abs(grams - LINE.bag.grams), col = !grams ? '#2f6b52' : off <= LINE.bag.good ? '#5dffb0' : grams > LINE.bag.grams ? '#ff6a4d' : '#ffe08a', key = `${grams}|${col}|${done}`;
    if (key === this.scale.key) return;
    this.scale.key = key;
    const g = this.scale.g; g.fillStyle = '#07130f'; g.fillRect(0, 0, 256, 96); g.fillStyle = col; g.textAlign = 'right'; g.font = '700 74px "Courier Prime", monospace'; g.fillText(String(grams), 190, 72); g.font = `600 40px ${FONT}`; g.fillText('g', 226, 70);
    this.scale.tex.needsUpdate = true;
  }

  /** Our own hands on whatever is being poured, as our eyes see it, or null when it hangs at rest. */
  pourGrip(l: Line, slot: number): Hands | null {
    const i = l.hands[slot]; if (typeof i !== 'string' || this.tipped[slot] < 0.01) return null;
    const o = this.myItems[i].root; this.mine.updateMatrix(); o.updateMatrix(); const m = new THREE.Matrix4().multiplyMatrices(this.mine.matrix, o.matrix), k = ITEM_GRIP[i];
    return [V(-k, 0, 0.02).applyMatrix4(m), V(k, 0, 0.02).applyMatrix4(m)];
  }
  /** The same for the other player, in the world. */
  theirGrip(l: Line, slot: number): Hands | undefined {
    const i = l.hands[slot]; if (typeof i !== 'string' || this.tipped[slot] < 0.05 || !this.items[slot][i].root.visible) return undefined;
    const o = this.items[slot][i].root, k = ITEM_GRIP[i]; return [o.localToWorld(V(-k, 0, 0.02)), o.localToWorld(V(k, 0, 0.02))];
  }
  /** Where both hands go at a post, in the world. */
  grips(p: Post, l: Line): Hands {
    if (p === 'lab') return this.lab.grips(l);
    if (p === 'stir') { const h = this.handle(); return [h.clone().add(V(-0.05, -0.13, 0)), h.clone().add(V(0.05, 0, 0.07))]; }
    if (p === 'valve') { const a = this.gas * 5, { x, y, z } = POSTS.valve.at, c = Math.cos(a % 1.2 - 0.6) * 0.1, s = Math.sin(a % 1.2 - 0.6) * 0.1; return [V(x + 0.08, y - 0.02 + s, z + c), V(x + 0.08, y - 0.02 - s, z - c)]; }
    if (p === 'tap') { const t = this.lever.localToWorld(V(0, 0.2, 0)); return [V(t.x - 0.42, 1.24, t.z + 0.03), t.add(V(0, 0, 0.05))]; }
    if (p === 'tray') { const z = STATIONS.spout.z - this.slide * LANE; return [V(STATIONS.spout.x + 0.3, 0.66, z + 0.3), V(STATIONS.spout.x + 0.3, 0.66, z - 0.3)]; }
    const { x, z } = POSTS.scale.at;
    this.scoop.updateMatrixWorld(); return [V(x - 0.105, 1.2, z + 0.03), this.scoop.localToWorld(V(0, -0.13, 0)).add(V(-0.035, 0.055, 0))];
  }
  /** Top of the paddle. */
  private handle() { const v = STATIONS.vat; return V(v.x + this.at.x * 0.22, 1.38, v.z + 0.98 + this.at.y * 0.1); }
  /** The bag on the scale, as this screen sees it. */
  get grams() { return this.pouring.grams; }

  /**
   * `mine`: our slot. `own`: what our own hands do right now, before the server has heard of it.
   * `hands`: where each player's carried thing is, or null.
   */
  update(dt: number, l: Line, mine: number, own: { x: number; y: number; on: boolean; slide: number }, hands: ({ pos: THREE.Vector3; quat: THREE.Quaternion } | null)[], people: { indoors: boolean }, look: number, camera: THREE.Camera, box: { id: number; slot: (i: number) => THREE.Vector3 } | null) {
    const t = (this.t += dt), S = STATIONS, near = people.indoors, has = (p: Post) => l.posts.indexOf(p), work = (i: number) => (i === mine ? own : l.work[i]);
    this.heat = damp(this.heat, l.heat, 5, dt); this.gas = damp(this.gas, l.gas, 9, dt);
    const vat = this.house.vat, total = scoops(l.have);
    vat.level = l.phase === 'pour' ? Math.min(1, l.volume / (LINE.pour.trays * LINE.pour.lanes)) : Math.min(1.1, total / LINE.recipe.need); this.draining = 0;
    vat.blue = total ? Math.min(1, (l.have.blue / total) * 4.5) : 0; vat.heat = this.heat; vat.burnt = l.burnt / LINE.cook.worst;

    // Paddle: in someone's hands, on the motor, or leaning on the rim.
    const stirrer = has('stir'), v = S.vat, clip = l.clamp !== 'off', turning = l.clamp === 'on';
    if (turning) this.spin += dt * 4.2;
    const shake = l.clamp === 'jam' ? Math.sin(t * 70) * 0.03 : 0;
    this.rotor.rotation.y = -this.spin + shake; this.motorLamp.color.setRGB(l.clamp === 'jam' ? (Math.sin(t * 14) > 0 ? 3 : 0.3) : 0.06, turning ? 2 : 0.08, 0.05);
    const to = stirrer >= 0 ? work(stirrer) : { x: 0.35, y: 0.6 }, rate = stirrer === mine ? 40 : 14;
    this.at.x = damp(this.at.x, to.x, rate, dt); this.at.y = damp(this.at.y, to.y, rate, dt);
    const tip = V(v.x + this.at.x * 0.5, 0.72, v.z - 0.06 + this.at.y * 0.44), top = this.handle();
    if (clip) { const a = this.rotor.rotation.y; tip.set(v.x + Math.cos(a) * 0.42, 0.68, v.z - Math.sin(a) * 0.42); top.set(tip.x, 1.5, tip.z); }
    this.paddle.position.copy(tip); top.sub(tip); const len = top.length();
    this.paddle.quaternion.setFromUnitVectors(V(0, 1, 0), top.divideScalar(len)); this.paddle.scale.set(1, len + 0.12, 1);

    // The syrup feels whatever part of the paddle is in it.
    const wide = this.house.vatRadius, px = (tip.x - v.x) / wide, pz = (tip.z - v.z) / wide, s0 = this.stirred;
    if (dt > 0) { const e = 1 - Math.exp(-20 * dt); s0.vx += ((px - s0.x) / dt - s0.vx) * e; s0.vz += ((pz - s0.z) / dt - s0.vz) * e; } s0.x = px; s0.z = pz;
    this.wheel.rotation.x = -this.gas * 9;
    const a = Math.PI * (0.8 + Math.min(1.1, this.heat + Math.sin(t * 23) * 0.004 * l.gas) * 1.27); this.needle.rotation.z = -a;
    this.flame.visible = l.gas > 0.01; this.flame.scale.set(0.7 + l.gas * 0.5, 0.4 + l.gas * 0.9 + Math.sin(t * 31) * 0.06, 0.7 + l.gas * 0.5);

    // Pouring.
    const holder = has('tray'), tap = has('tap'), under = trayAt(l, 'spout'), slider = l.alone ? tap : holder, open = tap >= 0 && work(tap).on && l.phase === 'pour' && under >= 0 && (l.alone || holder >= 0);
    this.slide = damp(this.slide, slider === mine && slider >= 0 ? own.slide : l.slide, slider === mine ? 40 : 14, dt);
    this.lever.rotation.x = damp(this.lever.rotation.x, tap >= 0 && work(tap).on ? 0.85 : 0, 14, dt);
    this.streamK = damp(this.streamK, open ? 1 : 0, 16, dt); this.stream.visible = this.streamK > 0.03; this.draining = this.streamK;
    this.stream.scale.set(this.streamK * (1 + Math.sin(t * 40) * 0.08), under >= 0 ? 0.24 : 0.3, this.streamK);

    // Trays and bears.
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = V(1, 1, 1), up = V(0, 1, 0), hide = new THREE.Matrix4().makeScale(0, 0, 0), bm = new THREE.Matrix4(), bq = new THREE.Quaternion(), c = new THREE.Color(), at = V();
    let stacked = 0, changed = false, bared = -1, atTable = new THREE.Matrix4(); const own1 = typeof l.hands[mine] === 'number' ? (l.hands[mine] as number) : -1;
    l.trays.forEach((tr, i) => {
      let p = V(S.mould.x, 0.905 + stacked * 0.05, -8.35), yaw = 0, show = near;
      if (tr.at === 'stack') stacked++;
      else if (tr.at === 'spout') { p = V(S.spout.x, 0.6, S.spout.z - this.slide * LANE); yaw = -Math.PI / 2; }
      else if (tr.at === 'table') p = V(S.table.x, 0.905, S.table.z);
      else if (tr.at.startsWith('rack')) { const r = S.rack[+tr.at[4]]; p = V(r.x, r.y - 0.08, -8.5); }
      else { const h = hands[+tr.at[4]]; show = +tr.at[4] !== mine && !!h; if (h) p = h.pos.clone().add(V(0, -0.1, 0)); if (h) q.copy(h.quat); }
      if (!tr.at.startsWith('hand')) q.setFromAxisAngle(up, yaw);
      m.compose(p, q, one); this.frames.setMatrixAt(i, show ? m : hide); this.rubbers.setMatrixAt(i, show ? m : hide);
      if (tr.at === 'table' && show) { bared = i; atTable = m.clone(); }
      const stale = Math.min(1, Math.max(0, tr.age - grace(l)) / 30), soft = 1 - tr.cool;
      c.setRGB(1 + stale * 9, 1 + stale * 2.4 + soft * 1.2, 1 + stale * 0.2);
      // Most trays lie still. Only the ones that moved or changed are worked out again.
      const key = `${show}|${i === own1}|${tr.at === 'table'}|${tr.lanes}|${tr.cool}|${stale}|${[p.x, p.y, p.z, q.y].map((n) => n.toFixed(4))}`;
      if (key === this.keys[i]) return;
      this.keys[i] = key; changed = true;
      CELLS.forEach((b, k) => {
        // The syrup spreads from the middle of a lane, so the outer bears fill last.
        const f = THREE.MathUtils.clamp(tr.lanes[b.lane] * 1.5 - b.far * 0.5, 0, 1), id = i * PER_TRAY + k, on = f > 0.03 && tr.at !== 'table';
        if (on) bm.makeTranslation(b.x, FACE - this.kit.depth * 0.94 * (1 - f) - 0.0004, b.z);
        if (i === own1) { this.myPools.setMatrixAt(k, on ? bm : hide); this.myPools.setColorAt(k, c); }
        this.pools.setMatrixAt(id, on && show ? bm.premultiply(m) : hide); this.pools.setColorAt(id, c);
      });
    });
    this.frames.instanceMatrix.needsUpdate = this.rubbers.instanceMatrix.needsUpdate = true;
    if (changed) for (const x of [this.pools, this.myPools]) x.instanceMatrix.needsUpdate = x.instanceColor!.needsUpdate = true;
    // On the packing table they pop out of their moulds, and leave from the front as bags fill up.
    this.looseT = bared < 0 ? 0 : this.looseT + dt;
    const tr = l.trays[bared], pop = Math.min(1.4, this.looseT), left = tr ? Math.max(0, tr.bags - (this.pouring.on ? Math.min(1, this.pouring.grams / LINE.bag.grams) : 0)) / LINE.bag.perBox : 0, looseKey = `${bared}|${pop.toFixed(2)}|${left.toFixed(3)}`;
    this.loose.visible = bared >= 0;
    if (tr && looseKey !== this.looseKey) {
      this.looseKey = looseKey;
      CELLS.forEach((b, k) => {
        const s = THREE.MathUtils.clamp((pop - ((b.x + 0.4) * 0.9 + (k % 5) * 0.02)) / 0.32, 0, 1), on = tr.lanes[b.lane] > 0.02 && (((k * 29) % PER_TRAY) + 0.5) / PER_TRAY < left, y = FACE - this.kit.depth / 2 + s * this.kit.depth + Math.sin(s * Math.PI) * 0.05;
        bq.setFromEuler(new THREE.Euler((1 - s) * Math.PI, ((k * 7) % 9 - 4) * 0.05 * s, 0)); this.loose.setMatrixAt(k, on ? bm.compose(at.set(b.x, y, b.z), bq, one).premultiply(atTable) : hide); this.loose.setColorAt(k, c.setRGB(1, 1, 1));
      });
      this.loose.instanceMatrix.needsUpdate = this.loose.instanceColor!.needsUpdate = true;
    }
    this.myTray.visible = own1 >= 0;
    this.lamps.forEach((lamp, i) => {
      const r = l.trays[trayAt(l, `rack${i}` as 'rack0')], blink = Math.sin(t * 11) > 0 ? 1 : 0.15;
      if (!r || filled(r) < 0.3) lamp.color.setRGB(0.05, 0.05, 0.05); else if (r.cool < 1) lamp.color.setRGB(2.2, 1.1, 0.1); else if (r.age > grace(l)) lamp.color.setRGB(3 * blink, 0.1, 0.05); else lamp.color.setRGB(0.1, 2.4, 0.4);
    });
    // Things people carry, and pour.
    this.noise.powder = 0; this.noise.slosh = 0; const surface = this.house.vatTop;
    [0, 1].forEach((slot) => {
      const hand = l.hands[slot], i = typeof hand === 'string' ? hand : null, h = hands[slot], me = slot === mine, on = !!i && (me ? own.on && l.posts[slot] === null : l.work[slot].on);
      const k = this.tipped[slot] = i ? THREE.MathUtils.clamp(this.tipped[slot] + (on ? dt : -dt * 1.4) / LINE.tip.seconds, 0, 1) : 0, e = k * k * (3 - 2 * k);
      for (const x of INGREDIENTS) { this.items[slot][x].root.visible = !me && x === i && !!h; if (me) this.myItems[x].root.visible = x === i; }
      const stream = this.streams[slot], what = i ? POUR[i] : null; let pouring = false; const lip = V(), out = V();
      if (i && what && h) {
        const jar = (me ? this.myItems : this.items[slot])[i], o = jar.root, left = Math.min(1, l.left[slot] / LINE.tip.hold), ahead = V(0, 0, -1).applyQuaternion(h.quat);
        if (jar.fill) jar.fill.position.y = jar.rest.y - (1 - left) * 0.13;
        // At rest in the arms, or up over the rim and leaning. The emptier, the further it has to lean.
        const over = h.pos.clone().addScaledVector(ahead, i === 'sugar' ? 0.14 : 0.24).add(V(0, i === 'sugar' ? 0.35 : 0.29, 0)), lean = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -what.lean - (1 - left) * 0.3 + (on ? Math.sin(t * 9) * 0.03 : 0));
        if (me) {
          const eyes = camera.matrixWorld.clone().invert().multiply(new THREE.Matrix4().compose(over, h.quat, one)); this.mine.updateMatrix(); eyes.premultiply(this.mine.matrix.clone().invert());
          const p1 = V(), q1 = new THREE.Quaternion(), rest = V(0, i === 'sugar' ? -0.27 : i === 'regret' ? -0.23 : -0.25, i === 'sugar' ? -0.62 : -0.6); eyes.decompose(p1, q1, V());
          o.position.lerpVectors(rest, p1, e); o.quaternion.identity().slerp(q1.multiply(lean), e);
          // Hands are drawn small and close. This is where the same point is in the room.
          o.updateMatrix(); camera.localToWorld(lip.set(...what.lip).applyMatrix4(o.matrix).applyMatrix4(this.mine.matrix));
        } else {
          o.position.copy(h.pos).lerp(over, e); o.quaternion.copy(h.quat).multiply(new THREE.Quaternion().slerp(lean, e)); o.updateMatrixWorld(true); o.localToWorld(lip.set(...what.lip));
        }
        pouring = on && k >= 1 && l.left[slot] > 0.01; out.copy(ahead).multiplyScalar(0.35).setY(-0.2);
      }
      stream.update(dt, pouring, what?.out ?? { color: 0, radius: 0.01 }, lip, out, surface);
      const x = (stream.hit.x - v.x) / wide, z = (stream.hit.z - v.z) / wide; this.fluid.pour(slot, i ?? 'sugar', x, z, Math.hypot(x, z) < 1 ? stream.force : 0);
      if (stream.force > 0) { if (what?.out.powder) this.noise.powder = Math.max(this.noise.powder, stream.force); else this.noise.slosh = Math.max(this.noise.slosh, stream.force); }
    });
    this.lab.update(dt, l, has('lab') === mine && mine >= 0 ? own : null, camera.getWorldPosition(V()));
    this.mine.rotation.x = -look * 0.12;

    // Bagging. Each screen weighs by its own clock, so lag does not matter.
    const packer = has('scale'), on = packer >= 0 && work(packer).on, b = this.pouring, w = POSTS.scale.at, count = (id: number) => l.packs[id]?.n ?? 0;
    if (on && !b.on) {
      b.since = t; b.done = 0; b.box = box?.id ?? -1;
      // The bag before this one may not have been counted yet.
      b.slot = b.box < 0 ? 0 : Math.max(count(b.box), this.bagging.coming(b.box) < 99 ? this.bagging.coming(b.box) + 1 : 0);
    }
    if (on) { b.grams = bagWeight(t - b.since, l.flow); b.show = 1.2; }
    else if (b.on) { b.done = b.grams; this.bagging.send(b.box, b.slot, b.grams >= LINE.bag.least && box && b.slot < LINE.bag.perBox ? box.slot(b.slot) : null); }
    b.on = on;
    if (!on && (b.show -= dt) <= 0) b.grams = 0;
    this.drawScale(b.grams, !on);
    this.turn = damp(this.turn, on ? 1 : 0, on ? 16 : 10, dt);
    this.scoop.visible = packer >= 0; const dip = (1 - this.turn) * (1 - this.turn); this.scoop.position.set(w.x + 0.05 + dip * 0.05, 1.325 - dip * 0.035 + (on ? Math.sin(t * 31) * 0.003 : 0), w.z + 0.0 + dip * 0.09); this.scoop.rotation.set(-0.35 + dip * 0.2, 0, THREE.MathUtils.lerp(0.75, 1.95, this.turn));
    this.scooped.visible = !on || b.grams < LINE.bag.grams * 1.5;
    this.bagging.update(dt, packer >= 0, on ? Math.round(b.grams / LINE.bag.bear) : -1, V(w.x - 0.005, 1.29, w.z - 0.03), count);
    if (near) this.drawScreen(l);
    this.noise.gas = l.gas; this.noise.motor = turning ? 1 : l.clamp === 'jam' ? 0.5 : 0; this.noise.pour = this.streamK; this.noise.bears = 0; this.noise.pour = Math.max(this.noise.pour, this.lab.noise.pour * 0.3);
  }
  /** Moves the syrup. Only while somebody can see it. */
  flow(dt: number, gl: THREE.WebGLRenderer, eye: THREE.Vector3) {
    const h = this.house, v = STATIONS.vat;
    if (h.vat.level < 0.02) { if (!this.dry) { this.dry = true; this.fluid.reset(); } return; }
    if (Math.hypot(eye.x - v.x, eye.z - v.z) > 11) return;
    this.dry = false; this.fluid.step(dt, gl, { paddle: this.stirred, heat: h.vat.heat, blue: h.vat.blue, draining: this.draining });
    const m = h.syrupMaps, f = this.fluid; m.uDye.value = f.dye.value; m.uWave.value = f.wave.value; m.uPrs.value = f.pressure.value; m.uCell.value = 1 / f.size;
  }
  private dry = true;
  setDetail(detail: number) { this.fluid.setDetail(detail); }
}
