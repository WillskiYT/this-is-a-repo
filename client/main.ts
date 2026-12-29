import * as THREE from 'three';
import './style.css';
import { NET, PLAYER, SHIFT, SPAWNS, VENT_SWITCH } from '../shared/config';
import { SnapshotBuffer } from '../shared/interp';
import { FLAG, unpack, type Emote, type PeerInfo, type PlayerState, type ServerMsg, type WorldState } from '../shared/protocol';
import { loadAssets } from './assets';
import { Sound } from './audio';
import { Avatar, damp, FirstPersonArms } from './avatar';
import { Input, type Action } from './input';
import { Net } from './net';
import { Physics, type Body } from './physics';
import { Renderer } from './render';
import { onSettings, setSetting, settings } from './settings';
import { PUBLIC, Ui } from './ui';
import type { Pusher } from './world/curtain';
import { Warehouse } from './world/warehouse';

const STEP = 1 / 60;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = new Ui(), net = new Net(), input = new Input(canvas);

async function boot() {
  const [assets, physics] = await Promise.all([loadAssets((k) => ui.progress(k)), Physics.create(), document.fonts.load('700 40px "Barlow Condensed"'), document.fonts.load('400 24px "Courier Prime"')]);
  const house = new Warehouse(assets, physics), view = new Renderer(canvas, house.scene), camera = view.camera;
  const sound = new Sound({ fans: house.fanSpots, vat: house.vatSpot, clock: house.clockSpot, curtains: house.curtains.map((c) => c.mesh.position) });

  const applySettings = () => { view.setFov(settings.fov); sound.setVolume(settings.volume); };
  let quality = settings.quality;
  onSettings(() => {
    applySettings();
    if (settings.quality !== quality) { quality = settings.quality; house.setQuality(quality); view.setQuality(quality); }
  });
  house.setQuality(quality); view.setQuality(quality); applySettings();

  // ---- me ----
  const body: Body = physics.body(SPAWNS[0].x, 0, SPAWNS[0].z);
  const shadowSelf = new Avatar(assets.worker, true), arms = new FirstPersonArms(assets.worker);
  house.scene.add(shadowSelf.root, camera);
  camera.add(arms.root);
  camera.rotation.order = 'YXZ';
  const me = { yaw: 0, pitch: 0, maskOn: true, mask: 1, fog: 0, effort: 0, eye: PLAYER.eye, dip: 0, phase: 0, prev: { x: 0, y: 0, z: 0 }, bob: 0 };

  // ---- the other one ----
  const other = {
    avatar: new Avatar(assets.worker), buf: new SnapshotBuffer(NET.interpDelayMs, NET.maxExtrapolateMs), info: null as PeerInfo | null,
    state: null as PlayerState | null, tag: ui.tag('name'), wasAir: false, head: new THREE.Vector3(),
  };
  other.avatar.root.visible = false;
  house.scene.add(other.avatar.root);
  other.avatar.onStep = (v) => { if (other.state && other.avatar.root.visible) sound.step(v, other.state); };

  let world: WorldState = { fans: true, air: 1, paused: false, minutes: SHIFT.startMinutes };
  let peers: PeerInfo[] = [], inGame = false, sendT = 0;
  const marks = [0, 1].map(() => ({ el: ui.tag('mark'), pos: new THREE.Vector3(), until: 0 }));

  const spawn = (slot: number, last: PlayerState | null) => {
    const s = SPAWNS[slot] ?? SPAWNS[0];
    body.place(last?.x ?? s.x, (last?.y ?? s.y) + 0.02, last?.z ?? s.z);
    me.prev = { ...body.pos };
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
    ui.room(net.code, peers, net.slot);
  };

  net.onMessage = (m: ServerMsg) => {
    switch (m.t) {
      case 'joined':
        world = m.world;
        // After a short drop we never left our own screen, so stay where we are.
        if (!inGame) { spawn(m.slot, m.last ? unpack(m.last) : null); inGame = true; ui.screen('paused'); void input.lock(); }
        else ui.notice('Back online');
        history.replaceState(null, '', `?room=${m.code}`);
        setPeers(m.peers);
        break;
      case 'peers': setPeers(m.peers); break;
      case 's': other.buf.push(unpack(m.s), performance.now()); break;
      case 'emote': other.avatar.play(m.e); break;
      case 'mark': showMark(m.slot, new THREE.Vector3(...m.p)); break;
      case 'world':
        if (m.world.fans !== world.fans) {
          sound.lever({ x: VENT_SWITCH.x, y: VENT_SWITCH.y, z: VENT_SWITCH.z });
          if (m.by !== undefined && m.by !== net.slot) ui.notice(`${other.info?.name ?? 'Your friend'} switched the fans ${m.world.fans ? 'on' : 'off'}`);
        }
        world = m.world;
        break;
    }
  };
  net.onFail = (e) => { inGame = false; setPeersOffline(); input.unlock(); ui.screen('clockin'); ui.fail(e); };
  net.onStatus = (s) => {
    if (s === 'reconnecting') { ui.notice('Lost the connection. Trying again.', 60); other.avatar.root.visible = false; }
    if (s === 'online' || s === 'offline') ui.busy(false);
  };
  const setPeersOffline = () => { peers = []; other.info = null; other.buf.clear(); other.state = null; other.avatar.root.visible = false; };

  // ---- menus ----
  const begin = (name: string, code: string) => { sound.start(); sound.setVolume(settings.volume); ui.error(''); ui.busy(true); net.start(name, code); };
  ui.onCreate = (n) => begin(n, '');
  ui.onJoin = (n, c) => begin(n, c);
  ui.onResume = () => { sound.start(); void input.lock(); };
  ui.onLeave = () => { net.leave(); inGame = false; setPeersOffline(); history.replaceState(null, '', location.pathname + (PUBLIC ? `?public=${encodeURIComponent(PUBLIC)}` : '')); ui.screen('clockin'); };
  input.onLock = (locked) => { if (inGame) { ui.screen(locked ? 'playing' : 'paused'); if (locked) canvas.focus(); } };

  // ---- controls ----
  input.onLook = (dx, dy) => {
    const k = 0.0021 * settings.sensitivity;
    me.yaw -= dx * k;
    me.pitch = THREE.MathUtils.clamp(me.pitch - dy * k * (settings.invertY ? -1 : 1), -1.5, 1.5);
    arms.look(dx, dy);
  };
  const eyePos = new THREE.Vector3(), lookDir = new THREE.Vector3();
  const canUseSwitch = () => {
    const v = new THREE.Vector3(VENT_SWITCH.x, VENT_SWITCH.y, VENT_SWITCH.z).sub(eyePos);
    return v.length() < VENT_SWITCH.reach && v.normalize().dot(lookDir) > 0.88;
  };
  const showMark = (slot: number, p: THREE.Vector3) => {
    const k = marks[slot]; k.pos.copy(p); k.until = performance.now() + 5000;
    k.el.textContent = slot === net.slot ? '' : (other.info?.name ?? '');
    sound.ping(p);
  };
  const emote = (e: Emote) => { arms.play(e); shadowSelf.play(e); net.send({ t: 'emote', e }); };
  const actions: Record<Action, () => void> = {
    interact: () => { arms.reach(); if (canUseSwitch()) net.send({ t: 'fans', on: !world.fans }); },
    mask: () => { me.maskOn = !me.maskOn; sound.mask(me.maskOn); },
    ping: () => {
      const d = physics.ray(eyePos, lookDir, 30, body.collider);
      if (d === null) return;
      const p = eyePos.clone().addScaledVector(lookDir, Math.max(0, d - 0.03));
      showMark(net.slot, p);
      net.send({ t: 'mark', p: [p.x, p.y, p.z] });
    },
    wave: () => emote('wave'), point: () => emote('point'), dance: () => emote('dance'),
  };
  input.onAction = (a) => { if (inGame) actions[a](); };

  const myState = (): PlayerState => ({
    t: performance.now(), x: body.pos.x, y: body.pos.y, z: body.pos.z, yaw: me.yaw, pitch: me.pitch, vx: body.vel.x, vz: body.vel.z,
    flags: (body.crouched ? FLAG.crouch : 0) | (body.grounded ? 0 : FLAG.air) | (me.maskOn ? 0 : FLAG.maskOff),
  });

  // ---- frame ----
  const project = new THREE.Vector3();
  const placeTag = (el: HTMLElement, p: THREE.Vector3, show: boolean, up = 0) => {
    if (show) {
      project.copy(p); project.y += up; project.project(camera);
      show = project.z < 1 && Math.abs(project.x) < 1.05 && Math.abs(project.y) < 1.05;
      if (show) el.style.transform = `translate(${((project.x + 1) / 2) * innerWidth}px, ${((1 - project.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
    }
    el.style.display = show ? '' : 'none';
  };
  let acc = 0, last = performance.now(), menuT = 0, frames = 0;
  // Step the graphics down when a few seconds in a row are too slow to play.
  const pace = { n: 0, t: 0, skip: 30 };
  const watchPace = (dt: number) => {
    if (!settings.autoQuality || settings.quality === 'low' || document.hidden) return;
    if (pace.skip > 0) { pace.skip--; return; }                  // loading hitches do not count
    pace.n++; pace.t += dt;
    if (pace.t < 2.5) return;
    const fps = pace.n / pace.t;
    pace.n = pace.t = 0;
    if (fps > 32) return;
    pace.skip = 30;
    setSetting('quality', settings.quality === 'high' && fps > 18 ? 'medium' : 'low');
    ui.notice('Graphics lowered to keep the game smooth');
  };

  const simulate = () => {
    const mx = input.moveX, mz = input.moveZ, l = Math.hypot(mx, mz) || 1, s = Math.sin(me.yaw), c = Math.cos(me.yaw);
    const x = mx / l, z = mz / l;
    me.prev = { ...body.pos };
    body.step(STEP, { x: x * c + z * s, z: -x * s + z * c, sprint: input.sprint && mz < 0, crouch: input.crouch, jump: input.jump });
    const v = Math.hypot(body.vel.x, body.vel.z);
    if (body.landed) { me.dip = Math.min(0.16, 0.05 + body.landed * 0.12); sound.land(body.landed); body.landed = 0; }
    if (body.grounded && v > 0.4) {
      const before = me.phase;
      me.phase = (me.phase + (STEP * v) / (1.25 + v * 0.25)) % 1;
      if (Math.floor(before * 2) !== Math.floor(me.phase * 2)) sound.step(v);
    }
    const run = v > PLAYER.walk + 0.4 ? 1 : v > 0.5 ? 0.18 : 0;
    me.effort += (run - me.effort) * STEP * (run > me.effort ? 0.45 : 0.22);
  };

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    frames++;
    watchPace(dt);
    if (inGame) { for (acc += dt; acc >= STEP; acc -= STEP) simulate(); } else acc = 0;

    const k = acc / STEP, mine = myState(), p = body.pos, q = me.prev;
    const x = q.x + (p.x - q.x) * k, y = q.y + (p.y - q.y) * k, z = q.z + (p.z - q.z) * k, speed = Math.hypot(mine.vx, mine.vz);

    // Eyes.
    me.mask = damp(me.mask, me.maskOn ? 1 : 0, 9, dt);
    me.eye = damp(me.eye, body.crouched ? PLAYER.crouchEye : PLAYER.eye, 12, dt);
    me.dip = damp(me.dip, 0, 9, dt);
    me.bob = damp(me.bob, settings.shake && body.grounded ? Math.min(1, speed / PLAYER.sprint) : 0, 8, dt);
    me.fog = damp(me.fog, me.maskOn ? me.effort * (sound.exhaling ? 1.15 : 0.7) + (1 - world.air) * 0.12 : 0, 1.8, dt);
    const a = me.phase * Math.PI * 2;
    if (inGame) {
      camera.position.set(x + Math.cos(a) * 0.022 * me.bob * Math.cos(me.yaw), y + me.eye - me.dip - Math.abs(Math.sin(a)) * 0.05 * me.bob, z - Math.cos(a) * 0.022 * me.bob * Math.sin(me.yaw));
      camera.rotation.set(me.pitch, me.yaw, -Math.cos(a) * 0.006 * me.bob);
    } else {
      menuT += dt;
      camera.position.set(-3.6 + Math.sin(menuT * 0.05) * 0.6, 1.75, 1.6);
      camera.lookAt(5.4, 1.75 + Math.sin(menuT * 0.07) * 0.1, -4.4);
    }
    camera.updateMatrixWorld();
    camera.getWorldPosition(eyePos); camera.getWorldDirection(lookDir);
    arms.root.visible = inGame;
    if (inGame) arms.update(dt, speed, body.grounded, me.phase);

    shadowSelf.root.visible = inGame;
    if (inGame) shadowSelf.update({ ...mine, x, y, z }, dt);

    // The other player.
    const s = net.status === 'online' ? other.buf.sample(now) : null;
    if (s && other.info?.connected) {
      other.state = s;
      other.avatar.root.visible = true;
      other.avatar.update(s, dt);
      const air = !!(s.flags & FLAG.air);
      if (other.wasAir && !air) sound.land(0.4, s);
      other.wasAir = air;
      other.avatar.headPosition(other.head);
      other.tag.textContent = other.info.name;
      placeTag(other.tag, other.head, other.head.distanceTo(eyePos) < 14 && !house.blocked(eyePos, other.head), 0.42);
    } else placeTag(other.tag, eyePos, false);
    marks.forEach((m) => placeTag(m.el, m.pos, inGame && now < m.until, 0.05));

    const people: Pusher[] = [];
    if (inGame) people.push({ x, y, z, vx: mine.vx, vz: mine.vz });
    if (other.state) people.push(other.state);
    house.update(dt, world, people, camera);

    const foul = Math.max(0, 1 - house.air * 1.25) * (1 - me.mask);
    sound.update(dt, { pos: eyePos, dir: lookDir, spin: house.spin, mask: inGame ? me.mask : 0, effort: me.effort, foul, flap: house.curtains.map((c) => c.energy) });
    ui.prompt('E', inGame && canUseSwitch() ? (world.fans ? 'Switch the fans off' : 'Switch the fans on') : '');
    ui.line(net.status === 'reconnecting' ? 'Reconnecting' : world.paused ? `Paused until ${other.info?.name ?? 'your friend'} is back. They can rejoin with code ${net.code}`
      : inGame && !other.info ? `You're alone. Send your friend the code ${net.code}` : foul > 0.35 ? 'The air is bad. Put your respirator on (R)' : '');

    view.render(dt, { mask: inGame ? me.mask : 0, fog: Math.min(1, me.fog), foul: inGame ? foul : 0 });
  };

  // Sent on a timer, not per frame, so a slow computer still reports steadily.
  setInterval(() => {
    if (!inGame || net.status !== 'online') return;
    const s = myState(), still = Math.hypot(s.vx, s.vz) < 0.01 && body.grounded;
    if (still && ++sendT % 6 && !input.active) return;
    net.sendState(s);
  }, 1000 / NET.sendHz);
  // Background tabs stop drawing. Keep standing there instead of drifting off.
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  view.gl.compile(house.scene, camera);
  ui.screen('clockin');
  requestAnimationFrame(tick);

  // Hook for automated tests and tuning from the browser console.
  Object.assign(window, { __game: {
    input, net, me, body, view, house, settings, begin,
    get inGame() { return inGame; }, get world() { return world; }, get other() { return other.state; }, get otherVisible() { return other.avatar.root.visible; },
    get frames() { return frames; }, get peers() { return peers; }, spawn, act: (n: Action) => actions[n](), screen: (s: Parameters<Ui['screen']>[0]) => ui.screen(s),
  } });
}

if (!document.createElement('canvas').getContext('webgl2')) ui.loadFailed('This browser cannot draw the game. Try the newest Chrome or Firefox your computer can run.');
else boot().catch((e) => { console.error(e); ui.loadFailed('The warehouse would not open. Refresh the page to try again.'); });
