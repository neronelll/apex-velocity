/** Rival driver logic: follow a racing line, brake for corners, avoid contact. */

import * as THREE from 'three';
import type { CarInput, Difficulty } from '../types';
import type { Track } from '../world/Track';
import type { Vehicle } from '../sim/Vehicle';
import { clamp, Rng, wrapAngle } from '../utils/math';

interface SkillProfile {
  /** Fraction of the car's top speed the AI aims for. */
  speedUse: number;
  /** Lateral acceleration budget in m/s^2 for corner speed. */
  cornering: number;
  /** Steering response multiplier. */
  reaction: number;
  /** How strongly the AI commits to a side-by-side line. */
  aggression: number;
}

const PROFILES: Record<Difficulty, SkillProfile> = {
  rookie: { speedUse: 0.8, cornering: 15.5, reaction: 2.4, aggression: 0.3 },
  pro: { speedUse: 0.9, cornering: 19.5, reaction: 3.1, aggression: 0.55 },
  elite: { speedUse: 0.965, cornering: 23, reaction: 3.7, aggression: 0.8 },
};

export class AIDriver {
  private track: Track;
  private car: Vehicle;
  private profile: SkillProfile;
  private lineOffset: number;
  private wobbleSeed: number;
  private rng: Rng;
  private targetLateral = 0;
  private stuckTimer = 0;
  private recoveryTimer = 0;
  private throttleSmoothing = 0;
  /** Simulation clock for deterministic wobble (no wall-clock time). */
  private elapsed = 0;

  constructor(car: Vehicle, track: Track, difficulty: Difficulty, seed: number) {
    this.car = car;
    this.track = track;
    this.profile = PROFILES[difficulty];
    this.rng = new Rng(seed * 7717 + 31);
    this.lineOffset = this.rng.range(-0.45, 0.45);
    this.wobbleSeed = this.rng.range(0, 100);
  }

  /** Compute the input for this frame. */
  think(dt: number, racers: Vehicle[]): CarInput {
    const car = this.car;
    const track = this.track;
    const proj = car.projection;
    if (!proj) {
      return { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
    }

    const speed = Math.max(0, car.velocity.length());
    const lookahead = 9 + speed * 0.72;

    // Racing line: drift toward the inside of an upcoming corner.
    const aheadIndex = proj.index + Math.round(lookahead / 1.6);
    const aheadCurve = track.sampleAt(aheadIndex).curvature;
    const lineT = clamp(aheadCurve * 42, -1, 1);
    const inside = -Math.sign(aheadCurve) * Math.min(track.halfWidth * 0.55, Math.abs(aheadCurve) * 900);
    const targetLat = inside * 0.8 + this.lineOffset * track.halfWidth * 0.35 * (1 - Math.abs(aheadCurve) * 20);
    this.targetLateral = targetLat;

    const target = track.positionAt(proj.along + lookahead, this.targetLateral);

    // Avoid cars directly ahead.
    let avoid = 0;
    let blocking = 0;
    for (const other of racers) {
      if (other === car) continue;
      const d = other.position.clone().sub(car.position);
      const dist = d.length();
      if (dist > 22) continue;
      const local = d.dot(car.forward());
      if (local < 1) continue;
      const lateral = d.dot(car.right());
      if (Math.abs(lateral) > 3.4) continue;
      blocking = Math.max(blocking, 1 - dist / 22);
      avoid -= Math.sign(lateral || 1) * (1 - dist / 22) * this.profile.aggression * 4.5;
    }
    target.addScaledVector(proj.right, avoid);

    const dx = target.x - car.position.x;
    const dz = target.z - car.position.z;
    const desiredYaw = Math.atan2(dx, dz);
    const diff = wrapAngle(desiredYaw - car.yaw);

    let steer = clamp(diff * this.profile.reaction, -1, 1);

    // Counter-steer when sliding to keep the nose pointed down the road.
    const slipAngle = Math.atan2(car.velocity.dot(car.right()), Math.max(2, Math.abs(car.velocity.dot(car.forward()))));
    steer = clamp(steer - slipAngle * 0.9, -1, 1);

    // If the car is basically sideways, ease off the throttle.
    const extremeSlip = Math.abs(slipAngle) > 0.85;

    // Corner speed limit from the tightest curvature in the near future.
    const brakingZone = 18 + speed * 1.5;
    const maxCurve = track.maxCurvatureAhead(proj.index, brakingZone);
    const cornerSpeed = maxCurve > 0.0004 ? Math.sqrt(this.profile.cornering / maxCurve) : 999;
    let targetSpeed = Math.min(
      car.spec.topSpeed * this.profile.speedUse,
      Math.max(12, cornerSpeed),
    );
    if (blocking > 0.7) targetSpeed *= 0.92;
    if (car.telemetry.surface === 'grass') targetSpeed *= 0.6;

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

    // Use nitro on long straights.
    const clearAhead = track.distanceToCorner(proj.index, 0.008);
    const boost = car.boost > 0.35 && (clearAhead < 0 || clearAhead > 90) && Math.abs(diff) < 0.06;

    // Handbrake when the AI is badly out of shape.
    const handbrake = Math.abs(slipAngle) > 1.15 && speed > 20 && !car.telemetry.surface.includes('road');

    // Recovery: if the car is nearly stopped or stuck against a wall, reverse out.
    if (speed < 1.5) {
      this.stuckTimer += dt;
    } else {
      this.stuckTimer = 0;
    }
    if (this.stuckTimer > 1.2 && this.recoveryTimer <= 0) {
      this.recoveryTimer = 1.6;
    }
    if (this.recoveryTimer > 0) {
      this.recoveryTimer -= dt;
      return { throttle: 0, brake: 1, steer: -steer, handbrake: false, boost: false };
    }

    // Small lane wobble so the pack does not look robotic.
    this.elapsed += dt;
    steer = clamp(steer + Math.sin(this.elapsed * 0.0008 + this.wobbleSeed) * 0.04, -1, 1);

    return { throttle, brake, steer, handbrake, boost };
  }

  get targetLine(): number {
    return this.targetLateral;
  }
}
