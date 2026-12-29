import RAPIER from '@dimforge/rapier3d-compat';
import { PLAYER, WORLD } from '../shared/config';

export class Physics {
  private world!: RAPIER.World;
  static async create() {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: -PLAYER.gravity, z: 0 });
    return p;
  }
  /** Solid box: centre, full size, turn around Y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }));
  }
  cylinder(x: number, y: number, z: number, r: number, h: number) {
    this.world.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, y, z));
  }
  ready() { this.world.step(); }
  /** Distance to the first solid thing, or null. */
  ray(o: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, max: number, skip?: RAPIER.Collider) {
    const h = this.world.castRay(new RAPIER.Ray(o, d), max, true, undefined, undefined, skip);
    return h ? h.timeOfImpact : null;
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

  constructor(private world: RAPIER.World, private physics: Physics, x: number, y: number, z: number) {
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(this.half(false), PLAYER.radius));
    this.ctl = world.createCharacterController(0.02);
    this.ctl.enableAutostep(0.28, 0.15, false);
    this.ctl.enableSnapToGround(0.2);
    this.ctl.setMaxSlopeClimbAngle(0.8);
    this.place(x, y, z);
  }
  private half(c: boolean) { return (c ? PLAYER.crouchHeight : PLAYER.height) / 2 - PLAYER.radius; }
  private get height() { return this.crouched ? PLAYER.crouchHeight : PLAYER.height; }

  place(x: number, y: number, z: number) {
    Object.assign(this.pos, { x, y, z });
    Object.assign(this.vel, { x: 0, y: 0, z: 0 });
    this.sync();
  }
  private sync() {
    this.collider.setTranslation({ x: this.pos.x, y: this.pos.y + this.height / 2 + 0.02, z: this.pos.z });
    this.world.step();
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

  step(dt: number, wish: { x: number; z: number; sprint: boolean; crouch: boolean; jump: boolean }) {
    this.setCrouch(wish.crouch);
    const top = this.crouched ? PLAYER.crouch : wish.sprint ? PLAYER.sprint : PLAYER.walk;
    const k = 1 - Math.exp(-(this.grounded ? PLAYER.accel : PLAYER.airAccel) * dt);
    this.vel.x += (wish.x * top - this.vel.x) * k;
    this.vel.z += (wish.z * top - this.vel.z) * k;
    if (this.grounded && wish.jump && !this.crouched) { this.vel.y = PLAYER.jump; this.grounded = false; }
    else this.vel.y = this.grounded ? -1 : Math.max(-20, this.vel.y - PLAYER.gravity * dt);

    this.ctl.computeColliderMovement(this.collider, { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt });
    const m = this.ctl.computedMovement(), was = this.grounded, fall = this.vel.y;
    this.pos.x += m.x; this.pos.y += m.y; this.pos.z += m.z;
    this.grounded = this.vel.y <= 0 && this.ctl.computedGrounded();
    if (this.grounded && !was) this.landed = Math.min(1, -fall / 8);
    if (this.vel.y > 0 && m.y < this.vel.y * dt * 0.5) this.vel.y = 0;            // bumped the ceiling
    // Walls take away the speed that was pushed into them.
    this.vel.x = m.x / dt; this.vel.z = m.z / dt;
    if (this.pos.y < WORLD.minY + 0.5) this.place(0, 0.1, 5);                       // should be impossible: recover anyway
    this.sync();
  }
}
