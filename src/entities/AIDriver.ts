/** Rival driver logic: follow the precomputed racing line (06.01), brake from its speed profile, avoid contact. */

import * as THREE from 'three';
import type { CarInput, Difficulty } from '../types';
import type { Track } from '../world/Track';
import type { Vehicle } from '../sim/Vehicle';
import { buildRacingLine, brakingDecel, profileSpeedNow, type RacingLine } from '../sim/RacingLine';
import { RecoveryTracker, type RecoverySituation } from '../sim/Recovery';
import {
  DEFEND_GAP_M,
  DEFEND_SIDE_CLEARANCE_M,
  defendShift,
  smoothDefence,
} from '../sim/Defence';
import {
  START_JAM_GAP_M,
  START_JAM_LATERAL_M,
  START_JAM_SPEED_MPS,
  jamExitLane,
  startGridLane,
  startLaneBlend,
  startMergeDistance,
  startThrottleRamp,
  startTravel,
} from '../sim/StartProcedure';
import { clamp, Rng, wrapAngle } from '../utils/math';

/**
 * Driver style (06.02): caution, risk, precision and reaction are the
 * four traits; the rest is derived from them. A style never changes the
 * car's limiting characteristics (top speed, brakes, grip of the spec) —
 * it only changes how much of the car's capability the driver uses.
 */
export interface DriverStyle {
  difficulty: Difficulty;
  /** 0..1: earlier braking, longer horizon, more room behind rivals. */
  caution: number;
  /** 0..1: more of the car's speed/grip used, earlier boost, tighter line. */
  risk: number;
  /** 0..1: steadier line following, less wobble and lane drift. */
  precision: number;
  /** Steering response multiplier. */
  reaction: number;
  /** Fraction of the car's top speed the AI aims for. Derived from risk. */
  speedUse: number;
  /** Lateral acceleration budget in m/s^2. Derived from risk. */
  cornering: number;
  /** How strongly the AI commits beside a rival. Derived from risk. */
  aggression: number;
  /** Assumed fraction of real braking decel in the speed profile. */
  brakeMargin: number;
  /** Metres kept clear of the road edge by the racing line. */
  corridorMargin: number;
  /** Boost tank level needed before nitro is used. */
  boostThreshold: number;
  /** Braking-horizon multiplier. */
  horizonScale: number;
}

const TRAITS: Record<Difficulty, Pick<DriverStyle, 'caution' | 'risk' | 'precision' | 'reaction'>> = {
  rookie: { caution: 0.85, risk: 0.15, precision: 0.35, reaction: 2.4 },
  pro: { caution: 0.55, risk: 0.5, precision: 0.65, reaction: 3.1 },
  elite: { caution: 0.25, risk: 0.85, precision: 0.95, reaction: 3.7 },
};

export function styleForDifficulty(difficulty: Difficulty): DriverStyle {
  const t = TRAITS[difficulty];
  return {
    difficulty,
    ...t,
    speedUse: 0.76 + 0.24 * t.risk,
    cornering: 14 + 10.5 * t.risk,
    aggression: 0.2 + 0.7 * t.risk,
    brakeMargin: 1 - 0.3 * t.caution,
    corridorMargin: 3.0 - 1.2 * t.risk,
    boostThreshold: 0.55 - 0.35 * t.risk,
    horizonScale: 1 + 0.5 * t.caution,
  };
}

export type OvertakeSide = -1 | 0 | 1;
export type OvertakePhase = 'idle' | 'committed' | 'aborted';

/** Diagnostic snapshot of the overtake planner (06.03). */
export interface OvertakeSnapshot {
  phase: OvertakePhase;
  side: OvertakeSide;
  target: Vehicle | null;
  gap: number | null;
  closingSpeed: number;
  closingTimeSec: number;
  brakeReserveM: number;
  spaceLeftM: number;
  spaceRightM: number;
  targetLateral: number;
  attempts: number;
  completed: number;
  aborts: number;
  sideSwitches: number;
}

