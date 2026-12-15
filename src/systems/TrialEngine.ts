/**
 * Apex Trials runtime: pure measurement and medal evaluation.
 *
 * TrialRunner consumes race facts once per frame, counts completed laps and
 * clean laps, and produces the live HUD view and the final outcome. It has no
 * DOM, no renderer and no timers, so every rule is unit-testable.
 */

import type {
  MedalTier,
  TrialCategory,
  TrialDef,
  TrialMetric,
} from '../data/trials';
import {
  MEDAL_LABEL,
  medalFor,
  medalRank,
  medalReward,
  medalTarget,
  metricHigherIsBetter,
  nextMedalTier,
} from '../data/trials';
import { clamp, formatShortTime } from '../utils/math';

export type TrialVoidReason = 'dirty-laps' | 'track-limits' | 'incomplete';

/** Facts collected by the game once per rendered frame while racing. */
export interface TrialFrameFacts {
  /** Race clock in ms (continues while the trial runs). */
  elapsedMs: number;
  /** Peak speed reached this race in km/h (monotonic). */
  topSpeedKmh: number;
  /** Banked drift points this race in display points (x10, ruleset scaled). */
  driftPoints: number;
  /** Track-limit warnings accumulated this event. */
  warnings: number;
  /** True while the car is on grass (dirty lap). */
  onGrass?: boolean;
  /** True on a hard impact this frame (dirty lap). */
  hardImpact?: boolean;
  /** True when the current lap is already invalidated. */
  lapInvalidated?: boolean;
  /**
   * Set for the frame after a player lap crossing: true = clean lap,
   * false = dirty lap, null/undefined = no crossing on this frame.
   */
  lapJustCompleted?: boolean | null;
}

export interface TrialLive {
  category: TrialCategory;
  metric: TrialMetric;
  /** Current metric value (time so far, drift points, peak speed). */
  metricValue: number;
  /** Formatted current value. */
  metricText: string;
  /** Medal at the current metric; time events only award it at the finish. */
  medal: MedalTier;
  /** Live meter 0..1: progress to gold, or remaining bronze time budget. */
  meter: number;
  /** Next medal the player can reach, or null once gold is reached. */
  nextTier: MedalTier | null;
  /** Target value for nextTier, or 0 when there is none. */
  nextTarget: number;
  /** Gap to the next medal, formatted (e.g. '+420 PTS' or '-0.84s'). */
  gapText: string;
  /** Human line for the HUD footer. */
  targetText: string;
  completedLaps: number;
  cleanLaps: number;
  totalLaps: number;
  /** True when the run is still valid for a medal right now. */
  valid: boolean;
  reason: TrialVoidReason | null;
}

export interface TrialOutcome {
  trialId: string;
  category: TrialCategory;
  metric: TrialMetric;
  metricValue: number;
  metricText: string;
  medal: MedalTier;
  valid: boolean;
  cleanLaps: number;
  dirtyLaps: number;
  totalLaps: number;
  /** Money earned by this run (reward tier for the medal; 0 for none). */
  reward: number;
  /** Why the run was voided, when applicable. */
  reason?: TrialVoidReason;
}

// ---------------------------------------------------------------- formatting

/** Group digits with narrow spaces: 12000 -> "12 000". */
export function groupDigits(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ' ';
    out += digits[i];
  }
  return sign + out;
}

/** Format a metric value in its natural unit. */
export function formatTrialMetric(metric: TrialMetric, value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return metric === 'time' ? '0:00.00' : metric === 'speed' ? '0 KM/H' : '0 PTS';
  }
  if (metric === 'time') return formatShortTime(value);
  if (metric === 'speed') return `${Math.round(value)} KM/H`;
  return `${groupDigits(value)} PTS`;
}

/** Localised medal label. */
export function medalText(tier: MedalTier, lang: 'en' | 'ru' = 'en'): string {
  return MEDAL_LABEL[tier][lang] ?? MEDAL_LABEL[tier].en;
}

/** Short objective line used by the hub detail and the trial HUD. */
export function trialObjective(def: TrialDef): string {
  switch (def.category) {
    case 'drift':
      return `Bank ${formatTrialMetric('drift', def.medals.bronze)}+ of drift points`;
    case 'speed':
      return `Reach ${formatTrialMetric('speed', def.medals.bronze)}+ top speed`;
    case 'clean':
      return `Finish ${def.laps} ${def.laps === 1 ? 'clean lap' : 'clean laps'} inside the medal times`;
    default:
      return `Finish ${def.laps} ${def.laps === 1 ? 'lap' : 'laps'} inside the medal times`;
  }
}

