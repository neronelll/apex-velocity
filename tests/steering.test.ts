import { describe, expect, it } from 'vitest';
import { Driving } from '../src/core/Driving';
import { STEERING_CURVES, shapeSteering } from '../src/core/Input';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { defaultSettings } from '../src/utils/storage';
import { Track } from '../src/world/Track';
import { Car } from '../src/entities/Car';

const dt = 1 / 60;

function makeCar(specIndex: number) {
  const track = new Track(TRACKS[0]);
  const car = new Car(CARS[specIndex], 'flat');
  car.placeAt(track, 0, 0);
  return { track, car };
}

function yawAfter(car: Car, track: Track, steer: number, seconds = 1) {
  const running = { ...Car.idle, throttle: 0.6, steer };
  let vLong = 0;
  for (let i = 0; i < seconds * 60; i++) {
    car.update(dt, running, track);
    vLong = car.telemetry.speedKmh / 3.6;
  }
  return { yaw: car.yaw, speed: vLong };
}

describe('04.02 steering curves', () => {
  it('keyboard stays linear, touch/gamepad get deadzone and softer centre', () => {
    expect(shapeSteering(0.5, STEERING_CURVES.keyboard)).toBeCloseTo(0.5);
    expect(shapeSteering(0.05, STEERING_CURVES.touch)).toBe(0);
    expect(shapeSteering(0.1, STEERING_CURVES.gamepad)).toBe(0);
    const touchHalf = shapeSteering(0.5, STEERING_CURVES.touch);
    expect(touchHalf).toBeGreaterThan(0);
    // Exponent < 1 lifts small deflections above the linear line but the
    // peak cap keeps a half deflection below a full-speed keyboard half.
    expect(touchHalf).toBeLessThan(0.6);
    expect(touchHalf).toBeGreaterThan(0.4);
    expect(shapeSteering(1, STEERING_CURVES.touch)).toBeCloseTo(0.92);
    expect(shapeSteering(1, STEERING_CURVES.gamepad)).toBeCloseTo(1);
    expect(shapeSteering(-0.5, STEERING_CURVES.touch)).toBeCloseTo(-touchHalf);
  });

  it('speed-sensitive scale reduces lock at speed but not at standstill', () => {
    expect(Driving.speedSteerScale(0, 60)).toBe(1);
    expect(Driving.speedSteerScale(60, 60)).toBeCloseTo(0.78);
    expect(Driving.speedSteerScale(120, 60)).toBeCloseTo(0.78);
  });

  it('slalom, hairpin and long arc reproduce on three classes', () => {
    // Three different handling classes.
    const classes = [CARS[0], CARS[1], CARS[2]]; // Sport, Hyper, Rally
    expect(new Set(classes.map((c) => c.className)).size).toBe(3);

    for (const spec of classes) {
      const track = new Track(TRACKS[0]);
      const car = new CarSim(spec);
      car.placeAt(track, 0, 0);
      const startYaw = car.yaw;

      // Slalom: alternating steer.
      let peakLeft = 0;
      let peakRight = 0;
      for (let cycle = 0; cycle < 4; cycle++) {
        for (let i = 0; i < 30; i++) {
          car.update(dt, { ...Car.idle, throttle: 0.55, steer: 0.8 }, track);
          peakRight = Math.max(peakRight, Math.abs(car.yaw - startYaw));
        }
        for (let i = 0; i < 30; i++) {
          car.update(dt, { ...Car.idle, throttle: 0.55, steer: -0.8 }, track);
          peakLeft = Math.max(peakLeft, Math.abs(car.yaw - startYaw));
        }
      }
      expect(peakRight).toBeGreaterThan(0.05);
      expect(peakLeft).toBeGreaterThan(0.05);

      // Hairpin: sustained full lock at moderate speed.
      const tight = new CarSim(spec);
      tight.placeAt(track, 0, 0);
      const hairpinStart = tight.yaw;
      for (let i = 0; i < 180; i++) {
        tight.update(dt, { ...Car.idle, throttle: 0.35, steer: 1 }, track);
      }
      expect(Math.abs(tight.yaw - hairpinStart)).toBeGreaterThan(0.6);

      // Long arc: gentle sustained steer changes heading steadily
      // without spinning the car around.
      const arc = new CarSim(spec);
      arc.placeAt(track, 0, 0);
      const arcStart = arc.yaw;
      for (let i = 0; i < 180; i++) {
        arc.update(dt, { ...Car.idle, throttle: 0.6, steer: 0.3 }, track);
      }
      const arcTurn = Math.abs(arc.yaw - arcStart);
      expect(arcTurn).toBeGreaterThan(0.1);
      expect(arcTurn).toBeLessThan(Math.PI);
    }
  });

  it('opposite driver input cancels the steering assist outright', () => {
    const { track, car } = makeCar(0);
    const driving = new Driving();
    const settings = { ...defaultSettings(), steeringAssist: true, brakeAssist: 'off' as const, autoGas: false };
    car.placeAt(track, 0, 0);
    // Give the car some speed so the assist is active.
    car.velocity.set(0, 0, 18);
    car.telemetry.speedKmh = 65;

    // With no driver input, assist correction is whatever the road needs.
    const assisted = driving.sample({ ...Car.idle, steer: 0 }, car, track, settings, dt);

    // The assist preview points at the road; steering hard the other way
    // from a straight road adds a correction in one direction. Whatever
    // the road bends, a strong opposing steer must come back unmixed:
    // pure driver steer times the speed scale.
    const opposed = driving.sample({ ...Car.idle, steer: -0.9 }, car, track, settings, dt);
    const pureScale = Driving.speedSteerScale(18, car.spec.topSpeed);
    expect(opposed.steer).toBeCloseTo(-0.9 * pureScale, 3);
    expect(Math.abs(assisted.steer)).toBeLessThan(0.9 * pureScale);
  });

  it('hands stay neutral when the assist is off and input is zero', () => {
    const { track, car } = makeCar(1);
    const driving = new Driving();
    const settings = { ...defaultSettings(), steeringAssist: false, brakeAssist: 'off' as const, autoGas: false };
    car.placeAt(track, 0, 0);
    const out = driving.sample({ ...Car.idle, steer: 0 }, car, track, settings, dt);
    expect(out.steer).toBe(0);
  });
});
