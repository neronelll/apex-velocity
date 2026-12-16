import { describe, expect, it } from 'vitest';
import { runLapAcceptance } from '../tools/lap-acceptance';
import { CARS } from '../src/data/cars';

/**
 * 09.06 lap acceptance: the control pilot finishes a dry lap on every
 * car class, starts 8 cars, drives off the edge and rejoins, and the
 * whole script replays bit-identically (finish times).
 */
describe('09.06 lap acceptance (control pilot, Costa Aurora)', () => {
  it('finishes every class, the 8-car start, the excursion and the replay', () => {
    const r = runLapAcceptance();
    expect(r.version).toBe('apex-lap-acceptance@1');
    expect(r.trackId).toBe('costa-aurora');

    // One finished dry lap per physical category (every car has its own class).
    expect(r.dryLap).toHaveLength(CARS.length);
    expect(new Set(r.dryLap.map((d) => d.className)).size).toBe(CARS.length);
    for (const d of r.dryLap) {
      expect(d.finished, `${d.carId} (${d.className})`).toBe(true);
      expect(d.finishMs).toBeGreaterThan(60000);
      expect(d.finishMs).toBeLessThan(300000);
      expect(d.topSpeedKmh).toBeGreaterThan(120);
    }

    // 8-car grid start: everyone finishes, nobody gets stuck.
    expect(r.gridStart.finished).toBe(8);
    expect(r.gridStart.of).toBe(8);
    expect(r.gridStart.stuck).toBe(0);
    for (const f of r.gridStart.finishMs) expect(f).not.toBeNull();

    // Off-edge excursion: past the half-width, then rejoined and drove on.
    expect(r.excursion.maxLateralM).toBeGreaterThan(6); // pushed well toward/past the edge (half width 8 m)
    expect(r.excursion.recovered).toBe(true);
    expect(r.excursion.continued).toBe(true);

    // Replay: same seed, same finish times (deterministic sim).
    expect(r.replay.deterministic).toBe(true);

    // Geometry errors carried from the 09.01/09.02 audits.
    expect(r.geometry.corners).toBe(10);
    expect(r.geometry.surfaceDefects).toBe(0);
    expect(r.geometry.surfaceMaxErrorM).toBeLessThanOrEqual(0.05);
    expect(r.geometry.hazards.length).toBeGreaterThanOrEqual(2);

    expect(r.allPassed).toBe(true);
  }, 900000);
});