// ---------------------------------------------------------------- progress

/**
 * Meter fraction for a live value 0..1.
 * - Score/speed: fill toward the gold target.
 * - Time: remaining time budget before the bronze limit (drains as time passes).
 */
export function trialMeter(def: Pick<TrialDef, 'metric' | 'medals'>, value: number): number {
  if (!Number.isFinite(value) || value <= 0) return def.metric === 'time' ? 1 : 0;
  if (def.metric === 'time') return clamp(1 - value / def.medals.bronze, 0, 1);
  return clamp(value / def.medals.gold, 0, 1);
}

export interface TrialNextInfo {
  tier: MedalTier | null;
  target: number;
  /** Signed gap in the metric's unit: positive = still needed, 0 = reached. */
  gap: number;
  text: string;
}

/** What the player needs for the next medal tier from a given value. */
export function trialNextInfo(
  def: Pick<TrialDef, 'metric' | 'medals'>,
  value: number,
  goldReached = false,
): TrialNextInfo {
  const metric = def.metric;
  const higher = metricHigherIsBetter(metric);
  if (goldReached || (Number.isFinite(value) && value > 0 && metricForMedal(def, value) === 'gold')) {
    return { tier: null, target: def.medals.gold, gap: 0, text: 'GOLD SECURED' };
  }
  let tier: MedalTier = 'bronze';
  if (Number.isFinite(value) && value > 0) {
    const current = metricForMedal(def, value);
    tier = nextMedalTier(current) ?? 'gold';
  }
  const target = medalTarget(def.medals, tier);
  const gap = !Number.isFinite(value) || value <= 0
    ? target
    : higher
      ? Math.max(0, target - value)
      : Math.max(0, value - target);
  const unit = metric === 'time' ? 's' : metric === 'speed' ? ' KM/H' : ' PTS';
  const gapText = gap <= 0
    ? metric === 'time'
      ? 'ON TARGET'
      : 'TARGET MET'
    : `+${metric === 'time' ? (gap / 1000).toFixed(2) : groupDigits(gap)}${unit}`;
  return {
    tier,
    target,
    gap,
    text: `${MEDAL_LABEL[tier].en} · ${formatTrialMetric(metric, target)} · ${gapText}`,
  };
}

function metricForMedal(def: Pick<TrialDef, 'metric' | 'medals'>, value: number): MedalTier {
  return medalFor(def, value);
}

// ---------------------------------------------------------------- runner

export class TrialRunner {
  readonly def: TrialDef;
  completedLaps = 0;
  cleanLaps = 0;
  dirtyLaps = 0;
  warnings = 0;
  /** Sum of lap times reported by the race clock at each crossing. */
  lapTimesMs: number[] = [];
  private lapDirty = false;
  private elapsedMs = 0;
  private peakSpeed = 0;
  private drift = 0;
  private lastLapElapsed = 0;

  constructor(def: TrialDef) {
    this.def = def;
  }

  /** True while the current lap has been dirtied but is not completed yet. */
  get currentLapDirty(): boolean {
    return this.lapDirty;
  }

  /** True when a clean requirement would still allow a medal. */
  get validNow(): boolean {
    return this.voidReason() === null;
  }

  /** Reason the run is already void, or null when it still counts. */
  voidReason(): TrialVoidReason | null {
    if (this.def.requireClean && (this.dirtyLaps > 0 || this.lapDirty || this.cleanLaps < this.def.laps)) {
      // During the run fewer clean laps than the stint is expected; only
      // report it as a void once a lap was actually dirtied.
      if (this.dirtyLaps > 0 || this.lapDirty) return 'dirty-laps';
    }
    if (this.def.requireNoPenalty && this.warnings > 0) return 'track-limits';
    return null;
  }

