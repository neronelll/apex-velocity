/**
 * Apex Trials progress: records, pay-outs, daily streaks and history.
 *
 * One place mutates SaveData.trials. Payouts are idempotent: a record stores
 * the money already paid for its best medal, so replaying the same run or
 * reloading the results screen never pays twice. Improving a medal pays only
 * the difference to the new tier's reward.
 */

import {
  MEDAL_LABEL,
  TRIALS,
  findTrial,
  medalRank,
  nextMedalTier,
  type MedalTier,
  type TrialCategory,
  type TrialDef,
} from '../data/trials';
import {
  dateKeyFor,
  isNextDay,
  isValidDateKey,
  previousDateKey,
} from './DailyTrials';
import type { TrialOutcome } from './TrialEngine';
import {
  DAILY_RESULTS_LIMIT,
  TRIAL_HISTORY_LIMIT,
  emptyDailyState,
  emptyTrialSave,
  sanitizeTrialSave,
  type DailyState,
  type TrialHistoryEntry,
  type TrialRecord,
  type TrialSaveData,
} from './TrialSave';
import type { SaveStore } from '../utils/storage';

export interface TrialApplyResult {
  /** Copy of the stored record after this run. */
  record: TrialRecord;
  /** Medal held before this run. */
  medalBefore: MedalTier;
  /** True when the run improved the best medal. */
  improvedMedal: boolean;
  /** True when the run improved the best metric. */
  improvedMetric: boolean;
  /** True when this is the first medal ever earned on the trial. */
  newlyCompleted: boolean;
  /** Money added now. Zero for repeats, worse runs and no-medal runs. */
  paid: number;
  /** True for the daily challenge. */
  daily: boolean;
  /** Current daily streak after this run. */
  streak: number;
  /** True when this run continued or started a streak today. */
  streakCounted: boolean;
}

export interface TrialStats {
  /** Regular trials with a medal. */
  completed: number;
  /** Regular trials with gold. */
  gold: number;
  silver: number;
  bronze: number;
  /** Regular trials with no medal yet. */
  untouched: number;
  total: number;
  /** Total money paid out by trials (all time). */
  paidTotal: number;
  dailyStreak: number;
  bestDailyStreak: number;
  dailiesCompleted: number;
  /** True when today's daily already has a medal. */
  dailyDoneToday: boolean;
}

export interface DailyView {
  dateKey: string;
  trial: TrialDef | null;
  record: TrialRecord | undefined;
  resultToday: boolean;
  streak: number;
  bestStreak: number;
  /** True when the streak is alive: completed today or yesterday. */
  streakAlive: boolean;
  /** Milestone: the next streak length the player can reach. */
  nextStreakTarget: number;
  paidTotal: number;
}

function isDailyId(id: string): boolean {
  return id.startsWith('daily-');
}

function dailyDateOf(id: string): string | null {
  if (!isDailyId(id)) return null;
  const key = id.slice('daily-'.length);
  return isValidDateKey(key) ? key : null;
}

function betterMetric(def: Pick<TrialDef, 'metric'>, candidate: number, current: number): boolean {
  if (!Number.isFinite(candidate) || candidate <= 0) return false;
  if (current <= 0) return true;
  return def.metric === 'time' ? candidate < current : candidate > current;
}

function freshRecord(): TrialRecord {
  return { medal: 'none', metric: 0, paid: 0, attempts: 0 };
}

export class TrialProgress {
  constructor(private save: SaveStore) {}

  /** Stored trial data; created on demand if an old save lacked it. */
  get data(): TrialSaveData {
    const store = this.save.data as { trials?: TrialSaveData };
    if (!store.trials) store.trials = emptyTrialSave();
    return store.trials;
  }

  recordFor(trialId: string): TrialRecord | undefined {
    return this.data.records[trialId];
  }

  medalFor(trialId: string): MedalTier {
    return this.data.records[trialId]?.medal ?? 'none';
  }

  metricFor(trialId: string): number {
    return this.data.records[trialId]?.metric ?? 0;
  }

  attemptsFor(trialId: string): number {
    return this.data.records[trialId]?.attempts ?? 0;
  }

  paidFor(trialId: string): number {
    return this.data.records[trialId]?.paid ?? 0;
  }

  /** True when the trial has a medal of at least `tier`. */
  hasMedal(trialId: string, tier: MedalTier): boolean {
    return medalRank(this.medalFor(trialId)) >= medalRank(tier);
  }

