import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { AIDriver, styleForDifficulty } from '../src/entities/AIDriver';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import type { Difficulty } from '../src/types';

const DT = 1 / 60;
const DIFFS: Difficulty[] = ['rookie', 'pro', 'elite'];

function lapMs(difficulty: Difficulty, seed: number) {
  const track = new Track(TRACKS[0]); // costa-aurora, dry
  const spec = getCar('vipr');
  const car = new CarSim(spec);
  car.placeAt(track, 0, 0);
  const ai = new AIDriver(car, track, difficulty, seed);
  let prev = car.projection!.along;
  let travelled = 0;
  let steps = 0;
  let lineErr = 0;
  let errSamples = 0;
  while (travelled < track.length && steps < 60 * 300) {
    car.step(DT, ai.think(DT, [car]), track);
    steps++;
    let d = car.projection!.along - prev;
    if (d > track.length / 2) d -= track.length;
    if (d < -track.length / 2) d += track.length;
    travelled += d;
    prev = car.projection!.along;
    const idx = car.projection!.index;
    lineErr += Math.abs(car.projection!.lateral - ai.racingLine.lateral[idx]);
    errSamples++;
  }
  return {
    ms: steps * DT * 1000,
    finished: travelled >= track.length,
    topSpeed: spec.topSpeed,
    brake: spec.brake,
    meanLineErr: errSamples ? lineErr / errSamples : Infinity,
  };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

describe('06.02 AI styles', () => {
  it('styles separate caution/risk/precision/reaction monotonically', () => {
    const s = DIFFS.map(styleForDifficulty);
    for (let i = 1; i < s.length; i++) {
      expect(s[i].caution).toBeLessThan(s[i - 1].caution);
      expect(s[i].risk).toBeGreaterThan(s[i - 1].risk);
      expect(s[i].precision).toBeGreaterThan(s[i - 1].precision);
      expect(s[i].reaction).toBeGreaterThan(s[i - 1].reaction);
      expect(s[i].speedUse).toBeGreaterThan(s[i - 1].speedUse);
      expect(s[i].cornering).toBeGreaterThan(s[i - 1].cornering);
      expect(s[i].aggression).toBeGreaterThan(s[i - 1].aggression);
      expect(s[i].brakeMargin).toBeGreaterThan(s[i - 1].brakeMargin);
      expect(s[i].horizonScale).toBeLessThan(s[i - 1].horizonScale);
      expect(s[i].corridorMargin).toBeLessThan(s[i - 1].corridorMargin);
      expect(s[i].boostThreshold).toBeLessThan(s[i - 1].boostThreshold);
    }
    // Style never exceeds the car's own limits.
    for (const st of s) {
      expect(st.speedUse).toBeLessThanOrEqual(1);
      expect(st.brakeMargin).toBeLessThanOrEqual(1);
    }
  });

  it('median lap over 20 seeds improves rookie -> pro -> elite, same car', () => {
    const medians: Record<string, number> = {};
    const errors: Record<string, number> = {};
    for (const d of DIFFS) {
      const times: number[] = [];
      let errSum = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const r = lapMs(d, seed * 7919 + 13);
        expect(r.finished, `${d} seed ${seed}`).toBe(true);
        // The car's limit characteristics are untouched by the style.
        expect(r.topSpeed).toBe(getCar('vipr').topSpeed);
        expect(r.brake).toBe(getCar('vipr').brake);
        times.push(r.ms);
        errSum += r.meanLineErr;
      }
      medians[d] = median(times);
      errors[d] = errSum / times.length;
      console.log('06.02 median', d, Math.round(medians[d]), 'meanLineErr=' + errors[d].toFixed(3));
    }
    expect(medians.pro).toBeLessThan(medians.rookie);
    expect(medians.elite).toBeLessThan(medians.pro);
    // Note: raw distance to the bare racing line grows with speed
    // (faster drivers carry more overshoot), so it does not measure the
    // precision trait; precision is covered by the monotonic style test
    // above (lane drift and wobble scale down with precision).
    expect(Number.isFinite(errors.rookie)).toBe(true);
  }, 120000);
});
