import { describe, expect, it } from 'vitest';
import { planEngineSound } from '../src/core/Audio';
import { CARS } from '../src/data/cars';

describe('10.03 powertrain sound layers', () => {
  it('sound follows rpm and gear: pitch rises with rpm01 inside a gear', () => {
    const lo = planEngineSound({ throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.3, rpm01: 0.2, tone: 1 });
    const hi = planEngineSound({ throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.3, rpm01: 0.9, tone: 1 });
    expect(hi.freq).toBeGreaterThan(lo.freq);
    expect(hi.cutoff).toBeGreaterThan(lo.cutoff);
  });

  it('idle layer dominates at rest, load layer under throttle', () => {
    const idle = planEngineSound({ throttle: 0, prevThrottle: 0, gearChanged: false, speedRatio: 0, rpm01: 0.12, tone: 1 });
    const load = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: false, speedRatio: 0.5, rpm01: 0.8, tone: 1 });
    expect(idle.idle).toBeGreaterThan(0.7);
    expect(load.load).toBeGreaterThan(idle.load);
    expect(load.idle).toBeLessThan(idle.idle);
  });

  it('lift-off layer blips on throttle close and is silent steady', () => {
    const steady = planEngineSound({ throttle: 0.7, prevThrottle: 0.7, gearChanged: false, speedRatio: 0.4, rpm01: 0.5, tone: 1 });
    const closed = planEngineSound({ throttle: 0, prevThrottle: 0.9, gearChanged: false, speedRatio: 0.4, rpm01: 0.5, tone: 1 });
    expect(steady.liftoff).toBe(0);
    expect(closed.liftoff).toBeGreaterThan(0.5);
  });

  it('gear layer fires exactly on the shift frame', () => {
    const shift = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: true, speedRatio: 0.4, rpm01: 0.9, tone: 1 });
    const noShift = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: false, speedRatio: 0.4, rpm01: 0.9, tone: 1 });
    expect(shift.shiftBlip).toBe(1);
    expect(noShift.shiftBlip).toBe(0);
  });

  it('electric cars get a whine layer, combustion cars do not', () => {
    const ev = planEngineSound({ throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.6, rpm01: 0.5, tone: 1.75, category: 'electric' });
    const ice = planEngineSound({ throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.6, rpm01: 0.5, tone: 1, category: 'combustion' });
    expect(ev.whine).toBeGreaterThan(0.4);
    expect(ev.whineFreq).toBeGreaterThan(1000);
    expect(ice.whine).toBe(0);
    // Electric comb is a pure octave: harmonic 2, sub 1.
    expect(ev.harmonic).toBe(2);
    expect(ev.sub).toBe(1);
    // At rest the whine is silent.
    const rest = planEngineSound({ throttle: 0, prevThrottle: 0, gearChanged: false, speedRatio: 0, rpm01: 0.12, tone: 1.75, category: 'electric' });
    expect(rest.whine).toBe(0);
  });

  it('every catalogue car has a distinguishable tuning', () => {
    const freqs = new Map<number, string>();
    for (const car of CARS) {
      const category = car.className === 'Electric' ? 'electric' : 'combustion';
      const p = planEngineSound({ throttle: 0.8, prevThrottle: 0.8, gearChanged: false, speedRatio: 0.5, rpm01: 0.5, tone: car.tone, category });
      const key = Math.round(p.freq);
      if (freqs.has(key)) throw new Error(`tuning clash: ${freqs.get(key)} and ${car.id} at ${key} Hz`);
      freqs.set(key, car.id);
      expect(p.gain).toBeGreaterThan(0);
      expect(p.gain).toBeLessThanOrEqual(0.16);
    }
    expect(freqs.size).toBe(CARS.length);
  });

  it('no volume jump at start: first frame is near idle level, gains ramp smoothly', () => {
    // First frame after init: throttle 0, rpm low. Gain must be the
    // small idle value, not the full-load value.
    const first = planEngineSound({ throttle: 0, prevThrottle: 0, gearChanged: false, speedRatio: 0, rpm01: 0.12, tone: 1 });
    const full = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: false, speedRatio: 1, rpm01: 1, tone: 1 });
    expect(first.gain).toBeLessThan(0.06);
    expect(full.gain).toBeLessThan(first.gain * 4);
    // Cutoff at start is low (no bright spike).
    expect(first.cutoff).toBeLessThan(900);
    expect(full.cutoff).toBeGreaterThan(first.cutoff);
  });

  it('clamps out-of-range telemetry', () => {
    const p = planEngineSound({ throttle: 5, prevThrottle: -2, gearChanged: false, speedRatio: 9, rpm01: 9, tone: 1 });
    expect(p.gain).toBeLessThanOrEqual(0.16);
    expect(p.idle).toBeGreaterThanOrEqual(0);
    expect(p.load).toBeLessThanOrEqual(1);
    expect(p.liftoff).toBeGreaterThanOrEqual(0);
  });
});
