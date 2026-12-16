/**
 * Physics passport (04.06): fixed measurements for every base car, stock
 * and fully upgraded, on the dry Costa Aurora and wet Tokyo Spiral.
 *
 * Metrics: 0-100 km/h acceleration, braking distance from 100 km/h,
 * median corner speed (|curvature| >= 0.012) and lap time under the
 * standard full-assist driving layer, and a standardised handbrake
 * drift (peak slip, banked score, recovery).
 *
 * Versioned: bump PHYSICS_PASSPORT_VERSION and regenerate
 * tests/fixtures/physics-passport-v2.json when a physics change is
 * intentional; any metric moving more than 5% must be explained in the
 * change report (see docs/qa/04.06/report.md).
 */

import { Driving } from '../src/core/Driving';
import { CARS } from '../src/data/cars';
import { applyUpgrades, EMPTY_UPGRADES } from '../src/data/upgrades';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import { defaultSettings } from '../src/utils/storage';
import type { CarInput, CarSpec } from '../src/types';

export const PHYSICS_PASSPORT_VERSION = 'apex-physics-passport@2';
export const PASSPORT_TRACKS = ['costa-aurora', 'tokyo-spiral'] as const;

const DT = 1 / 60;
const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
const FULL_UPGRADES = { engine: 4, tires: 4, brakes: 4, nitro: 4 };

export type PassportVariant = 'stock' | 'tuned';

