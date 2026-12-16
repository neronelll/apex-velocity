import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore } from '../src/utils/storage';
import { TrialProgress } from '../src/systems/TrialProgress';
import { TrialRunner, type TrialOutcome } from '../src/systems/TrialEngine';
import { createTrial, TRIALS, type TrialDef } from '../src/data/trials';
import { buildDailyTrial } from '../src/systems/DailyTrials';
import { TRIAL_HISTORY_LIMIT } from '../src/systems/TrialSave';

const KEY = 'apex-velocity:v1';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

/** Build a real outcome through the runner with a controlled metric value. */
function finish(
  def: TrialDef,
  value: number,
  opts: { clean?: boolean; warnings?: number } = {},
): TrialOutcome {
  const runner = new TrialRunner(def);
  const frames = (cleanLap: boolean) => {
    for (let lap = 0; lap < def.laps; lap++) {
      runner.update({
        elapsedMs: def.metric === 'time' ? value : 1000 * (lap + 1),
        topSpeedKmh: def.metric === 'speed' ? value : 0,
        driftPoints: def.metric === 'drift' ? value : 0,
        warnings: opts.warnings ?? 0,
        lapJustCompleted: cleanLap,
      });
    }
  };
  frames(opts.clean ?? true);
  return runner.outcome();
}

const driftTrial = TRIALS.find((t) => t.category === 'drift')!;
const timeTrial = TRIALS.find((t) => t.category === 'time')!;
const cleanTrial = TRIALS.find((t) => t.category === 'clean')!;
const speedTrial = TRIALS.find((t) => t.category === 'speed')!;

const bronzeScore = (def: TrialDef): number => def.medals.bronze;
const silverScore = (def: TrialDef): number => def.medals.silver;
const goldScore = (def: TrialDef): number => def.medals.gold;

function dailyDef(dateKey: string): TrialDef {
  const def = createTrial({
    id: `daily-${dateKey}`, name: 'DAILY TEST', category: 'time',
    trackId: 'costa-aurora', carId: 'vipr', laps: 2,
    brief: 'Daily brief', tip: 'Daily tip',
  });
  def.daily = true;
  return def;
}

const at = (dateKey: string, hour = 12): Date => {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, hour, 0, 0);
};