const PASS_CLEARANCE = 2.7;
const MIN_PASS_SPACE = 2.6;
const ABORT_PASS_SPACE = 2.0;
const SIDE_HOLD_SEC = 1.2;
const ABORT_COOLDOWN_SEC = 2.0;
const COMMIT_COOLDOWN_SEC = 1.2;

/** Wrapped longitudinal gap from `from` to `to` on a closed lap. */
export function lapGap(from: number, to: number, length: number): number {
  let d = to - from;
  d -= Math.round(d / length) * length;
  return d;
}

export interface StartSlot {
  /** 0-based grid slot: row = floor(slot / 2), side = slot % 2. */
  gridSlot: number;
  /** Number of cars on the grid. */
  gridSize: number;
}

export class AIDriver {
  private track: Track;
  private car: Vehicle;
  /** Grid slot for a standing start (32.01); absent outside a race. */
  private startSlot: StartSlot | null;
  private profile: DriverStyle;
  private line: RacingLine;
  private brakeDecel: number;
  private lineOffset: number;
  private wobbleSeed: number;
  private rng: Rng;
  private targetLateral = 0;
  private recovery = new RecoveryTracker();
  private recoveryReverseTimer = 0;
  private throttleSmoothing = 0;
  /** Simulation clock for deterministic wobble (no wall-clock time). */
  private elapsed = 0;
  // Defence state (32.02): smoothed shift toward the inside.
  private defendOffset = 0;
  // Standing-start state (32.01).
  private startAlong: number;
  private startDistance = 0;
  private startLane: number;
  private mergeDistance: number;
  // Overtake planner state (06.03).
  private passPhase: OvertakePhase = 'idle';
  private passSide: OvertakeSide = 0;
  private passTarget: Vehicle | null = null;
  private passCooldown = 0;
  private sideHoldTimer = 0;
  private passLateralTarget = 0;
  private passSpeedCap: number | null = null;
  private passAttempts = 0;
  private passCompleted = 0;
  private passAborts = 0;
  private passSideSwitches = 0;
  private passGap: number | null = null;
  private passClosingSpeed = 0;
  private passClosingTime = Infinity;
  private passBrakeReserve = Infinity;
  private passSpaceLeft = 0;
  private readonly scratchTarget = new THREE.Vector3();
  /** Reused return value so a full grid does not allocate per think(). */
  private readonly out: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
  private passSpaceRight = 0;

  constructor(car: Vehicle, track: Track, difficulty: Difficulty, seed: number, startSlot?: StartSlot) {
    this.car = car;
    this.track = track;
    this.startSlot = startSlot ?? null;
    this.profile = styleForDifficulty(difficulty);
    this.rng = new Rng(seed * 7717 + 31);
    this.lineOffset = this.rng.range(-0.45, 0.45);
    this.wobbleSeed = this.rng.range(0, 100);
    // Per-car racing line + speed profile (06.01): the line is built for
    // this car's brakes/grip and the surface, and reused every frame.
    const wet = !!track.spec.theme.wet;
    this.brakeDecel = brakingDecel(car.spec.brake, wet) * this.profile.brakeMargin;
    this.startAlong = car.projection?.along ?? 0;
    this.startLane = this.startSlot ? startGridLane(track.halfWidth, this.startSlot.gridSlot) : 0;
    this.mergeDistance = this.startSlot ? startMergeDistance(this.startSlot.gridSlot) : 0;
    this.line = buildRacingLine(track, {
      topSpeed: car.spec.topSpeed * this.profile.speedUse,
      latAccel: this.profile.cornering * (wet ? 0.75 : 1),
      brakeDecel: this.brakeDecel,
      accelLimit: car.spec.accel * 0.6,
      wet,
      corridorMargin: this.profile.corridorMargin,
    });
  }

  /** The precomputed racing line this driver follows (06.01). */
  get racingLine(): RacingLine {
    return this.line;
  }

