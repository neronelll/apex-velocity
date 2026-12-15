/**
 * Defence and manoeuvre refusal (32.02).
 *
 * The driver evaluates its place before it changes line:
 *
 *  - The closest rival behind inside the defence window and catching up
 *    makes the driver cover the inside of the next corner. The shift is
 *    proportional to the urgency (gap and closing speed), never more than
 *    `DEFEND_SHIFT_M`.
 *  - A manoeuvre is refused when there is no room: no inside to cover, no
 *    real closing speed, or a rival already alongside within
 *    `DEFEND_SIDE_CLEARANCE_M`. In the last case the driver holds its lane
 *    instead of steering into the other car.
 *
 * The overtake planner in `AIDriver` already refuses a pass when the
 * corridor is narrower than `MIN_PASS_SPACE`; this module is the defensive
 * half of the same decision.
 */

import { clamp } from '../utils/math';

/** Rivals further behind than this are not a threat yet. */
export const DEFEND_GAP_M = 24;
/** Closing speed below this is not a threat (m/s). */
export const DEFEND_CLOSING_MPS = 0.6;
/** Maximum line shift toward the inside (metres). */
export const DEFEND_SHIFT_M = 2.2;
/** A rival within this lateral distance blocks a line change (metres). */
export const DEFEND_SIDE_CLEARANCE_M = 2.6;
/** Approach speed for the last part of the gap (m/s). */
export const DEFEND_FULL_CLOSING_MPS = 6;
/** Line-shift smoothing per second. */
export const DEFEND_RESPONSE = 3;

export interface DefenceInput {
  /** Metres from the driver to the closest rival behind, 0 when none. */
  gapM: number;
  /** Rival speed minus own speed, m/s, positive when catching up. */
  closingMps: number;
  /** Sign of the next corner: +1 right, -1 left, 0 for a straight. */
  insideSign: number;
  /** Lateral offset of the closest rival alongside, null when none. */
  alongsideLateral: number | null;
  /** Current target lateral of the driver, metres. */
  currentLateral: number;
}

/**
 * Lateral shift of the target line to cover the inside of the next corner.
 * Returns 0 when the move is refused: no corner, no threat, or a rival
 * alongside that the shift would crowd.
 */
export function defendShift(input: DefenceInput): number {
  if (input.insideSign === 0) return 0;
  if (!(input.gapM > 0 && input.gapM <= DEFEND_GAP_M)) return 0;
  if (input.closingMps < DEFEND_CLOSING_MPS) return 0;
  const gapUrgency = clamp((DEFEND_GAP_M - input.gapM) / DEFEND_GAP_M, 0, 1);
  const speedUrgency = clamp(input.closingMps / DEFEND_FULL_CLOSING_MPS, 0, 1);
  const shift = input.insideSign * DEFEND_SHIFT_M * gapUrgency * speedUrgency;
  if (shift === 0) return 0;
  const next = input.currentLateral + shift;
  if (input.alongsideLateral !== null && Math.abs(next - input.alongsideLateral) < DEFEND_SIDE_CLEARANCE_M) {
    return 0;
  }
  return shift;
}

/** Smooth a defence shift; a driver never snaps the wheel across the road. */
export function smoothDefence(current: number, desired: number, dt: number): number {
  return current + (desired - current) * clamp(dt * DEFEND_RESPONSE, 0, 1);
}
