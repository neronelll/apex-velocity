import { describe, expect, it } from 'vitest';
import type { TrialDef } from '../src/data/trials';
import {
  TrialRunner,
  formatTrialMetric,
  groupDigits,
  medalText,
  trialMeter,
  trialNextInfo,
  trialObjective,
  voidReasonText,
  type TrialFrameFacts,
} from '../src/systems/TrialEngine';

function def(overrides: Partial<TrialDef> = {}): TrialDef {
  return {
    id: 'test-trial',
    name: 'TEST TRIAL',
    category: 'drift',
    trackId: 'costa-aurora',
    carId: 'vipr',
    laps: 2,
    metric: 'drift',
    medals: { bronze: 1000, silver: 2000, gold: 3000 },
    reward: { bronze: 100, silver: 250, gold: 500 },
    brief: 'Brief',
    tip: 'Tip',
    ...overrides,
  };
}

const facts = (overrides: Partial<TrialFrameFacts> = {}): TrialFrameFacts => ({
  elapsedMs: 0,
  topSpeedKmh: 0,
  driftPoints: 0,
  warnings: 0,
  ...overrides,
});

function timeDef(overrides: Partial<TrialDef> = {}): TrialDef {
  return def({
    id: 'time-trial',
    category: 'time',
    metric: 'time',
    medals: { bronze: 60000, silver: 55000, gold: 50000 },
    ...overrides,
  });
}

function cleanDef(overrides: Partial<TrialDef> = {}): TrialDef {
  return timeDef({ id: 'clean-trial', category: 'clean', requireClean: true, ...overrides });
}