  /** The driver style (06.02): caution / risk / precision / reaction. */
  get style(): DriverStyle {
    return this.profile;
  }

  /** Recovery diagnostics (06.05). */
  get recoveryState(): { situation: RecoverySituation; recoveries: number; protectedNow: boolean } {
    return {
      situation: this.recovery.situation,
      recoveries: this.recovery.recoveryCount,
      protectedNow: this.recovery.protectedNow,
    };
  }

  /** Overtake planner diagnostics (06.03). */
  get overtake(): OvertakeSnapshot {
    return {
      phase: this.passPhase,
      side: this.passSide,
      target: this.passTarget,
      gap: this.passGap,
      closingSpeed: this.passClosingSpeed,
      closingTimeSec: this.passClosingTime,
      brakeReserveM: this.passBrakeReserve,
      spaceLeftM: this.passSpaceLeft,
      spaceRightM: this.passSpaceRight,
      targetLateral: this.passLateralTarget,
      attempts: this.passAttempts,
      completed: this.passCompleted,
      aborts: this.passAborts,
      sideSwitches: this.passSideSwitches,
    };
  }

  private abortPass(): void {
    if (this.passPhase === 'committed') this.passAborts++;
    this.passPhase = 'aborted';
    this.passCooldown = ABORT_COOLDOWN_SEC;
    this.passSide = 0;
    this.passSpeedCap = null;
  }

