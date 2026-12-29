/** Every number worth tuning lives here. Units: metres, seconds, radians. */
export const NET = {
  port: 2130,
  /** How often each client sends its own position. */
  sendHz: 30,
  /** The other player is drawn this far in the past so there is always data to interpolate between. */
  interpDelayMs: 100,
  /** Longest time to keep moving the other player when their updates stop. */
  maxExtrapolateMs: 120,
  heartbeatMs: 3000,
  /** No reply for this long means the connection is dead. */
  timeoutMs: 9000,
  /** An abandoned room is kept this long so both players can come back. */
  emptyRoomTtlMs: 30 * 60_000,
  maxRooms: 50,
  maxMessageBytes: 4096,
  maxMessagesPerSecond: 150,
  maxBadJoins: 8,
};

export const PLAYER = {
  radius: 0.3,
  height: 1.8,
  crouchHeight: 1.2,
  eye: 1.66,
  crouchEye: 1.05,
  walk: 2.7,
  sprint: 5.0,
  crouch: 1.3,
  accel: 14,
  airAccel: 3,
  jump: 4.6,
  gravity: 14,
};

export const SHIFT = {
  /** The shift always starts at 2:13 AM. The clock starts moving in the "full night" stage. */
  startMinutes: 2 * 60 + 13,
};

export const AIR = {
  /** Seconds for clean air to turn foul with the fans off, and to clear with them on. */
  foulSeconds: 40,
  clearSeconds: 14,
};

/** Playable area. The server refuses positions outside it. */
export const WORLD = { minX: -174, maxX: 13, minY: -3, maxY: 25, minZ: -84, maxZ: 84 };

export const SPAWNS: ReadonlyArray<{ x: number; y: number; z: number; yaw: number }> = [
  { x: -5.0, y: 0, z: 5.4, yaw: -0.55 },
  { x: -3.4, y: 0, z: 6.2, yaw: -0.35 },
];

export const VENT_SWITCH = { x: 1.72, y: 1.45, z: -3.3, reach: 2.4 };

/** The roller door between the bay and the street, and the button that works it from either side. */
export const DOOR = { x: -12, halfWidth: 1.95, height: 3.3, seconds: 2.4 };
export const DOOR_BUTTONS = [{ x: -11.86, y: 1.35, z: 2.62 }, { x: -12.52, y: 1.35, z: 2.62 }];

/** Van space: x right, y up, z towards the back, ground at 0. */
export const VAN = {
  home: { x: -8.35, y: 0.02, z: 0, yaw: Math.PI / 2 },
  mass: 2100,
  /** Height of the centre of mass. High enough to lean, low enough to forgive. */
  com: 0.72,
  /** Leverage, in metres, of cornering forces on the body. Higher tips over sooner. */
  lean: 0.53,
  engineForce: 8200, enginePower: 78_000, reverseForce: 5200, topSpeed: 25, topReverse: 6,
  brake: 62, handbrake: 60, drag: 0.9,
  steerMax: 0.62, steerFast: 0.13, steerRate: 2.1, steerReturn: 3.4,
  wheel: { radius: 0.36, x: 0.86, front: -1.72, rear: 1.68, rest: 0.32, stiffness: 26, compression: 2.4, relaxation: 3.4, travel: 0.22, grip: 1.3, gripHandbrake: 0.6, side: 0.95 },
  /** Inside of the cargo space. */
  cargo: { x: 0.9, y0: 0.63, y1: 2.38, z0: -0.1, z1: 2.68 },
  eyes: [{ x: -0.45, y: 1.74, z: -0.42 }, { x: 0.45, y: 1.74, z: -0.42 }],
  seatFeet: { y: 0.64, z: -0.62 },
  doors: [{ x: -1.0, y: 1.35, z: -0.7 }, { x: 1.0, y: 1.35, z: -0.7 }],
  back: { x: 0, y: 1.3, z: 2.75 },
  reach: 2.3,
};

export const BOXES = {
  size: { x: 0.52, y: 0.46, z: 0.7 },
  mass: 9,
  home: [
    { x: -2.2, y: 0, z: -2.3 }, { x: -2.2, y: 0.47, z: -2.3 }, { x: -2.2, y: 0, z: -1.35 },
    { x: -2.2, y: 0.47, z: -1.35 }, { x: -2.2, y: 0, z: -0.4 }, { x: -2.2, y: 0.47, z: -0.4 },
  ],
  reach: 2.5,
  throwMin: 2.2, throwMax: 8.5, chargeSeconds: 0.9,
};

export const JOB = {
  /** Boxes wanted at each address, and how close to the doormat they must land. */
  boxes: 2,
  radius: 1.9,
};
