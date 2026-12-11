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
  /** Longitudinal acceleration this frame, m/s^2. Read by the body roll. */
  accelG: number;
  /** Lateral acceleration this frame, m/s^2. Read by the body roll. */
  latG: number;
  /** 0..1 slipstream strength this frame (0 = clean air). */
  draft01: number;
  /** Yaw rate rad/s from the bicycle model, + turns right in yaw space. */
  yawRate: number;
  /** Physical front wheel angle in radians (display/telemetry). */
  wheelAngle: number;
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
    accelG: 0,
    latG: 0,
    draft01: 0,
    yawRate: 0,
    wheelAngle: 0,
  };

  private pitch = 0;
  private roll = 0;
  // Suspension/body state: heave, squat under power, dive under braking.
  private bodyPitchDyn = 0;
  private bodyRollDyn = 0;
  private bodyHeave = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private prevVLong = 0;
  private driftState = freshDrift();
  private wheelSpin = 0;
  private brakeGlow = 0;
  /** Physical front-wheel steering angle (rad), smoothed toward input. */
  private steerAngleState = 0;
  /** Current yaw rate (rad/s) from the bicycle model. */
  private yawRateState = 0;

  constructor(spec: CarSpec, detail: 'high' | 'low' | 'flat' = 'high') {
    this.spec = spec;
    this.model = detail === 'flat' ? {
      group: new THREE.Group(), wheels: [], frontWheels: [], frontPivots: [],
      brakeLights: [], headLights: [], glow: new THREE.Mesh()
    } : createCarModel(spec, { detail });
  }

  get group(): THREE.Group {
    return this.model.group;
  }

  /** Forward unit vector of the chassis. */
  forward(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Positive yaw turns toward this lateral axis, shared with Track. */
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
    this.position.y = track.meshHeight(this.projection);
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
    const surfaceGrip = (onGrass ? 0.62 : surface === 'kerb' ? 0.9 : 1) * (track.spec.theme.wet ? 0.87 : 1);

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
      const driftGain = this.telemetry.drifting && !onGrass && this.telemetry.impact < .1
        ? .19 * Math.min(this.driftChain, 1.65) : .035;
      this.boost = Math.min(1, this.boost + dt * driftGain * boostRegen * (onGrass ? 0.3 : 1));
    }

    // ---------- current velocity in local axes ----------
    const fwd = this.forward();
    const rgt = this.right();
    let vLong = this.velocity.dot(fwd);
    let vLat = this.velocity.dot(rgt);

    // ---------- steering: bicycle model (real wheel steering) ----------
    // The front wheels take a physical steering angle δ. The car yaws
    // from the wheelbase geometry: yawRate = v / L · tan(δ). No speed =
    // no turn; reversing flips the yaw sign naturally; counter-steer
    // stops the rotation. The body merely follows this yaw.
    // Convention: forward(yaw) = (sin yaw, 0, cos yaw), right(yaw) =
    // (cos yaw, 0, -sin yaw); +yaw turns toward +right in yaw space.
    // The player input layer already maps screen-right to negative
    // yaw-space steer (see Input.ts), so screen behaviour is unchanged;
    // the AI feeds yaw-space steer and also keeps working.
    const absSpeed = Math.abs(vLong);
    const wheelbase = spec.shape.wheelbase ?? spec.shape.length * 1.34;
    // Max wheel angle falls with speed (understeer): big lock when slow,
    // small corrections at high speed.
    const maxDelta = 0.6 / (1 + absSpeed * 0.045 + absSpeed * absSpeed * 0.00045);
    // Per-car agility: steerRate 1.65 = neutral, higher = nimbler wheels.
    const steerGain = clamp(spec.steerRate / 1.65, 0.85, 1.25);
    const handbrakeDelta = input.handbrake ? 1.3 : 1;
    const deltaTarget =
      clamp(input.steer, -1, 1) * maxDelta * steerGain * handbrakeDelta;
    // Wheels cannot snap sideways: smooth toward the target angle.
    this.steerAngleState = damp(this.steerAngleState, deltaTarget, 11, dt);
    const steerAngle = this.steerAngleState;
    // Dirty air slightly dulls the steering; load transfer trims it too.
    const draftSteerLoss = 1 - clamp(this.draft, 0, 1) * 0.1;
    const loadFactor = clamp(1 - Math.abs(this.telemetry.accelG) * 0.008, 0.88, 1);
    let yawRate = 0;
    if (absSpeed > 0.35) {
      yawRate = (vLong / Math.max(1.5, wheelbase)) * Math.tan(steerAngle);
      yawRate *= draftSteerLoss * loadFactor;
      yawRate = clamp(yawRate, -3.4, 3.4);
      if (input.handbrake && absSpeed > 9) {
        // Reduce rotation into an established slide, preserve opposite lock.
        const sideSlip = Math.atan2(-vLat, absSpeed);
        const limit = clamp(35 / absSpeed, .76, 1.85);
        yawRate = clamp(yawRate, -limit, limit);
        if (yawRate * sideSlip > 0) yawRate *= clamp((.69-Math.abs(sideSlip))/.32,0,1);
      } else {
        const maxYaw = Math.min(3.4, (3.4 + 19 * surfaceGrip * spec.grip / 7.2) / Math.max(6,absSpeed));
        yawRate = clamp(yawRate, -maxYaw, maxYaw);
      }
      this.yaw += yawRate * dt;
    }
    this.yawRateState = damp(this.yawRateState, yawRate, 10, dt);
    this.telemetry.yawRate = this.yawRateState;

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

    // Slipstream: less drag in dirty air, small top-speed gain.
    // Runs at all speeds; the air wake matters most above ~60 km/h.
    const draft01 = clamp(this.draft, 0, 1);
    this.telemetry.draft01 = draft01;
    if (draft01 > 0.02 && input.throttle > 0.05) {
      const speedKmhNow = Math.abs(vLong) * 3.6;
      const wake = draft01 * clamp((speedKmhNow - 25) / 120, 0, 1);
      // Less drag -> engine pulls harder and top speed rises a touch.
      accel += spec.accel * 0.13 * wake * (input.throttle);
    }


    // Rolling resistance and engine braking.
    accel -= vLong * (onGrass ? 1.5 : 0.16);
    if (input.throttle < 0.05 && input.brake < 0.05) accel -= sign(vLong) * 1.6;

    // Aerodynamic drag: force grows with speed squared, so top speed is
    // where engine thrust balances drag instead of a hard clamp.
    // In a slipstream the air is already moving: drag drops by up to 33%.
    const dragK = (onGrass ? 0.0028 : 0.00055) * (1 - draft01 * 0.33);

    // Downforce from the spoiler/splitter: more speed = more tyre grip.
    const aeroLoad = 1 + clamp(Math.abs(vLong) / Math.max(1, spec.topSpeed), 0, 1) * (spec.shape.hasSpoiler ? 0.5 : 0.22);

    accel -= dragK * vLong * Math.abs(vLong);
    vLong += accel * dt;
    const draftTopBonus = 1 + draft01 * 0.07;
    vLong = clamp(vLong, -14, topSpeed * draftTopBonus * 1.02);
    this.telemetry.accelG = accel;
    // Measured longitudinal G for the body animation (smoothed here).
    const measuredG = dt > 0 ? (vLong - this.prevVLong) / dt : 0;
    this.prevVLong = vLong;
    this.telemetry.accelG = damp(this.telemetry.accelG, measuredG, 8, dt);

    // Front/rear load transfer for the body animation: squat on power,
    // dive on the brakes.
    const squatTarget = clamp(accel * 0.0016, -0.05, 0.05);
    this.bodyPitchDyn = damp(this.bodyPitchDyn, squatTarget, 7, dt);
    this.bodyRollDyn = damp(this.bodyRollDyn, clamp(-this.telemetry.latG * 0.004, -0.06, 0.06), 8, dt);
    this.bodyHeave = damp(this.bodyHeave, clamp(Math.abs(vLong) * 0.00012, 0, 0.012), 6, dt);

    // ---------- lateral grip (Pacejka-lite: grip peaks, then slides) ----------
    const slipNow = Math.abs(vLat) / Math.max(4, Math.abs(vLong));
    const loadGrip = clamp(aeroLoad * (1 - Math.abs(accel) * 0.006), 0.6, 1.6);
    const handbrakeFactor = input.handbrake ? 0.32 : 1;
    const gripCoef = spec.grip * surfaceGrip * handbrakeFactor * loadGrip;
    // Once the slide angle is large the tyre lets go progressively.
    const slideFade = slipNow > 0.35 ? Math.max(0.45, 1 - (slipNow - 0.35) * 1.1) : 1;
    const gripStep = clamp(gripCoef * slideFade * dt, 0, 0.94);
    vLat -= vLat * gripStep;
    this.telemetry.latG = damp(this.telemetry.latG, clamp(vLat * (spec.grip * 0.35), -30, 30), 10, dt);

    // Steering pushes some lateral speed into the slide when grip is low.
    if (Math.abs(input.steer) > 0.1 && absSpeed > 12 && input.handbrake) {
      vLat -= input.steer * absSpeed * .82 * dt;
      vLat = clamp(vLat, -absSpeed * .78, absSpeed * .78);
    }

    // ---------- rebuild world velocity ----------
    this.velocity.copy(fwd2).multiplyScalar(vLong).addScaledVector(rgt2, vLat);
    this.position.addScaledVector(this.velocity, dt);

    // ---------- barrier collision (body-aware, all corners) ----------
    // The wall is at ±barrierOffset from the centre line. The old check
    // looked only at the car centre, so when the car was angled to the
    // wall (or sliding sideways) half the body passed through it.
    // Now every corner of the body's footprint is clamped and the
    // velocity into the wall is reflected with scrub.
    const proj2 = track.project(this.position, this.sampleIndex);
    this.projection = proj2;
    this.sampleIndex = proj2.index;

    let impact = 0;
    const hw = spec.shape.width + 0.12; // half body width + margin
    const hl = spec.shape.length * 1.06 + 0.12; // include the bumpers
    const fwdC = this.forward();
    const rgtC = this.right();
    const wallLimit = track.barrierOffset;
    // Lateral offset of the worst corner relative to the centre line.
    const cornerLat = (sl: number, sw: number): number => {
      const cx = this.position.x + fwdC.x * sl + rgtC.x * sw;
      const cz = this.position.z + fwdC.z * sl + rgtC.z * sw;
      const dx = cx - proj2.center.x;
      const dz = cz - proj2.center.z;
      return dx * proj2.right.x + dz * proj2.right.z;
    };
    let worst = 0;
    for (const sl of [-hl, hl]) for (const sw of [-hw, hw]) {
      const lat = cornerLat(sl, sw);
      if (Math.abs(lat) > Math.abs(worst)) worst = lat;
    }
    if (Math.abs(worst) > wallLimit) {
      const dir = sign(worst);
      const over = Math.abs(worst) - wallLimit;
      this.position.addScaledVector(proj2.right, -dir * over);
      const latVel = this.velocity.dot(proj2.right);
      if (latVel * dir > 0) {
        this.velocity.addScaledVector(proj2.right, -latVel * 1.25);
        impact = Math.min(1, Math.abs(latVel) / 14);
      }
      const scrub = 1 - Math.min(0.45, Math.abs(latVel) * 0.02);
      this.velocity.multiplyScalar(scrub);
      // Re-project after the push-out so height uses the clamped spot.
      const rp = track.project(this.position, this.sampleIndex);
      this.projection = rp;
      this.sampleIndex = rp.index;
    }

    // ---------- vertical placement and body attitude ----------
    const surfaceY = track.meshHeight(this.projection);
    this.position.y = surfaceY;

    const tangent = this.projection.tangent;
    const targetPitch = -Math.asin(clamp(tangent.y, -1, 1)) + this.bodyPitchDyn;
    const targetRoll = track.bankAt(this.projection.along)
      - clamp(vLat * 0.012, -0.09, 0.09) + this.bodyRollDyn;
    // Springy suspension: velocity-smoothed pitch/roll with a little overshoot.
    this.pitchVel += (targetPitch - this.pitch) * 90 * dt;
    this.pitchVel *= Math.exp(-dt * 7);
    this.pitch += this.pitchVel * dt;
    this.rollVel += (targetRoll - this.roll) * 90 * dt;
    this.rollVel *= Math.exp(-dt * 7);
    this.roll += this.rollVel * dt;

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
    this.telemetry.steerAngleDeg = THREE.MathUtils.radToDeg(steerAngle);
    this.telemetry.wheelAngle = steerAngle;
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

    // ---------- wheels (spin from real speed / wheel radius) ----------
    const wr = spec.shape.wheelRadius;
    this.wheelSpin += (vLong / Math.max(0.2, wr)) * dt;
    // Wheelspin under hard launch on low grip.
    const spinBoost = input.throttle > 0.85 && absSpeed < 18 ? 1.7 : 1;
    for (const w of this.model.wheels) {
      w.rotation.x = -this.wheelSpin * spinBoost;
    }
    // Front wheel pivots carry the same physical angle as the model.
    for (const pivot of this.model.frontPivots) {
      pivot.rotation.y = steerAngle;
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
    g.position.y += this.bodyHeave;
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
