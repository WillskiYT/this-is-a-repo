import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Night } from '../shared/night';
import { PEOPLE } from '../shared/people';
import { CURB } from '../shared/town';
import type { Assets } from './assets';
import type { Body, Physics } from './physics';
import { PLAYER } from '../shared/config';
import type { Town } from './world/town';

const UP = new THREE.Vector3(0, 1, 0), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3();
const damp = (v: number, to: number, k: number, dt: number) => v + (to - v) * (1 - Math.exp(-k * dt));
const LEGS = /DEF-?(hips|thigh|shin|foot|toe)/, FINGERS = /DEF-?(f_|thumb)/;

/** Only the turns of some bones: the clips were made for the worker, who has other proportions. */
const part = (clip: THREE.AnimationClip, keep: (name: string) => boolean) => new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.filter((t) => t.name.endsWith('.quaternion') && keep(t.name)));

/** Cardboard 3D glasses, one red lens and one blue, worn at two in the morning. Finds the eyes by which part of the face blinks. */
function movieGlasses(face: THREE.Mesh, head: THREE.Object3D) {
  const skin = face as THREE.SkinnedMesh, lid = face.geometry.morphAttributes.position![face.morphTargetDictionary!.blink], base = face.geometry.attributes.position;
  let most = 0; for (let i = 0; i < lid.count; i++) most = Math.max(most, Math.abs(lid.getY(i) - (face.geometry.morphTargetsRelative ? 0 : base.getY(i))));
  const eyes = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < lid.count; i++) if (Math.abs(lid.getY(i) - (face.geometry.morphTargetsRelative ? 0 : base.getY(i))) > most * 0.35) eyes.expandByPoint(skin.getVertexPosition(i, v).applyMatrix4(face.matrixWorld));
  const W = 0.146, H = 0.047, r = 0.008, card = new THREE.Shape(), round = (s: THREE.Path, x0: number, y0: number, x1: number, y1: number) => { s.moveTo(x0 + r, y0); s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r); s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1); s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0); };
  // A notch for the nose in the lower edge.
  card.moveTo(-W / 2 + r, -H / 2); card.lineTo(-0.013, -H / 2); card.quadraticCurveTo(-0.008, -0.002, 0, -0.002); card.quadraticCurveTo(0.008, -0.002, 0.013, -H / 2); card.lineTo(W / 2 - r, -H / 2); card.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + r); card.lineTo(W / 2, H / 2 - r); card.quadraticCurveTo(W / 2, H / 2, W / 2 - r, H / 2); card.lineTo(-W / 2 + r, H / 2); card.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - r); card.lineTo(-W / 2, -H / 2 + r); card.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + r, -H / 2);
  const g = new THREE.Group(), white = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.85, side: THREE.DoubleSide });
  for (const k of [-1, 1]) {
    const hole = new THREE.Path(); round(hole, k * 0.0365 - 0.024, -0.0145, k * 0.0365 + 0.024, 0.0155); card.holes.push(hole);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.032), new THREE.MeshStandardMaterial({ color: k < 0 ? 0xd3121f : 0x10a5e0, emissive: k < 0 ? 0x4a0206 : 0x02304a, roughness: 0.15, transparent: true, opacity: 0.72, side: THREE.DoubleSide }));
    lens.position.set(k * 0.0365, 0.0005, 0.0008); const arm = new THREE.Mesh(new THREE.BoxGeometry(0.0012, 0.014, 0.1), white); arm.position.set(k * (W / 2 - 0.0006), 0.006, -0.05);
    g.add(lens, arm);
  }
  g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(card, { depth: 0.0014, bevelEnabled: false, curveSegments: 5 }), white));
  eyes.getCenter(g.position); g.position.z = eyes.max.z + 0.009; g.updateMatrixWorld(true);
  head.attach(g);
}