  /**
   * Overtake planner (06.03): pick the side with room beside the car
   * ahead, hold it briefly, complete once clear, and abort when the
   * corridor closes or braking reserve no longer covers the gap.
   */
  private planOvertake(dt: number, racers: Vehicle[], baseSpeed: number): void {
    const car = this.car;
    const track = this.track;
    const proj = car.projection;
    if (!proj) return;
    this.passCooldown = Math.max(0, this.passCooldown - dt);
    this.sideHoldTimer = Math.max(0, this.sideHoldTimer - dt);
    this.passLateralTarget = 0;

    let best: Vehicle | null = null;
    let bestGap = Infinity;
    let bestLat = 0;
    let bestSpeed = 0;
    for (const other of racers) {
      if (other === car || !other.projection) continue;
      const gap = lapGap(proj.along, other.projection.along, track.length);
      if (gap <= 0 || gap > 45 || gap >= bestGap) continue;
      const lat = other.projection.lateral - proj.lateral;
      if (Math.abs(lat) > 4.2) continue;
      best = other;
      bestGap = gap;
      bestLat = lat;
      bestSpeed = other.velocity.length();
    }

    if (!best) {
      // Passed the target: lapGap <= 0 means we are alongside or ahead.
      if (this.passPhase === 'committed' && this.passTarget?.projection) {
        const gapT = lapGap(proj.along, this.passTarget.projection.along, track.length);
        if (gapT <= -2.5) {
          this.passCompleted++;
          this.passPhase = 'idle';
          this.passSide = 0;
          this.passTarget = null;
          this.passCooldown = COMMIT_COOLDOWN_SEC;
          this.passSpeedCap = null;
          this.passGap = gapT;
        } else if (gapT > 0) {
          this.abortPass();
        } else {
          // Alongside: hold the chosen lane until fully clear.
          this.passGap = gapT;
          this.passLateralTarget = clamp(
            this.passTarget.projection.lateral + this.passSide * PASS_CLEARANCE,
            -track.halfWidth,
            track.halfWidth,
          );
          this.passSpeedCap = Math.max(baseSpeed, this.passTarget.velocity.length() + 2.2);
        }
        return;
      }
      this.passGap = this.passPhase === 'committed' ? this.passGap : null;
      this.passSpaceLeft = 0;
      this.passSpaceRight = 0;
      this.passClosingSpeed = 0;
      this.passClosingTime = Infinity;
      this.passBrakeReserve = Infinity;
      if (this.passPhase === 'committed') this.abortPass();
      else if (this.passPhase === 'aborted' && this.passCooldown <= 0) this.passPhase = 'idle';
      return;
    }

    const speed = Math.max(0, car.velocity.length());
    const gap = bestGap;
    const obstacleLat = best.projection!.lateral;
    const prevTarget = this.passTarget;
    const committedSide = this.passPhase === 'committed' ? this.passSide : 0;
    void committedSide;
    void bestSpeed;
    const halfW = track.halfWidth;
    const laneLeft = clamp(obstacleLat - PASS_CLEARANCE, -halfW, halfW);
    const laneRight = clamp(obstacleLat + PASS_CLEARANCE, -halfW, halfW);
    const leftSpace = Math.min(Math.abs(laneLeft - obstacleLat), Math.abs(-halfW - laneLeft));
    const rightSpace = Math.min(Math.abs(laneRight - obstacleLat), Math.abs(halfW - laneRight));
    this.passSpaceLeft = leftSpace;
    this.passSpaceRight = rightSpace;
    this.passTarget = best;
    this.passGap = gap;
    this.passClosingSpeed = speed - bestSpeed;
    this.passClosingTime = this.passClosingSpeed > 0.05 ? gap / this.passClosingSpeed : Infinity;
    const brakeReserve =
      speed * speed - bestSpeed * bestSpeed + 2 * this.brakeDecel * Math.max(0, gap - 4.5);
    this.passBrakeReserve = brakeReserve / (2 * Math.max(1, this.brakeDecel));

    if (this.passPhase === 'committed' && prevTarget !== best) {
      this.abortPass();
      return;
    }

    if (this.passPhase === 'committed') {
      const side = this.passSide;
      const chosenSpace = side < 0 ? leftSpace : rightSpace;
      const laneLat = clamp(obstacleLat + side * PASS_CLEARANCE, -track.halfWidth, track.halfWidth);
      // Corridor closed, no braking reserve left, or still directly
      // behind at close range (the move aside never happened): abort.
      if (chosenSpace < ABORT_PASS_SPACE || this.passBrakeReserve < 0 || (gap < 6 && Math.abs(bestLat) < 2.0)) {
        this.abortPass();
      } else {
        this.passLateralTarget = laneLat;
        this.passSpeedCap = Math.max(baseSpeed, bestSpeed + 2.2);
      }
      return;
    }

    if (this.passPhase === 'aborted') {
      if (this.passCooldown <= 0) this.passPhase = 'idle';
      else return;
    }
    if (this.passCooldown > 0) return;
    if (this.passClosingSpeed < 0.8 || this.sideHoldTimer > 0) return;
    if (this.passBrakeReserve < 1.5 + 3.5 * this.profile.caution) return;

    // Prefer the side with more room; a small bias keeps the racing line.
    const lineLat = this.line.lateral[proj.index] ?? 0;
    const leftScore = leftSpace + (lineLat < obstacleLat ? 0.25 : 0);
    const rightScore = rightSpace + (lineLat > obstacleLat ? 0.25 : 0);
    let side: OvertakeSide = 0;
    if (leftSpace >= MIN_PASS_SPACE && leftScore >= rightScore) side = -1;
    else if (rightSpace >= MIN_PASS_SPACE) side = 1;
    else if (leftSpace >= MIN_PASS_SPACE) side = -1;
    if (!side) return;

    if (this.passSide && this.passSide !== side) this.passSideSwitches++;
    this.passSide = side;
    this.passPhase = 'committed';
    this.passAttempts++;
    this.sideHoldTimer = SIDE_HOLD_SEC;
    this.passLateralTarget = clamp(obstacleLat + side * PASS_CLEARANCE, -track.halfWidth, track.halfWidth);
    this.passSpeedCap = Math.max(baseSpeed, bestSpeed + 2.2);
  }

