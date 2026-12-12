import { describe, expect, it } from 'vitest';
import {
  damageFromImpact,
  damageState,
  formatDelta,
  formatGap,
  gapSeconds,
  lapDelta,
  sectorIndex,
  shiftLightZone,
  shiftLightsFlash,
  shiftLightsLit,
  slipDegrees,
  surfaceLabel,
  tyreState,
  updateTyreTemps,
  type TyreTemps,
} from '../src/systems/RaceTelemetry';

describe('shift lights', () => {
  it('lights zero at idle and all at redline', () => {
    expect(shiftLightsLit(0)).toBe(0);
    expect(shiftLightsLit(1)).toBe(12);
    expect(shiftLightsLit(0.5)).toBe(6);
  });
  it('zones go low, mid, high', () => {
    expect(shiftLightZone(0)).toBe('low');
    expect(shiftLightZone(5)).toBe('mid');
    expect(shiftLightZone(11)).toBe('high');
  });
  it('flashes only near redline', () => {
    expect(shiftLightsFlash(0.5)).toBe(false);
    expect(shiftLightsFlash(0.95)).toBe(true);
  });
});

describe('tyre temperatures', () => {
  const start: TyreTemps = [78, 78, 80, 80];
  it('heat up when sliding at speed', () => {
    let t = start;
    for (let i = 0; i < 120; i++) {
      t = updateTyreTemps(t, { slip: 0.8, speedMs: 40, surface: 'road', steer: 0.4, latVel: 5, accel: 2, dt: 1 / 60 });
    }
    expect(Math.max(...t)).toBeGreaterThan(90);
  });
  it('stay in a sane range when parked', () => {
    let t = start;
    for (let i = 0; i < 600; i++) {
      t = updateTyreTemps(t, { slip: 0, speedMs: 0, surface: 'road', steer: 0, latVel: 0, accel: 0, dt: 1 / 60 });
    }
    for (const v of t) {
      expect(v).toBeGreaterThanOrEqual(50);
      expect(v).toBeLessThanOrEqual(142);
    }
  });
  it('state labels follow temperature', () => {
    expect(tyreState(70)).toBe('cold');
    expect(tyreState(92)).toBe('ideal');
    expect(tyreState(110)).toBe('warm');
    expect(tyreState(125)).toBe('hot');
  });
});

describe('sectors, gaps and delta', () => {
  it('sector index splits the lap in three', () => {
    expect(sectorIndex(0)).toBe(0);
    expect(sectorIndex(0.5)).toBe(1);
    expect(sectorIndex(0.99)).toBe(2);
  });
  it('gap is distance over speed with a floor', () => {
    expect(gapSeconds(100, 25)).toBeCloseTo(4);
    expect(gapSeconds(100, 0)).toBe(10);
  });
  it('formats gaps and deltas with signs', () => {
    expect(formatGap(1.24)).toBe('+1.24');
    expect(formatGap(-0.5)).toBe('-0.50');
    expect(formatDelta(-420)).toBe('-0.42');
    expect(formatDelta(1500)).toBe('+1.50');
  });
  it('delta is null without a best lap or at the line', () => {
    expect(lapDelta(1000, 0.5, 0)).toBeNull();
    expect(lapDelta(1000, 0.999, 60000)).toBeNull();
    expect(lapDelta(30000, 0.5, 70000)).toBe(-5000);
  });
});

describe('damage and misc', () => {
  it('gentle taps add almost no damage, hard hits add a lot', () => {
    expect(damageFromImpact(0, 0.05)).toBe(0);
    expect(damageFromImpact(0, 1)).toBeGreaterThan(0.4);
    expect(damageFromImpact(0.9, 1)).toBe(1);
  });
  it('damage states', () => {
    expect(damageState(0.1)).toBe('ok');
    expect(damageState(0.5)).toBe('worn');
    expect(damageState(0.9)).toBe('bad');
  });
  it('surface labels and slip degrees', () => {
    expect(surfaceLabel('grass')).toBe('GRASS');
    expect(surfaceLabel('kerb')).toBe('KERB');
    expect(surfaceLabel('road')).toBe('ROAD');
    expect(slipDegrees(0)).toBe(0);
    expect(slipDegrees(1)).toBe(45);
  });
});