describe('TrialProgress regular events', () => {
  it('pays the bronze reward once and records the run', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const outcome = finish(driftTrial, bronzeScore(driftTrial));
    expect(outcome.medal).toBe('bronze');
    const res = progress.applyOutcome(driftTrial, outcome, { now: at('2026-12-15') });
    expect(res.paid).toBe(driftTrial.reward.bronze);
    expect(res.newlyCompleted).toBe(true);
    expect(res.improvedMedal).toBe(true);
    expect(res.improvedMetric).toBe(true);
    expect(res.daily).toBe(false);
    expect(res.record.medal).toBe('bronze');
    expect(res.record.metric).toBe(bronzeScore(driftTrial));
    expect(res.record.attempts).toBe(1);
    expect(res.record.paid).toBe(driftTrial.reward.bronze);
    expect(res.record.firstCompletedAt).toBe(at('2026-12-15').getTime());
    expect(save.data.money).toBe(500 + driftTrial.reward.bronze);
    expect(progress.medalFor(driftTrial.id)).toBe('bronze');
    expect(progress.hasMedal(driftTrial.id, 'bronze')).toBe(true);
    expect(progress.hasMedal(driftTrial.id, 'silver')).toBe(false);
    expect(progress.history()).toHaveLength(1);
    expect(progress.history()[0]).toMatchObject({
      trialId: driftTrial.id, medal: 'bronze', metric: bronzeScore(driftTrial), daily: false,
    });
  });

  it('does not pay twice for the same run', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const outcome = finish(driftTrial, bronzeScore(driftTrial));
    progress.applyOutcome(driftTrial, outcome, { now: at('2026-12-15') });
    const money = save.data.money;
    const second = progress.applyOutcome(driftTrial, outcome, { now: at('2026-12-15') });
    expect(second.paid).toBe(0);
    expect(second.newlyCompleted).toBe(false);
    expect(second.improvedMedal).toBe(false);
    expect(second.improvedMetric).toBe(false);
    expect(second.record.attempts).toBe(2);
    expect(save.data.money).toBe(money);
    expect(second.record.firstCompletedAt).toBe(at('2026-12-15').getTime());
  });

  it('pays only the difference when a better medal is earned', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const start = save.data.money;
    progress.applyOutcome(driftTrial, finish(driftTrial, bronzeScore(driftTrial)), { now: at('2026-12-15') });
    const silver = progress.applyOutcome(driftTrial, finish(driftTrial, silverScore(driftTrial)), { now: at('2026-12-16') });
    expect(silver.paid).toBe(driftTrial.reward.silver - driftTrial.reward.bronze);
    expect(silver.improvedMedal).toBe(true);
    expect(silver.newlyCompleted).toBe(false);
    expect(silver.record.paid).toBe(driftTrial.reward.silver);
    const gold = progress.applyOutcome(driftTrial, finish(driftTrial, goldScore(driftTrial)), { now: at('2026-12-17') });
    expect(gold.paid).toBe(driftTrial.reward.gold - driftTrial.reward.silver);
    expect(gold.record.paid).toBe(driftTrial.reward.gold);
    expect(save.data.money).toBe(start + driftTrial.reward.gold);
  });

  it('never lowers the stored medal, metric or pay-out on a worse run', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    progress.applyOutcome(driftTrial, finish(driftTrial, goldScore(driftTrial)), { now: at('2026-12-15') });
    const money = save.data.money;
    const worse = progress.applyOutcome(driftTrial, finish(driftTrial, bronzeScore(driftTrial)), { now: at('2026-12-16') });
    expect(worse.paid).toBe(0);
    expect(worse.improvedMedal).toBe(false);
    expect(worse.improvedMetric).toBe(false);
    expect(worse.record.medal).toBe('gold');
    expect(worse.record.metric).toBe(goldScore(driftTrial));
    expect(worse.record.paid).toBe(driftTrial.reward.gold);
    expect(worse.record.attempts).toBe(2);
    expect(save.data.money).toBe(money);
  });

  it('treats lower times as better for time events', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    // Valid run slower than bronze: stored as best metric but no medal.
    const slow = progress.applyOutcome(timeTrial, finish(timeTrial, timeTrial.medals.bronze + 5000), { now: at('2026-12-15') });
    expect(slow.record.medal).toBe('none');
    expect(slow.paid).toBe(0);
    expect(slow.record.metric).toBe(timeTrial.medals.bronze + 5000);
    // Slower still: not an improvement.
    const slower = progress.applyOutcome(timeTrial, finish(timeTrial, timeTrial.medals.bronze + 9000), { now: at('2026-12-15') });
    expect(slower.record.metric).toBe(timeTrial.medals.bronze + 5000);
    expect(slower.improvedMetric).toBe(false);
    // Bronze time: new medal and better metric.
    const bronze = progress.applyOutcome(timeTrial, finish(timeTrial, timeTrial.medals.bronze), { now: at('2026-12-15') });
    expect(bronze.record.medal).toBe('bronze');
    expect(bronze.improvedMetric).toBe(true);
    expect(bronze.paid).toBe(timeTrial.reward.bronze);
    // Faster but still bronze (between silver and bronze): metric improves, no extra pay.
    const fastBronze = progress.applyOutcome(timeTrial, finish(timeTrial, timeTrial.medals.silver + 500), { now: at('2026-12-15') });
    expect(fastBronze.record.medal).toBe('bronze');
    expect(fastBronze.improvedMedal).toBe(false);
    expect(fastBronze.improvedMetric).toBe(true);
    expect(fastBronze.paid).toBe(0);
    expect(fastBronze.record.metric).toBe(timeTrial.medals.silver + 500);
  });

  it('treats higher speeds as better for speed events', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const first = progress.applyOutcome(speedTrial, finish(speedTrial, speedTrial.medals.bronze), { now: at('2026-12-15') });
    expect(first.record.medal).toBe('bronze');
    const second = progress.applyOutcome(speedTrial, finish(speedTrial, speedTrial.medals.bronze - 5), { now: at('2026-12-15') });
    expect(second.improvedMetric).toBe(false);
    expect(second.record.metric).toBe(speedTrial.medals.bronze);
    const third = progress.applyOutcome(speedTrial, finish(speedTrial, speedTrial.medals.silver), { now: at('2026-12-15') });
    expect(third.improvedMetric).toBe(true);
    expect(third.record.medal).toBe('silver');
  });

  it('voided runs count attempts and history but pay nothing and keep no metric', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const money = save.data.money;
    const voided = finish(cleanTrial, cleanTrial.medals.gold, { clean: false });
    expect(voided.valid).toBe(false);
    expect(voided.reason).toBe('dirty-laps');
    const res = progress.applyOutcome(cleanTrial, voided, { now: at('2026-12-15') });
    expect(res.paid).toBe(0);
    expect(res.record.medal).toBe('none');
    expect(res.record.metric).toBe(0);
    expect(res.record.attempts).toBe(1);
    expect(save.data.money).toBe(money);
    expect(res.improvedMetric).toBe(false);
    expect(progress.history()[0].medal).toBe('none');
    expect(progress.stats().completed).toBe(0);
  });

  it('caps history and keeps the newest run first', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    for (let i = 0; i < TRIAL_HISTORY_LIMIT + 5; i++) {
      const def = i % 2 === 0 ? driftTrial : timeTrial;
      const value = def === driftTrial ? def.medals.bronze + i : def.medals.bronze - i;
      progress.applyOutcome(def, finish(def, value), { now: new Date(1700000000000 + i * 1000) });
    }
    const history = progress.history();
    expect(history).toHaveLength(TRIAL_HISTORY_LIMIT);
    expect(history[0].at).toBe(1700000000000 + (TRIAL_HISTORY_LIMIT + 4) * 1000);
    expect(history[history.length - 1].at).toBe(1700000000000 + 5 * 1000);
  });

  it('summarises stats by medal and category', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const fresh = progress.stats(at('2026-12-15'));
    expect(fresh.total).toBe(TRIALS.length);
    expect(fresh.completed).toBe(0);
    expect(fresh.untouched).toBe(TRIALS.length);
    expect(fresh.paidTotal).toBe(0);
    expect(fresh.dailyDoneToday).toBe(false);

    progress.applyOutcome(driftTrial, finish(driftTrial, goldScore(driftTrial)), { now: at('2026-12-15') });
    progress.applyOutcome(timeTrial, finish(timeTrial, timeTrial.medals.silver), { now: at('2026-12-15') });
    progress.applyOutcome(speedTrial, finish(speedTrial, speedTrial.medals.bronze), { now: at('2026-12-15') });
    const stats = progress.stats(at('2026-12-15'));
    expect(stats.completed).toBe(3);
    expect(stats.gold).toBe(1);
    expect(stats.silver).toBe(1);
    expect(stats.bronze).toBe(1);
    expect(stats.untouched).toBe(TRIALS.length - 3);
    expect(stats.paidTotal).toBe(driftTrial.reward.gold + timeTrial.reward.silver + speedTrial.reward.bronze);
    expect(progress.categoryCompleted('drift')).toEqual({ done: 1, total: 8 });
    expect(progress.categoryCompleted('time')).toEqual({ done: 1, total: 8 });
    expect(progress.categoryCompleted('clean')).toEqual({ done: 0, total: 8 });
  });

  it('recommends the next unplayed trial, then the next one missing gold', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    expect(progress.nextRecommended()?.id).toBe(TRIALS[0].id);
    const first = TRIALS[0];
    progress.applyOutcome(first, finish(first, first.metric === 'time' ? first.medals.bronze : first.medals.bronze), { now: at('2026-12-15') });
    // Bronze on the first trial still leaves it not-gold; the next unplayed wins.
    const next = progress.nextRecommended();
    expect(next?.id).toBe(TRIALS[1].id);
    // Earn gold on every trial: nothing left to recommend.
    for (const def of TRIALS) {
      const value = def.metric === 'time' ? def.medals.gold : def.medals.gold;
      progress.applyOutcome(def, finish(def, value), { now: at('2026-12-15') });
    }
    expect(progress.nextRecommended()).toBeNull();
  });

  it('persists through SaveStore', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    progress.applyOutcome(driftTrial, finish(driftTrial, silverScore(driftTrial)), { now: at('2026-12-15') });
    const reloaded = new SaveStore();
    expect(reloaded.data.trials.records[driftTrial.id].medal).toBe('silver');
    expect(reloaded.data.money).toBe(500 + driftTrial.reward.silver);
    expect(reloaded.data.trials.history).toHaveLength(1);
  });
});

