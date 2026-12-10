/**
 * Vehicle simulation. Arcade handling: strong forward force, velocity based
 * lateral grip, handbrake drifting and a nitro boost.
 */

import * as THREE from 'three';
import type { CarInput, CarSpec, Projection, Surface } from '../types';
import type { Track } from '../world/Track';
import { createCarModel, type CarModel } from './CarModel';
import { clamp, damp, sign } from '../utils/math';
import { displayDrift, driftTier, freshDrift, updateDriftScore } from '../systems/DriftScore';
import { damageFromImpact, updateTyreTemps, type TyreTemps } from '../systems/RaceTelemetry';

export interface CarTelemetry {
  speedKmh: number;
  speedRatio: number;
  rpm01: number;
  gear: number;
  slip: number;
  surface: Surface;
  drifting: boolean;
  boostActive: boolean;
  impact: number;
  /** Steering input this frame, -1..1. Read by the camera for look-ahead. */
  steer: number;
  /** Track curvature ahead (rad/m, + = right turn). Read by the camera. */
  curvatureAhead: number;
  /** Drift score events this frame (0 unless just banked/lost). */
  driftBanked: number;
  driftLost: boolean;
  /** Pedal inputs this frame, 0..1. Read by the race dashboard. */
  throttle: number;
  brake: number;
  steerAngleDeg: number;
}

const ZERO_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

export class Car {
  readonly spec: CarSpec;
  readonly model: CarModel;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;

  projection: Projection | null = null;
  sampleIndex = 0;
  lap = 0;
  lapProgress = 0;
  boost = 0.35;
  /** 0..1 amount of slipstream from a car ahead, set by the race loop. */
  draft = 0;
  driftScore = 0;
  bestDrift = 0;
  currentDrift = 0;
  driftChain = 1;
  driftTierLabel = '—';
  boostTimer = 0;
  topSpeedReached = 0;
  /** Race dashboard state: tyre temperatures (FL, FR, RL, RR) and damage 0..1. */
  tyreTemps: TyreTemps = [78, 78, 80, 80];
  damage = 0;

  telemetry: CarTelemetry = {
    speedKmh: 0,
    speedRatio: 0,
    rpm01: 0.2,
    gear: 1,
    slip: 0,
    surface: 'road',
    drifting: false,
    boostActive: false,
    impact: 0,
    steer: 0,
    curvatureAhead: 0,
    driftBanked: 0,
    driftLost: false,
    throttle: 0,
    brake: 0,
    steerAngleDeg: 0,
  };

  private pitch = 0;
  private roll = 0;
  private driftState = freshDrift();
  private wheelSpin = 0;
  private brakeGlow = 0;

  constructor(spec: CarSpec, detail: 'high' | 'low' = 'high') {
    this.spec = spec;
    this.model = createCarModel(spec, { detail });
  }

  get group(): THREE.Group {
    return this.model.group;
  }

