import * as THREE from 'three';
import './style.css';
import { BOXES, DOOR, DOOR_BUTTONS, LINE, NET, NIGHT, PHONE, PLAYER, POSTS, SPAWNS, STATIONS, VAN, VENT_SWITCH } from '../shared/config';
import { SnapshotBuffer, wrapAngle } from '../shared/interp';
import { FLAG, unpack, type Emote, type PeerInfo, type PlayerState, type ServerMsg, type WorldState } from '../shared/protocol';
import { bagWeight, canPour, grade, isFull, NAMES, newLine, offers, packed, poured, swirling, tasks, trayAt, vialAt, vialX, type Act, type Ingredient, type Line, type Note, type Post } from '../shared/line';
import { clock, needle, newNight, type Night, type NightEvent, type Order } from '../shared/night';
import { REGULARS } from '../shared/people';
import { ADDRESSES } from '../shared/town';
import { startFrame } from '../shared/start';
import { loadAssets } from './assets';
import { Sound } from './audio';
import { Avatar, CARRY, damp, FirstPersonArms, type Ride } from './avatar';
import { Customers } from './customers';
import { Input, type Action } from './input';
import { vialSpot } from './lab';
import { ITEM_GRIP, LineView } from './line';
import { Mirrors } from './mirrors';
import { Net } from './net';
import { Phone } from './phone';
import { GROUP, Physics, type Body } from './physics';
import { HANDS, Renderer } from './render';
import { onSettings, setPreset, settings } from './settings';
import { Sim } from './sim';
import { PUBLIC, Ui, type Meter } from './ui';
import { BoxViews, RollerDoor, VanView } from './van';
import type { Pusher } from './world/curtain';
import { Town } from './world/town';
import { CASTERS } from './world/town/light';
import { Warehouse } from './world/warehouse';

const STEP = 1 / 60;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = new Ui(), net = new Net(), input = new Input(canvas);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** Inside the warehouse walls? */
const indoors = (p: { x: number; z: number }) => p.x > DOOR.x - 0.15 && Math.abs(p.z) < 9.3;