describe('TrialProgress daily challenge', () => {
  it('tracks streaks across consecutive days and resets after a gap', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);

    const d1 = dailyDef('2026-12-15');
    const r1 = progress.applyOutcome(d1, finish(d1, 50000), { now: at('2026-12-15') });
    expect(r1.daily).toBe(true);
    expect(r1.streak).toBe(1);
    expect(r1.streakCounted).toBe(true);
    expect(progress.data.daily.streak).toBe(1);
    expect(progress.data.daily.bestStreak).toBe(1);
    expect(progress.data.daily.totalCompleted).toBe(1);
    expect(progress.data.daily.lastCompletedDate).toBe('2026-12-15');
    expect(progress.data.daily.results['2026-12-15']).toEqual({ medal: 'gold', paid: d1.reward.gold });
    expect(save.data.money).toBe(500 + d1.reward.gold);

    // Same day again: no second pay-out, no streak change, best result kept.
    const again = progress.applyOutcome(d1, finish(d1, 70000), { now: at('2026-12-15') });
    expect(again.paid).toBe(0);
    expect(progress.data.daily.streak).toBe(1);
    expect(progress.data.daily.totalCompleted).toBe(1);
    expect(progress.data.daily.results['2026-12-15'].medal).toBe('gold');

    // Next day extends the streak.
    const d2 = dailyDef('2026-12-16');
    const r2 = progress.applyOutcome(d2, finish(d2, d2.medals.bronze), { now: at('2026-12-16') });
    expect(r2.streak).toBe(2);
    expect(progress.data.daily.lastCompletedDate).toBe('2026-12-16');
    expect(progress.data.daily.totalCompleted).toBe(2);

    // Gap day: streak restarts at 1, best streak is kept.
    const d3 = dailyDef('2026-12-18');
    const r3 = progress.applyOutcome(d3, finish(d3, d3.medals.silver), { now: at('2026-12-18') });
    expect(r3.streak).toBe(1);
    expect(progress.data.daily.bestStreak).toBe(2);
    expect(progress.data.daily.totalCompleted).toBe(3);
    expect(progress.data.daily.lastCompletedDate).toBe('2026-12-18');
  });

  it('voided daily runs do not start or count a streak', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const d = buildDailyTrial('2026-12-15')!;
    const voided = finish(d, d.medals.bronze, { clean: false, warnings: 2 });
    const res = progress.applyOutcome(d, voided, { now: at('2026-12-15') });
    expect(res.paid).toBe(0);
    expect(res.record.medal).toBe('none');
    expect(res.streak).toBe(0);
    expect(res.streakCounted).toBe(false);
    expect(progress.data.daily.streak).toBe(0);
    expect(progress.data.daily.lastCompletedDate).toBeUndefined();
    expect(progress.data.daily.results['2026-12-15']).toBeUndefined();
  });

  it('uses the real generated daily trial for a date', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const def = buildDailyTrial('2026-12-15')!;
    const money = save.data.money;
    const res = progress.applyOutcome(def, finish(def, def.medals.bronze), { now: at('2026-12-15') });
    expect(res.daily).toBe(true);
    expect(res.record.medal).toBe('bronze');
    expect(res.paid).toBe(def.reward.bronze);
    expect(save.data.money).toBe(money + def.reward.bronze);
    expect(progress.stats(at('2026-12-15')).dailyDoneToday).toBe(true);
    expect(progress.stats(at('2026-12-16')).dailyDoneToday).toBe(false);
    expect(progress.stats(at('2026-12-15')).completed).toBe(0);
  });

  it('reports the daily view and alive streak', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const def = dailyDef('2026-12-15');
    const before = progress.dailyView(def, at('2026-12-15'));
    expect(before.dateKey).toBe('2026-12-15');
    expect(before.resultToday).toBe(false);
    expect(before.streak).toBe(0);
    expect(before.streakAlive).toBe(false);
    expect(before.nextStreakTarget).toBe(3);
    expect(progress.streakAlive(at('2026-12-15'))).toBe(false);

    progress.applyOutcome(def, finish(def, def.medals.silver), { now: at('2026-12-15') });
    const done = progress.dailyView(def, at('2026-12-15'));
    expect(done.resultToday).toBe(true);
    expect(done.streak).toBe(1);
    expect(done.bestStreak).toBe(1);
    expect(done.streakAlive).toBe(true);
    expect(done.record?.medal).toBe('silver');
    expect(done.paidTotal).toBe(def.reward.silver);
    expect(progress.streakAlive(at('2026-12-16'))).toBe(true);
    expect(progress.streakAlive(at('2026-12-17'))).toBe(false);
    expect(progress.dailyView(null, at('2026-12-15')).trial).toBeNull();
  });

  it('offers bigger streak targets as the streak grows', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const targets: number[] = [];
    let day = 1;
    for (const target of [1, 3, 7, 14, 30]) {
      while (progress.data.daily.streak < target) {
        const key = `2027-01-${String(day).padStart(2, '0')}`;
        const def = dailyDef(key);
        progress.applyOutcome(def, finish(def, def.medals.gold), { now: at(key) });
        day++;
      }
      targets.push(progress.dailyView(null, at(`2027-01-${String(day - 1).padStart(2, '0')}`)).nextStreakTarget);
    }
    expect(targets[0]).toBe(3);
    expect(targets[1]).toBe(7);
    expect(targets[2]).toBe(14);
    expect(targets[3]).toBe(30);
    expect(targets[4]).toBe(31);
  });
});

