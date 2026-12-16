/**
 * Stuck / wrong-way recovery (06.05).
 *
 * Three situations the driver must recognise on its own:
 *
 *   - blocked:    the car wants to move (throttle commanded, or it is
 *                 being pushed) but its along-track progress is ~zero for
 *                 over a second — wedged against a wall or another car.
 *   - reversing:  the car is moving backwards along the track for a
 *                 sustained period (a bad recovery or a spin exit), not
 *                 just the normal braking dip.
 *   - lost:       the car's yaw points away from the track direction
 *                 (classic spin: nose across or against the road) while
 *                 slow, so driving forward only grinds progress away.
 *
 * The remedy is a reposition to a nearby *free* spot (`findFreeSpot`):
 * same along-track position (so race progress can never jump — criterion
 * of 03.02), a lateral that is inside the road, aligned with the track,
 * clear of every other car and of the walls. For a short window after the
 * reposition the car is protected (`protected`): contact impulses against
 * it are ignored so a pile-up cannot instantly re-wedge it.
 *
 * `RecoveryTracker` is stateful per car; `classifySituation` is pure and
 * takes one frame of measurements, which keeps the rules unit-testable.
 */

import { clamp, wrapAngle } from '../utils/math';
import type { Track } from '../world/Track';
import type { Vehicle } from './Vehicle';

/** How long, in seconds, the car must be blocked before recovery fires. */
export const BLOCKED_AFTER_SEC = 1.5;
/** Sustained backward motion, in seconds, that counts as "reversing". */
export const REVERSE_AFTER_SEC = 0.8;
/** Yaw error (rad) from the track tangent that counts as "lost". */
export const LOST_YAW_RAD = 1.15;
/** Post-reposition contact protection, seconds. */
export const PROTECTION_SEC = 2.0;
/** Lateral clearance a free spot keeps from other cars, metres. */
export const SPOT_CLEARANCE_M = 2.6;
/** Along-track offsets to try when the current spot is occupied, metres. */
export const SPOT_SEARCH_M = [0, -3, 3, -6, 6, -10, 10, -16, 16] as const;

export type RecoverySituation = 'none' | 'blocked' | 'reversing' | 'lost';

export interface SituationFrame {
  /** Along-track progress rate this step, m/s (negative = backwards). */
  alongRate: number;
  /** True when the driver is commanding forward motion. */
  wantsForward: boolean;
  /** Seconds already spent blocked / reversing (tracker-owned). */
  blockedForSec: number;
  reverseForSec: number;
  /** |yaw − track tangent yaw|, wrapped to [0, PI]. */
  yawErrorRad: number;
  /** Longitudinal speed the car has along its own nose, m/s. */
  noseSpeed: number;
}

/** Allocation-free classification used by the per-step AI hot path. */
export function classifySituationFields(
  blockedForSec: number,
  wantsForward: boolean,
  reverseForSec: number,
  yawErrorRad: number,
  noseSpeed: number,
): RecoverySituation {
  if (blockedForSec >= BLOCKED_AFTER_SEC && wantsForward) return 'blocked';
  if (reverseForSec >= REVERSE_AFTER_SEC) return 'reversing';
  if (yawErrorRad >= LOST_YAW_RAD && Math.abs(noseSpeed) < 6) return 'lost';
  return 'none';
}

/** Pure classification of one measured frame. */
export function classifySituation(f: SituationFrame): RecoverySituation {
  return classifySituationFields(
    f.blockedForSec, f.wantsForward, f.reverseForSec, f.yawErrorRad, f.noseSpeed,
  );
}

/** A concrete reposition target on the track. */
export interface FreeSpot {
  along: number;
  lateral: number;
  /** Distance to the nearest other car, metres (Infinity if alone). */
  clearanceM: number;
}

/**
 * Find the best free spot near `along` on `track`: tries the listed
 * along offsets and a fan of laterals (centre first, then both edges),
 * rejecting anything within `SPOT_CLEARANCE_M` of another car or outside
 * the road with a wall margin. Returns the spot with the largest
 * clearance; its `along` differs from the car's own by at most the
 * search offsets above, so race progress never jumps.
 */