  /** Consume one frame of race facts and return the live HUD view. */
  update(facts: TrialFrameFacts): TrialLive {
    const elapsed = Number.isFinite(facts.elapsedMs) ? Math.max(0, facts.elapsedMs) : this.elapsedMs;
    this.elapsedMs = Math.max(this.elapsedMs, elapsed);
    if (Number.isFinite(facts.topSpeedKmh)) {
      this.peakSpeed = Math.max(this.peakSpeed, Math.max(0, facts.topSpeedKmh));
    }
    if (Number.isFinite(facts.driftPoints)) {
      this.drift = Math.max(this.drift, Math.max(0, facts.driftPoints));
    }
    if (Number.isFinite(facts.warnings)) {
      this.warnings = Math.max(this.warnings, Math.max(0, Math.floor(facts.warnings)));
    }

    if (facts.lapJustCompleted === true || facts.lapJustCompleted === false) {
      this.completedLaps += 1;
      if (facts.lapJustCompleted && !this.lapDirty) this.cleanLaps += 1;
      else this.dirtyLaps += 1;
      this.lapDirty = false;
      this.lapTimesMs.push(this.elapsedMs - this.lastLapElapsed);
      this.lastLapElapsed = this.elapsedMs;
    } else if (facts.onGrass || facts.hardImpact || facts.lapInvalidated) {
      this.lapDirty = true;
    }

    return this.live();
  }

  /** Best value the current metric has reached. */
  metricValue(): number {
    switch (this.def.metric) {
      case 'drift':
        return this.drift;
      case 'speed':
        return this.peakSpeed;
      default:
        return this.elapsedMs;
    }
  }

  /** Live view from the stored values (does not consume facts). */
  live(): TrialLive {
    const def = this.def;
    const value = this.metricValue();
    const provisional = def.metric === 'time' ? 'none' : medalFor(def, value);
    // Time runs always show the gold time as the target while driving: a
    // medal can only be awarded once the stint is finished.
    const next: TrialNextInfo = def.metric === 'time'
      ? {
          tier: 'gold',
          target: def.medals.gold,
          gap: 0,
          text: `${MEDAL_LABEL.gold.en} · ${formatTrialMetric('time', def.medals.gold)}`,
        }
      : trialNextInfo(def, value);
    const reason = this.voidReason();
    const targetText = reason
      ? reason === 'track-limits'
        ? 'TRACK LIMIT — MEDAL VOID'
        : 'DIRTY LAP — RUN VOID'
      : next.text;
    return {
      category: def.category,
      metric: def.metric,
      metricValue: value,
      metricText: formatTrialMetric(def.metric, value),
      medal: provisional,
      meter: trialMeter(def, value),
      nextTier: next.tier,
      nextTarget: next.target,
      gapText: next.gap > 0 && !reason && def.metric !== 'time'
        ? `+${def.metric === 'speed' ? `${Math.round(next.gap)}` : groupDigits(next.gap)}`
        : '',
      targetText,
      completedLaps: Math.min(this.completedLaps, def.laps),
      cleanLaps: Math.min(this.cleanLaps, def.laps),
      totalLaps: def.laps,
      valid: reason === null,
      reason,
    };
  }

  /** Final outcome; call once when the player finishes the trial race. */
  outcome(): TrialOutcome {
    const def = this.def;
    const value = this.metricValue();
    let reason: TrialVoidReason | null = null;
    if (this.completedLaps < def.laps) reason = 'incomplete';
    else if (def.requireClean && (this.dirtyLaps > 0 || this.lapDirty || this.cleanLaps < def.laps)) reason = 'dirty-laps';
    else if (def.requireNoPenalty && this.warnings > 0) reason = 'track-limits';
    const valid = reason === null;
    const medal = valid ? medalFor(def, value) : 'none';
    const outcome: TrialOutcome = {
      trialId: def.id,
      category: def.category,
      metric: def.metric,
      metricValue: value,
      metricText: formatTrialMetric(def.metric, value),
      medal,
      valid,
      cleanLaps: this.cleanLaps,
      dirtyLaps: this.dirtyLaps,
      totalLaps: def.laps,
      reward: medalReward(def, medal),
    };
    if (reason) outcome.reason = reason;
    return outcome;
  }

  /** True when the outcome's medal beats the stored best. */
  static improves(previous: MedalTier, outcome: TrialOutcome): boolean {
    return medalRank(outcome.medal) > medalRank(previous);
  }
}

/** Human explanation for a voided run. */
export function voidReasonText(reason: TrialVoidReason | undefined): string {
  switch (reason) {
    case 'dirty-laps':
      return 'A lap was not clean: grass, contact or a cut voided the medal.';
    case 'track-limits':
      return 'A track-limit warning voided the medal for this run.';
    case 'incomplete':
      return 'The stint was not completed, so no medal was awarded.';
    default:
      return '';
  }
}
