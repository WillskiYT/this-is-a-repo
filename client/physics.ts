import RAPIER from '@dimforge/rapier3d-compat';
import { PLAYER, WORLD } from '../shared/config';

/** Collision groups: who I am (high bits) and who I touch (low bits). */
const IS = { world: 1, van: 2, box: 4, player: 8 };
export const GROUP = {
  world: (IS.world << 16) | 0xffff,
  van: (IS.van << 16) | 0xffff,
  box: (IS.box << 16) | 0xffff,
  player: (IS.player << 16) | 0xffff,
  /** Somebody else's feet. Pushes boxes, stops players, blocks no views. */
  person: (IS.player << 16) | 0xffff,
  /** What wheels roll on. */
  ground: (0xffff << 16) | IS.world,
  /** What stops a person who is being pushed by the van. */
  nudge: (0xffff << 16) | IS.world,
  /** What blocks a view: not people, not boxes. */
  sight: (0xffff << 16) | IS.world | IS.van,
};

export class Physics {
  world!: RAPIER.World;
  static async create() {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    return p;
  }
  /** Solid box: centre, full size, turn around Y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    return this.world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z).setCollisionGroups(GROUP.world).setFriction(0.9)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }));
  }
  cylinder(x: number, y: number, z: number, r: number, h: number) {
    this.world.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, y, z).setCollisionGroups(GROUP.world));
  }
  /** Someone who walks where they want and pushes boxes out of the way. */
  walker(r: number, h: number) {
    const b = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -30, 0));
    this.world.createCollider(RAPIER.ColliderDesc.capsule(h / 2 - r, r).setTranslation(0, h / 2, 0).setCollisionGroups(GROUP.person).setFriction(0.2), b);
    return b;
  }
  /** Advances everything that moves by one fixed step (1/60 s). */
  step() { this.world.step(); }
  /** Distance to the first solid thing, or null. */
  ray(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number, skip?: RAPIER.Collider, groups?: number) {
    const h = this.world.castRay(new RAPIER.Ray(o, d), max, true, undefined, groups, skip);
    return h ? h.timeOfImpact : null;
  }
  /** Is there room for a standing person with their feet here? */
  free(x: number, y: number, z: number, skip?: RAPIER.Collider) {
    const h = PLAYER.height / 2;
    return this.world.intersectionWithShape({ x, y: y + h + 0.06, z }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Capsule(h - PLAYER.radius, PLAYER.radius), undefined, undefined, skip) === null;
  }
  body(x: number, y: number, z: number) { return new Body(this.world, this, x, y, z); }
}

/** The local player's capsule. Position is at the feet. */
export class Body {
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly vel = { x: 0, y: 0, z: 0 };
  grounded = true;
  crouched = false;
  landed = 0;
  readonly collider: RAPIER.Collider;
  private ctl: RAPIER.KinematicCharacterController;
  /** Seconds left of being knocked about, with little control. */
  private stun = 0;

