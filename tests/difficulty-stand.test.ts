import { describe, expect, it } from 'vitest';
import { runDifficultyStand } from '../tools/difficulty-stand';

describe('32.03 difficulty stand', () => {
  const report = runDifficultyStand(2, 20261213, ['costa-aurora', 'alpine-pass']);

  it('every car of every level finishes two laps', () => {
    for (const c of report.cells) {
      expect(c.finished, `${c.trackId} ${c.difficulty}`).toBe(c.started);
      expect(c.stuck).toBe(0);
    }
    expect(report.checks.allFinished).toBe(true);
  });

  it('pace separates rookie, pro and elite on both tracks', () => {
    expect(report.checks.paceOrder).toBe(true);
    for (const c of report.cells) {
      expect(c.medianFinishMs).not.toBeNull();
    }
    // Rookie is at least 5% slower than elite on the same track.
    for (const track of ['costa-aurora', 'alpine-pass']) {
      const r = report.cells.find((c) => c.trackId === track && c.difficulty === 'rookie')!;
      const e = report.cells.find((c) => c.trackId === track && c.difficulty === 'elite')!;
      expect(r.medianFinishMs! / e.medianFinishMs!).toBeGreaterThan(1.05);
    }
  });

  it('level behaviour differs: the rookie brakes more of the time', () => {
    expect(report.checks.rookieBrakesMore).toBe(true);
  });

  it('the same seed gives identical finish times and grid slots', () => {
    expect(report.checks.repeatable).toBe(true);
    expect(report.repeat.length).toBe(report.cells.length);
    for (const r of report.repeat) expect(r.identical, `${r.cell}#${r.seed}`).toBe(true);
  });

  it('records mistakes and overtakes as measured facts', () => {
    // The stand must report these numbers, even when they are zero.
    for (const c of report.cells) {
      expect(c.mistakesPerCarLap).toBeGreaterThanOrEqual(0);
      expect(c.overtakesPerRace).toBeGreaterThanOrEqual(0);
      expect(c.contactTotal).toBeGreaterThanOrEqual(0);
    }
  }, 240000);
});