  /**
   * Store one finished run: update the record, pay the difference to the new
   * best medal, update daily streaks and add a history entry. Saves once.
   */
  applyOutcome(
    def: TrialDef,
    outcome: TrialOutcome,
    opts: { now?: Date } = {},
  ): TrialApplyResult {
    const data = this.data;
    const now = opts.now ?? new Date();
    const ts = now.getTime();
    const daily = isDailyId(def.id);
    const existing = data.records[def.id];
    const base: TrialRecord = existing
      ? { ...existing }
      : freshRecord();
    const medalBefore = base.medal;
    const newlyCompleted = outcome.medal !== 'none' && medalBefore === 'none';

    // Attempts count every finished run, medal or not.
    base.attempts = Math.min(1_000_000, base.attempts + 1);
    base.updatedAt = ts;

    const improvedMedal = medalRank(outcome.medal) > medalRank(medalBefore);
    if (improvedMedal) base.medal = outcome.medal;

    // Voided runs never set a best: a cut lap must not leave a record time.
    const improvedMetric = outcome.valid && betterMetric(def, outcome.metricValue, base.metric);
    if (improvedMetric) base.metric = outcome.metricValue;

    if (base.medal !== 'none' && !base.firstCompletedAt) base.firstCompletedAt = ts;

    // Payout only when the best medal's reward is above what was already
    // paid. The reward is recomputed from the stored medal so a worse run
    // never lowers it.
    const targetPaid = base.medal === 'none'
      ? 0
      : base.medal === 'gold'
        ? def.reward.gold
        : base.medal === 'silver'
          ? def.reward.silver
          : def.reward.bronze;
    const paid = Math.max(0, Math.round(targetPaid - base.paid));
    base.paid = Math.max(base.paid, Math.round(targetPaid));

    data.records[def.id] = base;

    let streak = data.daily.streak;
    let streakCounted = false;
    if (daily) {
      const dateKey = dailyDateOf(def.id);
      if (dateKey) {
        streak = this.updateDaily(data.daily, dateKey, base.medal, base.paid);
        streakCounted = outcome.medal !== 'none' && data.daily.lastCompletedDate === dateKey;
      }
    }

    // History: newest first, capped.
    const entry: TrialHistoryEntry = {
      trialId: def.id,
      medal: outcome.medal,
      metric: outcome.metricValue > 0 ? outcome.metricValue : 0,
      at: ts,
      daily,
    };
    data.history.unshift(entry);
    if (data.history.length > TRIAL_HISTORY_LIMIT) data.history.length = TRIAL_HISTORY_LIMIT;

    if (paid > 0) {
      this.save.data.money = Math.max(0, Math.round(this.save.data.money + paid));
    }
    this.save.save();

    return {
      record: { ...base },
      medalBefore,
      improvedMedal,
      improvedMetric,
      newlyCompleted,
      paid,
      daily,
      streak,
      streakCounted,
    };
  }

  /** Update per-date daily results and the consecutive-day streak. */
  private updateDaily(daily: DailyState, dateKey: string, medal: MedalTier, paid: number): number {
    const prior = daily.results[dateKey];
    const priorMedal = prior?.medal ?? 'none';
    const bestMedal = medalRank(medal) > medalRank(priorMedal) ? medal : priorMedal;
    const bestPaid = Math.max(prior?.paid ?? 0, paid);
    if (bestMedal !== 'none') {
      daily.results[dateKey] = { medal: bestMedal, paid: bestPaid };
    }

    // First medal of this day: count it toward the streak.
    if (priorMedal === 'none' && medalRank(bestMedal) > 0) {
      if (daily.lastCompletedDate === dateKey) {
        // Already counted today (defensive: results were cleared).
      } else if (daily.lastCompletedDate && isNextDay(daily.lastCompletedDate, dateKey)) {
        daily.streak += 1;
      } else {
        daily.streak = 1;
      }
      if (!daily.lastCompletedDate || dateKey > daily.lastCompletedDate) {
        daily.lastCompletedDate = dateKey;
      }
      daily.bestStreak = Math.max(daily.bestStreak, daily.streak);
      daily.totalCompleted += 1;
      this.pruneDailyResults(daily);
    }
    return daily.streak;
  }

  private pruneDailyResults(daily: DailyState): void {
    const keys = Object.keys(daily.results).sort().reverse();
    if (keys.length <= DAILY_RESULTS_LIMIT) return;
    for (const key of keys.slice(DAILY_RESULTS_LIMIT)) delete daily.results[key];
  }