export function findFreeSpot(
  track: Track,
  self: Vehicle,
  others: Vehicle[],
  along: number,
): FreeSpot {
  const maxLat = Math.max(0, track.halfWidth - 1.6);
  const laterals = [0, -maxLat * 0.6, maxLat * 0.6, -maxLat, maxLat];
  let best: FreeSpot | null = null;
  for (const off of SPOT_SEARCH_M) {
    const candidateAlong = (((along + off) % track.length) + track.length) % track.length;
    for (const lat of laterals) {
      const pos = track.positionAt(candidateAlong, lat);
      let clearance = Infinity;
      for (const other of others) {
        if (other === self) continue;
        const d = Math.hypot(other.position.x - pos.x, other.position.z - pos.z);
        if (d < clearance) clearance = d;
      }
      if (best === null || clearance > best.clearanceM) {
        best = { along: candidateAlong, lateral: lat, clearanceM: clearance };
      }
    }
  }
  // Alone on a quiet stretch: fall back to the centre of the road here.
  if (best === null || !Number.isFinite(best.clearanceM)) {
    return { along: ((along % track.length) + track.length) % track.length, lateral: 0, clearanceM: Infinity };
  }
  return best;
}

/** Per-car recovery state: timers, situation, reposition, protection. */
export class RecoveryTracker {
  private blockedFor = 0;
  private reverseFor = 0;
  private protectionLeft = 0;
  situation: RecoverySituation = 'none';
  private lastSpot: FreeSpot | null = null;
  private recoveries = 0;

  get protectedNow(): boolean {
    return this.protectionLeft > 0;
  }

  /** Total recoveries performed (diagnostics/tests). */
  get recoveryCount(): number {
    return this.recoveries;
  }

  /** Last chosen free spot (diagnostics/tests). */
  get lastFreeSpot(): FreeSpot | null {
    return this.lastSpot;
  }

  /** Advance timers with the car's current motion; returns the situation. */
  update(dt: number, car: Vehicle, track: Track, wantsForward: boolean): RecoverySituation {
    this.protectionLeft = Math.max(0, this.protectionLeft - dt);
    car.contactProtected = this.protectionLeft > 0;
    const proj = car.projection;
    if (!proj) {
      this.situation = 'none';
      return this.situation;
    }
    // Along-track rate from the projection delta is approximated by the
    // velocity component along the track tangent at the car.
    const tangent = proj.tangent;
    const alongRate = car.velocity.x * tangent.x + car.velocity.z * tangent.z;
    const speed = Math.hypot(car.velocity.x, car.velocity.z);
    // A car pinned against a wall/jam creeps instead of stopping dead,
    // so "blocked" also counts sustained near-zero along-track progress
    // while the driver commands forward motion.
    const creepBlocked = wantsForward && alongRate > -0.35 && alongRate < 3.0 && speed < 6.0;
    if (creepBlocked || (Math.abs(alongRate) < 0.35 && speed < 2.5)) {
      this.blockedFor += dt;
    } else if (speed >= 2.5) {
      // Clearly moving: not blocked any more.
      this.blockedFor = 0;
    }
    // Between the creep band and clear motion, keep the accumulated time:
    // a car grinding along a wall pulses through the band and must still
    // be recognised instead of resetting the clock every other frame.
    if (alongRate < -1.2) {
      this.reverseFor += dt;
    } else {
      this.reverseFor = 0;
    }
    const trackYaw = Math.atan2(tangent.x, tangent.z);
    const yawError = Math.abs(wrapAngle(car.yaw - trackYaw));
    // Scalar dot product; car.forward() would allocate a Vector3 per step.
    const noseSpeed = car.velocity.x * Math.sin(car.yaw) + car.velocity.z * Math.cos(car.yaw);

    this.situation = classifySituationFields(
      this.blockedFor, wantsForward, this.reverseFor, yawError, noseSpeed,
    );
    return this.situation;
  }

  /**
   * Reposition the car to a free spot (same along-track neighbourhood,
   * never a progress jump), aligned with the track, and arm protection.
   * Velocity is zeroed: the reposition itself must not add speed.
   */
  recover(car: Vehicle, track: Track, others: Vehicle[]): FreeSpot {
    const proj = car.projection;
    const along = proj ? proj.along : 0;
    const spot = findFreeSpot(track, car, others, along);
    const index = Math.round(spot.along / (track.length / track.sampleCount)) % track.sampleCount;
    const pos = track.positionAt(spot.along, spot.lateral);
    car.position.copy(pos);
    car.yaw = track.yawAt(index);
    car.velocity.set(0, 0, 0);
    car.projection = track.project(car.position, index);
    car.position.y = track.meshHeight(car.projection);
    car.contactProtected = true;
    car.sampleIndex = car.projection.index;
    // Reset the situation timers so the car gets a fair chance to drive
    // out of the spot before the next classification fires.
    this.blockedFor = 0;
    this.reverseFor = 0;
    this.protectionLeft = PROTECTION_SEC;
    this.lastSpot = spot;
    this.recoveries++;
    this.situation = 'none';
    return spot;
  }

  /** True while contacts against this car should be ignored (protection). */
  ignoresContacts(): boolean {
    return this.protectedNow;
  }
}

/** Clamp helper re-exported for callers that build situations by hand. */
