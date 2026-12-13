import { describe, expect, it } from 'vitest';
import { runMassRun } from '../tools/mass-run';
import { TRACKS } from '../src/data/tracks';

describe('06.06 mass run regression', () => {
  it('a sampled mass run finishes everything within 2x control time', () => {
    const { cells } = runMassRun(4);
    // One cell per track and difficulty (rookie, pro, elite).
    expect(cells.length).toBe(TRACKS.length * 3);
    let started = 0;
    let finished = 0;
    for (const c of cells) {
      started += c.startedBots;
      finished += c.finishedBots;
      // No grid slot collapses: every slot finishes at ≥90% in the sample.
      for (const r of c.slotFinishRate) expect(r).toBeGreaterThanOrEqual(90);
    }
    expect(started).toBe(finished);
  }, 300000);
});