export interface CarPassport {
  carId: string;
  variant: PassportVariant;
  trackId: string;
  wet: boolean;
  accel0to100Ms: number;
  accel0to100M: number;
  brake100to0M: number;
  brake100to0Ms: number;
  cornerSpeedKmh: number;
  lapMs: number;
  finished: boolean;
  driftPeakSlip: number;
  driftScore: number;
  driftRecoveredSlip: number;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Longitudinal distance travelled along the track centre line. */
function alongDelta(track: Track, prev: number, now: number): number {
  let d = now - prev;
  if (d > track.length / 2) d -= track.length;
  if (d < -track.length / 2) d += track.length;
  return d;
}

function measureAccel(spec: CarSpec, track: Track): { ms: number; m: number } {
  const car = new CarSim(spec);
  car.placeAt(track, 0, 0);
  car.boost = 0;
  let prev = car.projection!.along;
  let dist = 0;
  for (let i = 0; i < 60 * 30; i++) {
    car.step(DT, { ...IDLE, throttle: 1 }, track);
    dist += alongDelta(track, prev, car.projection!.along);
    prev = car.projection!.along;
    if (car.telemetry.speedKmh >= 100) return { ms: Math.round((i + 1) * DT * 1000), m: round1(dist) };
  }
  return { ms: Math.round(30 * 1000), m: round1(dist) };
}

function measureBrake(spec: CarSpec, track: Track): { m: number; ms: number } {
  const car = new CarSim(spec);
  car.placeAt(track, 20, 0);
  car.velocity.copy(car.forward()).multiplyScalar(100 / 3.6);
  car.boost = 0;
  let prev = car.projection!.along;
  let dist = 0;
  for (let i = 1; i < 60 * 15; i++) {
    car.step(DT, { ...IDLE, brake: 1 }, track);
    dist += alongDelta(track, prev, car.projection!.along);
    prev = car.projection!.along;
    if (car.telemetry.speedKmh < 1) return { m: round1(dist), ms: Math.round(i * DT * 1000) };
  }
  return { m: round1(dist), ms: 15000 };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function measureLap(spec: CarSpec, track: Track): { ms: number; cornerKmh: number; finished: boolean } {
  const car = new CarSim(spec);
  car.placeAt(track, 0, 0);
  const driving = new Driving();
  const settings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };
  let prev = car.projection!.along;
  let travelled = 0;
  const cornerSpeeds: number[] = [];
  const maxSteps = 60 * 180;
  for (let i = 0; i < maxSteps; i++) {
    const input = driving.sample({ ...IDLE, throttle: 1 }, car, track, settings, DT);
    car.step(DT, input, track);
    travelled += alongDelta(track, prev, car.projection!.along);
    prev = car.projection!.along;
    if (Math.abs(track.sampleAt(car.sampleIndex).curvature) >= 0.012) {
      cornerSpeeds.push(car.telemetry.speedKmh);
    }
    if (travelled >= track.length) {
      return { ms: Math.round((i + 1) * DT * 1000), cornerKmh: round1(median(cornerSpeeds)), finished: true };
    }
  }
  return { ms: Math.round(maxSteps * DT * 1000), cornerKmh: round1(median(cornerSpeeds)), finished: false };
}

/** Steer that would drive the velocity direction back onto the nose. */
function catchSteer(car: CarSim): number {
  const vLong = car.velocity.dot(car.forward());
  const vLat = car.velocity.dot(car.right());
  const angle = Math.atan2(vLat, Math.max(4, Math.abs(vLong)) * Math.sign(vLong || 1));
  return Math.max(-0.7, Math.min(0.7, angle * 2.4));
}

function centreSteer(car: CarSim): number {
  const lat = car.projection?.lateral ?? 0;
  return Math.max(-0.5, Math.min(0.5, -lat * 0.06));
}

function measureDrift(spec: CarSpec, track: Track): { peakSlip: number; score: number; recoveredSlip: number } {
  const car = new CarSim(spec);
  car.placeAt(track, 0, 2.5);
  for (let i = 0; i < 180; i++) {
    car.step(DT, { ...IDLE, throttle: 1, steer: centreSteer(car) }, track);
  }
  let peakSlip = car.telemetry.slip;
  for (let i = 0; i < 30; i++) {
    car.step(DT, { ...IDLE, throttle: 1, steer: 0.55, handbrake: true }, track);
    peakSlip = Math.max(peakSlip, car.telemetry.slip);
  }
  for (let i = 0; i < 300 && car.telemetry.slip >= 0.1; i++) {
    car.step(DT, { ...IDLE, throttle: 1, steer: catchSteer(car) }, track);
    peakSlip = Math.max(peakSlip, car.telemetry.slip);
  }
  for (let i = 0; i < 240; i++) {
    car.step(DT, { ...IDLE, throttle: 1, steer: catchSteer(car) }, track);
  }
  return { peakSlip: round3(peakSlip), score: car.driftScore, recoveredSlip: round3(car.telemetry.slip) };
}

export function measureCar(spec: CarSpec, variant: PassportVariant, trackId: string): CarPassport {
  const trackSpec = getTrack(trackId);
  const track = new Track(trackSpec);
  const accel = measureAccel(spec, track);
  const brake = measureBrake(spec, track);
  const lap = measureLap(spec, track);
  const drift = measureDrift(spec, track);
  return {
    carId: spec.id,
    variant,
    trackId,
    wet: !!trackSpec.theme.wet,
    accel0to100Ms: accel.ms,
    accel0to100M: accel.m,
    brake100to0M: brake.m,
    brake100to0Ms: brake.ms,
    cornerSpeedKmh: lap.cornerKmh,
    lapMs: lap.ms,
    finished: lap.finished,
    driftPeakSlip: drift.peakSlip,
    driftScore: drift.score,
    driftRecoveredSlip: drift.recoveredSlip,
  };
}

export function passportSpec(base: CarSpec, variant: PassportVariant): CarSpec {
  return variant === 'tuned' ? applyUpgrades(base, FULL_UPGRADES) : applyUpgrades(base, EMPTY_UPGRADES);
}

export function measurePassport(): CarPassport[] {
  const out: CarPassport[] = [];
  for (const base of CARS) {
    for (const variant of ['stock', 'tuned'] as PassportVariant[]) {
      const spec = passportSpec(base, variant);
      for (const trackId of PASSPORT_TRACKS) {
        out.push(measureCar(spec, variant, trackId));
      }
    }
  }
  return out;
}
