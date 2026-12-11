import { describe, expect, it } from 'vitest';
import { Driving, updateDrafts } from '../src/core/Driving';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import type { CarInput } from '../src/types';
import { defaultSettings } from '../src/utils/storage';
import { Track } from '../src/world/Track';

const dt = 1 / 60;
const idle: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };

function makeCar() {
  const track = new Track(TRACKS[0]);
  const car = new CarSim(CARS[0]);
  car.placeAt(track, 0, 0);
  return { track, car };
}

function run(car: CarSim, track: Track, steps: number, input: CarInput) {
  for (let i = 0; i < steps; i++) car.step(dt, input, track);
}

describe('04.05 nitro balance (live CarSim)', () => {
  it('measures a short 0.72 s press: drain, thrust, release stops thrust', () => {
    const { track, car } = makeCar();
    run(car, track, 180, { ...idle, throttle: 1 });
    const cruise = car.telemetry.speedKmh;
    car.boost = 1;
    // 0.72 s of held boost, like the touch nitro pulse.
    run(car, track, 43, { ...idle, throttle: 1, boost: true });
    const afterHold = car.boost;
    const speedDuring = car.telemetry.speedKmh;
    expect(car.telemetry.boostActive).toBe(true);
    expect(afterHold).toBeLessThan(1 - 43 * dt * 0.42 + 0.01);
    expect(afterHold).toBeGreaterThan(0.5);
    // Release: thrust stops immediately, tank starts refilling.
    car.step(dt, { ...idle, throttle: 1, boost: false }, track);
    expect(car.telemetry.boostActive).toBe(false);
    expect(car.boost).toBeGreaterThan(afterHold);
    console.log('CALIBRATION nitro: cruise=', cruise.toFixed(1), 'speedDuring=', speedDuring.toFixed(1), 'afterHold=', afterHold.toFixed(3));
  });

  it('a held boost key drains the tank once and does not pulse on an empty gauge', () => {
    const { track, car } = makeCar();
    run(car, track, 120, { ...idle, throttle: 1 });
    car.boost = 0;
    let pulses = 0;
    let prev = false;
    let active = 0;
    for (let i = 0; i < 360; i++) {
      car.step(dt, { ...idle, throttle: 1, boost: true }, track);
      if (car.telemetry.boostActive) { active++; if (!prev) pulses++; }
      prev = car.telemetry.boostActive;
    }
    // One burst only after the honest refill crosses the re-arm level;
    // trickle regen right above empty must not pulse.
    expect(pulses).toBeLessThanOrEqual(1);
    expect(active).toBeLessThan(60);
    expect(car.boost).toBeLessThan(0.2);
  });

  it('drains the whole tank in one continuous hold, then locks out', () => {
    const { track, car } = makeCar();
    run(car, track, 120, { ...idle, throttle: 1 });
    car.boost = 0.35;
    let steps = 0;
    let drained = false;
    for (let i = 0; i < 600; i++) {
      car.step(dt, { ...idle, throttle: 1, boost: true }, track);
      steps++;
      if (!car.telemetry.boostActive) { drained = true; break; }
    }
    expect(drained).toBe(true);
    expect(car.boost).toBeLessThan(0.03);
    expect(steps).toBeGreaterThan(30);
    // Immediately after emptying, the key does nothing for a while.
    const speedAtEmpty = car.telemetry.speedKmh;
    for (let i = 0; i < 60; i++) car.step(dt, { ...idle, throttle: 1, boost: true }, track);
    expect(car.telemetry.boostActive).toBe(false);
    expect(car.boost).toBeLessThan(0.18);
    void speedAtEmpty;
  });

  it('boost is cancelled by the brake in the driving layer (no gas+boost with brake)', () => {
    const { track, car } = makeCar();
    run(car, track, 120, { ...idle, throttle: 1 });
    const driving = new Driving();
    const settings = defaultSettings();
    const out = driving.sample({ ...idle, throttle: 1, brake: 1, boost: true }, car, track, settings, dt);
    expect(out.brake).toBe(1);
    expect(out.throttle).toBe(0);
    expect(out.boost).toBe(false);
  });

  it('boost never fires with the handbrake up (driving layer)', () => {
    const { track, car } = makeCar();
    run(car, track, 120, { ...idle, throttle: 1 });
    const driving = new Driving();
    const out = driving.sample({ ...idle, throttle: 1, handbrake: true, boost: true }, car, track, defaultSettings(), dt);
    expect(out.boost).toBe(false);
  });
});

describe('04.05 slipstream (updateDrafts)', () => {
  function pair(mutate: (a: CarSim, b: CarSim) => void) {
    const a = new CarSim(CARS[0]);
    const b = new CarSim(CARS[1]);
    a.yaw = 0; b.yaw = 0;
    a.position.set(0, 0, 0);
    b.position.set(0, 0, 10);
    a.telemetry.speedKmh = 150;
    b.telemetry.speedKmh = 150;
    mutate(a, b);
    updateDrafts([a, b] as never, 1);
    return a.draft;
  }

  it('no pull from an oncoming or stationary leader, or from behind', () => {
    expect(pair((a, b) => { b.yaw = Math.PI; })).toBe(0);
    expect(pair((a, b) => { b.telemetry.speedKmh = 0; })).toBe(0);
    expect(pair((a, b) => { b.position.z = -10; })).toBe(0);
    expect(pair((a, b) => { a.telemetry.speedKmh = 30; })).toBe(0);
  });

  it('pulls only from a moving leader ahead in the same direction, close and aligned', () => {
    expect(pair(() => {})).toBeGreaterThan(0.5);
    expect(pair((a, b) => { b.position.z = 60; })).toBe(0);
    expect(pair((a, b) => { b.position.x = 3; })).toBe(0);
    expect(pair((a, b) => { b.position.y = 4; })).toBe(0);
    expect(pair((a, b) => { b.position.y = 2.9; })).toBeGreaterThan(0.5);
  });

  it('prints slipstream calibration numbers', () => {
    const ahead = pair(() => {});
    const far = pair((a, b) => { b.position.z = 40; });
    console.log('CALIBRATION draft: at10m=', ahead.toFixed(3), 'at40m=', far.toFixed(3));
    expect(ahead).toBeGreaterThan(0.5);
  });
});