  /** Summary counts for the hub header and profile. */
  stats(now: Date = new Date()): TrialStats {
    const data = this.data;
    let completed = 0;
    let gold = 0;
    let silver = 0;
    let bronze = 0;
    let paidTotal = 0;
    for (const def of TRIALS) {
      const record = data.records[def.id];
      if (!record) continue;
      paidTotal += record.paid;
      if (record.medal === 'gold') gold += 1;
      else if (record.medal === 'silver') silver += 1;
      else if (record.medal === 'bronze') bronze += 1;
    }
    completed = gold + silver + bronze;
    for (const [id, record] of Object.entries(data.records)) {
      if (!TRIALS.some((t) => t.id === id) && isDailyId(id)) paidTotal += record.paid;
    }
    const today = dateKeyFor(now);
    const dailyDoneToday = medalRank(this.dailyResult(today)?.medal ?? 'none') > 0;
    return {
      completed,
      gold,
      silver,
      bronze,
      untouched: TRIALS.length - completed,
      total: TRIALS.length,
      paidTotal,
      dailyStreak: data.daily.streak,
      bestDailyStreak: data.daily.bestStreak,
      dailiesCompleted: data.daily.totalCompleted,
      dailyDoneToday,
    };
  }

  private dailyResult(dateKey: string): { medal: MedalTier; paid: number } | undefined {
    return this.data.daily.results[dateKey];
  }

  /** Streak is alive when the latest completed day is today or yesterday. */
  streakAlive(now: Date = new Date()): boolean {
    const last = this.data.daily.lastCompletedDate;
    if (!last) return false;
    const today = dateKeyFor(now);
    return last === today || last === previousDateKey(today);
  }

  /** Everything the hub needs for today's daily challenge card. */
  dailyView(trial: TrialDef | null, now: Date = new Date()): DailyView {
    const dateKey = dateKeyFor(now);
    const record = trial ? this.data.records[trial.id] : undefined;
    const result = this.dailyResult(dateKey);
    const done = medalRank(result?.medal ?? 'none') > 0;
    const alive = this.streakAlive(now);
    const streak = this.data.daily.streak;
    const nextStreakTarget = streak < 3 ? 3 : streak < 7 ? 7 : streak < 14 ? 14 : streak < 30 ? 30 : streak + 1;
    return {
      dateKey,
      trial,
      record,
      resultToday: done,
      streak,
      bestStreak: this.data.daily.bestStreak,
      streakAlive: alive,
      nextStreakTarget,
      paidTotal: Object.values(this.data.daily.results).reduce((sum, r) => sum + r.paid, 0),
    };
  }

  /** Recent history entries, newest first. */
  history(): TrialHistoryEntry[] {
    return this.data.history.slice();
  }

  /**
   * The next trial worth playing: first one without a medal, otherwise the
   * first one still missing gold. Null when every trial is gold.
   */
  nextRecommended(): TrialDef | null {
    for (const def of TRIALS) {
      if (this.medalFor(def.id) === 'none') return def;
    }
    for (const def of TRIALS) {
      if (this.medalFor(def.id) !== 'gold') return def;
    }
    return null;
  }

  /** Count of trials in a category that hold at least one medal. */
  categoryCompleted(category: TrialCategory): { done: number; total: number } {
    const list = TRIALS.filter((t) => t.category === category);
    const done = list.filter((t) => this.medalFor(t.id) !== 'none').length;
    return { done, total: list.length };
  }

  /** Name for a trial id, including generated daily ids. */
  nameFor(trialId: string, now: Date = new Date()): string {
    const fixed = findTrial(trialId);
    if (fixed) return fixed.name;
    const dateKey = dailyDateOf(trialId);
    if (dateKey) {
      const today = dateKeyFor(now);
      return dateKey === today ? 'DAILY CHALLENGE' : `DAILY · ${dateKey}`;
    }
    return trialId;
  }

  /** Human label for a medal in the current language. */
  static medalLabel(tier: MedalTier, lang: 'en' | 'ru' = 'en'): string {
    return MEDAL_LABEL[tier][lang] ?? MEDAL_LABEL[tier].en;
  }

  /** Next medal after the stored one (null at gold). */
  nextGoal(trialId: string): MedalTier | null {
    return nextMedalTier(this.medalFor(trialId));
  }

  /** Repair data loaded from an unusual path (imported profiles, tests). */
  normalize(): void {
    this.save.data.trials = sanitizeTrialSave(this.data);
  }

  /** Reset all trial progress (used by tests and future reset tools). */
  reset(): void {
    this.save.data.trials = emptyTrialSave();
    this.save.save();
  }

  /** Ensure a daily state exists even on a freshly defaulted save. */
  static emptyDaily(): DailyState {
    return emptyDailyState();
  }
}