async function boot() {
  const [assets, physics] = await Promise.all([loadAssets((k) => ui.progress(k)), Physics.create(), document.fonts.load('700 40px "Barlow Condensed"'), document.fonts.load('400 24px "Courier Prime"')]);
  const house = new Warehouse(assets, physics), town = new Town(assets, physics), view = new Renderer(canvas), camera = view.camera;
  const van = new VanView(assets), door = new RollerDoor(assets, physics, house.scene, town.scene);
  const sim = new Sim(physics, startFrame()), making = new LineView(assets, house), boxes = new BoxViews(making.bagging.make), mirrors = new Mirrors(van.root);
  const sound = new Sound({ fans: house.fanSpots, vat: house.vatSpot, clock: house.clockSpot, curtains: house.curtains.map((c) => c.mesh.position) });
  const customers = new Customers(assets, town, physics), phone = new Phone();
  house.scene.add(phone.root); house.scene.add(phone.theirs);
  town.scene.add(van.beam, van.beam.target);
  town.scene.traverse((o) => { if ((o as THREE.Light).isLight) o.layers.enable(HANDS); });
  /** Puts something in the world it stands in, so the right lamps light it. */
  const place = (o: THREE.Object3D, inside: boolean) => { const s = inside ? house.scene : town.scene; if (o.parent !== s) s.add(o); };

  const applySettings = () => {
    view.setFov(settings.fov); sound.setVolume(settings.volume);
    house.setGraphics(settings); town.setGraphics(settings); view.setGraphics(settings); mirrors.setGraphics(settings); making.fluid.setDetail(settings.detail);
  };
  onSettings(applySettings);
  applySettings();

  // ---- me ----
  const body: Body = physics.body(SPAWNS[0].x, 0, SPAWNS[0].z);
  const shadowSelf = new Avatar(assets.worker, true), arms = new FirstPersonArms(assets.worker);
  camera.add(arms.root);
  arms.root.add(boxes.mine, making.mine);
  boxes.mine.position.set(0, -0.52, -0.72);
  phone.mine.traverse((o) => o.layers.set(HANDS)); phone.mine.position.set(0.3, -0.1, -0.5); phone.mine.rotation.set(1.12, 0.12, 0.1); phone.mine.scale.setScalar(1.25); arms.root.add(phone.mine);
  camera.rotation.order = 'YXZ';
  const me = {
    /** Turned with the mouse. In a seat it is measured from the front of the van. */
    yaw: 0, pitch: 0, maskOn: true, mask: 1, fog: 0, effort: 0, eye: PLAYER.eye, dip: 0, phase: 0, prev: V(), bob: 0, lift: 0, side: 0,
    /** Carried along by the van. */
    aboard: false, local: V(), localPrev: V(),
    /** A box we let go of, while the server still says we hold it. */
    letGo: -1, charge: 0, charging: false, map: false,
    /** The machine we stand at, since when, and whether we just left it but the server has not heard yet. */
    post: null as Post | null, postT: 0, leaving: false,
    /** What our hands do there. `speed` is how fast the paddle moves, `since` when the button went down. */
    work: { x: 0, y: 0, on: false, slide: 0, speed: 0, pace: 0, moved: 0, since: 0, held: 0 },
    /** What we hold is tipped over the vat: how much was in it, and when it went back up. */
    tip: { full: -1, end: 0 },
    /** At the chemistry bench: vials already in, the way we turn to face the next one, and whether A or D was down. */
    lab: { got: 0, face: null as number | null, key: 0 },
  };

  // ---- the other one ----
  const other = {
    avatar: new Avatar(assets.worker), buf: new SnapshotBuffer(NET.interpDelayMs, NET.maxExtrapolateMs), info: null as PeerInfo | null,
    state: null as PlayerState | null, tag: ui.tag('name'), wasAir: false, head: V(), aboard: false, carrier: new THREE.Group(),
    /** Where they are in the world, also when they ride along. */
    at: V(), yaw: 0,
  };
  other.avatar.root.visible = false;
  other.carrier.add(other.avatar.root);
  other.avatar.onStep = (v) => { if (other.state && other.avatar.root.visible) sound.step(v, other.at); };
  const mineCarrier = new THREE.Group();
  mineCarrier.add(shadowSelf.root);
  place(other.carrier, true); place(mineCarrier, true); place(van.root, true); place(camera, true);
  boxes.boxes.forEach((b) => place(b, true));

  let world: WorldState = {
    fans: true, air: 1, paused: false, solo: false, door: false, back: false, lights: false, host: 0, seats: [-1, -1],
    held: BOXES.home.map(() => -1),
  };
  let night: Night = newNight();
  /** When we picked up the phone, when the door opened for us, and where the needle was when we asked. */
  const talk = { answered: 0, opened: 0, key: '', since: 0, stop: null as number | null, asked: 0 };
  /** Boxes a customer took, hidden until they turn up at home again. */
  const taken = BOXES.home.map(() => 0);
  const warmed = new Set<number>();
  let restart = false;
  let line: Line = newLine(), lineKey = '', drainAt = 0;
  let peers: PeerInfo[] = [], inGame = false, sendT = 0, simT = 0, horn = -1;
  const marks = [0, 1].map(() => ({ el: ui.tag('mark'), pos: V(), until: 0 }));
  const seatOf = (slot: number) => (slot < 0 ? -1 : world.seats.indexOf(slot));
  const mySeat = () => (inGame ? seatOf(net.slot) : -1);
  const holding = () => { const id = inGame ? world.held.indexOf(net.slot) : -1; return id === me.letGo ? -1 : id; };
  const hand = () => (inGame && net.slot >= 0 ? line.hands[net.slot] : null);
  /** The box standing on the packing table, or -1. */
  const atScale = () => { const s = STATIONS.box; return world.held.findIndex((h, i) => { const p = sim.boxAt(i); return h < 0 && Math.hypot(p.x - s.x, p.z - s.z) < 0.5 && Math.abs(p.y - s.y) < 0.35; }); };
  const vanYaw = () => Sim.yaw(sim.view.van.quat);
  /** The van's speed at a point on it, turning included. */
  const vanSpeedAt = () => V(sim.velocity.x, sim.velocity.y, sim.velocity.z);

  const spawn = (slot: number, last: PlayerState | null) => {
    const s = SPAWNS[slot] ?? SPAWNS[0];
    if (last && last.flags & FLAG.aboard) last = null;
    body.place(last?.x ?? s.x, (last?.y ?? s.y) + 0.02, last?.z ?? s.z);
    me.prev.copy(body.pos as THREE.Vector3); me.aboard = false;
    me.yaw = last?.yaw ?? s.yaw; me.pitch = last?.pitch ?? 0;
    me.maskOn = !((last?.flags ?? 0) & FLAG.maskOff); me.mask = me.maskOn ? 1 : 0;
  };
  const setPeers = (p: PeerInfo[]) => {
    const was = other.info;
    peers = p;
    other.info = p.find((x) => x.slot !== net.slot) ?? null;
    const now = other.info;
    if (now?.connected && !was?.connected) { other.buf.clear(); ui.notice(`${now.name} ${was ? 'is back' : 'clocked in'}`); sound.notify(true); }
    if (was?.connected && !now?.connected) { ui.notice(`${was.name} dropped. The night is paused.`, 5); sound.notify(false); }
    if (!now?.connected) { other.buf.clear(); other.avatar.root.visible = false; other.state = null; }
    ui.room(net.code, peers, net.slot, world.solo);
  };
  const friend = () => other.info?.name ?? 'Your friend';

  /** Getting out: the first free spot around the van. */
  const stepOut = (seat: number) => {
    const s = seat === 1 ? 1 : -1, at = sim.now, speed = sim.velocity.length(), middle = sim.toWorld(V(0, 1.2, 0), at);
    for (const l of [V(s * 1.45, 0, -0.7), V(-s * 1.45, 0, -0.7), V(s * 1.45, 0, 1.2), V(-s * 1.45, 0, 1.2), V(0, 0, 3.6), V(0, 0, -3.6)]) {
      const p = sim.toWorld(l, at), to = V(p.x - middle.x, 0, p.z - middle.z), d = to.length();
      if (physics.ray(middle, to.divideScalar(d || 1), d + 0.3, undefined, GROUP.ground) !== null) continue;
      const from = V(p.x, Math.max(p.y, at.pos.y) + 1.6, p.z), down = physics.ray(from, V(0, -1, 0), 5, undefined, GROUP.ground);
      if (down === null || !physics.free(p.x, from.y - down, p.z, body.collider)) continue;
      body.place(p.x, from.y - down + 0.02, p.z);
      if (speed > 3) { body.shove(sim.velocity.x * 0.85, 2.2, sim.velocity.z * 0.85); sound.land(0.8); }
      return;
    }
    body.place(at.pos.x, at.pos.y + 2.7, at.pos.z);
  };
  /** Follows seat changes, whoever asked for them. */
  const seatChanged = (was: number, now: number) => {
    if (was === now) return;
    if (now >= 0) {
      if (was < 0) { me.yaw = 0; me.pitch = -0.08; sound.clunk(sim.now.pos, true); }
      body.solid = false; me.aboard = false;
    } else {
      body.solid = true;
      me.yaw = wrapAngle(me.yaw + Sim.yaw(sim.now.quat));
      stepOut(was); me.prev.copy(body.pos as THREE.Vector3);
      sound.clunk(sim.now.pos, true);
      me.map = false;
    }
  };
  const setWorld = (w: WorldState, by?: number) => {
    const old = world, seat = mySeat(), them = by !== undefined && by !== net.slot;
    world = w;
    if (w.held.indexOf(net.slot) !== me.letGo) me.letGo = -1;
    if (inGame) {
      if (w.fans !== old.fans) { sound.lever(VENT_SWITCH); if (them) ui.notice(`${friend()} switched the fans ${w.fans ? 'on' : 'off'}`); }
      if (w.door !== old.door) { sound.button(DOOR_BUTTONS[indoors(body.pos) ? 0 : 1]); if (them) ui.notice(`${friend()} is ${w.door ? 'opening' : 'closing'} the roller door`); }
      if (w.back !== old.back) sound.clunk(sim.toWorld(VAN.back), !w.back);
      if (w.lights !== old.lights) sound.button(sim.now.pos);
      const s = other.info?.slot ?? -1, a = old.seats.indexOf(s), b = w.seats.indexOf(s);
      if (s >= 0 && a !== b) { sound.clunk(sim.now.pos, true); if (b === 0) ui.notice(`${friend()} is driving`); }
      w.held.forEach((h, i) => { if ((h >= 0) !== (old.held[i] >= 0)) sound.box(0.2, sim.boxAt(i)); });
      if (old.solo && !w.solo) ui.room(net.code, peers, net.slot, false);
    }
    seatChanged(seat, mySeat());
    sim.setHeld(w.held); sim.setBack(w.back); sim.setHost(net.slot < 0 || w.host === net.slot);
    if (w.seats[0] < 0) horn = -1;
  };

  // ---- the night ----
  /** Are we the one on the phone, or at the door? */
  const onPhone = () => inGame && !!night.call && night.call.by === net.slot;
  const atDoor = () => inGame && !!night.deal && night.deal.by === net.slot;
  /** Full boxes on a doormat, best first: the ones the customer will look at. */
  const onMat = (at: number) => { const a = ADDRESSES[at]; return world.held.flatMap((h, i) => { const p = sim.boxAt(i); return h < 0 && p.y < 1.6 && packed(line.packs[i]) && Math.hypot(p.x - a.x, p.z - a.z) < NIGHT.mat ? [i] : []; }).sort((a, b) => line.packs[b].q / line.packs[b].n - line.packs[a].q / line.packs[a].n); };
  const setNight = (n: Night, fresh = false) => {
    const old = night;
    night = n;
    if (!inGame) return;
    ui.night(n);
    for (const o of n.orders) if (!warmed.has(o.who)) { warmed.add(o.who); customers.warm(o.who, view.gl); }
    if (n.call) void sound.cast(n.call.who);
    if (n.deal) void sound.cast(n.deal.who);                          // joined in the middle of a talk
    if (n.call && n.call.by >= 0 && old.call?.by !== n.call.by) {
      if (n.call.by === net.slot) { talk.answered = performance.now(); sound.say('phone', n.call.who, n.call.say, null); }
      else if (indoors(eyePos)) sound.say('phone', n.call.who, n.call.say, { x: other.at.x, y: other.at.y + 1.6, z: other.at.z }, 0.16);      // tinny, out of a friend's phone
    }
    if (old.call && old.call.by >= 0 && (!n.call || n.call.by < 0)) sound.hush('phone');
    if (n.deal?.by === net.slot && old.deal?.order !== n.deal.order) talk.opened = performance.now();
    if (fresh) return;
    if (n.n !== old.n) {                                              // back to 2:13
      spawn(net.slot, null); me.post = null; me.leaving = false; me.map = false; me.letGo = -1; me.charging = false; ui.map(false); taken.fill(0);
      ui.screen(input.active ? 'playing' : 'paused');
      if (restart) void input.lock(); else ui.notice(`${friend()} started a new night`, 5);
      restart = false;
      return;
    }
    const o = n.orders.find((x) => !old.orders.some((y) => y.id === x.id));
    if (o) ui.notice(`${REGULARS[o.who].name}, ${ADDRESSES[o.at].label}. Be there by ${clock(o.due)}`, 5);
    if (n.phase === 'over' && old.phase !== 'over') { sound.morning(n.cash >= n.target); finish(); }
  };
  /** Six o'clock: put everything down and look at the books. */
  const finish = () => { release1(); setHorn(false); me.map = false; ui.map(false); ui.results(night); input.unlock(); ui.screen('over'); };
  const onEvent = (k: NightEvent, who: number, v = 0) => {
    const name = REGULARS[who]?.name, r = REGULARS[who], deal = night.deal;
    switch (k) {
      case 'taken': sound.hangUp(PHONE); break;
      case 'refused': sound.hangUp(PHONE); ui.notice(`${name} will call somebody else`); break;
      case 'missed': if (indoors(eyePos)) sound.hangUp(PHONE); ui.notice(`${name} hung up`); break;
      case 'empty': ui.notice('Put full boxes on the mat, then knock', 4); break;
      case 'hit': case 'great': case 'miss': case 'final': sound.haggle(k); break;
      case 'sold':
        sound.cash(); ui.notice(`${name} paid $${v}`, 4);
        if (deal) { const ids = onMat(deal.at).slice(0, deal.boxes); customers.collect(ids.map((i) => boxes.boxes[i])); ids.forEach((i) => { taken[i] = performance.now() + 1500; }); }
        customers.leave(r.deal, 'happy'); night = { ...night, deal: null }; break;
      case 'walked': ui.notice(`${name} shut the door on you. The candy is still yours`, 5); customers.leave(r.walk, 'angry'); night = { ...night, deal: null }; break;
      case 'late': ui.notice(`${name} is still waiting. Late boxes pay less`, 5); sound.notify(false); break;
      case 'stood': ui.notice(`Too late. ${name} went to bed`, 5); sound.notify(false); break;
      case 'gone': setTimeout(() => { if (inGame) ui.notice(`${name} will not call again tonight`, 5); }, 3000); break;
    }
  };
  /** Asks for more, with the needle where it is right now. */
  const ask = () => {
    const d = night.deal;
    if (!d || !d.zone || talk.stop !== null) return;
    const now = performance.now(), at = needle((now - talk.since) / 1000, d.speed);
    if (now - talk.opened < 350) return;                               // still the click from before
    talk.stop = at; talk.asked = now;
    net.send({ t: 'haggle', do: 'push', v: Math.round(at * 1000) / 1000 });
  };

  // ---- the production line ----
  const NOTES: Record<Note, [text: string, seconds: number]> = {
    dirty: ['Dirty gloves in the candy. Suit up first', 4], mask: ['You breathed on the candy. Respirator on (R)', 4], extra: ['One scoop too many. The candy will taste of it', 4],
    boil: ['The vat boiled over', 5], jam: ['The stirring motor jammed', 4], cooked: ['Cooked. Shut the gas and pour', 5], spill: ['Spilling! That lane is full', 2.5], steady: ['Someone has to hold the tray first', 3],
    ready: ['A tray has set', 3], hard: ['A tray is going hard on the rack', 4], batch: ['Vat empty. The next recipe is on the screen', 4], returned: ['Candy gear stays in the building', 3], unfinished: ['Nobody wants a half-empty box', 4], bag: ['', 0], packed: ['', 0], vial: ['', 0],
    fizz: ['Wrong vial. It fizzed over, so start again', 4], brewed: ['A bottle of Regret Extract. Pour it into the vat', 4],
  };
  const onNote = (k: Note, slot: number, v = 0) => {
    const at = { boil: STATIONS.vat, jam: STATIONS.motor, cooked: STATIONS.vat, spill: STATIONS.spout, steady: STATIONS.spout, ready: STATIONS.rack[1], hard: STATIONS.rack[1], bag: STATIONS.table, packed: STATIONS.box, batch: STATIONS.vat, vial: POSTS.lab.at, fizz: POSTS.lab.at, brewed: POSTS.lab.at }[k as string] ?? (slot === net.slot || slot < 0 ? eyePos : other.at);
    sound.line(k, at);
    if (k === 'fizz') making.lab.fizz();
    if (k === 'vial') return;
    const near = indoors(eyePos), who = slot >= 0 && slot !== net.slot;
    if (k === 'bag') { if (!who) ui.notice(Math.abs(v - LINE.bag.grams) <= LINE.bag.good ? `${v} g. Spot on` : v > LINE.bag.grams ? `${v} g. Too generous` : `${v} g. That is a light bag`, 1.6); return; }
    if (k === 'packed') { ui.notice(`Box packed, grade ${grade(v)}. Ready for the van`, 4); return; }
    if (who && (k === 'dirty' || k === 'mask' || k === 'extra' || k === 'returned' || k === 'steady' || k === 'fizz' || k === 'brewed')) { if (near && k !== 'returned' && k !== 'steady' && k !== 'brewed') ui.notice(`${friend()}: ${NOTES[k][0].toLowerCase()}`, 3); return; }
    ui.notice(...NOTES[k]);
  };
  const setLine = (l: Line) => {
    const old = line, slot = net.slot;
    line = l;
    if (!inGame || slot < 0) return;
    if (l.posts[slot] === null) me.leaving = false;
    const now = me.leaving ? null : l.posts[slot];
    if (now !== me.post) {
      me.post = now; me.postT = 0;
      Object.assign(me.work, { x: now === 'stir' ? 0.35 : 0, y: now === 'stir' ? 0.6 : 0, on: false, slide: now === 'tray' || now === 'tap' ? l.slide : 0, speed: 0, pace: 0, moved: 0, held: 0 });
    }
    if (l.hands[slot] !== old.hands[slot]) { me.work.on = false; me.tip.full = -1; }
    l.clean.forEach((c, i) => { if (c && !old.clean[i]) sound.line('gloves', STATIONS.suit); });
    l.hands.forEach((h, i) => { if (h !== old.hands[i]) { const at = i === slot ? eyePos : other.at; sound.line(typeof (h ?? old.hands[i]) === 'number' ? 'tray' : h === null && l.phase === 'mix' && JSON.stringify(l.have) !== JSON.stringify(old.have) ? 'tip' : 'take', at); } });
    if (l.clamp === 'on' && old.clamp !== 'on') sound.line('tray', STATIONS.motor);
    arms.setClean(l.clean[slot]); if (other.info) other.avatar.setClean(l.clean[other.info.slot]);
  };
  const use = (act: Act, n: number) => {
    if (pouring()) release1();
    if (act === 'drain' && performance.now() - drainAt > 3000) { drainAt = performance.now(); ui.notice('Press E again to pour this batch down the drain', 3); return; }
    if (act === 'post' && n < 0) { sendWork(true); me.leaving = true; me.post = null; }
    net.send({ t: 'do', act, n });
  };
  /** Tells the server what our hands do at a post. */
  const sendWork = (stop = false) => {
    const w = me.work, p = me.post;
    if (!p && typeof hand() !== 'string' && !stop) return;
    if (stop) w.on = false;
    if (world.paused) { lineKey = ''; return; }        // the server ignores us now, so say it again afterwards
    const v = p === 'stir' || p === 'lab' ? w.speed : p === 'valve' ? (stop ? 0 : THREE.MathUtils.clamp(input.moveX - input.moveZ, -1, 1)) : p === 'scale' || !p ? w.held : 0, x = p === 'stir' || p === 'lab' ? w.x : w.slide;
    const m = { t: 'work' as const, x: Math.round(x * 100) / 100, y: Math.round(w.y * 100) / 100, on: w.on, v: Math.round(v * 1000) / 1000 }, key = JSON.stringify(m) + p;
    if (key !== lineKey) { lineKey = key; net.send(m); }
  };
  /** One fixed step at a machine. */
  const atPost = (p: Post) => {
    const w = me.work, s = POSTS[p], dx = s.x - body.pos.x, dz = s.z - body.pos.z, d = Math.hypot(dx, dz), k = Math.min(1, d * 3) / (d || 1);
    body.step(STEP, { x: dx * k, z: dz * k, sprint: false, crouch: false, jump: false });
    me.postT += STEP;
    if (me.postT < 0.45 || p === 'stir') { me.yaw += wrapAngle(s.yaw - (p === 'stir' ? w.x * 0.1 : 0) - me.yaw) * 0.12; me.pitch += (s.pitch + (p === 'stir' ? w.y * -0.05 : 0) - me.pitch) * 0.12; }
    if (p === 'lab') {
      const { got } = line.lab, n = LINE.lab.vials.length, aim = (i: number) => Math.atan2(vialSpot(i).x - s.x, s.z - vialSpot(i).z) * -0.45;
      if (got.length !== me.lab.got) { me.lab.got = got.length; w.on = false; if (swirling(line)) Object.assign(w, { x: 0.35, y: 0.6, speed: 0, pace: 0, moved: 0 }); }
      if (!swirling(line)) {
        w.speed = 0;
        const key = Math.sign(input.moveX), free = Array.from({ length: n }, (_, i) => i).filter((i) => !got.includes(i));
        if (key && key !== me.lab.key && !w.on) { const at = vialAt(w.x), next = key > 0 ? free.find((i) => i > at) : [...free].reverse().find((i) => i < at); if (next !== undefined) me.lab.face = aim(next); }
        me.lab.key = key;
        if (me.lab.face !== null) { me.yaw += wrapAngle(me.lab.face - me.yaw) * 0.25; if (Math.abs(wrapAngle(me.lab.face - me.yaw)) < 0.01) me.lab.face = null; }
        if (!w.on && free.length) w.x = vialX(free.reduce((a, b) => (Math.abs(wrapAngle(aim(b) - me.yaw)) < Math.abs(wrapAngle(aim(a) - me.yaw)) ? b : a)));
        return;
      }
    }
    if (p === 'stir' || p === 'lab') {
      if (p === 'lab') me.yaw += wrapAngle(0 - me.yaw) * 0.08;
      const mx = input.moveX, mz = input.moveZ, l = Math.hypot(mx, mz) || 1; stirBy((mx / l) * 4.5 * STEP, (mz / l) * 4.5 * STEP);
    } else if (p === 'tray' || (p === 'tap' && line.alone)) w.slide = THREE.MathUtils.clamp(w.slide + (input.moveX - (p === 'tap' ? input.moveZ : 0)) * LINE.pour.slide * STEP, -1, 1);
  };
  /** Moves the paddle, which stays inside the vat. */
  const stirBy = (dx: number, dy: number) => {
    const w = me.work, x = w.x + dx, y = w.y + dy, l = Math.max(1, Math.hypot(x, y));
    w.moved += Math.hypot(x / l - w.x, y / l - w.y); w.x = x / l; w.y = y / l;
  };
  /** Holding something the vat can take, and close enough to pour it in? */
  const atVat = () => {
    const v = STATIONS.vat, dx = v.x - body.pos.x, dz = v.z - body.pos.z, d = Math.hypot(dx, dz);
    return !me.post && canPour(line, net.slot) && d < 1.95 && (-Math.sin(me.yaw) * dx - Math.cos(me.yaw) * dz) / d > 0.7;
  };
  const pouring = () => me.work.on && !me.post && typeof hand() === 'string';
  /** Scoops of what we pour that are in the vat, by our own clock. */
  const inVat = (i: Ingredient) => {
    const { full, end } = me.tip, w = me.work, now = performance.now();
    if (full < 0 || (!w.on && now - end > 900)) return line.have[i];
    return line.have[i] - (full - line.left[net.slot]) + Math.min(full, poured(i, w.on ? (now - w.since) / 1000 : w.held));
  };
  /** One fixed step of leaning over the vat. */
  const overVat = () => {
    const w = me.work, v = STATIONS.vat, dx = v.x - body.pos.x, dz = v.z - body.pos.z, d = Math.hypot(dx, dz), k = d > 1.22 ? Math.min(1, (d - 1.2) * 3) / d : 0, t = (performance.now() - w.since) / 1000;
    body.step(STEP, { x: dx * k, z: dz * k, sprint: false, crouch: false, jump: false });
    if (t < 0.5) { me.yaw += wrapAngle(Math.atan2(-dx, -dz) - me.yaw) * 0.12; me.pitch += (-0.5 - me.pitch) * 0.1; }
    const i = hand() as Ingredient;
    if (!canPour(line, net.slot) || poured(i, t) >= me.tip.full + 0.02) release1();
  };
  /** The number to watch at each post. */
  const reading = (): Meter | null => {
    const h = hand();
    if (typeof h === 'string' && (pouring() || atVat() || performance.now() - me.tip.end < 900)) {
      const need = line.recipe[h], have = inVat(h), slack = LINE.recipe.slack, top = need + 1.5;
      return { title: `${have.toFixed(1)} of ${need} ${NAMES[h]}`, value: have / top, from: Math.max(0, need - slack) / top, to: (need + slack) / top, text: have > need + slack ? 'Too much. That costs quality' : have >= need - slack ? 'Spot on. No more of that' : `Hold click to pour, let go at ${need}` };
    }
    const w = me.work, under = line.trays[trayAt(line, 'spout')], lane = Math.min(2, Math.max(0, Math.floor(((w.slide + 1) / 2) * 3)));
    switch (me.post) {
      case 'stir': return { title: line.phase === 'mix' && line.heat < 0.05 ? 'Waiting for the gas' : 'Stirring', value: w.speed, from: 0.7, to: 1, text: 'Move the mouse in circles' };
      case 'valve': { const top = 1.1; return { title: line.heat > LINE.heat.high ? 'Too hot' : line.phase === 'pour' ? 'Done. Shut the gas' : line.heat < LINE.heat.low ? 'Too cold to cook' : 'Cooking', value: line.heat / top, from: LINE.heat.low / top, to: LINE.heat.high / top, text: `Gas ${Math.round(line.gas * 100)}%. The needle follows slowly` }; }
      case 'tap': return line.alone ? { title: under && isFull(under) ? 'Tray full. Let go and take it' : 'Pouring', lanes: under?.lanes ?? [0, 0, 0], lane, text: 'Fill all three' } : { title: line.posts.includes('tray') ? 'Listen to whoever holds the tray' : 'Someone has to hold the tray' };
      case 'tray': return { title: under && isFull(under) ? 'Tray full' : 'Slide the tray', lanes: under?.lanes ?? [0, 0, 0], lane, text: 'You see the lanes, they do not. Say when to stop' };
      case 'lab': return swirling(line) ? { title: 'Swirl it', value: line.lab.swirl, from: 0.97, to: 1, text: 'Move the mouse in circles' }
        : { title: LINE.lab.vials[vialAt(w.x)], value: line.lab.dose, from: 0.97, to: 1, text: `Vial ${line.lab.got.length + 1} of ${LINE.lab.order}. The order is on the card` };
      case 'scale': { const g = w.on ? bagWeight((performance.now() - w.since) / 1000, line.flow) : 0, top = 400, { grams, good } = LINE.bag; return { title: `${g} g`, value: g / top, from: (grams - good) / top, to: (grams + good) / top, text: 'Hold click, let go at 250 g' }; }
      default: return null;
    }
  };

  net.onMessage = (m: ServerMsg) => {
    switch (m.t) {
      case 'joined': {
        const fresh = !inGame;
        inGame = true;
        // After a short drop we never left our own screen, so stay where we are.
        if (fresh) { night = m.night; sim.load(m.sim); door.open = m.world.door ? 1 : 0; spawn(m.slot, m.last ? unpack(m.last) : null); }
        setWorld(m.world); me.leaving = false; setLine(m.line); setNight(m.night, fresh);
        if (night.phase === 'over') finish(); else if (fresh) { ui.screen('paused'); void input.lock(); } else ui.notice('Back online');
        history.replaceState(null, '', m.world.solo ? cleanUrl() : `?room=${m.code}`);
        setPeers(m.peers);
        break;
      }
      case 'peers': setPeers(m.peers); break;
      case 's': {
        const s = unpack(m.s), aboard = !!(s.flags & FLAG.aboard);
        if (aboard !== other.aboard) {                              // same spot, now measured from the van, or the other way round
          const yaw = vanYaw();
          other.buf.rebase((o) => {
            const p = aboard ? sim.toLocal(o, sim.view.van) : sim.toWorld(o, sim.view.van);
            return { ...o, x: p.x, y: p.y, z: p.z, yaw: o.yaw + (aboard ? -yaw : yaw) };
          });
          other.aboard = aboard;
        }
        other.buf.push(s, performance.now());
        break;
      }
      case 'sim': sim.receive(m.f, performance.now()); break;
      case 'put': if (sim.host) sim.put(m.boxes, m.van); break;
      case 'horn': horn = m.on ? m.slot : -1; break;
      case 'night': setNight(m.night); break;
      case 'event': onEvent(m.k, m.who, m.v); break;
      case 'emote': other.avatar.play(m.e); break;
      case 'mark': showMark(m.slot, V(...m.p)); break;
      case 'world': setWorld(m.world, m.by); break;
      case 'line': setLine(m.line); break;
      case 'note': onNote(m.k, m.slot, m.v); break;
    }
  };
  net.onFail = (e) => { stop(); input.unlock(); ui.screen('clockin'); ui.fail(e); };
  net.onStatus = (s) => {
    if (s === 'reconnecting') { ui.notice('Lost the connection. Trying again.', 60); other.avatar.root.visible = false; }
    if (s === 'online' || s === 'offline') ui.busy(false);
  };
  /** Back to the menu: an empty warehouse with everything in its place. */
  const stop = () => {
    inGame = false; body.solid = true; me.aboard = me.map = false; me.letGo = -1; me.charging = false; me.post = null; me.leaving = false; horn = -1; line = newLine(); arms.setClean(false); ui.todo([]); ui.meter(null);
    peers = []; other.info = null; other.buf.clear(); other.state = null; other.aboard = false; other.avatar.root.visible = false;
    world = { ...world, paused: false, door: false, back: false, lights: false, fans: true, seats: [-1, -1], held: BOXES.home.map(() => -1) };
    sim.setHeld(world.held); sim.setBack(false); sim.setHost(true); sim.put([], undefined); sim.load(startFrame());
    door.open = 0; night = newNight(); ui.night(null); ui.call(null); ui.deal(null); ui.drive(null); customers.reset(); sound.hush('door'); sound.hush('phone'); taken.fill(0); restart = false; ui.map(false); ui.charge(0); ui.hint([]);
  };
  sim.setHost(true);

  // ---- menus ----
  const cleanUrl = () => location.pathname + (PUBLIC ? `?public=${encodeURIComponent(PUBLIC)}` : '');
  const begin = (name: string, code: string, solo = false) => { sound.start(); sound.setVolume(settings.volume); ui.error(''); ui.busy(true); net.start(name, code, solo); };
  ui.onSolo = (n) => begin(n, '', true);
  ui.onCreate = (n) => begin(n, '');
  ui.onJoin = (n, c) => begin(n, c);
  ui.onResume = () => { sound.start(); void input.lock(); };
  ui.onInvite = () => net.send({ t: 'open' });
  ui.onVanHome = () => net.send({ t: 'van', do: 'home' });
  ui.onAgain = () => { restart = true; net.send({ t: 'again' }); };
  ui.onLeave = () => { net.leave(); stop(); history.replaceState(null, '', cleanUrl()); ui.screen('clockin'); };
  input.onWaiting = (on) => { if (inGame) ui.resuming(on); };
  input.onLock = (locked) => {
    if (!inGame) return;
    if (night.phase === 'over') { if (locked) input.unlock(); else ui.screen('over'); return; }
    ui.screen(locked ? 'playing' : 'paused');
    if (locked) canvas.focus(); else { me.charging = false; setHorn(false); release1(); }
    if (world.solo) net.send({ t: 'pause', on: !locked });
  };

  // ---- controls ----
  /** Lets go of the button at a post. */
  const release1 = () => { const w = me.work; if (!w.on) return; w.on = false; me.tip.end = performance.now(); w.held = (performance.now() - w.since) / 1000; sendWork(); };
  input.onLook = (dx, dy) => {
    if (me.post === 'stir' || (me.post === 'lab' && swirling(line))) { const k = 0.0052 * settings.sensitivity; stirBy(dx * k, dy * k); return; }
    const k = 0.0021 * settings.sensitivity;
    if (Math.abs(dx) > 1) me.lab.face = null;
    me.yaw -= dx * k;
    if (mySeat() >= 0) me.yaw = THREE.MathUtils.clamp(me.yaw, -2.5, 2.5);
    if (me.post) { const y = POSTS[me.post].yaw; me.yaw = y + THREE.MathUtils.clamp(wrapAngle(me.yaw - y), -1.7, 1.7); }
    me.pitch = THREE.MathUtils.clamp(me.pitch - dy * k * (settings.invertY ? -1 : 1), -1.5, 1.5);
    arms.look(dx, dy);
  };
  const eyePos = V(), lookDir = V();
  interface Use { at: { x: number; y: number; z: number }; text: string; reach: number; aim: number; run: () => void }
  /** What E would do right now: the best thing under the crosshair. */
  const target = (): Use | null => {
    const seat = mySeat(), box = holding() >= 0, full = box || hand() !== null;
    if (atDoor()) return { at: eyePos, text: '', reach: 9, aim: -1, run: () => { if (performance.now() - talk.opened > 600) net.send({ t: 'haggle', do: 'take', v: 0 }); } };      // not the second half of a double tap
    if (onPhone()) return { at: eyePos, text: '', reach: 9, aim: -1, run: () => { if (performance.now() - talk.answered > 350) net.send({ t: 'phone', do: 'yes' }); } };
    if (me.post) return { at: eyePos, text: '', reach: 9, aim: -1, run: () => use('post', -1) };
    if (seat >= 0) return { at: eyePos, text: '', reach: 9, aim: -1, run: () => net.send({ t: 'seat', seat: -1 }) };
    const list: Use[] = [
      { at: VENT_SWITCH, reach: VENT_SWITCH.reach, aim: 0.88, text: world.fans ? 'Switch the fans off' : 'Switch the fans on', run: () => net.send({ t: 'fans', on: !world.fans }) },
      { at: DOOR_BUTTONS[indoors(body.pos) ? 0 : 1], reach: VAN.reach, aim: 0.88, text: world.door ? 'Close the roller door' : 'Open the roller door', run: () => net.send({ t: 'door', on: !world.door }) },
      { at: sim.toWorld(VAN.back, sim.view.van), reach: VAN.reach, aim: 0.8, text: world.back ? 'Close the back doors' : 'Open the back doors', run: () => net.send({ t: 'van', do: 'back' }) },
    ];
    if (night.call && night.call.by < 0 && indoors(body.pos)) list.push({ at: PHONE, reach: PHONE.reach, aim: 0.8, text: 'Answer the phone', run: () => net.send({ t: 'phone', do: 'answer' }) });
    if (!me.aboard && !night.deal && night.phase === 'on') for (const o of night.orders) { const f = town.frontDoors.get(o.at)!, n = Math.min(o.boxes, onMat(o.at).length); list.push({ at: { x: f.x, y: 1.5, z: f.z }, reach: NIGHT.talk, aim: 0.75, text: n ? `Knock, with ${n} of ${o.boxes} on the mat` : `Knock. ${o.boxes > 1 ? `They want ${o.boxes} full boxes` : 'They want a full box'} on the mat`, run: () => { sound.knock({ x: f.x, y: 1.4, z: f.z }); net.send({ t: 'knock', order: o.id }); } }); }
    if (!full && !me.aboard) {
      const side = sim.toLocal(body.pos).x;
      VAN.doors.forEach((d, i) => { if (world.seats[i] < 0 && side * d.x > 0) list.push({ at: sim.toWorld(d, sim.view.van), reach: VAN.reach, aim: 0.7, text: i ? 'Get in as co-driver' : 'Drive the van', run: () => net.send({ t: 'seat', seat: i }) }); });
      if (sim.upright < 0.6 && sim.now.pos.distanceTo(eyePos) < 4.5) list.push({ at: sim.toWorld(V(0, 1, 0), sim.view.van), reach: 4.5, aim: 0.5, text: 'Put the van back on its wheels', run: () => net.send({ t: 'van', do: 'flip' }) });
    }
    if (!me.leaving && indoors(body.pos)) for (const o of offers(line, net.slot, box, atScale())) list.push({ at: o.at, reach: LINE.reach + 0.25, aim: o.at.y < 0.6 ? 0.9 : 0.84, text: o.text, run: () => use(o.act, o.n) });
    let best: Use | null = null, score = 0;
    for (const u of list) {
      const v = V(u.at.x, u.at.y, u.at.z).sub(eyePos), d = v.length(), a = v.normalize().dot(lookDir);
      if (d < u.reach && a > u.aim && a - d * 0.08 > score) { score = a - d * 0.08; best = u; }
    }
    if (!full) {
      const b = sim.aim(eyePos, lookDir, BOXES.reach), wall = physics.ray(eyePos, lookDir, BOXES.reach, body.collider, GROUP.sight);
      if (b && (wall === null || wall > b.dist - 0.05)) best = { at: eyePos, text: 'Pick up the box', reach: 9, aim: -1, run: () => net.send({ t: 'grab', id: b.id }) };
    }
    return best;
  };
  /** Lets go of the box, with a push of `power` metres per second. */
  const release = (power: number) => {
    const id = holding();
    if (id < 0) return;
    const flat = V(lookDir.x, 0, lookDir.z).normalize(), dir = power ? lookDir : flat, want = power ? 0.75 : 0.85;
    const start = eyePos.clone(); start.y -= power ? 0.25 : 0.55;
    const wall = physics.ray(start, dir, want + 0.4, body.collider, GROUP.sight), p = start.addScaledVector(dir, wall === null ? want : Math.max(0, wall - 0.4));
    p.y = Math.max(p.y, body.pos.y + BOXES.size.y / 2 + 0.03);
    const v = V(body.vel.x, 0, body.vel.z).add(me.aboard ? vanSpeedAt() : V()).addScaledVector(dir, power);
    v.y += power ? power * 0.16 : -0.1;
    net.send({ t: 'drop', at: [id, p.x, p.y, p.z, v.x, v.y, v.z] });
    sim.predict(id, p, v); me.letGo = id; me.charging = false; me.charge = 0;
    if (power) sound.toss(me.charge);
  };
  /** The button went down while a fresh bag was still on its way: start as soon as it is there. */
  let early = false;
  const press1 = () => { early = false; me.work.on = true; me.work.since = performance.now(); sendWork(); };
  input.onTrigger = (down) => {
    if (!inGame) return;
    if (atDoor() && !me.work.on && !me.charging) { if (down) ask(); return; }
    early = down && me.post === 'scale' && !making.bagging.ready;
    if (me.post) { if (!down) release1(); else if (me.post !== 'stir' && me.post !== 'valve' && !me.work.on && !(me.post === 'lab' && swirling(line)) && !(me.post === 'scale' && !making.bagging.ready)) press1(); return; }
    if (typeof hand() === 'string') {
      if (!down) release1();
      else if (atVat() && !me.work.on) { Object.assign(me.work, { on: true, since: performance.now(), held: 0 }); Object.assign(me.tip, { full: line.left[net.slot] }); sendWork(); }
      return;
    }
    if (down) { if (holding() >= 0) { me.charging = true; me.charge = 0; } return; }
    if (me.charging) release(THREE.MathUtils.lerp(BOXES.throwMin, BOXES.throwMax, me.charge));
  };
  const showMark = (slot: number, p: THREE.Vector3) => {
    const k = marks[slot]; k.pos.copy(p); k.until = performance.now() + 5000;
    k.el.textContent = slot === net.slot ? '' : (other.info?.name ?? '');
    sound.ping(p);
  };
  const setHorn = (on: boolean) => {
    const mine = horn === net.slot;
    if (on === mine || (on && mySeat() !== 0)) return;
    horn = on ? net.slot : -1; net.send({ t: 'horn', on });
  };
  const emote = (e: Emote) => { arms.play(e); shadowSelf.play(e); net.send({ t: 'emote', e }); };
  const actions: Record<Action, () => void> = {
    interact: () => { if (mySeat() < 0) arms.reach(); target()?.run(); },
    mask: () => { me.maskOn = !me.maskOn; sound.mask(me.maskOn); },
    ping: () => {
      const seated = mySeat() >= 0, d = physics.ray(eyePos, lookDir, 60, body.collider, seated ? GROUP.ground : GROUP.sight);
      if (d === null) return;
      const p = eyePos.clone().addScaledVector(lookDir, Math.max(0, d - 0.03));
      showMark(net.slot, p);
      net.send({ t: 'mark', p: [p.x, p.y, p.z] });
    },
    wave: () => emote('wave'), point: () => emote('point'), dance: () => emote('dance'),
    drop: () => { if (onPhone()) net.send({ t: 'phone', do: 'no' }); else if (hand() !== null) { const o = offers(line, net.slot, false, -1).find((x) => x.act === 'back'); if (o && Math.hypot(o.at.x - body.pos.x, o.at.z - body.pos.z) < LINE.reach) use('back', 0); else ui.notice(o ? 'Put it back where you got it' : 'Not on the floor. The rack, the table or the mistakes bin', 3); } else release(0); },
    lights: () => { if (mySeat() === 0) net.send({ t: 'van', do: 'lights' }); },
    flip: () => { if (mySeat() >= 0 || sim.now.pos.distanceTo(eyePos) < 5) net.send({ t: 'van', do: 'flip' }); },
    map: () => {
      if (!me.map && mySeat() === 0 && Math.abs(sim.speed) > 2) { ui.notice('Stop first. Eyes on the road.'); return; }
      me.map = !me.map; if (!me.map) ui.map(false);
    },
  };
  input.onAction = (a) => { if (inGame && !(world.solo && world.paused)) actions[a](); };

  const myState = (): PlayerState => {
    const seat = mySeat(), t = simAt, mask = me.maskOn ? 0 : FLAG.maskOff, pitch = me.pitch;
    if (seat >= 0) return { t, x: VAN.eyes[seat].x, y: VAN.seatFeet.y, z: VAN.seatFeet.z, yaw: me.yaw, pitch, vx: 0, vz: 0, flags: FLAG.aboard | mask };
    const flags = (body.crouched ? FLAG.crouch : 0) | (body.grounded ? 0 : FLAG.air) | mask | (holding() >= 0 || hand() !== null ? FLAG.carry : 0);
    if (me.aboard) {
      const l = sim.toLocal(body.pos), yaw = Sim.yaw(sim.now.quat), c = Math.cos(yaw), s = Math.sin(yaw), { x, z } = body.vel;
      return { t, x: l.x, y: l.y, z: l.z, yaw: me.yaw - yaw, pitch, vx: x * c - z * s, vz: x * s + z * c, flags: flags | FLAG.aboard };
    }
    return { t, x: body.pos.x, y: body.pos.y, z: body.pos.z, yaw: me.yaw, pitch, vx: body.vel.x, vz: body.vel.z, flags };
  };

  // ---- frame ----
  const project = V();
  const placeTag = (el: HTMLElement, p: THREE.Vector3, show: boolean, up = 0) => {
    if (show) {
      project.copy(p); project.y += up; project.project(camera);
      show = project.z < 1 && Math.abs(project.x) < 1.05 && Math.abs(project.y) < 1.05;
      if (show) el.style.transform = `translate(${((project.x + 1) / 2) * innerWidth}px, ${((1 - project.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
    }
    el.style.display = show ? '' : 'none';
  };
  /** The moment my position and the van's belong to. Friends are told this, not when it was sent: after a hitch, several steps leave together. */
  let simAt = performance.now();
  let beepT = 0, acc = 0, last = performance.now(), menuT = 0, frames = 0, both = false;
  // Step the graphics down when a few seconds in a row are too slow to play.
  const pace = { n: 0, t: 0, skip: 30, wait: 0 }, meter = { n: 0, t: 0 };
  const watchPace = (dt: number) => {
    meter.n++; meter.t += dt;
    if (meter.t > 0.5) { ui.fps(settings.showFps ? Math.round(meter.n / meter.t) : null); meter.n = meter.t = 0; }
    if (!settings.autoQuality || settings.quality === 'low' || document.hidden) return;
    if (pace.skip > 0) { pace.skip--; return; }                  // loading hitches do not count
    pace.n++; pace.t += dt;
    if (pace.t < 2.5) return;
    const fps = pace.n / pace.t;
    pace.n = pace.t = 0;
    if (fps > 32) return;
    pace.skip = 30;
    setPreset(settings.quality === 'high' && fps > 18 ? 'medium' : 'low', true);
    ui.notice('Graphics lowered to keep the game smooth');
  };

  const thumps = BOXES.home.map(() => ({ pos: V(), vel: V(), quiet: 0 }));
  /** Listens for boxes that change speed suddenly. */
  const listen = () => {
    thumps.forEach((b, i) => {
      const p = sim.boxAt(i), v = p.clone().sub(b.pos).divideScalar(STEP), hit = v.distanceTo(b.vel);
      b.quiet -= STEP;
      if (world.held[i] >= 0) b.quiet = 0.1;
      if (hit > 1.6 && hit < 25 && b.quiet <= 0) { sound.box(Math.min(1, hit / 8), p); b.quiet = 0.15; }
      b.pos.copy(p); b.vel.copy(v);
    });
    if (sim.impact > 2.2) { const k = Math.min(1, sim.impact / 9); sound.crash(k, sim.now.pos); if (mySeat() >= 0 || me.aboard) me.dip = Math.max(me.dip, k * 0.12); }
    sim.impact = 0;
  };
  /** Standing on or in the van moves you along with it. Standing in front of it does something else. */
  const withVan = () => {
    const moved = V(), turned = me.aboard ? sim.ride(body.pos, moved) : null;
    if (turned !== null) { body.shift(moved.x - body.pos.x, moved.y - body.pos.y, moved.z - body.pos.z); me.yaw += wrapAngle(turned); }
    const l = sim.toLocal(body.pos), up = sim.upright > 0.6;
    const on = up && (sim.inCargo({ x: body.pos.x, y: body.pos.y + 0.1, z: body.pos.z }) || (body.grounded && Math.abs(l.x) < 1 && l.z > -2.8 && l.z < 2.9 && l.y > 0.5 && l.y < 3));
    if (on !== me.aboard) {
      const v = vanSpeedAt(), k = on ? -1 : 1;
      if (on || v.length() < 1.5) { body.vel.x += v.x * k; body.vel.z += v.z * k; }
      else body.shove(body.vel.x + v.x, 0.5, body.vel.z + v.z);
      me.aboard = on; me.localPrev.copy(sim.toLocal(me.prev));
    }
    if (on || l.y > 2.2 || l.y < -1.6) return;
    const hw = 0.97 + PLAYER.radius, z0 = -2.72 - PLAYER.radius, z1 = 2.86 + PLAYER.radius;
    if (Math.abs(l.x) >= hw || l.z <= z0 || l.z >= z1) return;
    const outs = [[hw - l.x, 1, 0], [l.x + hw, -1, 0], [z1 - l.z, 0, 1], [l.z - z0, 0, -1]].sort((a, b) => a[0] - b[0])[0];
    const dir = V(outs[1], 0, outs[2]).applyQuaternion(sim.now.quat).setY(0).normalize(), v = vanSpeedAt(), hit = v.dot(dir);
    body.nudge(dir.x * outs[0], 0, dir.z * outs[0]);
    if (hit > 1.8) {
      body.shove(v.x * 0.75 + dir.x * 1.5, Math.min(4.5, 1.6 + hit * 0.22), v.z * 0.75 + dir.z * 1.5);
      me.dip = 0.14; sound.crash(Math.min(0.8, hit / 14), body.pos as THREE.Vector3);
    }
  };
  /** Space at the open back doors hauls you in. */
  const canClimb = () => {
    if (!world.back || me.aboard || sim.upright < 0.8 || mySeat() >= 0) return false;
    const l = sim.toLocal(body.pos), d = lookDir.clone().applyQuaternion(sim.now.quat.clone().invert());
    return Math.abs(l.x) < 1 && l.z > 2.7 && l.z < 4 && l.y < 0.6 && d.z < -0.3;
  };
  const climb = () => {
    const l = sim.toLocal(body.pos);
    for (const z of [2.2, 1.6, 1.0, 0.4]) {
      const p = sim.toWorld(V(THREE.MathUtils.clamp(l.x, -0.5, 0.5), VAN.cargo.y0 + 0.03, z));
      if (BOXES.home.some((_, i) => world.held[i] < 0 && sim.boxAt(i).distanceTo(V(p.x, p.y + 0.3, p.z)) < 0.62)) continue;
      body.duck(); body.place(p.x, p.y, p.z); me.aboard = true; me.prev.copy(p); me.localPrev.copy(sim.toLocal(p)); me.eye = PLAYER.eye;
      sound.step(3); return;
    }
    ui.notice('No room back there');
  };

  /** One fixed step of the world, at time `now`. */
  const simulate = (now: number) => {
    const seat = mySeat(), stopped = world.paused, mx = input.moveX, mz = input.moveZ;
    sim.before(STEP, now, seat === 0 ? { steer: -mx, gas: -mz, handbrake: input.jump } : null, stopped);
    physics.step();
    sim.after(STEP);
    listen();
    customers.step(body, seat < 0 && !me.aboard);
    const vp = sim.now.pos, under = Math.abs(vp.x - DOOR.x + 0.15) < 3.1 && Math.abs(vp.z) < 3.4;
    const blocks = (p: { x: number; z: number }) => Math.abs(p.x - DOOR.x + 0.15) < 0.6 && Math.abs(p.z) < 2.2;
    door.step(STEP, world.door, !under && !blocks(body.pos) && !(other.state && blocks(other.at)));
    if (world.solo && stopped) return;
    if (me.charging) me.charge = Math.min(1, me.charge + STEP / BOXES.chargeSeconds);
    if (seat >= 0) { me.effort += (0 - me.effort) * STEP * 0.22; body.place(vp.x, vp.y + 0.7, vp.z); me.prev.copy(body.pos as THREE.Vector3); return; }

    me.prev.copy(body.pos as THREE.Vector3); me.localPrev.copy(sim.toLocal(body.pos));
    withVan();
    if (atDoor() && now - talk.opened < 700) {                          // face them
      const m = customers.mouth, dx = m.x - body.pos.x, dz = m.z - body.pos.z;
      if (customers.visible) { me.yaw += wrapAngle(Math.atan2(-dx, -dz) - me.yaw) * 0.09; me.pitch += (Math.atan2(m.y - 0.24 - body.pos.y - me.eye, Math.hypot(dx, dz)) - me.pitch) * 0.09; }
    }
    if (pouring()) { overVat(); me.local.copy(sim.toLocal(body.pos)); return; }
    if (early && me.post === 'scale' && making.bagging.ready) press1();
    if (me.post) { atPost(me.post); me.local.copy(sim.toLocal(body.pos)); return; }
    const l = Math.hypot(mx, mz) || 1, s = Math.sin(me.yaw), c = Math.cos(me.yaw), x = mx / l, z = mz / l, full = holding() >= 0 || hand() !== null;
    const low = me.aboard && sim.inCargo({ x: body.pos.x, y: body.pos.y + 0.1, z: body.pos.z });
    if (input.jump && canClimb()) climb();
    body.step(STEP, { x: x * c + z * s, z: -x * s + z * c, sprint: input.sprint && mz < 0 && !full, crouch: input.crouch || low, jump: input.jump, slow: full ? 0.88 : 1 });
    me.local.copy(sim.toLocal(body.pos));
    const rise = body.pos.y - me.prev.y;
    if (body.grounded && !me.aboard && Math.abs(rise) < 0.3) me.lift -= rise;      // kerbs: let the eyes catch up
    const v = Math.hypot(body.vel.x, body.vel.z);
    me.side = damp(me.side, v > 0.5 ? Math.abs(mx) / l : 0, 8, STEP);
    if (body.landed) { me.dip = Math.min(0.16, 0.05 + body.landed * 0.12); sound.land(body.landed); body.landed = 0; }
    if (body.grounded && v > 0.4) {
      const before = me.phase;
      me.phase = (me.phase + (STEP * v) / (1.25 + v * 0.25)) % 1;
      if (Math.floor(before * 2) !== Math.floor(me.phase * 2)) sound.step(v);
    }
    const run = v > PLAYER.walk + 0.4 ? 1 : v > 0.5 ? 0.18 : 0;
    me.effort += (run - me.effort) * STEP * (run > me.effort ? 0.45 : 0.22);
  };

  const doorway = new THREE.Box3(V(DOOR.x - 0.8, -0.1, -DOOR.halfWidth - 0.4), V(DOOR.x + 0.8, DOOR.height + 0.1, DOOR.halfWidth + 0.4)), seeing = new THREE.Frustum(), sight = new THREE.Matrix4();
  const carried = { pos: V(), quat: new THREE.Quaternion() }, feet = V(), UP = V(0, 1, 0);
  /** Where a box sits in front of someone standing at `p`. */
  const inHands = (p: THREE.Vector3, yaw: number, crouch: boolean) => {
    carried.quat.setFromAxisAngle(UP, yaw);
    carried.pos.set(0, CARRY.y - (crouch ? 0.5 : 0), -CARRY.z).applyQuaternion(carried.quat).add(p);
    return carried;
  };
  const gripAt = (steer: number): [THREE.Vector3, THREE.Vector3] => [van.grip(-1, steer, V()), van.grip(1, steer, V())];
  const HOLD: [THREE.Vector3, THREE.Vector3] = [V(-0.27, -0.58, -0.66), V(0.27, -0.58, -0.66)];

  /** Soonest first. */
  const orders = (): Order[] => [...night.orders].sort((a, b) => a.due - b.due);
  /** What the phone and the van need from us, on top of what the line needs. */
  const errands = (scale: number) => {
    const out: ReturnType<typeof tasks> = [], c = night.call, ready = line.packs.flatMap((p, i) => (packed(p) && i !== scale ? [i] : []));
    if (c && c.by < 0) out.push({ text: 'The phone is ringing', level: 2 }); else if (night.phase === 'wait' && !c) out.push({ text: 'Wait for the phone on the desk', level: 0 });
    if (night.orders.length && ready.length && !ready.some((i) => sim.inCargo(sim.boxAt(i)) || world.held[i] >= 0)) out.push({ text: 'Load the packed boxes into the van', level: 0 });
    return out;
  };

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    frames++;
    watchPace(dt);
    for (acc += dt; acc >= STEP; acc -= STEP) simulate(now - (acc - STEP) * 1000);      // each step at its own moment, also after a long frame
    simAt = now - acc * 1000;

    const k = acc / STEP, seat = mySeat(), vv = sim.view.van, myBox = holding();
    sim.draw(k, now, dt);
    const mine = myState(), speed = Math.hypot(mine.vx, mine.vz);
    if (me.aboard) sim.toWorld(feet.lerpVectors(me.localPrev, me.local, k), vv, feet);
    else feet.lerpVectors(me.prev, body.pos as THREE.Vector3, k);

    // Eyes.
    me.mask = damp(me.mask, me.maskOn ? 1 : 0, 9, dt);
    me.eye = damp(me.eye, body.crouched ? PLAYER.crouchEye : PLAYER.eye, 12, dt);
    me.dip = damp(me.dip, 0, 9, dt); me.lift = damp(me.lift, 0, 13, dt);
    me.bob = damp(me.bob, settings.shake && body.grounded && seat < 0 ? Math.min(1, speed / PLAYER.sprint) : 0, 8, dt);
    me.fog = damp(me.fog, me.maskOn ? me.effort * (sound.exhaling ? 1.15 : 0.7) + (1 - world.air) * 0.12 : 0, 1.8, dt);
    const a = me.phase * Math.PI * 2, look = new THREE.Quaternion().setFromEuler(new THREE.Euler(me.pitch, me.yaw, 0, 'YXZ'));
    if (!inGame) {
      menuT += dt;
      camera.position.set(-3.6 + Math.sin(menuT * 0.05) * 0.6, 1.75, 1.6);
      camera.lookAt(5.4, 1.75 + Math.sin(menuT * 0.07) * 0.1, -4.4);
    } else if (seat >= 0) {
      const e = VAN.eyes[seat], q = vv.quat.clone();
      if (!settings.shake) q.setFromAxisAngle(UP, vanYaw());
      camera.position.copy(sim.toWorld(V(e.x, e.y - me.dip * 0.5, e.z), vv));
      camera.quaternion.copy(q).multiply(look);
    } else {
      // Sway goes across the direction of travel. Sideways it would speed you up and slow you down with every step.
      const sway = Math.cos(a) * 0.022 * me.bob * (1 - me.side);
      camera.position.set(feet.x + sway * Math.cos(me.yaw), feet.y + me.eye + me.lift - me.dip - Math.abs(Math.sin(a)) * 0.05 * me.bob, feet.z - sway * Math.sin(me.yaw));
      camera.rotation.set(me.pitch, me.yaw, -Math.cos(a) * 0.006 * me.bob * (1 - me.side));
    }
    const vanIn = indoors(vv.pos), camIn = !inGame || (seat >= 0 || me.aboard ? vanIn : indoors(camera.position));
    place(camera, camIn); place(mineCarrier, camIn); place(van.root, vanIn);
    camera.updateMatrixWorld();
    camera.getWorldPosition(eyePos); camera.getWorldDirection(lookDir);
    van.update(dt, sim, { back: world.back, lights: world.lights, minutes: night.minutes }, eyePos);

    arms.root.visible = inGame && !me.map;
    boxes.mine.visible = myBox >= 0; phone.mine.visible = onPhone() && !me.post && seat < 0 && myBox < 0 && hand() === null;
    if (inGame) {
      let hold: Parameters<FirstPersonArms['update']>[4];
      if (seat === 0) {
        const toCam = camera.matrixWorld.clone().invert(), hands = gripAt(sim.steer).map((g) => sim.toWorld(g, vv).applyMatrix4(toCam)) as [THREE.Vector3, THREE.Vector3];
        hold = { hands, look };
      } else if (seat === 1) hold = { look };
      else if (myBox >= 0) {
        const swing = Math.sin(a * 2) * 0.012 * me.bob, back = me.charge * 0.12;
        boxes.mine.position.set(0, -0.52 + swing - me.pitch * 0.06, -0.72 + back);
        hold = { hands: HOLD.map((h) => h.clone().add(V(0, swing - me.pitch * 0.06, back))) as [THREE.Vector3, THREE.Vector3] };
      } else if (onPhone() && !me.post && hand() === null) hold = { hands: [V(-0.2, -0.74, -0.4), V(0.305, -0.17, -0.51)], open: 0, close: 0.62 };
      else if (me.post) {
        const toCam = camera.matrixWorld.clone().invert();
        hold = { hands: making.grips(me.post, line).map((g) => g.applyMatrix4(toCam)) as [THREE.Vector3, THREE.Vector3], open: me.post === 'tray' ? 0.7 : 0.1, close: me.post === 'tray' ? 0 : me.post === 'stir' || me.post === 'tap' || me.post === 'valve' ? 0.85 : 0.6,
          look: new THREE.Quaternion().setFromEuler(new THREE.Euler(me.pitch, wrapAngle(me.yaw - POSTS[me.post].yaw), 0, 'YXZ')) };      // the body stays upright when we look down
      } else if (hand() !== null) {
        const h = hand()!, wide = ITEM_GRIP[typeof h === 'number' ? 'tray' : h as 'sugar'], swing = Math.sin(a * 2) * 0.01 * me.bob, tray = typeof h === 'number', y = (tray ? -0.285 : h === 'sugar' ? -0.27 : -0.26) + swing, z = tray ? -0.7 : -0.58;
        making.mine.position.y = swing;
        hold = { hands: making.pourGrip(line, net.slot) ?? [V(-wide, y, z), V(wide, y, z)], open: 0.55, close: me.tip.full >= 0 && making.pourGrip(line, net.slot) ? 0.35 : 0 };
      }
      arms.update(dt, speed, body.grounded, me.phase, hold);
    }

    const riding = (aboard: boolean, carrier: THREE.Group) => {
      if (aboard) { carrier.position.copy(vv.pos); carrier.quaternion.copy(vv.quat); } else { carrier.position.set(0, 0, 0); carrier.quaternion.identity(); }
      carrier.updateMatrixWorld(true);
    };
    const hands = () => gripAt(sim.steer).map((g) => sim.toWorld(g, vv)) as [THREE.Vector3, THREE.Vector3];
    const gripOf = (slot: number) => { const h = slot >= 0 ? line.hands[slot] : null; return h === null ? undefined : ITEM_GRIP[typeof h === 'number' ? 'tray' : h]; };
    shadowSelf.root.visible = inGame && settings.shadows > 0;
    if (shadowSelf.root.visible) {
      const aboard = seat >= 0 || me.aboard;
      riding(aboard, mineCarrier);
      const ride: Ride = { yaw: aboard ? vanYaw() : 0, seat, hands: seat === 0 ? hands() : me.post ? making.grips(me.post, line) : undefined, wide: gripOf(net.slot) };
      shadowSelf.update(aboard ? mine : { ...mine, x: feet.x, y: feet.y, z: feet.z }, dt, ride);
    }

    // The other player.
    const s = net.status === 'online' ? other.buf.sample(now) : null, theirSeat = seatOf(other.info?.slot ?? -1);
    let ear: [THREE.Vector3, THREE.Vector3] | undefined;
    if (s && other.info?.connected) {
      const aboard = other.aboard, p = theirSeat >= 0 ? V(VAN.eyes[theirSeat].x, VAN.seatFeet.y, VAN.seatFeet.z) : V(s.x, s.y, s.z);
      const theirPost = line.posts[other.info.slot];
      other.state = s;
      if (aboard) sim.toWorld(p, vv, other.at); else other.at.copy(p);
      other.yaw = s.yaw + (aboard ? vanYaw() : 0);
      riding(aboard, other.carrier);
      place(other.carrier, aboard ? vanIn : indoors(other.at));
      other.avatar.root.visible = true;
      const calling = night.call?.by === other.info.slot && theirSeat < 0 && !theirPost && line.hands[other.info.slot] === null && !world.held.includes(other.info.slot);
      if (calling) {                                                  // phone at the right ear, the other hand hanging
        const f = other.yaw, right = V(Math.cos(f), 0, -Math.sin(f)), ahead = V(-Math.sin(f), 0, -Math.cos(f));
        other.avatar.headPosition(phone.theirs.position).addScaledVector(right, 0.135).addScaledVector(ahead, 0.05).add(V(0, 0.07, 0));
        phone.theirs.rotation.set(1.35, f + Math.PI / 2, 0, 'YXZ'); place(phone.theirs, indoors(other.at));
        ear = [other.at.clone().addScaledVector(right, -0.33).addScaledVector(ahead, 0.08).add(V(0, 0.92, 0)), phone.theirs.position.clone().addScaledVector(right, 0.03).add(V(0, -0.05, 0))];
      }
      other.avatar.update({ ...s, x: p.x, y: p.y, z: p.z }, dt, { yaw: aboard ? vanYaw() : 0, seat: aboard ? theirSeat : -1, hands: theirSeat === 0 ? hands() : theirPost ? making.grips(theirPost, line) : ear ?? making.theirGrip(line, other.info.slot), wide: gripOf(other.info.slot) });
      const air = !!(s.flags & FLAG.air);
      if (other.wasAir && !air) sound.land(0.4, other.at);
      other.wasAir = air;
      other.avatar.headPosition(other.head);
      other.tag.textContent = other.info.name;
      const together = aboard && (seat >= 0 || me.aboard);
      placeTag(other.tag, other.head, !me.map && other.head.distanceTo(eyePos) < 24 && (together || !house.blocked(eyePos, other.head)), 0.42);
    } else placeTag(other.tag, eyePos, false);
    phone.theirs.visible = !!ear;
    marks.forEach((m) => placeTag(m.el, m.pos, inGame && !me.map && now < m.until, 0.05));

    // Boxes: in hands, or wherever physics left them.
    boxes.boxes.forEach((b, i) => {
      const h = world.held[i], fly = sim.flying(i), v = sim.view.boxes[i];
      if (h >= 0 && !fly) {
        const own = h === net.slot, c = own ? inHands(feet, me.yaw, body.crouched) : inHands(other.at, other.yaw, !!((other.state?.flags ?? 0) & FLAG.crouch));
        sim.carry(i, c.pos, c.quat);
      }
      b.visible = !(h === net.slot && inGame && !fly) && !(now < taken[i] && !indoors(v.pos));
      b.position.copy(v.pos); b.quaternion.copy(v.quat);
      place(b, sim.inCargo(v.pos, vv) ? vanIn : indoors(v.pos));
    });

    // How fast the paddle goes, per picture: on a slow computer one picture holds several steps.
    if ((me.post === 'stir' || (me.post === 'lab' && swirling(line))) && dt > 0) { me.work.pace = damp(me.work.pace, Math.min(3, me.work.moved / dt / 3), 5, dt); me.work.speed = Math.min(1, me.work.pace); me.work.moved = 0; }
    // The production line. Things in hands are drawn where the hands are.
    const held = [0, 1].map((slot) => {
      if (line.hands[slot] === null) return null;
      const own = slot === net.slot, c = own ? inHands(feet, me.yaw, body.crouched) : inHands(other.at, other.yaw, !!((other.state?.flags ?? 0) & FLAG.crouch));
      return own || (other.state && indoors(other.at)) ? { pos: c.pos.clone(), quat: c.quat.clone() } : null;
    });
    making.mine.visible = camIn || (net.slot >= 0 && line.hands[net.slot] !== null);
    if (camIn) making.update(dt, line, inGame ? net.slot : -1, me.work, held, { indoors: true }, me.pitch, camera, atScale() < 0 ? null : { id: atScale(), slot: (i) => boxes.slot(atScale(), i) });
    const scale = atScale();
    boxes.update(dt, line.packs, myBox, scale, (id) => making.bagging.coming(id));

    const people: Pusher[] = [];
    if (inGame && seat < 0 && !me.aboard) people.push({ x: feet.x, y: feet.y, z: feet.z, vx: mine.vx, vz: mine.vz });
    if (other.state && !other.aboard) people.push(other.state);
    door.draw();
    // The other side of the doorway only matters when the door is open and we could see through it.
    const far = eyePos.distanceTo(V(DOOR.x, 1.6, 0));
    both = door.open > 0.005 && far < 75 && (far < 4 || seeing.setFromProjectionMatrix(sight.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).intersectsBox(doorway));
    house.scene.userData.still = !camIn && far > 14 && frames % 120 !== 0;                  // from down the street nobody sees its shadows move
    phone.update(dt, inGame ? night.call : null, night.minutes, world.paused);
    if (camIn || both) house.update(dt, world, night.minutes, people, camera);
    const talker = night.deal ? (night.deal.by === net.slot ? eyePos : other.state ? other.head : null) : customers.visible && eyePos.distanceTo(customers.mouth) < 7 ? eyePos : null;
    customers.update(dt, night, talker);
    if (!camIn || both) {
      const c = town.casters; c.length = 0;
      c.push({ x: vv.pos.x, y: vv.pos.y + 1.4, z: vv.pos.z, yaw: vanYaw(), hx: 0.98, hy: 1.2, hz: 2.75 });
      if (inGame && seat < 0 && !me.aboard) c.push({ x: feet.x, y: feet.y + 0.92, z: feet.z, yaw: me.yaw, hx: 0.28, hy: 0.9, hz: 0.28 });
      if (other.state && !other.aboard) c.push({ x: other.at.x, y: other.at.y + 0.92, z: other.at.z, yaw: other.yaw, hx: 0.28, hy: 0.9, hz: 0.28 });
      if (customers.visible && c.length < CASTERS) c.push(customers.caster);
    }
    if (!camIn || both) town.update(dt, inGame ? orders().map((o) => o.at) : [], { eye: eyePos, door: door.open });

    // Cooking fumes: worst right over the vat, and only for a bare face.
    const fumes = camIn && eyePos.x > 1.9 && eyePos.z < 1.1 ? Math.min(1, line.heat * 1.5) * THREE.MathUtils.smoothstep(6 - eyePos.distanceTo(house.vatSpot), 0, 4) : 0;
    const foul = camIn ? Math.max(0, 1 - house.air * 1.25, fumes * 0.85) * (1 - me.mask) : 0;
    sound.update(dt, {
      pos: eyePos, dir: lookDir, spin: house.spin, mask: inGame ? me.mask : 0, effort: me.effort, foul, flap: house.curtains.map((c) => c.energy),
      indoors: camIn ? 1 : 0, door: door.open, doorMoving: door.moving && !(world.solo && world.paused), line: camIn && inGame ? { ...making.noise, heat: line.heat } : { heat: 0, gas: 0, motor: 0, pour: 0, powder: 0, slosh: 0 },
      van: { pos: vv.pos, speed: sim.speed, gas: sim.gas, skid: sim.skid, running: inGame && world.seats[0] >= 0 && !world.paused, horn: horn >= 0 && !world.paused, aboard: seat >= 0 || me.aboard },
    });
    setHorn(input.horn);

    const use = inGame && !me.map ? target() : null, climbing = inGame && seat < 0 && canClimb();
    if (climbing && !(use && use.text === 'Pick up the box')) ui.prompt('Space', 'Climb in'); else if (inGame && !me.map && atVat() && !pouring() && performance.now() - me.tip.end > 900) ui.prompt('Hold click', `Pour in the ${NAMES[hand() as Ingredient]}`); else ui.prompt('E', use?.text ?? '');
    ui.drive(seat >= 0 ? { kmh: Math.round(Math.abs(sim.speed) * 3.6), reverse: sim.speed < -0.4, lights: world.lights, seat: seat as 0 | 1 } : null);
    ui.charge(me.charging ? Math.max(0.02, me.charge) : 0);
    const over = seat >= 0 && sim.upright < 0.6;
    ui.todo(inGame && seat < 0 && !me.map && indoors(eyePos) ? [...errands(scale), ...tasks(line, net.slot, myBox >= 0, scale, world.fans)] : []);
    const deal = inGame && !me.map ? night.deal : null, mineToTalk = atDoor();
    if (deal) {
      const key = `${deal.order}|${deal.round}|${deal.zone}`;
      if (key !== talk.key) { talk.key = key; talk.since = now; talk.stop = null; }
      if (talk.stop !== null && now - talk.asked > 1500) talk.stop = null;       // no answer: the line dropped it
    } else talk.key = '';
    const close = mineToTalk || eyePos.distanceTo(customers.mouth) < 14;
    ui.deal(deal && close ? deal : null, mineToTalk && deal ? talk.stop ?? needle(Math.max(0, now - talk.since) / 1000, deal.speed) : null);
    ui.call(onPhone() && !me.map ? night.call : null, Math.max(0, 1 - (now - talk.answered) / 1000 / NIGHT.phone.rings));
    ui.meter(inGame && !me.map && !onPhone() && !mineToTalk ? reading() : null);
    const POST_KEYS: Record<Post, [string, string][]> = { lab: swirling(line) ? [['Mouse', 'Swirl in circles']] : [['A D', 'Choose a vial'], ['Hold click', 'Pour it in']], stir: [['Mouse', 'Stir in circles']], valve: [['A D', 'Less or more gas']], tap: line.alone ? [['Hold click', 'Pour'], ['A D', 'Slide the tray']] : [['Hold click', 'Pour']], tray: [['A D', 'Slide the tray']], scale: [['Hold click', 'Fill a bag']] };
    ui.hint(!inGame || onPhone() || mineToTalk ? [] : me.post ? [...POST_KEYS[me.post], ['E', 'Leave']] : over ? [['T', 'Back on the wheels'], ['E', 'Get out']]
      : seat === 0 ? [['Space', 'Handbrake'], ['F', 'Headlights'], ['H', 'Horn'], ['M', 'Map'], ['E', 'Get out']]
      : seat === 1 ? [['M', 'Map'], ['Q', 'Mark a spot'], ['E', 'Get out']]
      : myBox >= 0 ? [['G', 'Put it down'], ['Hold click', 'Throw']] : []);
    if (me.map && seat === 0 && Math.abs(sim.speed) > 2) { me.map = false; ui.map(false); }
    if (me.map) {
      ui.map(true, {
        van: { x: vv.pos.x, z: vv.pos.z, yaw: vanYaw() }, me: { x: eyePos.x, z: eyePos.z, yaw: Math.atan2(-lookDir.x, -lookDir.z) },
        friend: other.state ? { x: other.at.x, z: other.at.z, yaw: other.yaw } : null, targets: orders().map((o) => { const a = ADDRESSES[o.at]; return { x: a.x, z: a.z, label: `${a.label}, ${clock(o.due)}` }; }),
      });
    }
    ui.line(net.status === 'reconnecting' ? 'Reconnecting' : world.paused && !world.solo && night.phase !== 'over' ? `Paused until ${friend()} is back. They can rejoin with code ${net.code}`
      : inGame && !other.info && !world.solo ? `You're alone. Send your friend the code ${net.code}` : foul > 0.35 ? (fumes * 0.85 > 1 - house.air * 1.25 ? 'Cooking fumes. Put your respirator on (R)' : 'The air is bad. Put your respirator on (R)') : '');

    // Mirrors first: they are part of the picture that follows.
    const scenes = camIn ? (both ? [town.scene, house.scene] : [house.scene]) : both ? [house.scene, town.scene] : [town.scene];
    const reverse = seat >= 0 && (sim.speed < -0.15 || (seat === 0 && input.moveZ > 0 && sim.speed < 0.3));
    if (inGame) mirrors.draw(dt, view.gl, scenes, camera, seat >= 0, reverse, sim.steer);
    if (inGame && world.seats[0] >= 0 && sim.speed < -0.3 && !world.paused) { if ((beepT -= dt) <= 0) { beepT = 0.9; sound.reverse(sim.toWorld(V(0, 0.8, 2.8), vv)); } } else beepT = 0;

    view.render(dt, scenes, { mask: inGame ? me.mask : 0, fog: Math.min(1, me.fog), foul: inGame ? foul : 0 },
      Math.abs(vv.pos.x - DOOR.x) < 4 && Math.abs(vv.pos.z) < 6 ? null : doorway);                // a van halfway through sticks out of the opening
  };

  // Sent on a timer, not per frame, so a slow computer still reports steadily.
  let simBefore = V(), workT = 0;
  setInterval(() => {
    if (!inGame || net.status !== 'online') return;
    if (sim.host && !world.paused) {
      const moving = sim.velocity.length() > 0.03 || sim.steer !== 0 || sim.now.pos.distanceTo(simBefore) > 0.002 || world.held.some((h) => h >= 0) || thumps.some((b) => b.vel.length() > 0.03);
      if (moving || ++simT % 10 === 0) { net.sendSim(sim.frame(simAt)); simBefore.copy(sim.now.pos); }
    }
    if ((me.post || typeof hand() === 'string') && ++workT % 2 === 0) sendWork();
    const s = myState(), still = Math.hypot(s.vx, s.vz) < 0.01 && body.grounded;
    if (still && ++sendT % 6 && !input.active) return;
    net.sendState(s);
  }, 1000 / NET.sendHz);
  // Background tabs stop drawing. Keep standing there instead of drifting off.
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  phone.onRing = () => sound.ring(PHONE);
  customers.onSpeak = (who, text) => sound.say('door', who, text, customers.mouth); customers.loud = () => sound.loud('door');
  customers.onDoor = (open, slam) => sound.frontDoor(customers.mouth, open, slam);
  making.bagging.onBear = (n) => sound.bear(n, POSTS.scale.at);
  making.bagging.onClose = () => sound.bagShut(POSTS.scale.at);
  making.bagging.onLand = () => { sound.bagLand(STATIONS.box); if (me.post === 'scale') me.dip = Math.max(me.dip, 0.018); };
  boxes.onSound = (k) => sound.carton(k, STATIONS.box);
  view.first = (dt) => making.flow(dt, view.gl, eyePos);
  view.gl.compile(house.scene, camera);
  view.gl.compile(town.scene, camera);
  ui.screen('clockin');
  requestAnimationFrame(tick);

  // Hook for automated tests and tuning from the browser console.
  Object.assign(window, { __game: { inVat,
    input, net, me, body, view, house, town, sim, van, door, physics, settings, begin,
    get inGame() { return inGame; }, get world() { return world; }, get other() { return other.state; }, get otherAt() { return other.at; }, get otherVisible() { return other.avatar.root.visible; },
    customers, phone, sound, get night() { return night; }, setNight, get onMat() { return onMat; },
    get frames() { return frames; }, get peers() { return peers; }, get seat() { return mySeat(); }, get holding() { return holding(); }, get line() { return line; }, get post() { return me.post; }, get hand() { return hand(); }, making, mirrors, setLine, get both() { return both; }, get use() { return target()?.text ?? null; },
    spawn, act: (n: Action) => actions[n](), trigger: (d: boolean) => input.onTrigger(d), screen: (s: Parameters<Ui['screen']>[0]) => ui.screen(s),
  } });
}

if (!document.createElement('canvas').getContext('webgl2')) ui.loadFailed('This browser cannot draw the game. Try the newest Chrome or Firefox your computer can run.');
else boot().catch((e) => { console.error(e); ui.loadFailed('The warehouse would not open. Refresh the page to try again.'); });