  /** Forward unit vector of the chassis. */
  forward(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Right unit vector of the chassis. */
  right(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  placeAt(track: Track, distance: number, lateral: number): void {
    const index = Math.round(distance / (track.length / track.sampleCount)) % track.sampleCount;
    const pos = track.positionAt(distance, lateral);
    this.position.copy(pos);
    this.yaw = track.yawAt(index);
    this.velocity.set(0, 0, 0);
    this.sampleIndex = index;
    this.projection = track.project(this.position, index);
    this.position.y = this.projection.surfaceY;
    this.syncTransform();
  }

  /** Clear drift chain state (called on reset / new race). */
  resetDrift(): void {
    this.tyreTemps = [78, 78, 80, 80];
    this.damage = 0;
    this.driftState = freshDrift();
    this.currentDrift = 0;
    this.driftChain = 1;
    this.driftTierLabel = '—';
  }

  /** Put the car back on the racing line facing the right way. */
  resetToTrack(track: Track): void {
    if (!this.projection) return;
    const lateral = clamp(this.projection.lateral, -track.halfWidth * 0.5, track.halfWidth * 0.5);
    const pos = track.positionAt(this.projection.along, lateral);
    this.position.copy(pos);
    this.yaw = track.yawAt(this.projection.index);
    this.velocity.set(0, 0, 0);
    this.syncTransform();
  }

  update(dt: number, input: CarInput, track: Track, allowBoost = true): void {
    const spec = this.spec;
    const proj = track.project(this.position, this.sampleIndex);
    this.projection = proj;
    this.sampleIndex = proj.index;

    const surface = track.surfaceAt(proj);
    const onGrass = surface === 'grass';
    const surfaceGrip = onGrass ? 0.62 : surface === 'kerb' ? 0.9 : 1;

    // ---------- boost ----------
    const boostPower = spec.boostPower ?? 1;
    const boostRegen = spec.boostRegen ?? 1;
    const wantBoost = allowBoost && input.boost && this.boost > 0.02;
    this.telemetry.boostActive = wantBoost;
    if (wantBoost) {
      this.boost = Math.max(0, this.boost - dt * 0.42);
      this.boostTimer += dt;
    } else {
      this.boostTimer = 0;
      // Regen is slow on track, faster while drifting.
      const driftGain = this.telemetry.drifting ? 0.16 : 0.035;
      this.boost = Math.min(1, this.boost + dt * driftGain * boostRegen * (onGrass ? 0.3 : 1));
    }

    // ---------- current velocity in local axes ----------
    const fwd = this.forward();
    const rgt = this.right();
    let vLong = this.velocity.dot(fwd);
    let vLat = this.velocity.dot(rgt);

    // ---------- steering (rotate chassis first) ----------
    const absSpeed = Math.abs(vLong);
    const speedFactor = 1 / (1 + absSpeed * 0.019);
    const turnDir = vLong >= 0 ? 1 : -1;
    const driftBonus = input.handbrake ? 1.4 : 1;
    if (absSpeed > 0.35) {
      const yawRate = input.steer * spec.steerRate * speedFactor * turnDir * driftBonus;
      this.yaw += yawRate * dt;
      // Slow cars rotate less; reduce yaw at crawling speed for a natural feel.
      if (absSpeed < 4) this.yaw -= yawRate * dt * (1 - absSpeed / 4) * 0.6;
    }

    // Re-read axes after the rotation so slip appears naturally.
    const fwd2 = this.forward();
    const rgt2 = this.right();
    vLong = this.velocity.dot(fwd2);
    vLat = this.velocity.dot(rgt2);

    // ---------- longitudinal forces ----------
    const topSpeed = spec.topSpeed * (onGrass ? 0.52 : 1) * (wantBoost ? 1.2 : 1);
    let accel = 0;

    if (input.throttle > 0 && vLong < topSpeed) {
      const ratio = clamp(vLong / spec.topSpeed, 0, 1.2);
      const falloff = 1 - ratio * ratio * 0.82;
      accel += spec.accel * input.throttle * Math.max(0.06, falloff) * (onGrass ? 0.55 : 1);
    }

    if (input.brake > 0) {
      if (vLong > 0.5) {
        accel -= spec.brake * input.brake * (onGrass ? 0.7 : 1);
      } else {
        accel -= spec.accel * 0.5 * input.brake;
      }
    }

    if (wantBoost) {
      accel += spec.accel * 0.85 * boostPower;
    }

    // Slipstream: sitting in another car's wake gives a small push.
    if (this.draft > 0 && input.throttle > 0.2) {
      accel += spec.accel * 0.16 * this.draft;
    }

    // Rolling resistance and engine braking.
    accel -= vLong * (onGrass ? 1.5 : 0.16);
    if (input.throttle < 0.05 && input.brake < 0.05) accel -= sign(vLong) * 1.6;

    vLong += accel * dt;
    vLong = clamp(vLong, -14, topSpeed * 1.02);

    // ---------- lateral grip ----------
    const handbrakeFactor = input.handbrake ? 0.26 : 1;
    const gripCoef = spec.grip * surfaceGrip * handbrakeFactor;
    const gripStep = clamp(gripCoef * dt, 0, 0.94);
    vLat -= vLat * gripStep;

    // Steering pushes some lateral speed into the slide when grip is low.
    if (Math.abs(input.steer) > 0.1 && absSpeed > 12 && input.handbrake) {
      vLat -= input.steer * absSpeed * 0.022;
    }

    // ---------- rebuild world velocity ----------
    this.velocity.copy(fwd2).multiplyScalar(vLong).addScaledVector(rgt2, vLat);
    this.position.addScaledVector(this.velocity, dt);

    // ---------- barrier collision ----------
    const proj2 = track.project(this.position, this.sampleIndex);
    this.projection = proj2;
    this.sampleIndex = proj2.index;

    let impact = 0;
    const limit = track.barrierOffset;
    if (Math.abs(proj2.lateral) > limit) {
      const over = Math.abs(proj2.lateral) - limit;
      const dir = sign(proj2.lateral);
      this.position.addScaledVector(proj2.right, -dir * over);
      const latVel = this.velocity.dot(proj2.right);
      if (latVel * dir > 0) {
        this.velocity.addScaledVector(proj2.right, -latVel * 1.4);
        impact = Math.min(1, Math.abs(latVel) / 14);
      }
      const scrub = 1 - Math.min(0.45, Math.abs(latVel) * 0.02);
      this.velocity.multiplyScalar(scrub);
    }

    // ---------- vertical placement and body attitude ----------
    const surfaceY = proj2.surfaceY;
    this.position.y = surfaceY;

    const tangent = proj2.tangent;
    const targetPitch = -Math.asin(clamp(tangent.y, -1, 1));
    const targetRoll = -Math.atan(Math.tan(track.sampleAt(proj2.index).bank)) - clamp(vLat * 0.012, -0.09, 0.09);
    this.pitch = damp(this.pitch, targetPitch, 10, dt);
    this.roll = damp(this.roll, targetRoll, 8, dt);

    // ---------- telemetry ----------
    const slip = Math.abs(vLat) / Math.max(4, Math.abs(vLong));
    const drifting = slip > 0.18 && absSpeed > 9;
    this.telemetry.surface = surface;
    this.telemetry.slip = slip;
    this.telemetry.drifting = drifting;
    this.telemetry.speedKmh = Math.abs(vLong) * 3.6;
    this.telemetry.impact = impact;
    this.topSpeedReached = Math.max(this.topSpeedReached, this.telemetry.speedKmh);

    // Drift scoring: chain + grace + bank on clean stop, crash loses it.
    this.telemetry.steer = input.steer;
    this.telemetry.curvatureAhead = track.sampleAt(proj2.index + 10).curvature;
    this.telemetry.throttle = input.throttle;
    this.telemetry.brake = input.brake;
    this.telemetry.steerAngleDeg = input.steer * 22 * (1 - clamp(absSpeed / 90, 0, 0.55));
    this.tyreTemps = updateTyreTemps(this.tyreTemps, {
      slip,
      speedMs: vLong,
      surface,
      steer: input.steer,
      latVel: vLat,
      accel,
      dt,
    });
    if (impact > 0) this.damage = damageFromImpact(this.damage, impact);
    this.telemetry.driftBanked = 0;
    this.telemetry.driftLost = false;
    {
      const ev = updateDriftScore(this.driftState, {
        speed: absSpeed,
        slip,
        drifting,
        dt,
        onRoad: surface === 'road' || surface === 'kerb',
        crashed: impact > 0.35,
      });
      this.currentDrift = this.driftState.current;
      this.driftChain = this.driftState.chain;
      this.driftTierLabel = driftTier(this.driftState.current);
      if (ev.bankedNow > 0) {
        this.telemetry.driftBanked = displayDrift(ev.bankedNow);
        this.bestDrift = Math.max(this.bestDrift, this.telemetry.driftBanked);
      }
      if (ev.lost) this.telemetry.driftLost = true;
      this.driftScore = displayDrift(this.driftState.total);
      // Best single slide (banked) wins over the all-time total for results.
      if (this.driftScore > this.bestDrift && this.currentDrift <= 0) this.bestDrift = this.driftScore;
    }

    // ---------- gearbox / rpm ----------
    const ratios = [0.2, 0.36, 0.53, 0.7, 0.86, 1.0];
    const speedAbs = Math.abs(vLong);
    let gear = 1;
    for (let i = 0; i < ratios.length; i++) {
      if (speedAbs <= ratios[i] * spec.topSpeed * 1.01) {
        gear = i + 1;
        break;
      }
      gear = i + 1;
    }
    const lower = gear === 1 ? 0 : ratios[gear - 2] * spec.topSpeed;
    const upper = ratios[gear - 1] * spec.topSpeed;
    const within = clamp((speedAbs - lower) / Math.max(1, upper - lower), 0, 1);
    let rpm01 = 0.26 + within * 0.74;
    if (speedAbs < 1) rpm01 = 0.12 + input.throttle * 0.4;
    // Add a little slip noise in lower gears.
    rpm01 += Math.sin(performance.now() * 0.02 + this.wheelSpin) * 0.008;

    this.telemetry.gear = gear;
    this.telemetry.rpm01 = clamp(rpm01, 0, 1);
    this.telemetry.speedRatio = clamp(speedAbs / spec.topSpeed, 0, 1.2);

    // ---------- wheels ----------
    this.wheelSpin += absSpeed * dt * 2.4;
    for (const w of this.model.wheels) {
      w.rotation.x = -this.wheelSpin;
    }
    const steerAngle = input.steer * 0.42 * (1 - clamp(absSpeed / 90, 0, 0.55));
    for (const w of this.model.frontWheels) {
      w.rotation.y = steerAngle;
    }

    // ---------- brake lights ----------
    const targetGlow = input.brake > 0.1 || input.handbrake ? 1 : 0.12;
    this.brakeGlow = damp(this.brakeGlow, targetGlow, 12, dt);
    for (const bl of this.model.brakeLights) {
      const mat = bl.material as THREE.MeshBasicMaterial;
      mat.color.setRGB(0.55 + this.brakeGlow * 0.45, 0.03 + this.brakeGlow * 0.08, 0.05 + this.brakeGlow * 0.1);
    }

    this.syncTransform();
  }

  /** Apply the simulated state to the visual group. */
  syncTransform(): void {
    const g = this.model.group;
    g.position.copy(this.position);
    g.rotation.set(0, 0, 0);
    g.rotateY(this.yaw);
    g.rotateX(this.pitch);
    g.rotateZ(this.roll);
  }

  /** Used when the game is paused or the car has no input. */
  updateVisualOnly(dt: number): void {
    this.syncTransform();
  }

  get speedKmh(): number {
    return this.telemetry.speedKmh;
  }

  /** Idle input helper for countdown states. */
  static readonly idle = ZERO_INPUT;
}
