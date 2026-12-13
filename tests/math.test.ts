import { describe, expect, it } from 'vitest';
import {
  clamp,
  damp,
  formatDelta,
  formatShortTime,
  formatTime,
  lerp,
  ordinal,
  Rng,
  sign,
  smoothstep,
  wrapAngle,
} from '../src/utils/math';

describe('clamp / lerp / damp', () => {
  it('clamps below and above', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(5, 0, 10)).toBe(5);
  });
  it('lerps endpoints', () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 1)).toBe(10);
    expect(lerp(0, 10, 0.5)).toBe(5);
  });
  it('damp stays between and does not overshoot', () => {
    const v = damp(0, 10, 5, 0.016);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(10);
    expect(damp(10, 0, 5, 0.016)).toBeGreaterThan(0);
  });
  it('smoothstep is 0 / 1 at edges', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
  });
  it('sign', () => {
    expect(sign(-2)).toBe(-1);
    expect(sign(0)).toBe(0);
    expect(sign(3)).toBe(1);
  });
});

describe('wrapAngle', () => {
  it('wraps to [-PI, PI]', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI * 3)).toBeCloseTo(-Math.PI);
    expect(Math.abs(wrapAngle(100))).toBeLessThanOrEqual(Math.PI);
  });
});

describe('Rng', () => {
  it('is deterministic for same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 10; i++) expect(a.next()).toBe(b.next());
  });
  it('range and int stay in bounds', () => {
    const r = new Rng(7);
    for (let i = 0; i < 200; i++) {
      const v = r.range(2, 5);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(5);
      const n = r.int(1, 6);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(6);
    }
  });
});

describe('format helpers', () => {
  it('formatTime', () => {
    expect(formatTime(0)).toBe('--:--.---');
    expect(formatTime(61234)).toBe('1:01.234');
    expect(formatTime(59999)).toBe('0:59.999');
  });
  it('formatShortTime', () => {
    expect(formatShortTime(0)).toBe('-');
    expect(formatShortTime(61234)).toBe('1:01.23');
  });
  it('formatDelta', () => {
    expect(formatDelta(1500)).toBe('+1.50');
    expect(formatDelta(-250)).toBe('-0.25');
  });
  it('ordinal', () => {
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(2)).toBe('2nd');
    expect(ordinal(3)).toBe('3rd');
    expect(ordinal(4)).toBe('4th');
    expect(ordinal(11)).toBe('11th');
    expect(ordinal(21)).toBe('21st');
    expect(ordinal(23)).toBe('23rd');
  });
});
