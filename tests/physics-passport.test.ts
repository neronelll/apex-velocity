import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { measurePassport, PHYSICS_PASSPORT_VERSION, type CarPassport } from '../tools/physics-passport';
import { PHYSICS_VERSION } from '../src/sim/Tyres';
import passportJson from './fixtures/physics-passport-v2.json';

interface PassportFile {
  version: string;
  physicsVersion: string;
  entries: CarPassport[];
}

const baseline = passportJson as unknown as PassportFile;

const key = (e: CarPassport) => `${e.carId}|${e.variant}|${e.trackId}`;

/** Metrics guarded by the 5% rule; small integer scores are excluded. */
const GUARDED: (keyof CarPassport)[] = [
  'accel0to100Ms',
  'accel0to100M',
  'brake100to0M',
  'brake100to0Ms',
  'cornerSpeedKmh',
  'lapMs',
  'driftPeakSlip',
  'driftRecoveredSlip',
];

function pctDrift(a: number, b: number): number {
  if (a === 0) return b === 0 ? 0 : 100;
  return Math.abs((b - a) / a) * 100;
}

describe('04.06 physics passport', () => {
  it('covers every base car, stock and tuned, on dry and wet tracks', () => {
    expect(baseline.version).toBe(PHYSICS_PASSPORT_VERSION);
    expect(baseline.physicsVersion).toBe(PHYSICS_VERSION);
    expect(baseline.entries).toHaveLength(CARS.length * 2 * 2);
    const seen = new Set(baseline.entries.map(key));
    for (const car of CARS) {
      for (const variant of ['stock', 'tuned']) {
        for (const trackId of ['costa-aurora', 'tokyo-spiral']) {
          expect(seen.has(`${car.id}|${variant}|${trackId}`), `${car.id} ${variant} ${trackId}`).toBe(true);
        }
      }
    }
    for (const e of baseline.entries) {
      expect(e.finished).toBe(true);
    }
    const wet = (carId: string, variant: string) =>
      baseline.entries.find((e) => e.carId === carId && e.variant === variant && e.trackId === 'tokyo-spiral')!;
    const dry = (carId: string, variant: string) =>
      baseline.entries.find((e) => e.carId === carId && e.variant === variant && e.trackId === 'costa-aurora')!;
    for (const car of CARS) {
      // Wet grip is lower: corner speed and lap must suffer vs the dry run,
      // while the straight-line numbers stay the same.
      expect(wet(car.id, 'stock').cornerSpeedKmh).toBeLessThan(dry(car.id, 'stock').cornerSpeedKmh);
      expect(wet(car.id, 'stock').lapMs).toBeLessThan(dry(car.id, 'stock').lapMs);
    }
  });

  it('tuned is faster than stock on lap time for every car and track', () => {
    const byKey = new Map(baseline.entries.map((e) => [key(e), e]));
    for (const car of CARS) {
      for (const trackId of ['costa-aurora', 'tokyo-spiral']) {
        const stock = byKey.get(`${car.id}|stock|${trackId}`)!;
        const tuned = byKey.get(`${car.id}|tuned|${trackId}`)!;
        expect(tuned.lapMs, `${car.id} ${trackId} lap`).toBeLessThan(stock.lapMs);
        expect(tuned.cornerSpeedKmh, `${car.id} ${trackId} corner`).toBeGreaterThanOrEqual(stock.cornerSpeedKmh);
        expect(tuned.brake100to0M, `${car.id} ${trackId} brake`).toBeLessThan(stock.brake100to0M);
      }
    }
  });

  it('current physics stays within 5% of the passport baseline', () => {
    // A breach here must be explained in the change report and the
    // fixture regenerated at a new passport version (tools/physics-passport.ts).
    const current = measurePassport();
    const byKey = new Map(baseline.entries.map((e) => [key(e), e]));
    const breaches: string[] = [];
    for (const e of current) {
      const ref = byKey.get(key(e));
      if (!ref) {
        breaches.push(`${key(e)}: missing from baseline`);
        continue;
      }
      for (const metric of GUARDED) {
        const drift = pctDrift(Number(ref[metric]), Number(e[metric]));
        if (drift > 5) breaches.push(`${key(e)} ${metric}: ${ref[metric]} -> ${e[metric]} (+${drift.toFixed(1)}%)`);
      }
    }
    expect(breaches).toEqual([]);
  });
});
