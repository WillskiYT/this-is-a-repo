import { BOXES, VAN } from './config';
import type { Placement, SimFrame } from './protocol';

/** A box in its place in the warehouse. */
export const homeOf = (id: number): Placement => { const h = BOXES.home[id]; return [id, h.x, h.y + BOXES.size.y / 2 + 0.01, h.z, 0, 0, 0]; };
/** The van and boxes as they stand when a shift starts. */
export function startFrame(): SimFrame {
  const v = VAN.home, f = [0, v.x, v.y, v.z, 0, Math.sin(v.yaw / 2), 0, Math.cos(v.yaw / 2), 0, 0, 0, 0, 0, 0];
  BOXES.home.forEach((_, i) => { const h = homeOf(i); f.push(h[1], h[2], h[3], 0, 0, 0, 1); });
  return f;
}
