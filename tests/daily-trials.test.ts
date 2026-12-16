import { describe, expect, it } from 'vitest';
import {
  DAILY_MODIFIERS,
  DAILY_REWARD_BONUS,
  buildDailyTrial,
  dailyPlanFor,
  dailyTrialFor,
  dateKeyFor,
  formatResetCountdown,
  getDailyModifier,
  hashString,
  isNextDay,
  isValidDateKey,
  msUntilReset,
  nextResetAt,
  previousDateKey,
  scaleMedals,
} from '../src/systems/DailyTrials';
import {
  TRACK_LENGTH_M,
  buildMedals,
  metricHigherIsBetter,
  rewardTiers,
} from '../src/data/trials';
import { TRACKS } from '../src/data/tracks';
import { CARS } from '../src/data/cars';

function keysAround(start: Date, count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(dateKeyFor(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
  }
  return out;
}

describe('date keys and reset clock', () => {
  it('formats a local calendar date as YYYY-MM-DD', () => {
    expect(dateKeyFor(new Date(2026, 11, 15, 23, 59))).toBe('2026-12-15');
    expect(dateKeyFor(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
    expect(dateKeyFor(new Date(2024, 1, 29))).toBe('2024-02-29');
  });

  it('validates real calendar dates only', () => {
    expect(isValidDateKey('2026-12-15')).toBe(true);
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2026-02-29')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('2026-00-10')).toBe(false);
    expect(isValidDateKey('2026-04-31')).toBe(false);
    expect(isValidDateKey('2026-1-5')).toBe(false);
    expect(isValidDateKey('')).toBe(false);
    expect(isValidDateKey(20261215)).toBe(false);
    expect(isValidDateKey(null)).toBe(false);
  });

  it('steps to the previous day across month and year borders', () => {
    expect(previousDateKey('2026-12-15')).toBe('2026-12-14');
    expect(previousDateKey('2026-01-01')).toBe('2025-12-31');
    expect(previousDateKey('2026-03-01')).toBe('2026-02-28');
    expect(previousDateKey('2024-03-01')).toBe('2024-02-29');
  });

  it('detects the next calendar day', () => {
    expect(isNextDay('2026-12-15', '2026-12-16')).toBe(true);
    expect(isNextDay('2026-12-31', '2027-01-01')).toBe(true);
    expect(isNextDay('2026-12-15', '2026-12-15')).toBe(false);
    expect(isNextDay('2026-12-15', '2026-12-17')).toBe(false);
    expect(isNextDay('2026-12-16', '2026-12-15')).toBe(false);
    expect(isNextDay('bad', '2026-12-16')).toBe(false);
  });

  it('computes reset timestamps and countdowns', () => {
    const reset = nextResetAt('2026-12-15');
    expect(reset).toBe(new Date(2026, 11, 16, 0, 0, 0, 0).getTime());
    expect(msUntilReset(new Date(2026, 11, 15, 23, 30))).toBe(30 * 60000);
    expect(msUntilReset(new Date(2026, 11, 15, 0, 0))).toBe(24 * 60 * 60000);
    expect(formatResetCountdown(7 * 60 * 60000 + 12 * 60000)).toBe('7h 12m');
    expect(formatResetCountdown(5 * 60000)).toBe('5m');
    expect(formatResetCountdown(0)).toBe('0m');
    expect(formatResetCountdown(-500)).toBe('0m');
  });
});

describe('daily plan generation', () => {
  it('hashes strings deterministically', () => {
    expect(hashString('apex')).toBe(hashString('apex'));
    expect(hashString('apex')).not.toBe(hashString('apexx'));
    expect(hashString('')).toBeGreaterThan(0);
    expect(Number.isInteger(hashString('2026-12-15'))).toBe(true);
  });

  it('always returns a valid circuit, car, laps and modifiers', () => {
    const keys = keysAround(new Date(2026, 0, 1), 120);
    for (const key of keys) {
      const plan = dailyPlanFor(key);
      expect(plan.dateKey).toBe(key);
      expect(TRACKS.some((t) => t.id === plan.trackId), key).toBe(true);
      expect(TRACK_LENGTH_M[plan.trackId], key).toBeGreaterThan(0);
      expect(CARS.some((c) => c.id === plan.carId), key).toBe(true);
      expect(['drift', 'time', 'speed', 'clean']).toContain(plan.category);
      expect(plan.laps).toBeGreaterThanOrEqual(1);
      expect(plan.laps).toBeLessThanOrEqual(3);
      expect(plan.modifiers.length).toBeGreaterThanOrEqual(1);
      expect(plan.modifiers.length).toBeLessThanOrEqual(2);
      expect(new Set(plan.modifiers).size).toBe(plan.modifiers.length);
      for (const id of plan.modifiers) {
        expect(getDailyModifier(id), id).not.toBeNull();
        expect(DAILY_MODIFIERS.some((m) => m.id === id)).toBe(true);
      }
    }
  });

  it('varies the plan across days and repeats it for the same day', () => {
    const plans = keysAround(new Date(2026, 11, 15), 30).map((key) => dailyPlanFor(key));
    const signatures = new Set(plans.map((p) => `${p.category}|${p.trackId}|${p.carId}|${p.laps}|${p.modifiers.join(',')}`));
    expect(signatures.size).toBeGreaterThan(10);
    expect(dailyPlanFor('2026-12-15')).toEqual(dailyPlanFor('2026-12-15'));
    expect(dailyPlanFor('2026-12-15')).not.toEqual(dailyPlanFor('2026-12-16'));
  });

  it('offers every category and modifier over a season', () => {
    const keys = keysAround(new Date(2026, 0, 1), 200);
    const categories = new Set(keys.map((k) => dailyPlanFor(k).category));
    expect(categories.size).toBe(4);
    const modifiers = new Set(keys.flatMap((k) => dailyPlanFor(k).modifiers));
    for (const mod of DAILY_MODIFIERS) expect(modifiers.has(mod.id), mod.id).toBe(true);
  });
});

describe('daily trial definitions', () => {
  it('caches and derives every field from the date plan', () => {
    const keys = keysAround(new Date(2026, 2, 1), 40);
    for (const key of keys) {
      const plan = dailyPlanFor(key);
      const def = buildDailyTrial(key);
      expect(def, key).not.toBeNull();
      if (!def) continue;
      expect(buildDailyTrial(key)).toBe(def);
      expect(def.id).toBe(`daily-${key}`);
      expect(def.daily).toBe(true);
      expect(def.category).toBe(plan.category);
      expect(def.trackId).toBe(plan.trackId);
      expect(def.carId).toBe(plan.carId);
      expect(def.laps).toBeGreaterThanOrEqual(plan.laps);
      expect(def.laps).toBeLessThanOrEqual(4);
      expect(def.modifiers).toEqual(plan.modifiers);
      expect(def.medals.bronze).toBeGreaterThan(0);
      expect(def.medals.silver).toBeGreaterThan(0);
      expect(def.medals.gold).toBeGreaterThan(0);
      expect(def.reward.bronze % 10).toBe(0);
      expect(def.reward.silver).toBeGreaterThan(def.reward.bronze);
      expect(def.reward.gold).toBeGreaterThan(def.reward.silver);
      expect(def.brief).toContain(key);
      expect(def.tip.length).toBeGreaterThan(10);
      // Requirement flags follow the plan.
      if (plan.category === 'clean' || plan.modifiers.includes('clean-sweep')) {
        expect(def.requireClean, key).toBe(true);
      }
      if (plan.modifiers.includes('limitless')) {
        expect(def.requireNoPenalty, key).toBe(true);
      }
      // Ordering matches the metric direction.
      const higher = metricHigherIsBetter(def.metric);
      expect(higher ? def.medals.bronze < def.medals.silver : def.medals.bronze > def.medals.silver, key).toBe(true);
      expect(higher ? def.medals.silver < def.medals.gold : def.medals.silver > def.medals.gold, key).toBe(true);
    }
  });

  it('adds the extra lap from long-haul and pays the daily bonus', () => {
    const keys = keysAround(new Date(2026, 0, 1), 200);
    const longHaulKey = keys.find((k) => dailyPlanFor(k).modifiers.includes('long-haul'));
    expect(longHaulKey).toBeDefined();
    if (longHaulKey) {
      const plan = dailyPlanFor(longHaulKey);
      const def = buildDailyTrial(longHaulKey)!;
      expect(def.laps).toBe(plan.laps + 1);
      const base = rewardTiers(def.laps).gold;
      expect(def.reward.gold).toBeGreaterThanOrEqual(Math.round((base * DAILY_REWARD_BONUS) / 10) * 10);
    }
  });

  it('returns null for invalid date keys', () => {
    expect(buildDailyTrial('2026-02-29')).toBeNull();
    expect(buildDailyTrial('')).toBeNull();
    expect(buildDailyTrial('today')).toBeNull();
  });

  it('dailyTrialFor matches the date key', () => {
    const date = new Date(2026, 11, 15, 10, 0);
    const def = dailyTrialFor(date);
    expect(def.id).toBe('daily-2026-12-15');
    expect(def).toBe(buildDailyTrial('2026-12-15'));
    expect(def.daily).toBe(true);
  });

  it('modifier definitions are well formed', () => {
    const ids = DAILY_MODIFIERS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const mod of DAILY_MODIFIERS) {
      expect(mod.name.length).toBeGreaterThan(2);
      expect(mod.description.length).toBeGreaterThan(10);
      expect(mod.rewardMult).toBeGreaterThanOrEqual(1);
      expect(mod.difficulty).toBeGreaterThanOrEqual(1);
      expect(getDailyModifier(mod.id)).toBe(mod);
    }
    expect(getDailyModifier('nope')).toBeNull();
  });
});

describe('scaleMedals', () => {
  it('makes time targets smaller and score targets larger when harder', () => {
    const time = { bronze: 60000, silver: 55000, gold: 50000 };
    const harderTime = scaleMedals(time, false, 1.05);
    expect(harderTime.bronze).toBe(57143);
    expect(harderTime.silver).toBeLessThan(time.silver);
    expect(harderTime.gold).toBeLessThan(time.gold);
    expect(harderTime.bronze).toBeGreaterThan(harderTime.silver);

    const score = { bronze: 1000, silver: 2000, gold: 3000 };
    const harderScore = scaleMedals(score, true, 1.05);
    expect(harderScore.bronze).toBeGreaterThan(score.bronze);
    expect(harderScore.silver).toBe(2100);
    expect(harderScore.gold).toBe(3150);
  });

  it('leaves targets unchanged at difficulty 1', () => {
    const medals = { bronze: 1000, silver: 2000, gold: 3000 };
    expect(scaleMedals(medals, true, 1)).toEqual(medals);
    expect(scaleMedals(medals, false, 1)).toEqual(medals);
  });

  it('uses the same base calibration as the fixed trials', () => {
    const key = '2026-12-15';
    const plan = dailyPlanFor(key);
    const mods = plan.modifiers.map((id) => getDailyModifier(id)!);
    const extra = mods.reduce((sum, m) => sum + (m.extraLaps ?? 0), 0);
    const base = buildMedals(plan.category, plan.trackId, plan.carId, plan.laps + extra);
    const def = buildDailyTrial(key)!;
    // The daily target is derived from the same table: within a small margin
    // it points in the same direction (a clean or pressure modifier shifts it).
    expect(def.medals.gold).toBeGreaterThan(0);
    expect(base.gold).toBeGreaterThan(0);
    const ratio = def.medals.gold / base.gold;
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(1.2);
  });
});
