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
  /** The same between two browsers. Longer, because the other page may only be stuck drawing; a closed tab says goodbye, and the browser reports a cut line. */
  directTimeoutMs: 20000,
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

/** The night: calls, customers and money. Clock times are minutes after midnight. */
export const NIGHT = {
  /** The clock stands at 2:13 until the first call is answered, then runs to 6:00 in this many real seconds. */
  start: 2 * 60 + 13, end: 6 * 60, seconds: 600,
  /** What the night has to bring in, alone and with two. */
  target: { solo: 250, duo: 450 },
  phone: {
    /** Seconds before the first ring, between calls, and until the caller gives up. It only rings while someone is in the building. */
    first: 4, gap: [24, 46], rings: 30,
    /** Open orders at once, alone and with two. Nobody calls after `last`. */
    open: { solo: 2, duo: 3 }, last: 4 * 60 + 55,
  },
  order: {
    /** Clock minutes to deliver one box, more for each extra one, and a bit of luck. */
    time: 88, perBox: 18, luck: 22,
    /** Never due later than this. Late is still welcome for `grace` minutes, but cheaper. */
    latest: 5 * 60 + 52, grace: 40,
  },
  /** How close to the doormat a box must stand, and you, to do business. */
  mat: 1.9, talk: 3.4,
  price: {
    /** Dollars for a box, by grade from F to A. */
    box: [12, 35, 70, 100, 130],
    late: 0.7, mid: 0.6, short: 0.9, mood: 0.08,
    /** The most a customer can be talked up to, as a share of the fair price. */
    most: 1.35,
  },
  haggle: {
    /** Width of the good zone, how much it shrinks each round, and the share of it that is perfect. */
    zone: 0.27, shrink: 0.85, perfect: 0.36,
    /** Sweeps of the needle per second, and how much faster each round. */
    speed: 0.62, faster: 0.17,
    /** Share of the way to the best price won by a hit and by a perfect one. */
    hit: 0.24, great: 0.42,
    /** Patience, from 1 to 0: lost by a miss, by asking at all, and per second of standing there. */
    miss: 0.36, ask: 0.05, wait: 1 / 45, mood: 0.12,
  },
  /** At this mood a regular stops calling. */
  gone: -3,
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

/** The burner phone on the desk in the bay. */
export const PHONE = { x: -9.72, y: 0.84, z: 8.22, reach: 2.4 };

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

/** The production line: suit up, mix, cook, pour, cool, bag. */
export const LINE = {
  recipe: {
    /** Scoops in a batch, and the most the vat takes. */
    need: 7, max: 10,
    /** Every recipe starts from this. The rest of the scoops are drawn at random. */
    base: { sugar: 2, wobble: 1, blue: 1, regret: 1 },
    /** Quality lost for each scoop too many or too few, and how far off still counts as right. */
    wrong: 0.2, slack: 0.12,
  },
  /** Regret Extract is mixed on site: three vials in the order on the card, then swirl the flask. */
  lab: {
    vials: ['Monday', "Ex's Number", 'Reply All', '3 AM Text', 'Sunk Cost', 'Group Chat'], order: 3,
    /** To empty one vial, and to swirl it red at full speed. */
    pourSeconds: 1.1, swirlSeconds: 3.5,
    /** How much of the wrong vial it takes to ruin the flask, and the clean air that costs. */
    wrong: 0.3, smoke: 0.2,
  },
  /** Pouring ingredients by hand. A sack, tub or bottle holds a few scoops; nothing comes out until it has tipped over. */
  tip: {
    hold: 2, seconds: 0.4,
    /** Scoops per second, and how unevenly it comes: clumps of powder, a glugging bottle. */
    sugar: { rate: 0.8, lumps: 0, beat: 1 }, wobble: { rate: 0.65, lumps: 0.85, beat: 5 }, blue: { rate: 0.85, lumps: 0.3, beat: 3 }, regret: { rate: 0.55, lumps: 0.95, beat: 8 },
  },
  gas: {
    /** How fast the valve turns, from shut (0) to open (1) per second. */
    turn: 0.45,
    /** Seconds the vat takes to follow the flame, and how hot full gas would get it. */
    lag: 6, power: 1.35,
    /** The supply wavers: at most this much, changing every so many seconds. */
    surge: 0.24, surgeSeconds: [4, 8],
  },
  heat: { low: 0.55, high: 0.74, boil: 1 },
  cook: {
    /** With good stirring in the green. Below the green it hardly cooks at all. */
    seconds: 22, coldRate: 0.25,
    /** Quality lost per second when too hot, and when nobody stirs. */
    burn: 0.05, stick: 0.035, worst: 0.7, boilOver: 0.15,
    /** Below this it counts as not stirring. */
    lazy: 0.25,
    /** After this much cooking the recipe is final. */
    closed: 0.15,
  },
  /** Someone alone may clip the paddle to the motor. Slower than a person, and it jams. */
  clamp: { stir: 0.7, jamSeconds: [8, 14] },
  pour: { trays: 3, lanes: 3, spare: 0.9, scrapings: 2.4, laneSeconds: 1.5, aloneFlow: 0.75, slide: 1.7, full: 0.85, spill: 0.35 },
  /** On the rack. With the fans off it takes far longer. Left too long it goes hard; alone you get longer, because nobody can fetch it while you drive. */
  cool: { seconds: 20, fansOff: 0.35, elsewhere: 0.12, graceSeconds: 30, graceAlone: 80, hardPerSecond: 1.2, hardMost: 45, sticky: 60 },
  bag: { perBox: 4, grams: 250, bear: 12, flow: [80, 125], good: 14, bad: 80, longest: 6, least: 40 },
  /** Quality lost each time dirty gloves or a bare face get near the candy. */
  dirt: 0.1, dirtWorst: 0.42,
  /** How much of the clean air one second of burning, or one boil-over, uses up. */
  smoke: 0.09, boilSmoke: 0.45,
  trays: 4,
  /** Boxes left over from last night, so the van has something to do at once. */
  leftovers: 2, leftoverQuality: 66,
  reach: 2.1,
};
/** How paddles, sacks and trays are reached: where things are, and where you stand to work them. */
export const STATIONS = {
  suit: { x: 1.7, y: 1.4, z: -4.75 },
  sugar: { x: 10.8, y: 0.8, z: -6.4 }, wobble: { x: 6.35, y: 1.08, z: -8.3 }, regret: { x: 7.5, y: 1.08, z: -8.3 }, blue: { x: 2.75, y: 0.95, z: -6.45 },
  vat: { x: 4.2, y: 1.1, z: -6.9 }, motor: { x: 4.2, y: 1.5, z: -6.9 }, drain: { x: 3.75, y: 0.42, z: -6.1 },
  mould: { x: 8.75, y: 0.95, z: -8.3 }, spout: { x: 5.52, y: 0.72, z: -6.9 },
  rack: [{ x: 10.05, y: 0.72, z: -8.45 }, { x: 10.05, y: 1.12, z: -8.45 }, { x: 10.05, y: 1.52, z: -8.45 }],
  table: { x: 6.35, y: 0.94, z: -3.9 }, box: { x: 8.32, y: 1.14, z: -3.9 }, bin: { x: 10.7, y: 0.8, z: -0.4 },
};
/** `at` is what you hold, `x` `z` where your feet go, `yaw` and `pitch` where you look. */
export const POSTS = {
  stir: { at: { x: 4.2, y: 1.2, z: -6.15 }, x: 4.2, z: -5.42, yaw: 0, pitch: -0.52 },
  valve: { at: { x: 2.36, y: 1.36, z: -4.75 }, x: 3.02, z: -4.75, yaw: Math.PI / 2, pitch: -0.13 },
  lab: { at: { x: 7.5, y: 1.0, z: -8.1 }, x: 7.5, z: -7.45, yaw: 0, pitch: -0.56 },
  tap: { at: { x: 5.02, y: 1.28, z: -6.2 }, x: 5.2, z: -5.55, yaw: -0.22, pitch: -0.62 },
  tray: { at: { x: 5.6, y: 0.85, z: -6.9 }, x: 6.28, z: -6.9, yaw: Math.PI / 2, pitch: -0.85 },
  scale: { at: { x: 7.3, y: 1.1, z: -3.85 }, x: 7.3, z: -3.02, yaw: 0, pitch: -0.55 },
};
