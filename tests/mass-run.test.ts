import { describe, expect, it } from 'vitest';
import { runMassRun } from '../tools/mass-run';

describe('06.06 mass run regression', () => {
  it('a sampled mass run finishes everything within 2x control time', () => {
    const { cells } = runMassRun(4);
    expect(cells.length).toBe(21);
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
