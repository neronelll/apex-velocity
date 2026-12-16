/**
 * Numeric car simulation: state, integration and telemetry.
 * Arcade handling: strong forward force, velocity based lateral grip,
 * handbrake drifting and a nitro boost.
 *
 * This module must stay free of scene objects: a whole race can run with
 * CarSim alone, without a renderer, DOM or WebGL.
 */

import * as THREE from 'three';
import type { CarInput, CarSpec, Projection } from '../types';
import type { Track } from '../world/Track';
import { clamp, damp, sign } from '../utils/math';
import { advanceDriftScore, displayDrift, driftTier, freshDrift, type DriftEvent } from '../systems/DriftScore';
import { advanceTyreTemps, type TyreTemps } from '../systems/RaceTelemetry';
import { classImpactDamage } from './Damage';
import { TYRES, surfaceGrip as tyreSurfaceGrip, tempGrip, tyreFor, type TyreSpec } from './Tyres';
import type { CarTelemetry, Vehicle } from './Vehicle';
const GEAR_RATIOS = [0.2, 0.36, 0.53, 0.7, 0.86, 1.0];

export class CarSim implements Vehicle {
  readonly spec: CarSpec;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;

  projection: Projection | null = null;
  private cornerScratch = new THREE.Vector3();
  private cornerProj: Projection | null = null;
  sampleIndex = 0;
  /** Pose at the start of the last step, used to blend the rendered pose. */
  readonly prevPosition = new THREE.Vector3();
  prevYaw = 0;
  boost = 0.35;
  /** Latch set when the tank empties; boost stays off until the tank refills past the re-arm level (04.05). */
  private boostLocked = false;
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
  contactProtected = false;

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
    contactFlash: 0,
    contactYawKick: 0,
  };

  /** Body attitude for the visual adapter (radians). */
  pitch = 0;
  roll = 0;
  /** Wheel spin angle for the visual adapter (radians). */
  wheelAngle = 0;
  /** Brake light strength 0..1 for the visual adapter. */
  brakeGlow = 0.12;
  /** Per-corner suspension travel (m, + = lifted): FL, FR, RL, RR. */
  wheelTravel: [number, number, number, number] = [0, 0, 0, 0];
  /** Kerb lift under the car (m) for the visual adapter; 0 on road. */
  kerbLift = 0;
  /** Previous step's body-roll state (render interpolation by Car). */
  prevRoll = 0;
  /** Previous step's body-pitch state (render interpolation by Car). */
  prevPitch = 0;

  /** Suspension/body state: heave, squat under power, dive under braking. */
  private bodyPitchDyn = 0;
  private bodyRollDyn = 0;
  private bodyHeave = 0;
  private pitchVel = 0;
  private rollVel = 0;
  private prevVLong = 0;
  private driftState = freshDrift();
  private readonly driftEvent: DriftEvent = { points: 0, bankedNow: 0, lost: false };
  private readonly tyreSpec: TyreSpec;
  private readonly compound: ReturnType<typeof tyreFor>;
  private wheelSpin = 0;
  /** Simulation clock in seconds: starts at every new step, no wall clock. */
  private simTime = 0;
  /** Physical front-wheel steering angle (rad), smoothed toward input. */
  private steerAngleState = 0;
  /** Current yaw rate (rad/s) from the bicycle model. */
  private yawRateState = 0;

  constructor(spec: CarSpec) {
    this.spec = spec;
    this.compound = tyreFor(spec);
    this.tyreSpec = TYRES[this.compound];
  }

  /** Forward unit vector of the chassis. */
  forward(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Positive yaw turns toward this lateral axis, shared with Track. */
  right(target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  /** Vertical body offset used by the visual adapter. */
  get heave(): number {
    return this.bodyHeave;
  }

  /** Physical front wheel angle (rad) for the visual adapter. */
  get wheelSteerAngle(): number {
    return this.steerAngleState;
  }

  placeAt(track: Track, distance: number, lateral: number): void {
    const index = Math.round(distance / (track.length / track.sampleCount)) % track.sampleCount;
    const pos = track.positionAt(distance, lateral);
    this.position.copy(pos);
    this.yaw = track.yawAt(index);
    this.velocity.set(0, 0, 0);
    this.sampleIndex = index;
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevRoll = this.roll;
    this.projection = track.project(this.position, index, this.ensureProjection());
    this.position.y = track.meshHeight(this.projection);
  }

  /** Clear drift chain state (called on reset / new race). */
  resetDrift(): void {
    this.tyreTemps = [78, 78, 80, 80];
    this.damage = 0;
    this.contactProtected = false;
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
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevRoll = this.roll;
  }

  /** Contact damage hook (06.04, class-aware 31.05): shared curve + class profile. */
  applyContactDamage(impact: number, impactAngleRad = 0): void {
    this.damage = classImpactDamage(this.damage, impact, this.spec.className, impactAngleRad);
  }

  /** Queue a contact yaw kick (06.04), consumed at the start of step(). */
  applyContactYawKick(kick: number): void {
    this.telemetry.contactYawKick += kick;
  }

  private ensureProjection(): Projection {
    if (!this.projection) {
      this.projection = { index: 0, along: 0, lateral: 0, tangent: new THREE.Vector3(), right: new THREE.Vector3(), center: new THREE.Vector3(), surfaceY: 0 };
    }
    return this.projection;
  }
  private ensureCornerProjection(): Projection {
    if (!this.cornerProj) {
      this.cornerProj = { index: 0, along: 0, lateral: 0, tangent: new THREE.Vector3(), right: new THREE.Vector3(), center: new THREE.Vector3(), surfaceY: 0 };
    }
    return this.cornerProj;
  }
  /** Advance the simulation by one step. */
  update(dt: number, input: CarInput, track: Track, allowBoost = true): void {
    this.step(dt, input, track, allowBoost);
  }

  /** Advance the simulation by one step. */
  step(dt: number, input: CarInput, track: Track, allowBoost = true): void {
    this.prevPosition.copy(this.position);
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevRoll = this.roll;
    this.simTime += dt;
    // Contact yaw kick from last frame's car-car impulse (06.04).
    const yawKick = this.telemetry.contactYawKick;
    this.telemetry.contactYawKick = 0;
    this.telemetry.contactFlash = Math.max(0, this.telemetry.contactFlash - dt * 2.5);
    const spec = this.spec;
    // Four samples each way is >6 m: a car moves at most ~1.7 m per step
    // and a corner sits under 3 m from centre. Track.project falls back to
    // a full scan automatically after teleports.
    const proj = track.project(this.position, this.sampleIndex, this.ensureProjection(), 4);
    this.projection = proj;
    this.sampleIndex = proj.index;

    const surface = track.surfaceAt(proj);
    const onGrass = surface === 'grass';
    // 31.03: tyre type + surface + weather + temperature give one grip
    // factor. The dry road factor is 1.0 for every tyre, so base handling
    // is unchanged; rain, kerbs and overheating are where types differ.
    const compound = this.compound;
    const tempGripNow = tempGrip(this.tyreTemps, compound);
    const surfaceGrip = tyreSurfaceGrip(surface, !!track.spec.theme.wet, compound) * tempGripNow;
    // Front/rear load transfer from the previous step's smoothed
    // longitudinal acceleration: braking loads the nose, power loads the
    // tail. The lateral limit follows the weaker axle, so trail braking
    // costs grip; total straight-line braking is unchanged (the two axle
    // shares add up to 1).
    const frontLoad = clamp(1 - this.telemetry.accelG * 0.011, 0.82, 1.18);
    const rearLoad = 2 - frontLoad;

        // ---------- boost ----------
    const boostPower = spec.boostPower ?? 1;
    const boostRegen = spec.boostRegen ?? 1;
    // Hysteresis (04.05): once the tank empties, boost stays off until it
    // refills past the re-arm level — no pulsing at an empty gauge.
    if (this.boost >= 0.18) this.boostLocked = false;
    // A request that finds the tank essentially empty also latches off,
    // so a held boost key cannot pulse on trickle regen.
    if (input.boost && this.boost <= 0.021) this.boostLocked = true;
    const wantBoost = allowBoost && input.boost && this.boost > 0.02 && !this.boostLocked;
    this.telemetry.boostActive = wantBoost;
    if (wantBoost) {
      this.boost = Math.max(0, this.boost - dt * 0.42);
      if (this.boost <= 0.001) this.boostLocked = true;
      this.boostTimer += dt;
    } else {
      this.boostTimer = 0;
      // Regen is slow on track, faster while drifting.
      const driftGain = this.telemetry.drifting && !onGrass && this.telemetry.impact < .1
        ? .19 * Math.min(this.driftChain, 1.65) : .035;
      this.boost = Math.min(1, this.boost + dt * driftGain * boostRegen * (onGrass ? 0.3 : 1));
    }

    // ---------- current velocity in local axes ----------
    const syaw = Math.sin(this.yaw), cyaw = Math.cos(this.yaw);
    let vLong = this.velocity.x * syaw + this.velocity.z * cyaw;
    let vLat = this.velocity.x * cyaw - this.velocity.z * syaw;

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
    if (yawKick !== 0) this.yaw += yawKick * dt;
    this.yawRateState = damp(this.yawRateState, yawRate, 10, dt);
    this.telemetry.yawRate = this.yawRateState;

    // Re-read axes after the rotation so slip appears naturally.
    const syaw2 = Math.sin(this.yaw), cyaw2 = Math.cos(this.yaw);
    vLong = this.velocity.x * syaw2 + this.velocity.z * cyaw2;
    vLat = this.velocity.x * cyaw2 - this.velocity.z * syaw2;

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
        // Brake share follows the load: the loaded axle does the work.
        const brakeShare = frontLoad * 0.72 + rearLoad * 0.28;
        accel -= spec.brake * surfaceGrip * brakeShare * input.brake * (onGrass ? 0.7 : 1);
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
    // Total lateral grip barely changes with the load split (the loaded
    // axle gains what the other loses); the geometric mean keeps a small
    // loss for the imbalance without doubling it on the weaker axle.
    const loadGrip = clamp(aeroLoad * Math.sqrt(frontLoad * rearLoad), 0.6, 1.6);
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
    this.velocity.set(syaw2 * vLong + cyaw2 * vLat, 0, cyaw2 * vLong - syaw2 * vLat);
    this.position.addScaledVector(this.velocity, dt);

    // ---------- barrier collision (body-aware, all corners) ----------
    // The wall is at ±barrierOffset from the centre line. The old check
    // looked only at the car centre, so when the car was angled to the
    // wall (or sliding sideways) half the body passed through it.
    // Now every corner of the body's footprint is clamped and the
    // velocity into the wall is reflected with scrub.
    const proj2 = track.project(this.position, this.sampleIndex, this.ensureProjection(), 4);
    this.sampleIndex = proj2.index;

    let impact = 0;
    const hw = spec.shape.width + 0.12; // half body width + margin
    const hl = spec.shape.length * 1.06 + 0.12; // include the bumpers
    const syawC = Math.sin(this.yaw), cyawC = Math.cos(this.yaw);
    const wallLimit = track.barrierOffset;
    let worst = 0;
    for (let ci = 0; ci < 4; ci++) {
      const sl = ci < 2 ? -hl : hl;
      const sw = ci % 2 === 0 ? -hw : hw;
      const cx = this.position.x + syawC * sl + cyawC * sw;
      const cz = this.position.z + cyawC * sl - syawC * sw;
      const lat = (cx - proj2.center.x) * proj2.right.x + (cz - proj2.center.z) * proj2.right.z;
      if (Math.abs(lat) > Math.abs(worst)) worst = lat;
    }
    if (Math.abs(worst) > wallLimit) {
      const dir = sign(worst) as 1 | -1;
      const over = Math.abs(worst) - wallLimit;
      // Positional correction first: the corner is clamped back inside
      // the barrier, so this hit can never push the car outside (06.04).
      this.position.addScaledVector(proj2.right, -dir * over);
      // Impulse stage: shared wall reflection with restitution, scrub
      // and a hard no-outward-velocity guarantee (06.04).
      const latVel = this.velocity.dot(proj2.right);
      if (latVel * dir > 0) {
        this.velocity.addScaledVector(proj2.right, -latVel * 1.25);
        impact = Math.min(1, Math.abs(latVel) / 14);
      }
      const scrub = 1 - Math.min(0.45, Math.abs(latVel) * 0.02);
      this.velocity.multiplyScalar(scrub);
      // Hard guarantee (06.04): no outward velocity may survive a wall hit.
      const afterLat = this.velocity.dot(proj2.right);
      if (afterLat * dir > 0) this.velocity.addScaledVector(proj2.right, -afterLat);
      if (impact > 0) this.telemetry.contactFlash = Math.max(this.telemetry.contactFlash, impact);
      // Re-project after the push-out so height uses the clamped spot.
      const rp = track.project(this.position, this.sampleIndex, this.ensureProjection(), 4);
      this.sampleIndex = rp.index;
    }

    // ---------- vertical placement and body attitude ----------
    // projection.surfaceY already holds frame.pos.y + sectionHeight(...);
    // meshHeight only adds the 2 cm visual lift. Reuse it instead of
    // interpolating the same frame a third time.
    const surfaceY = this.projection.surfaceY + 0.02;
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
    // Extreme-position limits (08.04): the spring may overshoot the
    // target on kerb strikes; the chassis must never roll/pitch so far
    // that a wheel leaves the road on one side or digs into the body.
    // Pitch limit excludes the road grade (targetPitch is injected
    // before the spring); roll limit excludes bank+grade here.
    this.roll = clamp(this.roll, targetRoll - 0.12, targetRoll + 0.12);
    this.pitch = clamp(this.pitch, targetPitch - 0.12, targetPitch + 0.12);

    // ---------- suspension travel (08.04) ----------
    // Each corner's ride height comes from the roll/pitch-implied
    // chassis position of that corner vs the true surface height
    // under it (center + lateral offset differences). On a flat road
    // all corners match exactly; a kerb (raised cross-section) lifts
    // only the wheels standing on it. Travel sign: +m = lifted.
    // reuse existing array (set below); reset values in loop
    this.kerbLift = 0;
    {
      const syawW = Math.sin(this.yaw), cyawW = Math.cos(this.yaw);
      const wb = spec.shape.wheelbase ?? spec.shape.length * 1.34;
      const halfTrack = (0.99) * (spec.shape.width);
      // FL, FR, RL, RR (indices 0..3). Scalars instead of two per-step
      // arrays; the four corners share the same unrolled arithmetic.
      const projC = this.projection;
      const tanPitch = Math.tan(this.pitch);
      const tanRoll = Math.tan(this.roll);
      for (let i = 0; i < 4; i++) {
        const sl = i < 2 ? wb / 2 : -wb / 2;
        const sw = i === 0 || i === 2 ? -halfTrack : halfTrack;
        const cx = this.position.x + syawW * sl + cyawW * sw;
        const cz = this.position.z + cyawW * sl - syawW * sw;
        // Corner surface follows the corner's own along-distance (09.02):
        // on crests the centre frame sits up to a wheelbase away and its
        // height differs by pitch*sl, which read as floating/sunk wheels.
        this.cornerScratch.set(cx, this.position.y, cz);
        const cornerProj = track.project(this.cornerScratch, projC.index, this.ensureCornerProjection(), 4);
        // project() already evaluated the same frame + section height.
        const surfaceY = cornerProj.surfaceY + 0.02;
        // Chassis corner offset induced by the visual body pitch/roll:
        // Rotation around +X lowers the +Z nose. Positive roll lifts +X.
        const cornerY = this.position.y - sl * tanPitch + sw * tanRoll;
        // Travel is visual suspension only: widen the clamp so the
        // wheel follows steep crest geometry instead of saturating
        // (09.02). Physics surface comes from meshHeight above.
        const lift = clamp(surfaceY - cornerY, -0.45, 0.45);
        this.wheelTravel[i] = lift;
        this.kerbLift = Math.max(this.kerbLift, lift);
      }
    }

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
    advanceTyreTemps(this.tyreTemps, slip, vLong, surface, input.steer, vLat, accel, dt, this.tyreSpec.heat);
    if (impact > 0) this.damage = classImpactDamage(this.damage, impact, this.spec.className);
    this.telemetry.driftBanked = 0;
    this.telemetry.driftLost = false;
    {
      const ev = advanceDriftScore(
        this.driftState, absSpeed, slip, drifting, dt,
        surface === 'road' || surface === 'kerb', impact > 0.35, this.driftEvent,
      );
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
    const ratios = GEAR_RATIOS;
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
    rpm01 += Math.sin(this.simTime * 20 + this.wheelSpin) * 0.008;

    this.telemetry.gear = gear;
    this.telemetry.rpm01 = clamp(rpm01, 0, 1);
    this.telemetry.speedRatio = clamp(speedAbs / spec.topSpeed, 0, 1.2);

    // ---------- wheels (spin from real speed / wheel radius) ----------
    const wr = spec.shape.wheelRadius;
    this.wheelSpin += (vLong / Math.max(0.2, wr)) * dt;
    // Wheelspin under hard launch on low grip.
    const spinBoost = input.throttle > 0.85 && absSpeed < 18 ? 1.7 : 1;
    this.wheelAngle = -this.wheelSpin * spinBoost;

    // ---------- brake lights ----------
    const targetGlow = input.brake > 0.1 || input.handbrake ? 1 : 0.12;
    this.brakeGlow = damp(this.brakeGlow, targetGlow, 12, dt);
  }

  get speedKmh(): number {
    return this.telemetry.speedKmh;
  }
}