describe('TrialRunner', () => {
  it('tracks the peak drift score and reports the next medal', () => {
    const runner = new TrialRunner(def());
    let live = runner.update(facts({ elapsedMs: 5000, driftPoints: 500 }));
    expect(live.metricValue).toBe(500);
    expect(live.metricText).toBe('500 PTS');
    expect(live.medal).toBe('none');
    expect(live.nextTier).toBe('bronze');
    expect(live.nextTarget).toBe(1000);
    expect(live.gapText).toBe('+500');
    expect(live.targetText).toContain('BRONZE');
    expect(live.meter).toBeCloseTo(500 / 3000, 4);

    live = runner.update(facts({ elapsedMs: 9000, driftPoints: 1200 }));
    expect(live.metricValue).toBe(1200);
    expect(live.medal).toBe('bronze');
    expect(live.nextTier).toBe('silver');
    expect(live.nextTarget).toBe(2000);

    live = runner.update(facts({ elapsedMs: 12000, driftPoints: 2400 }));
    expect(live.medal).toBe('silver');
    expect(live.nextTier).toBe('gold');

    live = runner.update(facts({ elapsedMs: 15000, driftPoints: 3200 }));
    expect(live.medal).toBe('gold');
    expect(live.nextTier).toBeNull();
    expect(live.targetText).toBe('GOLD SECURED');
    // A lower later value never lowers the recorded peak.
    live = runner.update(facts({ elapsedMs: 16000, driftPoints: 100 }));
    expect(live.metricValue).toBe(3200);
    expect(live.medal).toBe('gold');
  });

  it('does not award a medal until every lap is completed', () => {
    const runner = new TrialRunner(def());
    runner.update(facts({ elapsedMs: 10000, driftPoints: 3500 }));
    const partial = runner.outcome();
    expect(partial.valid).toBe(false);
    expect(partial.medal).toBe('none');
    expect(partial.reason).toBe('incomplete');
    expect(partial.reward).toBe(0);

    runner.update(facts({ elapsedMs: 20000, driftPoints: 3500, lapJustCompleted: true }));
    expect(runner.completedLaps).toBe(1);
    expect(runner.cleanLaps).toBe(1);
    runner.update(facts({ elapsedMs: 30000, driftPoints: 3500, lapJustCompleted: true }));
    const done = runner.outcome();
    expect(done.valid).toBe(true);
    expect(done.medal).toBe('gold');
    expect(done.reward).toBe(500);
    expect(done.metricValue).toBe(3500);
    expect(done.cleanLaps).toBe(2);
    expect(done.totalLaps).toBe(2);
    expect(done.reason).toBeUndefined();
  });

  it('counts laps and clean laps from lap results', () => {
    const runner = new TrialRunner(def({ laps: 3 }));
    runner.update(facts({ lapJustCompleted: true }));
    expect(runner.cleanLaps).toBe(1);
    runner.update(facts({ lapJustCompleted: false }));
    expect(runner.completedLaps).toBe(2);
    expect(runner.dirtyLaps).toBe(1);
    expect(runner.cleanLaps).toBe(1);
    runner.update(facts({ lapJustCompleted: true }));
    expect(runner.completedLaps).toBe(3);
    expect(runner.cleanLaps).toBe(2);
    expect(runner.dirtyLaps).toBe(1);
    expect(runner.lapTimesMs).toHaveLength(3);
  });

  it('records lap times from the race clock', () => {
    const runner = new TrialRunner(def({ laps: 2 }));
    runner.update(facts({ elapsedMs: 10000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 21500, lapJustCompleted: true }));
    expect(runner.lapTimesMs).toEqual([10000, 11500]);
  });

  it('marks a current lap dirty on grass or contact', () => {
    const runner = new TrialRunner(cleanDef());
    let live = runner.update(facts({ elapsedMs: 1000, onGrass: true }));
    expect(runner.currentLapDirty).toBe(true);
    expect(live.valid).toBe(false);
    expect(live.reason).toBe('dirty-laps');
    expect(live.targetText).toBe('DIRTY LAP — RUN VOID');
    // Even if the caller sends a completed lap, the dirty flag voids it.
    live = runner.update(facts({ elapsedMs: 20000, lapJustCompleted: true }));
    expect(runner.cleanLaps).toBe(0);
    expect(runner.dirtyLaps).toBe(1);
    expect(live.valid).toBe(false);
    // A later clean lap does not repair the dirty one.
    live = runner.update(facts({ elapsedMs: 40000, lapJustCompleted: true }));
    expect(runner.cleanLaps).toBe(1);
    expect(runner.dirtyLaps).toBe(1);
    expect(live.valid).toBe(false);
    const outcome = runner.outcome();
    expect(outcome.valid).toBe(false);
    expect(outcome.reason).toBe('dirty-laps');
    expect(outcome.medal).toBe('none');
  });

  it('voids a clean run on hard impact before the lap ends', () => {
    const runner = new TrialRunner(cleanDef());
    runner.update(facts({ hardImpact: true }));
    runner.update(facts({ elapsedMs: 25000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 48000, lapJustCompleted: true }));
    expect(runner.outcome().reason).toBe('dirty-laps');
  });

  it('awards medals to clean runs inside the time targets', () => {
    const runner = new TrialRunner(cleanDef());
    runner.update(facts({ elapsedMs: 24000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 49000, lapJustCompleted: true }));
    const outcome = runner.outcome();
    expect(outcome.valid).toBe(true);
    expect(outcome.medal).toBe('gold');
    expect(outcome.metricText).toBe('0:49.00');
    expect(outcome.reward).toBe(500);
  });

  it('rejects a clean run that misses the bronze time', () => {
    const runner = new TrialRunner(cleanDef());
    runner.update(facts({ elapsedMs: 31000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 61000, lapJustCompleted: true }));
    const outcome = runner.outcome();
    expect(outcome.valid).toBe(true);
    expect(outcome.medal).toBe('none');
    expect(outcome.reward).toBe(0);
  });

  it('tracks peak speed and medals speed runs', () => {
    const speed = def({
      id: 'speed-trial', category: 'speed', metric: 'speed',
      medals: { bronze: 200, silver: 240, gold: 280 },
    });
    const runner = new TrialRunner(speed);
    let live = runner.update(facts({ topSpeedKmh: 190, elapsedMs: 4000 }));
    expect(live.metricText).toBe('190 KM/H');
    expect(live.medal).toBe('none');
    expect(live.nextTier).toBe('bronze');
    expect(live.gapText).toBe('+10');
    live = runner.update(facts({ topSpeedKmh: 255, elapsedMs: 8000 }));
    expect(live.metricValue).toBe(255);
    expect(live.medal).toBe('silver');
    expect(live.nextTarget).toBe(280);
    expect(live.targetText).toContain('280 KM/H');
    live = runner.update(facts({ topSpeedKmh: 200, elapsedMs: 9000 }));
    expect(live.metricValue).toBe(255);
    runner.update(facts({ topSpeedKmh: 285, elapsedMs: 12000, lapJustCompleted: true }));
    runner.update(facts({ topSpeedKmh: 150, elapsedMs: 20000, lapJustCompleted: true }));
    const outcome = runner.outcome();
    expect(outcome.medal).toBe('gold');
    expect(outcome.reward).toBe(500);
    expect(outcome.metricText).toBe('285 KM/H');
  });

  it('shows the gold target and drained budget for time events while driving', () => {
    const runner = new TrialRunner(timeDef());
    let live = runner.update(facts({ elapsedMs: 1000 }));
    expect(live.medal).toBe('none');
    expect(live.targetText).toBe('GOLD · 0:50.00');
    expect(live.nextTier).toBe('gold');
    expect(live.nextTarget).toBe(50000);
    expect(live.gapText).toBe('');
    expect(live.meter).toBeCloseTo(1 - 1000 / 60000, 4);
    live = runner.update(facts({ elapsedMs: 30000 }));
    expect(live.meter).toBeCloseTo(0.5, 4);
    live = runner.update(facts({ elapsedMs: 90000 }));
    expect(live.meter).toBe(0);
    expect(live.valid).toBe(true);
  });

  it('evaluates time medals at the finish', () => {
    const runner = new TrialRunner(timeDef());
    runner.update(facts({ elapsedMs: 24000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 49999, lapJustCompleted: true }));
    const gold = runner.outcome();
    expect(gold.medal).toBe('gold');
    expect(gold.metricValue).toBe(49999);

    const silverRunner = new TrialRunner(timeDef());
    silverRunner.update(facts({ elapsedMs: 26000, lapJustCompleted: true }));
    silverRunner.update(facts({ elapsedMs: 54500, lapJustCompleted: true }));
    expect(silverRunner.outcome().medal).toBe('silver');

    const bronzeRunner = new TrialRunner(timeDef());
    bronzeRunner.update(facts({ elapsedMs: 30000, lapJustCompleted: true }));
    bronzeRunner.update(facts({ elapsedMs: 59000, lapJustCompleted: true }));
    expect(bronzeRunner.outcome().medal).toBe('bronze');

    const slowRunner = new TrialRunner(timeDef());
    slowRunner.update(facts({ elapsedMs: 31000, lapJustCompleted: true }));
    slowRunner.update(facts({ elapsedMs: 61000, lapJustCompleted: true }));
    expect(slowRunner.outcome().medal).toBe('none');
    expect(slowRunner.outcome().valid).toBe(true);
  });

  it('voids runs on track-limit warnings when required', () => {
    const strict = timeDef({ id: 'strict', requireNoPenalty: true });
    const runner = new TrialRunner(strict);
    let live = runner.update(facts({ elapsedMs: 5000, warnings: 1 }));
    expect(live.valid).toBe(false);
    expect(live.reason).toBe('track-limits');
    expect(live.targetText).toBe('TRACK LIMIT — MEDAL VOID');
    live = runner.update(facts({ elapsedMs: 6000, warnings: 0 }));
    // Warnings are sticky for the run.
    expect(runner.warnings).toBe(1);
    expect(live.valid).toBe(false);
    runner.update(facts({ elapsedMs: 51000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 52000, lapJustCompleted: true }));
    const outcome = runner.outcome();
    expect(outcome.valid).toBe(false);
    expect(outcome.reason).toBe('track-limits');
    expect(outcome.medal).toBe('none');
    expect(outcome.reward).toBe(0);
  });

  it('keeps warnings even on non-strict events without voiding them', () => {
    const runner = new TrialRunner(timeDef());
    runner.update(facts({ warnings: 2 }));
    expect(runner.warnings).toBe(2);
    expect(runner.validNow).toBe(true);
    expect(runner.voidReason()).toBeNull();
  });

  it('voids a clean run whose last lap is still dirty at the finish', () => {
    const runner = new TrialRunner(cleanDef());
    runner.update(facts({ elapsedMs: 24000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 47000, onGrass: true }));
    // Finish is called without a clean final lap completion.
    runner.update(facts({ elapsedMs: 48000 }));
    const outcome = runner.outcome();
    expect(outcome.reason).not.toBeNull();
    expect(outcome.medal).toBe('none');
  });

  it('ignores non-finite or negative numbers in facts', () => {
    const runner = new TrialRunner(timeDef());
    const live = runner.update(facts({
      elapsedMs: Number.NaN, topSpeedKmh: Number.POSITIVE_INFINITY,
      driftPoints: -100, warnings: Number.NaN,
    }));
    expect(live.metricValue).toBe(0);
    expect(runner.warnings).toBe(0);
    expect(live.valid).toBe(true);
  });

  it('compares outcomes for improvement checks', () => {
    const runner = new TrialRunner(timeDef());
    runner.update(facts({ elapsedMs: 25000, lapJustCompleted: true }));
    runner.update(facts({ elapsedMs: 51000, lapJustCompleted: true }));
    const gold = runner.outcome();
    expect(TrialRunner.improves('none', gold)).toBe(true);
    expect(TrialRunner.improves('bronze', gold)).toBe(true);
    expect(TrialRunner.improves('gold', gold)).toBe(false);
  });
});

