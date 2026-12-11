import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import type { CarInput } from '../src/types';
import { Track } from '../src/world/Track';

const dt = 1 / 60;
const idle: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };

function makeCar() {
  const track = new Track(TRACKS[0]);
  const car = new CarSim(CARS[0]);
  car.placeAt(track, 0, 0);
  return { track, car };
}

function run(car: CarSim, track: Track, steps: number, inputFor: (i: number) => CarInput) {
  for (let i = 0; i < steps; i++) car.step(dt, inputFor(i), track);
}

/** Steer that would drive the velocity direction back onto the nose. */
function catchSteer(car: CarSim): number {
  const vLong = car.velocity.dot(car.forward());
  const vLat = car.velocity.dot(car.right());
  const angle = Math.atan2(vLat, Math.max(4, Math.abs(vLong)) * Math.sign(vLong || 1));
  return Math.max(-0.7, Math.min(0.7, angle * 2.4));
}

function waitSlipBelow(car: CarSim, track: Track, limit: number, maxSteps = 300): number {
  for (let i = 0; i < maxSteps; i++) {
    car.step(dt, { ...idle, throttle: 1, steer: catchSteer(car), handbrake: false }, track);
    if (car.telemetry.slip < limit) return i + 1;
  }
  return maxSteps;
}

/** Steer toward the track centre, used to hold a neat line in the run-up. */
function centreSteer(car: CarSim): number {
  const lat = car.projection?.lateral ?? 0;
  return Math.max(-0.5, Math.min(0.5, -lat * 0.06));
}

/** Controlled drift: accelerate, short handbrake pull with steer, counter-steer catch, settle. */
function controlledDrift(mirror = 1) {
  const { track, car } = makeCar();
  car.placeAt(track, 0, mirror > 0 ? 2.5 : -2.5);
  run(car, track, 180, () => ({ ...idle, throttle: 1, steer: centreSteer(car) }));
  expect(car.telemetry.speedKmh).toBeGreaterThan(90);
  const yaw0 = car.yaw;
  car.boost = 0.2;
  run(car, track, 30, () => ({ ...idle, throttle: 1, steer: mirror * 0.55, handbrake: true }));
  const slipAfterPull = car.telemetry.slip;
  const caughtInSteps = waitSlipBelow(car, track, 0.1);
  // Sustain the slide briefly (still counter-steering) so points bank
  // well above zero, then settle fully.
  run(car, track, 40, () => ({ ...idle, throttle: 1, steer: catchSteer(car), handbrake: false }));
  waitSlipBelow(car, track, 0.1);
  // Let the banked score settle (grace window) before reading totals.
  run(car, track, 240, () => ({ ...idle, throttle: 1, steer: catchSteer(car), handbrake: false }));
  return { car, track, yaw0, slipAfterPull, caughtInSteps, boostBefore: 0.2 };
}

describe('04.04 drift calibration (live CarSim)', () => {
  it('holding only the handbrake button in a straight line gives no drift points', () => {
    const { track, car } = makeCar();
    run(car, track, 180, () => ({ ...idle, throttle: 1 }));
    const y0 = car.yaw;
    run(car, track, 300, () => ({ ...idle, throttle: 1, handbrake: true }));
    const yawDev = Math.abs(car.yaw - y0);
    expect(car.driftScore).toBe(0);
    expect(car.currentDrift).toBe(0);
    expect(car.bestDrift).toBe(0);
    expect(yawDev).toBeLessThan(0.6);
    expect(car.telemetry.speedKmh).toBeGreaterThan(90);
  });

  it('a controlled drift scores, then exits with grip restored and no spin', () => {
    const { car, track, yaw0, slipAfterPull, caughtInSteps } = controlledDrift(1);
    expect(slipAfterPull).toBeGreaterThan(0.18);
    expect(caughtInSteps).toBeLessThan(300);
    expect(car.driftScore).toBeGreaterThan(0);
    expect(car.telemetry.drifting).toBe(false);
    expect(car.telemetry.slip).toBeLessThan(0.18);
    expect(car.telemetry.driftLost).toBe(false);
    expect(Math.abs(car.yaw - yaw0)).toBeLessThan(1.2);
    expect(Math.abs(car.telemetry.yawRate)).toBeLessThan(0.6);
    // Nitro gained from the slide is real: well above the on-road regen rate.
    expect(car.boost).toBeGreaterThan(0.2 + 0.1);
    void track;
  });

  it('mirrored controlled drift also scores and settles (sign conventions)', () => {
    const { car, slipAfterPull, caughtInSteps } = controlledDrift(-1);
    expect(slipAfterPull).toBeGreaterThan(0.18);
    expect(caughtInSteps).toBeLessThan(300);
    expect(car.driftScore).toBeGreaterThan(0);
    expect(car.telemetry.drifting).toBe(false);
    expect(car.telemetry.slip).toBeLessThan(0.18);
  });

  it('drift entry needs speed: a low-speed handbrake yank banks nothing', () => {
    const { track, car } = makeCar();
    run(car, track, 45, () => ({ ...idle, throttle: 1 }));
    expect(car.telemetry.speedKmh).toBeLessThan(60);
    run(car, track, 30, () => ({ ...idle, throttle: 1, steer: 0.6, handbrake: true }));
    expect(car.driftScore).toBe(0);
  });

  it('a hard barrier hit during a drift loses the unbanked series', () => {
    const { track, car } = makeCar();
    run(car, track, 180, () => ({ ...idle, throttle: 1 }));
    run(car, track, 18, () => ({ ...idle, throttle: 1, steer: 0.55, handbrake: true }));
    expect(car.currentDrift).toBeGreaterThan(0);
    let lost = false;
    run(car, track, 360, () => {
      if (car.telemetry.driftLost) lost = true;
      // Keep pushing into the barrier while sliding.
      return { ...idle, throttle: 1, steer: car.telemetry.surface === 'grass' ? 0 : 1, handbrake: false };
    });
    if (car.telemetry.driftLost) lost = true;
    expect(lost).toBe(true);
    expect(car.currentDrift).toBe(0);
    expect(car.driftChain).toBe(1);
  });

  it('prints drift calibration numbers', () => {
    const { car, slipAfterPull, caughtInSteps } = controlledDrift(1);
    console.log(
      'CALIBRATION drift: slipAfterPull=', slipAfterPull.toFixed(3),
      'caughtInSteps=', caughtInSteps,
      'driftScore=', car.driftScore,
      'finalSlip=', car.telemetry.slip.toFixed(3),
      'boost=', car.boost.toFixed(3),
      'speedKmh=', car.telemetry.speedKmh.toFixed(1),
    );
    expect(car.driftScore).toBeGreaterThan(0);
  });
});
