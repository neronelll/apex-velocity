/**
 * Shared numeric view of a racing car.
 * No scene objects, no DOM: safe to use in a headless race.
 */

import type * as THREE from 'three';
import type { CarInput, CarSpec, Projection, Surface } from '../types';
import type { Track } from '../world/Track';
import type { TyreTemps } from '../systems/RaceTelemetry';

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
  /** Contact visual response this frame (06.04): 0 when clean. */
  contactFlash: number;
  /** Contact yaw kick in rad/s this frame (06.04), applied next step. */
  contactYawKick: number;
}

/** Everything race logic and driving aids need from a car. */
export interface Vehicle {
  readonly spec: CarSpec;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  yaw: number;
  sampleIndex: number;
  projection: Projection | null;
  boost: number;
  draft: number;
  readonly telemetry: CarTelemetry;
  readonly speedKmh: number;
  readonly driftScore: number;
  readonly bestDrift: number;
  readonly currentDrift: number;
  readonly driftChain: number;
  readonly driftTierLabel: string;
  readonly tyreTemps: TyreTemps;
  readonly damage: number;
  /** Contact response hooks (06.04, class-aware 31.05): impulse applies damage and a yaw kick. */
  applyContactDamage(impact: number, impactAngleRad?: number): void;
  applyContactYawKick(kick: number): void;
  /** Recovery contact protection (06.05): true shortly after a reposition. */
  contactProtected: boolean;
  readonly topSpeedReached: number;
  forward(target?: THREE.Vector3): THREE.Vector3;
  right(target?: THREE.Vector3): THREE.Vector3;
  /** Advance the numeric simulation by one step. */
  update(dt: number, input: CarInput, track: Track, allowBoost?: boolean): void;
}

export const ZERO_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