  constructor(world: RAPIER.World, private physics: Physics, x: number, y: number, z: number) {
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(this.half(false), PLAYER.radius)
      .setCollisionGroups(GROUP.player).setSolverGroups(0));
    this.ctl = world.createCharacterController(0.02);
    this.ctl.enableAutostep(0.28, 0.15, false);
    this.ctl.enableSnapToGround(0.2);
    this.ctl.setMaxSlopeClimbAngle(0.8);
    this.ctl.setApplyImpulsesToDynamicBodies(true);
    this.ctl.setCharacterMass(14);                                  // enough to shove a box, not a van
    this.place(x, y, z);
  }
  private half(c: boolean) { return (c ? PLAYER.crouchHeight : PLAYER.height) / 2 - PLAYER.radius; }
  private get height() { return this.crouched ? PLAYER.crouchHeight : PLAYER.height; }

  place(x: number, y: number, z: number) {
    Object.assign(this.pos, { x, y, z });
    Object.assign(this.vel, { x: 0, y: 0, z: 0 });
    this.sync();
  }
  /** Moves without losing speed: used while riding in the van. */
  shift(x: number, y: number, z: number) { this.pos.x += x; this.pos.y += y; this.pos.z += z; this.sync(); }
  /** Thrown by something heavy. */
  shove(x: number, y: number, z: number) { this.vel.x = x; this.vel.y = y; this.vel.z = z; this.grounded = false; this.stun = 0.7; }
  /** Sitting in the van: nothing should bump into the empty spot. */
  set solid(on: boolean) { if (this.collider.isEnabled() !== on) this.collider.setEnabled(on); }
  /** Slide by this much, stopped by walls. */
  nudge(x: number, y: number, z: number) {
    this.ctl.computeColliderMovement(this.collider, { x, y, z }, undefined, GROUP.nudge);
    const m = this.ctl.computedMovement();
    this.shift(m.x, m.y, m.z);
  }
  /** Duck at once, for low places. */
  duck() { this.setCrouch(true); }
  private sync() {
    this.collider.setTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2 + 0.02, z: this.pos.z });
  }
  private setCrouch(want: boolean) {
    if (want === this.crouched) return;
    if (!want) {
      const top = { x: this.pos.x, y: this.pos.y + PLAYER.crouchHeight - 0.05, z: this.pos.z };
      if (this.physics.ray(top, { x: 0, y: 1, z: 0 }, PLAYER.height - PLAYER.crouchHeight + 0.1, this.collider) !== null) return;
    }
    this.crouched = want;
    this.collider.setHalfHeight(this.half(want));
    this.sync();
  }

  /** Kerbs and thresholds: the same step taken from a little higher, then set down again. Keeps walking speed even. */
  private climb(dt: number) {
    const lift = 0.22, y = this.pos.y, x = this.pos.x, z = this.pos.z, sum = { x: 0, y: 0, z: 0 };
    for (const d of [{ x: 0, y: lift, z: 0 }, { x: this.vel.x * dt, y: 0, z: this.vel.z * dt }, { x: 0, y: -lift - 0.02, z: 0 }]) {
      this.ctl.computeColliderMovement(this.collider, d);
      const m = this.ctl.computedMovement();
      sum.x += m.x; sum.y += m.y; sum.z += m.z;
      Object.assign(this.pos, { x: x + sum.x, y: y + sum.y, z: z + sum.z });
      this.sync();
    }
    const ok = this.ctl.computedGrounded();
    Object.assign(this.pos, { x, y, z });
    this.sync();
    return ok ? sum : null;
  }

  step(dt: number, wish: { x: number; z: number; sprint: boolean; crouch: boolean; jump: boolean; slow?: number }) {
    this.setCrouch(wish.crouch);
    const top = this.crouched ? PLAYER.crouch : (wish.sprint ? PLAYER.sprint : PLAYER.walk) * (wish.slow ?? 1);
    this.stun = Math.max(0, this.stun - dt);
    const k = 1 - Math.exp(-(this.stun > 0 ? 1.2 : this.grounded ? PLAYER.accel : PLAYER.airAccel) * dt);
    this.vel.x += (wish.x * top - this.vel.x) * k;
    this.vel.z += (wish.z * top - this.vel.z) * k;
    if (this.grounded && wish.jump && !this.crouched) { this.vel.y = PLAYER.jump; this.grounded = false; }
    // On the ground, snapping holds us down. Pushing into the floor instead makes the solver drop whole steps.
    else this.vel.y = this.grounded ? 0 : Math.max(-20, this.vel.y - PLAYER.gravity * dt);

    this.ctl.computeColliderMovement(this.collider, { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt });
    const was = this.grounded, fall = this.vel.y;
    let m = { ...this.ctl.computedMovement() }, on = this.ctl.computedGrounded();
    const wanted = Math.hypot(this.vel.x, this.vel.z) * dt;
    if (was && this.vel.y === 0 && wanted > 0.005 && Math.hypot(m.x, m.z) < wanted * 0.9) {
      const up = this.climb(dt);
      if (up && Math.hypot(up.x, up.z) > Math.hypot(m.x, m.z) * 1.1) { m = up; on = true; }
    }
    // The solver now and then gives up a few percent of a step for its safety margin. Take it back, or walking pulses.
    const got = Math.hypot(m.x, m.z);
    if (was && on && got < wanted && got > wanted * 0.9) { m.x *= wanted / got; m.z *= wanted / got; }
    this.pos.x += m.x; this.pos.y += m.y; this.pos.z += m.z;
    this.grounded = this.vel.y <= 0 && on;
    if (this.grounded && !was) this.landed = Math.min(1, -fall / 8);
    if (this.vel.y > 0 && m.y < this.vel.y * dt * 0.5) this.vel.y = 0;            // bumped the ceiling
    // Walls take away the speed that was pushed into them.
    this.vel.x = m.x / dt; this.vel.z = m.z / dt;
    if (this.pos.y < WORLD.minY + 0.5) this.place(-5, 0.1, 5.4);                    // should be impossible: recover anyway
    this.sync();
  }
}
