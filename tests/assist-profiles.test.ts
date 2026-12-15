import { describe, expect, it } from 'vitest';
import {
  Driving,
  DriverActivity,
  ASSIST_PROFILES,
  assistLimitsFor,
  assistProfileFor,
  describeAssistProfile,
  idleWinsRated,
  isFullAssist,
  isIdleInput,
} from '../src/core/Driving';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { Car } from '../src/entities/Car';
import { defaultSettings } from '../src/utils/storage';
import { Track } from '../src/world/Track';

const dt = 1 / 60;

function makeCar() {
  const track = new Track(TRACKS[0]);
  const car = new Car(CARS[0], 'flat');
  car.placeAt(track, 0, 0);
  car.velocity.set(0, 0, 20);
  car.yaw = track.yawAt(0);
  return { track, car };
}

describe('04.03 assist profiles', () => {
  it('profile limits decrease comfort -> sport -> pure', () => {
    expect(ASSIST_PROFILES.comfort.steeringCorrection).toBeGreaterThan(ASSIST_PROFILES.sport.steeringCorrection);
    expect(ASSIST_PROFILES.sport.steeringCorrection).toBeGreaterThan(ASSIST_PROFILES.pure.steeringCorrection);
    expect(ASSIST_PROFILES.comfort.brakeLateral).toBeLessThan(ASSIST_PROFILES.sport.brakeLateral);
    expect(ASSIST_PROFILES.sport.brakeLateral).toBeLessThan(ASSIST_PROFILES.pure.brakeLateral);
    expect(ASSIST_PROFILES.comfort.brakeHorizonScale).toBeGreaterThan(ASSIST_PROFILES.sport.brakeHorizonScale);
  });

  it('infer profile from toggles when unset, and honour explicit profile', () => {
    expect(assistProfileFor({ ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' })).toBe('comfort');
    expect(assistProfileFor({ ...defaultSettings(), assistProfile: undefined, autoGas: false, steeringAssist: false, brakeAssist: 'off' })).toBe('pure');
    expect(assistProfileFor({ ...defaultSettings(), assistProfile: 'pure', autoGas: true, steeringAssist: true, brakeAssist: 'high' })).toBe('pure');
    expect(assistLimitsFor({ ...defaultSettings(), assistProfile: 'pure', autoGas: true, steeringAssist: true, brakeAssist: 'high' }).steeringCorrection).toBe(0);
    expect(isFullAssist({ ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' })).toBe(true);
    expect(isFullAssist({ ...defaultSettings(), assistProfile: 'sport' })).toBe(false);
  });

  it('manual handbrake always wins over assists', () => {
    const { track, car } = makeCar();
    const driving = new Driving();
    const comfort = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };

    // Auto-gas must not apply throttle during a manual handbrake pull
    // unless the car is actually sliding with steer (then only the
    // limited profile handbrake amount applies).
    const straight = driving.sample({ ...Car.idle, handbrake: true, steer: 0 }, car, track, comfort, dt);
    expect(straight.throttle).toBe(0);
    expect(straight.steer).toBe(0);

    const sliding = driving.sample({ ...Car.idle, handbrake: true, steer: 0.5 }, car, track, comfort, dt);
    expect(sliding.throttle).toBeLessThanOrEqual(ASSIST_PROFILES.comfort.autoGasHandbrake);
    expect(sliding.boost).toBe(false);

    // Manual brake is preserved and never overridden by brake assist.
    const manual = driving.sample({ ...Car.idle, brake: 0.8 }, car, track, comfort, dt);
    expect(manual.brake).toBe(0.8);
  });

  it('idle input does not win rated races', () => {
    expect(idleWinsRated()).toBe(false);
    expect(isIdleInput(Car.idle)).toBe(true);
    expect(isIdleInput({ ...Car.idle, throttle: 1 })).toBe(false);
    expect(isIdleInput({ ...Car.idle, steer: 0.5 })).toBe(false);
    expect(isIdleInput({ ...Car.idle, handbrake: true })).toBe(false);

    const idle = new DriverActivity();
    for (let i = 0; i < 600; i++) idle.observe(Car.idle, dt);
    expect(idle.hasDriven()).toBe(false);
    expect(idle.countsAsRatedWin(1)).toBe(false);
    expect(idle.idleFor()).toBeGreaterThan(9);

    const drove = new DriverActivity();
    drove.observe(Car.idle, dt);
    drove.observe({ ...Car.idle, steer: 0.4 }, dt);
    expect(drove.hasDriven()).toBe(true);
    expect(drove.countsAsRatedWin(1)).toBe(true);
    expect(drove.countsAsRatedWin(2)).toBe(false);
    expect(drove.idleFor()).toBe(0);
  });

  it('profile differences are visible before the start (description)', () => {
    expect(describeAssistProfile({ ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' }))
      .toContain('AUTO GAS');
    expect(describeAssistProfile({ ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' }))
      .toContain('STEER ASSIST');
    expect(describeAssistProfile({ ...defaultSettings(), autoGas: false, steeringAssist: false, brakeAssist: 'off' }))
      .toBe('NO ASSISTS');
    expect(describeAssistProfile({ ...defaultSettings(), assistProfile: 'sport', autoGas: true, steeringAssist: true, brakeAssist: 'low' }))
      .toContain('LIGHT STEER');
  });
});
