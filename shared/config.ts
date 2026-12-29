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
  maxMessageBytes: 2048,
  maxMessagesPerSecond: 120,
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
  jump: 4.2,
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
export const WORLD = { minX: -13, maxX: 13, minY: -1, maxY: 7, minZ: -10, maxZ: 10 };

export const SPAWNS: ReadonlyArray<{ x: number; y: number; z: number; yaw: number }> = [
  { x: -5.0, y: 0, z: 5.4, yaw: -0.55 },
  { x: -3.4, y: 0, z: 6.2, yaw: -0.35 },
];

export const VENT_SWITCH = { x: 1.72, y: 1.45, z: -3.3, reach: 2.4 };