describe('trial formatting and progress helpers', () => {
  it('groups digits with spaces', () => {
    expect(groupDigits(0)).toBe('0');
    expect(groupDigits(999)).toBe('999');
    expect(groupDigits(1000)).toBe('1 000');
    expect(groupDigits(12345)).toBe('12 345');
    expect(groupDigits(1234567)).toBe('1 234 567');
    expect(groupDigits(-4200)).toBe('-4 200');
  });

  it('formats metrics in their units', () => {
    expect(formatTrialMetric('time', 61234)).toBe('1:01.23');
    expect(formatTrialMetric('time', 0)).toBe('0:00.00');
    expect(formatTrialMetric('speed', 271.6)).toBe('272 KM/H');
    expect(formatTrialMetric('speed', 0)).toBe('0 KM/H');
    expect(formatTrialMetric('drift', 12345)).toBe('12 345 PTS');
    expect(formatTrialMetric('drift', 0)).toBe('0 PTS');
  });

  it('translates medal labels', () => {
    expect(medalText('gold', 'en')).toBe('GOLD');
    expect(medalText('gold', 'ru')).toBe('ЗОЛОТО');
    expect(medalText('none', 'ru')).toBe('БЕЗ МЕДАЛИ');
  });

  it('describes the objective per category', () => {
    expect(trialObjective(def())).toContain('1 000 PTS');
    expect(trialObjective(def({ category: 'speed', metric: 'speed', medals: { bronze: 200, silver: 240, gold: 280 } }))).toContain('200 KM/H');
    expect(trialObjective(timeDef())).toContain('2 laps');
    expect(trialObjective(cleanDef({ laps: 1 }))).toContain('1 clean lap');
    expect(trialObjective(cleanDef({ laps: 1 }))).not.toContain('laps');
  });

  it('computes the live meter per metric type', () => {
    expect(trialMeter(def(), 1500)).toBeCloseTo(0.5, 4);
    expect(trialMeter(def(), 0)).toBe(0);
    expect(trialMeter(def(), 9000)).toBe(1);
    expect(trialMeter(def({ category: 'speed', metric: 'speed' }), 1500)).toBeCloseTo(0.5, 4);
    expect(trialMeter(timeDef(), 0)).toBe(1);
    expect(trialMeter(timeDef(), 30000)).toBeCloseTo(0.5, 4);
    expect(trialMeter(timeDef(), 70000)).toBe(0);
  });

  it('reports the next medal and gap for both directions', () => {
    const driftInfo = trialNextInfo(def(), 600);
    expect(driftInfo.tier).toBe('bronze');
    expect(driftInfo.target).toBe(1000);
    expect(driftInfo.gap).toBe(400);
    expect(driftInfo.text).toContain('BRONZE');
    expect(driftInfo.text).toContain('+400 PTS');

    const silverInfo = trialNextInfo(def(), 1500);
    expect(silverInfo.tier).toBe('silver');
    expect(silverInfo.gap).toBe(500);

    const goldInfo = trialNextInfo(def(), 3500);
    expect(goldInfo.tier).toBeNull();
    expect(goldInfo.text).toBe('GOLD SECURED');
    expect(goldInfo.gap).toBe(0);

    const timeInfo = trialNextInfo(timeDef(), 62000);
    expect(timeInfo.tier).toBe('bronze');
    expect(timeInfo.target).toBe(60000);
    expect(timeInfo.gap).toBe(2000);
    expect(timeInfo.text).toContain('+2.00s');

    // Already at bronze pace: the next target is silver.
    const bronzePace = trialNextInfo(timeDef(), 57000);
    expect(bronzePace.tier).toBe('silver');
    expect(bronzePace.target).toBe(55000);
    expect(bronzePace.gap).toBe(2000);
    expect(bronzePace.text).toContain('+2.00s');

    const onTarget = trialNextInfo(timeDef(), 55500);
    expect(onTarget.tier).toBe('silver');
    expect(onTarget.gap).toBe(500);

    const zeroInfo = trialNextInfo(timeDef(), 0);
    expect(zeroInfo.tier).toBe('bronze');
    expect(zeroInfo.gap).toBe(60000);

    const speedInfo = trialNextInfo(def({ metric: 'speed', medals: { bronze: 200, silver: 240, gold: 280 } }), 210);
    expect(speedInfo.tier).toBe('silver');
    expect(speedInfo.gap).toBe(30);
    expect(speedInfo.text).toContain('+30 KM/H');
  });

  it('explains void reasons', () => {
    expect(voidReasonText('dirty-laps')).toContain('not clean');
    expect(voidReasonText('track-limits')).toContain('track-limit');
    expect(voidReasonText('incomplete')).toContain('not completed');
    expect(voidReasonText(undefined)).toBe('');
  });
});
