/**
 * Standing-start procedure (32.01).
 *
 * The grid places every car on its own side of the road. This module
 * fixes three rules for the opening metres:
 *
 *  1. Preferred line — a car holds its grid lane, then blends into its
 *     racing line over its own merge distance. Front rows merge first,
 *     so the rows converge in order instead of crossing at once.
 *  2. Convergence — `startLaneBlend` is monotonic and smooth: no darting
 *     across the road, the lane change is finished by `mergeDistance`.
 *  3. Jam exit — a car that is nearly stopped behind a rival during the
 *     start aims at the side with more room (`jamExitLane`), so a pile-up
 *     at the first corner clears instead of growing.
 *
 * Pure functions: no DOM, no car state, so the rules are testable and the
 * AI and the start stand share one definition.
 */

import { clamp } from '../utils/math';

/** Metres a car holds its grid lane before starting to merge. */
export const START_HOLD_M = 22;
/** Length of the blend from the grid lane into the racing line, metres. */
export const START_MERGE_M = 80;
/** Extra merge distance for every row behind the front row. */
export const START_ROW_STEP_M = 25;
/** Launch ramp length: full throttle at this distance. */
export const START_LAUNCH_M = 70;
/** Launch fraction at zero distance. */
export const START_LAUNCH_MIN = 0.55;
/** A car slower than this during the start can be in a jam. */
export const START_JAM_SPEED_MPS = 6;
/** A rival closer than this ahead can block the car. */
export const START_JAM_GAP_M = 7;
/** A rival within this lateral distance is in the car's lane. */
export const START_JAM_LATERAL_M = 2.6;
/** How far to the side a jammed car aims to pass. */
export const START_JAM_CLEARANCE_M = 2.8;
/** Grid lane as a fraction of the track half width (matches `Track.gridSlot`). */
export const GRID_LANE_FRACTION = 0.42;

/**
 * Forward distance around the lap from the grid position to the current
 * position. Always 0..length, so a car never re-enters the start window
 * from behind (the shortest-path gap turns negative after half a lap).
 */
export function startTravel(fromAlong: number, along: number, length: number): number {
  const raw = along - fromAlong;
  return ((raw % length) + length) % length;
}

/** Grid lane for a 0-based slot, matching `Track.gridSlot`. */
export function startGridLane(trackHalfWidth: number, gridSlot: number): number {
  const side = gridSlot % 2 === 0 ? -1 : 1;
  return side * trackHalfWidth * GRID_LANE_FRACTION;
}

/** Distance at which this grid slot has fully merged into its racing line. */
export function startMergeDistance(gridSlot: number): number {
  const row = Math.max(0, Math.floor(gridSlot / 2));
  return START_HOLD_M + row * START_ROW_STEP_M + START_MERGE_M;
}

/**
 * Preferred lateral target during the start: the grid lane is held, then
 * a smooth (smoothstep) blend to the racing line. Progress is clamped, so
 * the value is stable before and after the start window.
 */
export function startLaneBlend(
  gridLane: number,
  racingLineLane: number,
  distanceM: number,
): number {
  const t = clamp((distanceM - START_HOLD_M) / START_MERGE_M, 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return gridLane * (1 - smooth) + racingLineLane * smooth;
}

/** Launch throttle fraction: 0.55 at the line, 1.0 after START_LAUNCH_M. */
export function startThrottleRamp(distanceM: number): number {
  const t = clamp(distanceM / START_LAUNCH_M, 0, 1);
  return START_LAUNCH_MIN + (1 - START_LAUNCH_MIN) * t;
}

/**
 * Jam exit: aim at the side of the blocked rival that has more room,
 * inside the racing-line corridor. Returns the rival lane unchanged when
 * both sides are equally closed (caller then just follows).
 */
export function jamExitLane(
  obstacleLateral: number,
  trackHalfWidth: number,
  lateralLimit: number,
): number {
  const limit = Math.min(trackHalfWidth, lateralLimit);
  const left = clamp(obstacleLateral - START_JAM_CLEARANCE_M, -limit, limit);
  const right = clamp(obstacleLateral + START_JAM_CLEARANCE_M, -limit, limit);
  const leftRoom = Math.abs(left - obstacleLateral);
  const rightRoom = Math.abs(right - obstacleLateral);
  if (Math.max(leftRoom, rightRoom) < START_JAM_CLEARANCE_M * 0.5) return obstacleLateral;
  return rightRoom >= leftRoom ? right : left;
}
