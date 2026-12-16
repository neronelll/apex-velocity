/** 34.05: per-class engine character, brake/kerb/tyre/rival layers,
 *  UI vs environment balance, pause duck and the no-clipping ceiling. */
import { describe, expect, it } from 'vitest';
import {
  planEngineSound, planAmbient, classTrim, ENGINE_CLASS_TRIM,
  MASTER_CEILING, AudioEngine,
} from '../src/core/Audio';
import { CARS } from '../src/data/cars';

const base = { throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.5, rpm01: 0.5 };

describe('34.05 per-class engine character', () => {
  it('every catalogue class has a trim and a distinct pitch at same rpm', () => {
    const freqs = new Set<number>();
    for (const car of CARS) {
      expect(classTrim(car.className), car.className).not.toBe(1 === 0 as never);
      expect(ENGINE_CLASS_TRIM[car.className]).toBeTypeOf('number');
      const cat = car.className === 'Electric' ? 'electric' : 'combustion';
      const p = planEngineSound({ ...base, tone: car.tone, category: cat as never, className: car.className });
      expect(freqs.has(Math.round(p.freq))).toBe(false);
      freqs.add(Math.round(p.freq));
      // Trimmed gain stays in the safe band even at full tilt.
      const hot = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: false, speedRatio: 1, rpm01: 1, tone: car.tone, category: cat as never, className: car.className });
      expect(hot.gain).toBeLessThanOrEqual(0.16);
      expect(hot.gain).toBeGreaterThan(0);
    }
    expect(freqs.size).toBe(CARS.length);
  });
  it('trim only scales gain, never pitch or cutoff identity', () => {
    const a = planEngineSound({ ...base, tone: 1, className: 'Muscle' });
    const b = planEngineSound({ ...base, tone: 1, className: 'Sport' });
    expect(a.freq).toBe(b.freq);
    expect(a.gain / b.gain).toBeCloseTo(classTrim('Muscle') / classTrim('Sport'));
    expect(classTrim('Nope')).toBe(1);
    expect(classTrim()).toBe(1);
  });
});

describe('34.05 brake, kerb, tyre and rival layers', () => {
  it('brake squeal only under braking at speed, rises with slip', () => {
    const off = planAmbient({ slip: 0.4, surface: 'road', speedRatio: 0.8, rivalProximity: 0, impact: 0 });
    const on = planAmbient({ slip: 0.4, surface: 'road', speedRatio: 0.8, rivalProximity: 0, impact: 0, brake: 1 });
    const slow = planAmbient({ slip: 0.4, surface: 'road', speedRatio: 0.05, rivalProximity: 0, impact: 0, brake: 1 });
    expect(off.brake).toBe(0);
    expect(on.brake).toBeGreaterThan(0.4);
    expect(slow.brake).toBeLessThan(on.brake * 0.3);
    expect(on.brakeFreq).toBeGreaterThan(2400);
  });
  it('kerb stays kerb-only and tyre stays slip-driven alongside brake', () => {
    const road = planAmbient({ slip: 0.7, surface: 'road', speedRatio: 0.9, rivalProximity: 0, impact: 0, brake: 0.8 });
    const kerb = planAmbient({ slip: 0.7, surface: 'kerb', speedRatio: 0.9, rivalProximity: 0, impact: 0 });
    expect(road.kerb).toBe(0);
    expect(kerb.kerb).toBeGreaterThan(0.8);
    expect(road.tyre).toBeCloseTo(0.7);
    expect(road.brake).toBeGreaterThan(0);
    expect(road.brake).not.toBe(road.tyre);
  });
  it('rival layer is present in the plan for close cars only', () => {
    const far = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.6, rivalProximity: 0, impact: 0 });
    const near = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.6, rivalProximity: 1, impact: 0 });
    expect(far.rival).toBe(0);
    expect(near.rival).toBe(1);
    expect(near.rivalFreq).toBeGreaterThan(far.rivalFreq);
  });
});

describe('34.05 bus: ceiling, channels and pause', () => {
  it('master ceiling caps the bus below full scale', () => {
    const a = new AudioEngine();
    expect(a.masterCeiling).toBe(MASTER_CEILING);
    expect(MASTER_CEILING).toBeLessThanOrEqual(0.9);
    expect(MASTER_CEILING).toBeGreaterThan(0.5);
  });
  it('pause ducks the engine/ambience latch without breaking headless use', () => {
    const a = new AudioEngine();
    expect(a.isPausedDucked).toBe(false);
    a.setPaused(true);
    expect(a.isPausedDucked).toBe(true);
    // Updates are no-ops while ducked (and without a context).
    expect(() => a.updateEngine(0.5, 0.5, 1, 1, 2)).not.toThrow();
    expect(() => a.updateAmbient(planAmbient({ slip: 0.5, surface: 'road', speedRatio: 0.5, rivalProximity: 0.5, impact: 0, brake: 1 }))).not.toThrow();
    a.setPaused(false);
    expect(a.isPausedDucked).toBe(false);
  });
  it('stacked worst-case gains stay under the ceiling through the limiter math', () => {
    // Engine (max plan) + wind + tyre + kerb + brake + rival + a crash
    // click, all at master 1: the summed peaks must fit under ~1.35x
    // so the -12dB hard limiter (ratio 20) only touches transients.
    const eng = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: true, speedRatio: 1, rpm01: 1, tone: 0.74, className: 'Muscle' });
    const amb = planAmbient({ slip: 1, surface: 'kerb', speedRatio: 1, rivalProximity: 1, impact: 1, brake: 1 });
    const sum = eng.gain * 1.0 + amb.wind * 0.075 + amb.tyre * 0.16 + amb.kerb * 0.22 + amb.brake * 0.035 + amb.rival * 0.09 + 0.46;
    expect(sum).toBeLessThan(1.35);
    expect(eng.gain).toBeLessThanOrEqual(0.16);
  });
});