/** One regular, standing on their own two feet with the worker's gestures. */
class Person {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer; private idle: THREE.AnimationAction; private chat: THREE.AnimationAction;
  private head: THREE.Object3D; private neck: THREE.Object3D; private faces: THREE.Mesh[] = [];
  private mood = { happy: 0, angry: 0 }; private talkW = 0; private blink = 2; private turnW = 0; private nod = 0; private t = Math.random() * 9;
  speaking = 0;
  /** How loud their voice is, when there is a real one. */
  loud: number | null = null; private open = 0;

  constructor(gltf: GLTF, worker: GLTF, movies: boolean) {
    const model = clone(gltf.scene), bone = (n: string) => { let b: THREE.Object3D | undefined; model.traverse((o) => { if (o.name.replace(/[^\w]/g, '') === `DEF${n}`) b = o; }); if (!b) throw new Error(`A customer has no bone "${n}"`); return b; };
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const src = m.material as THREE.MeshStandardMaterial;
      m.frustumCulled = false; src.metalness = 0;
      if (src.name === 'hair') { src.transparent = false; src.depthWrite = true; src.alphaTest = 0.42; src.alphaToCoverage = true; src.side = THREE.DoubleSide; src.roughness = 0.62; }
      if (m.morphTargetDictionary) this.faces.push(m);
    });
    this.root.add(model);
    this.head = bone('head'); this.neck = bone('neck');
    if (movies) { this.root.updateMatrixWorld(true); movieGlasses(this.faces.find((m) => (m.material as THREE.Material).name === 'body')!, this.head); }
    this.mixer = new THREE.AnimationMixer(model);
    const clip = (n: string) => worker.animations.find((a) => a.name === n)!, upper = (n: string) => !LEGS.test(n) && !FINGERS.test(n);
    this.idle = this.mixer.clipAction(part(clip('idle'), upper)); this.chat = this.mixer.clipAction(part(clip('talk'), upper));
    const hands = this.mixer.clipAction(part(clip('talk'), (n) => FINGERS.test(n)));
    this.idle.play(); this.chat.play(); hands.play(); hands.timeScale = 0;
  }
  private turn(b: THREE.Object3D, axis: THREE.Vector3, angle: number) {
    b.parent!.getWorldQuaternion(qa); qb.setFromAxisAngle(axis, angle);
    b.quaternion.premultiply(qa.clone().invert().multiply(qb).multiply(qa)); b.updateMatrixWorld(true);
  }
  update(dt: number, mood: 'calm' | 'happy' | 'angry', eye: THREE.Vector3 | null) {
    this.t += dt; this.speaking = Math.max(0, this.speaking - dt);
    this.mood.happy = damp(this.mood.happy, mood === 'happy' ? 1 : 0, 7, dt); this.mood.angry = damp(this.mood.angry, mood === 'angry' ? 1 : 0, 7, dt);
    this.talkW = damp(this.talkW, this.speaking > 0 ? 1 : 0, 6, dt);
    this.idle.weight = 1 - this.talkW; this.chat.weight = this.talkW;
    this.mixer.update(dt); this.root.updateMatrixWorld(true);
    // Eyes and head follow whoever they talk to.
    let turn = 0, nod = 0;
    if (eye) {
      this.head.getWorldPosition(va); va.y += 0.08;
      const dx = eye.x - va.x, dz = eye.z - va.z, face = Math.atan2(dx, dz) - this.root.rotation.y;
      turn = THREE.MathUtils.clamp(Math.atan2(Math.sin(face), Math.cos(face)), -1, 1); nod = THREE.MathUtils.clamp(Math.atan2(va.y - eye.y, Math.hypot(dx, dz)), -0.45, 0.45);
    }
    this.turnW = damp(this.turnW, turn, 5, dt); this.nod = damp(this.nod, nod, 5, dt);
    const yaw = this.root.rotation.y + this.turnW, side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    this.turn(this.neck, UP, this.turnW * 0.45); this.turn(this.head, UP, this.turnW * 0.5); this.turn(this.head, side, this.nod + this.mood.angry * 0.07);
    if ((this.blink -= dt) < -0.13) this.blink = 1.6 + Math.random() * 3.5;
    const wide = this.loud !== null ? this.loud : this.speaking > 0 ? Math.max(0, Math.sin(this.t * 17) * 0.5 + Math.sin(this.t * 11.3) * 0.45) * 0.8 : 0, open = this.open = damp(this.open, wide, 28, dt);
    const shape: Record<string, number> = { talk: open, happy: this.mood.happy * 0.85, angry: this.mood.angry, blink: this.blink < 0 ? 1 : 0 };
    for (const m of this.faces) for (const k in shape) { const i = m.morphTargetDictionary![k]; if (i !== undefined) m.morphTargetInfluences![i] = shape[k]; }
  }
}