  /** Compute the input for this frame. */
  think(dt: number, racers: Vehicle[]): CarInput {
    const car = this.car;
    const track = this.track;
    const proj = car.projection;
    if (!proj) {
      this.out.throttle = 0; this.out.brake = 0; this.out.steer = 0;
      this.out.handbrake = false; this.out.boost = false;
      return this.out;
    }

    const speed = Math.max(0, car.velocity.length());
    const lookahead = 9 + speed * 0.72;
    const lineSteps = Math.round(lookahead / this.line.sampleSpacing);

    // Speed limit from the racing-line profile (06.01), needed by the
    // overtake planner before the steering target is chosen.
    const horizon = (18 + speed * 1.5) * this.profile.horizonScale;
    const profileSpeed = profileSpeedNow(
      this.line,
      proj.index,
      car.spec.topSpeed * this.profile.speedUse,
      this.brakeDecel,
      horizon,
    );
    let targetSpeedBeforePass = Math.min(
      car.spec.topSpeed * this.profile.speedUse,
      Math.max(12, profileSpeed),
    );
    if (car.telemetry.surface === 'grass') targetSpeedBeforePass *= 0.6;

    // 06.03: plan the pass first, then aim at its lateral target.
    this.planOvertake(dt, racers, targetSpeedBeforePass);

    // Racing line (06.01): aim at the precomputed lateral offset for the
    // lookahead sample (entry/apex/exit already smoothed), plus a small
    // per-driver lane offset that only shows on straights.
    const aheadIndex = ((proj.index + lineSteps) % this.line.lateral.length + this.line.lateral.length) % this.line.lateral.length;
    const aheadCurve = track.sampleAt(aheadIndex).curvature;
    const straightness = clamp(1 - Math.abs(aheadCurve) * 20, 0, 1);
    const laneDrift = clamp(1 - this.profile.precision * 0.8, 0.15, 1);
    let targetLat = clamp(
      this.line.lateral[aheadIndex] + this.lineOffset * track.halfWidth * 0.35 * straightness * laneDrift,
      -this.line.maxLateral,
      this.line.maxLateral,
    );
    this.targetLateral = targetLat;

    // 32.02 defence: cover the inside of the next corner when a rival is
    // close behind and catching up. The move is refused when a car is
    // already alongside, so the driver never steers into it.
    if (this.passPhase !== 'committed') {
      let threatGap = 0;
      let closing = 0;
      let alongside: number | null = null;
      for (const other of racers) {
        if (other === car || !other.projection) continue;
        const toOther = lapGap(proj.along, other.projection.along, track.length);
        const latDiff = other.projection.lateral - proj.lateral;
        if (Math.abs(toOther) < 6 && Math.abs(latDiff) < DEFEND_SIDE_CLEARANCE_M + 0.4) {
          if (alongside === null || Math.abs(latDiff) < Math.abs(alongside - proj.lateral)) {
            alongside = other.projection.lateral;
          }
        }
        const behind = lapGap(other.projection.along, proj.along, track.length);
        if (behind <= 0 || behind > DEFEND_GAP_M) continue;
        if (threatGap === 0 || behind < threatGap) {
          threatGap = behind;
          closing = other.velocity.length() - speed;
        }
      }
      const insideSign = Math.sign(aheadCurve);
      const desired = defendShift({
        gapM: threatGap,
        closingMps: closing,
        insideSign,
        alongsideLateral: alongside,
        currentLateral: targetLat,
      });
      this.defendOffset = smoothDefence(this.defendOffset, desired, dt);
      if (Math.abs(this.defendOffset) > 1e-3) {
        targetLat = clamp(targetLat + this.defendOffset, -this.line.maxLateral, this.line.maxLateral);
        this.targetLateral = targetLat;
      }
    } else {
      this.defendOffset = 0;
    }

    // 32.01 standing start: hold the grid lane, then merge into the racing
    // line over this car's own distance, so the rows converge in order.
    const startDistance = this.startSlot ? startTravel(this.startAlong, proj.along, track.length) : 0;
    this.startDistance = startDistance;
    const inStart = !!this.startSlot && this.startDistance < this.mergeDistance;
    if (inStart) {
      targetLat = startLaneBlend(this.startLane, targetLat, this.startDistance);
      this.targetLateral = targetLat;
      // Jam exit: nearly stopped behind a rival - aim at the open side
      // instead of pushing into the car ahead.
      if (speed < START_JAM_SPEED_MPS) {
        let blockLat: number | null = null;
        let blockGap = START_JAM_GAP_M;
        for (const other of racers) {
          if (other === car || !other.projection) continue;
          const gap = lapGap(proj.along, other.projection.along, track.length);
          if (gap <= 0 || gap > blockGap) continue;
          if (Math.abs(other.projection.lateral - proj.lateral) > START_JAM_LATERAL_M) continue;
          blockLat = other.projection.lateral;
          blockGap = gap;
        }
        if (blockLat !== null) {
          targetLat = jamExitLane(blockLat, track.halfWidth, this.line.maxLateral);
          this.targetLateral = targetLat;
        }
      }
    }

    let target = track.positionAt(proj.along + lookahead, this.targetLateral, this.scratchTarget);

    // Blocking (a rival directly ahead near the nose) still slows the
    // car when no pass is committed.
    let blocking = 0;
    let brakeAhead = 0;
    const syaw = Math.sin(car.yaw), cyaw = Math.cos(car.yaw);
    const fx = syaw, fz = cyaw, rx = cyaw, rz = -syaw;
    for (const other of racers) {
      if (other === car) continue;
      const dxo = other.position.x - car.position.x;
      const dzo = other.position.z - car.position.z;
      const dyo = other.position.y - car.position.y;
      const dist = Math.hypot(dxo, dyo, dzo);
      if (dist > 22) continue;
      const local = dxo * fx + dzo * fz;
      if (local < 1) continue;
      const lateral = dxo * rx + dzo * rz;
      // A pass is not clear until the two bodies are in separate lanes.
      // React to a braking leader before a rear impact can push it down the straight.
      if (other.telemetry.brake > .15 && Math.abs(lateral) < car.spec.shape.width + other.spec.shape.width + .18) {
        const gap = local - car.spec.shape.length - other.spec.shape.length;
        const closing = speed - (other.velocity.x * fx + other.velocity.z * fz);
        if (closing > -1 && gap < 1.3 + .32 * speed + Math.max(0, closing) * .45) {
          brakeAhead = Math.max(brakeAhead, clamp(other.telemetry.brake + closing / 5, 0, 1));
        }
      }
      if (Math.abs(lateral) > 3.4) continue;
      blocking = Math.max(blocking, 1 - dist / 22);
    }
    const baseTargetLat = targetLat;
    if (this.passPhase === 'committed') {
      target = track.positionAt(proj.along + lookahead, this.passLateralTarget, this.scratchTarget);
      this.targetLateral = this.passLateralTarget;
    } else if (this.passPhase === 'aborted' && this.passTarget) {
      // Fall back in behind the leader instead of darting across.
      const behind = this.passTarget.projection!.lateral;
      const lat = clamp(0.65 * baseTargetLat + 0.35 * behind, -this.line.maxLateral, this.line.maxLateral);
      target = track.positionAt(proj.along + lookahead, lat, this.scratchTarget);
      this.targetLateral = lat;
    }

    const dx = target.x - car.position.x;
    const dz = target.z - car.position.z;
    const desiredYaw = Math.atan2(dx, dz);
    const diff = wrapAngle(desiredYaw - car.yaw);

    const steerScale = 0.72 + 0.28 * this.profile.precision;
    let steer = clamp(diff * this.profile.reaction * steerScale, -1, 1);

    // Counter-steer when sliding to keep the nose pointed down the road.
    const slipAngle = Math.atan2(car.velocity.x * cyaw - car.velocity.z * syaw, Math.max(2, Math.abs(car.velocity.x * fx + car.velocity.z * fz)));
    steer = clamp(steer - slipAngle * 0.9, -1, 1);

    // If the car is basically sideways, ease off the throttle.
    const extremeSlip = Math.abs(slipAngle) > 0.85;

    let targetSpeed = targetSpeedBeforePass;
    if (this.passSpeedCap !== null) targetSpeed = Math.max(targetSpeed, this.passSpeedCap);
    // 32.01: launch ramp, so the pack reaches the first corner in a line.
    if (inStart) targetSpeed *= startThrottleRamp(this.startDistance);

    if (blocking > 0.7 && this.passPhase !== 'committed') targetSpeed *= 1 - 0.16 * this.profile.caution;

    let throttle = 0;
    let brake = 0;
    const delta = targetSpeed - speed;
    if (delta > 1.5) {
      throttle = clamp(delta / 6, 0.25, 1);
    } else if (delta < -2) {
      brake = clamp(-delta / 7, 0.2, 1);
    } else {
      throttle = 0.35;
    }
    if (extremeSlip) throttle *= 0.4;
    this.throttleSmoothing += (throttle - this.throttleSmoothing) * clamp(dt * 8, 0, 1);
    throttle = this.throttleSmoothing;
    if (brakeAhead > 0 && speed > 1) {
      this.throttleSmoothing = throttle = 0;
      brake = Math.max(brake, brakeAhead);
    }

    // Use nitro on long straights.
    const clearAhead = track.distanceToCorner(proj.index, 0.008);
    const boost = brakeAhead === 0 && car.boost > this.profile.boostThreshold && (clearAhead < 0 || clearAhead > 90) && Math.abs(diff) < 0.06;

    // Handbrake when the AI is badly out of shape.
    const handbrake = Math.abs(slipAngle) > 1.15 && speed > 20 && !car.telemetry.surface.includes('road');

    // Recovery (06.05): classify blocked / reversing / lost every frame.
    // First try to drive out backwards for a short window; if the
    // situation persists, reposition to a free spot (progress-safe) and
    // drive on under contact protection.
    const situation = this.recovery.update(dt, car, track, targetSpeed > speed + 0.5);
    if (situation === 'blocked' || situation === 'lost') {
      // The reverse window counts *cumulative* bad frames: a wedged car
      // pulses in and out of the classification, so the timer must not
      // reset on a single good frame (probe v6: it never reached 0.9 s).
      this.recoveryReverseTimer += dt;
      if (this.recoveryReverseTimer < 0.9) {
        this.out.throttle = 0; this.out.brake = 1; this.out.steer = -steer;
        this.out.handbrake = false; this.out.boost = false;
        return this.out;
      }
      this.recoveryReverseTimer = 0;
      this.recovery.recover(car, track, racers);
      this.out.throttle = 0.7; this.out.brake = 0; this.out.steer = 0;
      this.out.handbrake = false; this.out.boost = false;
      return this.out;
    }
    if (situation === 'reversing') {
      this.recoveryReverseTimer = 0;
      this.recovery.recover(car, track, racers);
      this.out.throttle = 0.7; this.out.brake = 0; this.out.steer = 0;
      this.out.handbrake = false; this.out.boost = false;
      return this.out;
    }
    // Only clear the window once the car is genuinely driving again.
    if (speed > 8) this.recoveryReverseTimer = 0;

    // Small lane wobble so the pack does not look robotic.
    this.elapsed += dt;
    const wobble = 0.12 * (1 - this.profile.precision);
    steer = clamp(steer + Math.sin(this.elapsed * 0.0008 + this.wobbleSeed) * wobble, -1, 1);

    this.out.throttle = throttle;
    this.out.brake = brake;
    this.out.steer = steer;
    this.out.handbrake = handbrake;
    this.out.boost = boost;
    return this.out;
  }

  get targetLine(): number {
    return this.targetLateral;
  }
}