describe('TrialProgress helpers', () => {
  it('names fixed trials, today and older dailies', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const now = at('2026-12-15');
    expect(progress.nameFor(driftTrial.id, now)).toBe(driftTrial.name);
    expect(progress.nameFor('daily-2026-12-15', now)).toBe('DAILY CHALLENGE');
    expect(progress.nameFor('daily-2026-12-01', now)).toBe('DAILY · 2026-12-01');
    expect(progress.nameFor('unknown-x', now)).toBe('unknown-x');
  });

  it('reports the next goal and label for a trial', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    expect(progress.nextGoal(driftTrial.id)).toBe('bronze');
    progress.applyOutcome(driftTrial, finish(driftTrial, goldScore(driftTrial)), { now: at('2026-12-15') });
    expect(progress.nextGoal(driftTrial.id)).toBeNull();
    expect(TrialProgress.medalLabel('gold', 'en')).toBe('GOLD');
    expect(TrialProgress.medalLabel('bronze', 'ru')).toBe('БРОНЗА');
    expect(TrialProgress.emptyDaily().streak).toBe(0);
  });

  it('normalizes corrupt data and resets cleanly', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    (save.data as unknown as { trials: unknown }).trials = { records: { 'bad id': {} }, history: 'x' };
    progress.normalize();
    expect(progress.data.records).toEqual({});
    expect(progress.data.history).toEqual([]);
    const def = dailyDef('2026-12-15');
    progress.applyOutcome(def, finish(def, def.medals.gold), { now: at('2026-12-15') });
    expect(progress.history().length).toBe(1);
    progress.reset();
    expect(progress.history()).toEqual([]);
    expect(progress.data.daily.streak).toBe(0);
    expect(new SaveStore().data.trials.records).toEqual({});
  });

  it('counts money paid for daily records in stats', () => {
    const save = new SaveStore();
    const progress = new TrialProgress(save);
    const def = dailyDef('2026-12-15');
    progress.applyOutcome(def, finish(def, def.medals.gold), { now: at('2026-12-15') });
    const stats = progress.stats(at('2026-12-15'));
    expect(stats.paidTotal).toBe(def.reward.gold);
    expect(stats.dailiesCompleted).toBe(1);
    expect(stats.dailyStreak).toBe(1);
    expect(stats.bestDailyStreak).toBe(1);
    expect(stats.dailyDoneToday).toBe(true);
  });
});