/** The view through an open front door: a hallway worked out per pixel, and the door leaf swinging into it. */
function hallway(art: THREE.Texture) {
  return new THREE.ShaderMaterial({
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    uniforms: { uOpen: { value: 0 }, uKind: { value: 0 }, uDoor: { value: art }, uTint: { value: new THREE.Color() } },
    vertexShader: 'varying vec3 vP, vE; void main(){ vP = position; vE = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      uniform float uOpen, uKind; uniform sampler2D uDoor; uniform vec3 uTint; varying vec3 vP, vE;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vP - vE), lo = vec3(-.95, 0., -3.4), hi = vec3(1.05, 2.55, 0.), far = max((lo - vP) / d, (hi - vP) / d);
        if (d.z > 0.) d.z = -1e-3;
        float tx = d.x > 0. ? (hi.x - vP.x) / max(d.x, 1e-4) : (lo.x - vP.x) / min(d.x, -1e-4), ty = d.y > 0. ? (hi.y - vP.y) / max(d.y, 1e-4) : (lo.y - vP.y) / min(d.y, -1e-4), tz = (lo.z - vP.z) / d.z;
        float t = min(tx, min(ty, tz)); vec3 p = vP + d * t, n, c;
        if (t == ty && d.y < 0.) { n = vec3(0,1,0); float b = floor(p.x * 7.); c = vec3(.3, .17, .09) * (.75 + .4 * hash(vec2(b, floor(p.z * 1.1 + hash(vec2(b, 1.)))))); if (abs(p.x) < .42) { c = mix(vec3(.34, .06, .05), vec3(.5, .34, .13), step(.36, abs(p.x))); c *= .85 + .3 * hash(floor(p.xz * 60.)); } }
        else if (t == ty) { n = vec3(0,-1,0); c = vec3(.5, .47, .42); }
        else { n = t == tz ? vec3(0,0,1) : vec3(-sign(d.x),0,0); float u = t == tz ? p.x : p.z; c = uTint * (.9 + .12 * step(.5, fract(u * 5.)));
          if (p.y < .95) c = vec3(.36, .33, .28) * (.8 + .2 * step(.06, fract(u * 2.2))); if (abs(p.y - .95) < .03) c = vec3(.5, .46, .38);
          if (t == tz) { vec2 f = abs(p.xy - vec2(.08, 1.62)); if (f.x < .3 && f.y < .24) c = f.x < .25 && f.y < .19 ? mix(vec3(.1, .16, .3), vec3(.12, .3, .75), smoothstep(.13, .1, length((p.xy - vec2(.08, 1.6)) * vec2(1., 1.1)))) : vec3(.3, .2, .08); }
        }
        vec3 L = vec3(0., 2.25, -1.3) - p; float r = dot(L, L); float light = .1 + 1.5 * max(0., dot(n, normalize(L))) / (.35 + r);
        vec3 col = c * light * vec3(1.5, 1.02, .62);
        float a = uOpen * 1.9; vec2 dir = vec2(cos(a), -sin(a)), nrm = vec2(dir.y, -dir.x), h = vec2(-.55, 0.);      // the leaf turns around its left edge
        float dn = dot(d.xz, nrm), tl = abs(dn) < 1e-4 ? -1. : dot(h - vP.xz, nrm) / dn; vec3 q = vP + d * tl; float s = dot(q.xz - h, dir);
        if (tl > -1e-3 && tl < t && s > 0. && s < 1.1 && q.y < 2.24) { vec3 k = texture2D(uDoor, vec2((uKind + clamp(s / 1.1, .01, .99)) / 4., q.y / 2.24)).rgb; float face = max(0., dot(normalize(vec3(0., 2.25, -1.3) - q), vec3(nrm.x, 0., nrm.y) * -sign(dn))); col = k * (.25 + 1.3 * face) * vec3(1.2, .95, .7); }
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Opens the door when somebody knocks, and lets the customer step out onto the mat. */
export class Customers {
  private people: Person[];
  private hall: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private who = -1; private at = -1; private open = 0; private linger = 0; private mood: 'calm' | 'happy' | 'angry' = 'calm'; private said = '';
  /** Where their mouth is, for the voice. */
  readonly mouth = new THREE.Vector3();
  onDoor: (open: boolean, slam: boolean) => void = () => {};
  /** Says it out loud, and tells how long that takes. */
  onSpeak: (who: number, text: string) => number = (_, text) => 0.5 + text.length * 0.045;
  /** How loud they are right now. */
  loud: () => number | null = () => null;
  private slam = false;
  /** Pushes boxes off the doorstep when they come out. */
  private feet: ReturnType<Physics['walker']>; private spot = { x: 0, y: -30, z: 0 }; private away = true;
  /** Sold boxes, on their way into the hall. */
  private goods: { o: THREE.Object3D; from: THREE.Vector3 }[] = []; private drag = 0;

  constructor(assets: Assets, private town: Town, physics: Physics) {
    this.feet = physics.walker(0.24, 1.7);
    this.people = assets.people.map((g, i) => new Person(g, assets.worker, PEOPLE[i] === 'wes'));
    this.people.forEach((p) => { p.root.visible = false; town.scene.add(p.root); });
    this.hall = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.24).translate(0, 1.12, 0), hallway(town.doorArt));
    this.hall.visible = false; town.scene.add(this.hall);
  }
  /** Sends their pictures to the graphics card before anyone opens a door, so nothing hitches when they do. */
  warm(who: number, gl: THREE.WebGLRenderer) {
    this.people[who].root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; for (const t of [m?.map, m?.normalMap, m?.roughnessMap]) if (t) gl.initTexture(t); });
  }
  get visible() { return this.who >= 0; }
  get caster() { return { x: this.spot.x, y: CURB + 0.86, z: this.spot.z, yaw: 0, hx: 0.26, hy: 0.84, hz: 0.26 }; }
  /** For tests and pictures. */
  get state() { return { who: this.who, at: this.at, open: this.open, mood: this.mood }; }

  reset() { this.place(-1, -1); }
  /** The deal ended: say one more thing, then go back in. */
  leave(text: string, mood: 'happy' | 'angry') {
    if (this.who < 0) return;
    this.mood = mood; this.slam = mood === 'angry'; this.linger = Math.max(this.slam ? 1.5 : 2.6, this.speak(text) + 0.4);
  }
  /** These boxes go inside with them. */
  collect(boxes: THREE.Object3D[]) {
    this.drop();
    for (const b of boxes) { const o = b.clone(); o.visible = true; this.town.scene.add(o); this.goods.push({ o, from: o.position.clone() }); }
    this.drag = 0;
  }
  private drop() { this.goods.forEach((g) => g.o.removeFromParent()); this.goods = []; }
  /** One fixed step: feet that boxes and players can bump into. */
  step(me: Body, solid: boolean) {
    if (this.who < 0 || this.open < 0.4) { if (!this.away) { this.away = true; this.feet.setTranslation({ x: 0, y: -30, z: 0 }, true); } return; }
    if (this.away) { this.away = false; this.feet.setTranslation(this.spot, true); } else this.feet.setNextKinematicTranslation(this.spot);
    if (!solid) return;
    const dx = me.pos.x - this.spot.x, dz = me.pos.z - this.spot.z, d = Math.hypot(dx, dz), gap = 0.26 + PLAYER.radius - d;
    if (gap > 0 && Math.abs(me.pos.y - this.spot.y) < 1.6) { const f = this.town.frontDoors.get(this.at)!, k = d > 0.05 ? 1 / d : 0; me.nudge(k ? dx * k * gap : Math.sin(f.yaw) * gap, 0, k ? dz * k * gap : Math.cos(f.yaw) * gap); }
  }
  private speak(text: string) { this.said = text; return (this.people[this.who].speaking = this.onSpeak(this.who, text)); }
  private place(who: number, at: number) {
    this.people.forEach((p) => { p.root.visible = false; });
    this.who = who; this.at = at; this.open = 0; this.linger = 0; this.drag = 0; this.slam = false; this.said = '';
    this.hall.visible = who >= 0; this.drop();
    if (who < 0) { this.town.doorLight.power = 0; return; }
    const d = this.town.frontDoors.get(at)!, u = this.hall.material.uniforms, out = [Math.sin(d.yaw), Math.cos(d.yaw)];
    this.hall.position.set(d.x + out[0] * 0.058, CURB, d.z + out[1] * 0.058); this.hall.rotation.y = d.yaw;
    u.uKind.value = d.kind; (u.uTint.value as THREE.Color).setHSL((at * 0.27) % 1, 0.28, 0.42);
    Object.assign(this.town.doorLight, { x: d.x + out[0] * 1.5, y: 2.35, z: d.z + out[1] * 1.5 });
    this.people[who].root.rotation.y = d.yaw;
  }
  update(dt: number, night: Night, talker: THREE.Vector3 | null) {
    const deal = night.deal;
    if (deal && (deal.who !== this.who || deal.at !== this.at || this.linger > 0)) { this.place(deal.who, deal.at); this.onDoor(true, false); }
    if (this.who < 0) return;
    if (deal) { this.mood = deal.mood; if (deal.say !== this.said && this.open > 0.6) this.speak(deal.say); }
    else this.linger = Math.max(0, this.linger - dt);
    if (this.goods.length && this.linger < 0.35) {
      this.drag = Math.min(1, this.drag + dt / 0.75);
      const d = this.town.frontDoors.get(this.at)!, k = THREE.MathUtils.smoothstep(this.drag, 0, 1);
      this.goods.forEach((g, i) => { g.o.position.set(d.x - Math.sin(d.yaw) * (0.75 + i * 0.1), g.from.y, d.z - Math.cos(d.yaw) * (0.75 + i * 0.1)).lerp(g.from, 1 - k); });
      if (this.drag >= 1) this.drop();
    }
    const wide = !!deal || this.linger > 0 || this.goods.length > 0, was = this.open;
    this.open = THREE.MathUtils.clamp(this.open + dt * (wide ? 1.7 : this.slam ? -7 : -2.4), 0, 1);
    if (!wide && was > 0.05 && this.open <= 0.05) this.onDoor(false, this.slam);
    if (!wide && this.open <= 0) { this.place(-1, -1); return; }
    const d = this.town.frontDoors.get(this.at)!, k = THREE.MathUtils.smoothstep(this.open, 0, 1), p = this.people[this.who], step = -0.55 + 0.8 * THREE.MathUtils.smoothstep(this.open, 0.35, 1) * (1 - THREE.MathUtils.smoothstep(this.drag, 0, 0.6) * (this.goods.length || !wide ? 1 : 0));
    this.hall.material.uniforms.uOpen.value = k; this.town.doorLight.power = 3.6 * k;
    p.root.visible = this.open > 0.4 && step > -0.5;
    Object.assign(this.spot, { x: d.x + Math.sin(d.yaw) * step, y: CURB, z: d.z + Math.cos(d.yaw) * step });
    p.root.position.set(d.x + Math.sin(d.yaw) * step, CURB + 0.024, d.z + Math.cos(d.yaw) * step);
    p.loud = p.speaking > 0 ? this.loud() : null; p.update(dt, this.mood, talker);
    this.mouth.set(p.root.position.x, CURB + 1.55, p.root.position.z);
  }
}
