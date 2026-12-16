/**
 * Event regulations (31.04): separate Arcade and Circuit rulesets.
 *
 * Each event declares a RulesetId ('arcade' | 'circuit') that fixes:
 *  - drift (handbrake drift, drift-to-nitro charging, drift score)
 *  - nitro (boost activation, slipstream boost charge)
 *  - assists (allowed profiles, auto-gas, steering assist, max brake assist)
 *  - trackLimits (off-track threshold, warnings, time penalty, lap invalidation)
 *  - recovery (allowed, time penalty, cooldown)
 *  - penalties (enabled, corner-cut / collision / recovery penalty ms)
 *
 * Replays and records carry their ruleset so incompatible regulations never
 * mix, while legacy records and replays without an explicit ruleset remain
 * readable as 'arcade'.
 */

import type { AssistProfile, CarInput, GameSettings, RulesetId } from '../types';
import { Track } from '../world/Track';

export const RULESET_VERSION = 'apex-rules@1';

export interface DriftRules {
  /** Whether arcade handbrake drift is permitted. */
  allowed: boolean;
  /** Whether sliding charges the nitro tank. */
  boostCharge: boolean;
  /** Multiplier for arcade drift score (0 = disabled). */
  scoreMultiplier: number;
}

export interface NitroRules {
  /** Whether nitro boost may be activated. */
  allowed: boolean;
  /** Whether slipstream refills nitro. */
  slipstreamCharge: boolean;
}

export interface AssistRules {
  allowedProfiles: readonly AssistProfile[];
  allowAutoGas: boolean;
  allowSteeringAssist: boolean;
  maxBrakeAssist: 'off' | 'low' | 'high';
}

export interface TrackLimitRules {
  mode: 'relaxed' | 'strict';
  /** Metres past the outer kerb edge before an excursion is flagged. */
  maxOffTrackM: number;
  /** Free warnings before a time penalty is added (0 = no penalties). */
  warningsBeforePenalty: number;
  /** Time penalty in ms added per off-track violation past warnings. */
  offTrackPenaltyMs: number;
  /** Whether an off-track excursion invalidates the current lap for records. */
  invalidateLapOnOffTrack: boolean;
}

export interface RecoveryRules {
  allowed: boolean;
  /** Time penalty in ms added when recovery repositions the car. */
  penaltyMs: number;
  /** Minimum seconds between manual/auto recoveries. */
  minCooldownSec: number;
}

export interface PenaltyRules {
  enabled: boolean;
  cornerCutPenaltyMs: number;
  collisionPenaltyMs: number;
  recoveryPenaltyMs: number;
}

export interface EventRuleset {
  id: RulesetId;
  version: string;
  label: string;
  drift: DriftRules;
  nitro: NitroRules;
  assists: AssistRules;
  trackLimits: TrackLimitRules;
  recovery: RecoveryRules;
  penalties: PenaltyRules;
}

export const RULESETS: Record<RulesetId, EventRuleset> = {
  arcade: {
    id: 'arcade',
    version: RULESET_VERSION,
    label: 'Arcade',
    drift: {
      allowed: true,
      boostCharge: true,
      scoreMultiplier: 1,
    },
    nitro: {
      allowed: true,
      slipstreamCharge: true,
    },
    assists: {
      allowedProfiles: ['comfort', 'sport', 'pure'],
      allowAutoGas: true,
      allowSteeringAssist: true,
      maxBrakeAssist: 'high',
    },
    trackLimits: {
      mode: 'relaxed',
      maxOffTrackM: 2.5,
      warningsBeforePenalty: 0,
      offTrackPenaltyMs: 0,
      invalidateLapOnOffTrack: false,
    },
    recovery: {
      allowed: true,
      penaltyMs: 0,
      minCooldownSec: 2.0,
    },
    penalties: {
      enabled: false,
      cornerCutPenaltyMs: 0,
      collisionPenaltyMs: 0,
      recoveryPenaltyMs: 0,
    },
  },
  circuit: {
    id: 'circuit',
    version: RULESET_VERSION,
    label: 'Circuit',
    drift: {
      allowed: false,
      boostCharge: false,
      scoreMultiplier: 0,
    },
    nitro: {
      allowed: false,
      slipstreamCharge: false,
    },
    assists: {
      allowedProfiles: ['sport', 'pure'],
      allowAutoGas: false,
      allowSteeringAssist: false,
      maxBrakeAssist: 'low',
    },
    trackLimits: {
      mode: 'strict',
      maxOffTrackM: 0.35,
      warningsBeforePenalty: 2,
      offTrackPenaltyMs: 2500,
      invalidateLapOnOffTrack: true,
    },
    recovery: {
      allowed: true,
      penaltyMs: 3000,
      minCooldownSec: 5.0,
    },
    penalties: {
      enabled: true,
      cornerCutPenaltyMs: 2500,
      collisionPenaltyMs: 1500,
      recoveryPenaltyMs: 3000,
    },
  },
};

export const DEFAULT_RULESET: RulesetId = 'arcade';

export function isRulesetId(value: unknown): value is RulesetId {
  return value === 'arcade' || value === 'circuit';
}

export function resolveRuleset(id?: RulesetId | null): EventRuleset {
  return isRulesetId(id) ? RULESETS[id] : RULESETS[DEFAULT_RULESET];
}

export function rulesCompatible(a: RulesetId, b: RulesetId): boolean {
  return a === b;
}

const BRAKE_RANK: Record<'off' | 'low' | 'high', number> = { off: 0, low: 1, high: 2 };

/**
 * Return a copy of `settings` clamped to what `ruleset` permits.
 * Does not mutate the saved user preferences.
 */
export function clampSettingsForRuleset(
  settings: GameSettings,
  ruleset: EventRuleset,
): GameSettings {
  const a = ruleset.assists;
  const maxBrakeRank = BRAKE_RANK[a.maxBrakeAssist];
  const currentBrakeRank = BRAKE_RANK[settings.brakeAssist];
  const brakeAssist: 'off' | 'low' | 'high' =
    currentBrakeRank <= maxBrakeRank ? settings.brakeAssist : a.maxBrakeAssist;

  let assistProfile = settings.assistProfile;
  if (assistProfile && !a.allowedProfiles.includes(assistProfile)) {
    assistProfile = a.allowedProfiles[0] ?? 'pure';
  }

  return {
    ...settings,
    autoGas: a.allowAutoGas ? settings.autoGas : false,
    steeringAssist: a.allowSteeringAssist ? settings.steeringAssist : false,
    brakeAssist,
    assistProfile,
  };
}

/**
 * Enforce event input regulations (drift handbrake & nitro boost).
 */
export function sanitizeInputForRuleset(input: CarInput, ruleset: EventRuleset): CarInput {
  const handbrake = ruleset.drift.allowed ? input.handbrake : false;
  const boost = ruleset.nitro.allowed ? input.boost : false;
  if (handbrake === input.handbrake && boost === input.boost) return input;
  return { ...input, handbrake, boost };
}

export interface TrackLimitStatus {
  warnings: number;
  violations: number;
  penaltyMs: number;
  lapInvalidated: boolean;
  offTrack: boolean;
}

export interface TrackLimitEvent {
  kind: 'warning' | 'penalty' | 'recovery-penalty' | 'collision-penalty';
  penaltyMs: number;
  warnings: number;
  violations: number;
  lapInvalidated: boolean;
}

/**
 * Per-racer track-limits and penalty tracker.
 * In 'arcade' mode (penalties disabled, invalidateLapOnOffTrack false),
 * excursions never add warnings, penalties, or lap invalidations.
 */
export class TrackLimitsTracker {
  readonly ruleset: EventRuleset;
  private states = new Map<number, TrackLimitStatus>();

  constructor(ruleset: EventRuleset) {
    this.ruleset = ruleset;
  }

  status(racerId: number): TrackLimitStatus {
    let s = this.states.get(racerId);
    if (!s) {
      s = { warnings: 0, violations: 0, penaltyMs: 0, lapInvalidated: false, offTrack: false };
      this.states.set(racerId, s);
    }
    return s;
  }

  /** Called when a racer begins a new lap (clears lap invalidation, keeps race penalties/warnings). */
  onNewLap(racerId: number): void {
    const s = this.status(racerId);
    s.lapInvalidated = false;
    s.offTrack = false;
  }

  /**
   * Observe one simulation step for `racerId`.
   * Returns a TrackLimitEvent when a new off-track excursion triggers a warning or penalty.
   */
  observe(racerId: number, track: Track, lateral: number, speedMs: number): TrackLimitEvent | null {
    const limits = this.ruleset.trackLimits;
    const s = this.status(racerId);
    const kerbOuter = track.halfWidth + Track.KERB_W;
    const enterLimit = kerbOuter + limits.maxOffTrackM;
    // Hysteresis: return inside kerb outer edge to clear the current excursion.
    const exitLimit = kerbOuter;
    const absLat = Math.abs(lateral);

    if (absLat <= exitLimit) {
      s.offTrack = false;
      return null;
    }

    if (absLat <= enterLimit || speedMs < 2) {
      return null;
    }

    if (s.offTrack) return null;
    s.offTrack = true;

    if (!this.ruleset.penalties.enabled && !limits.invalidateLapOnOffTrack) {
      return null;
    }

    if (limits.invalidateLapOnOffTrack) {
      s.lapInvalidated = true;
    }

    if (!this.ruleset.penalties.enabled) {
      return {
        kind: 'warning',
        penaltyMs: 0,
        warnings: s.warnings,
        violations: s.violations,
        lapInvalidated: s.lapInvalidated,
      };
    }

    if (s.warnings < limits.warningsBeforePenalty) {
      s.warnings += 1;
      return {
        kind: 'warning',
        penaltyMs: 0,
        warnings: s.warnings,
        violations: s.violations,
        lapInvalidated: s.lapInvalidated,
      };
    }

    s.violations += 1;
    const added = limits.offTrackPenaltyMs;
    s.penaltyMs += added;
    return {
      kind: 'penalty',
      penaltyMs: added,
      warnings: s.warnings,
      violations: s.violations,
      lapInvalidated: s.lapInvalidated,
    };
  }

  /** Apply a recovery time penalty if configured by the ruleset. */
  applyRecoveryPenalty(racerId: number): TrackLimitEvent | null {
    const ms = this.ruleset.recovery.penaltyMs;
    if (!this.ruleset.penalties.enabled || ms <= 0) return null;
    const s = this.status(racerId);
    s.violations += 1;
    s.penaltyMs += ms;
    if (this.ruleset.trackLimits.invalidateLapOnOffTrack) s.lapInvalidated = true;
    return {
      kind: 'recovery-penalty',
      penaltyMs: ms,
      warnings: s.warnings,
      violations: s.violations,
      lapInvalidated: s.lapInvalidated,
    };
  }

  /** Apply a collision time penalty if configured by the ruleset. */
  applyCollisionPenalty(racerId: number): TrackLimitEvent | null {
    const ms = this.ruleset.penalties.collisionPenaltyMs;
    if (!this.ruleset.penalties.enabled || ms <= 0) return null;
    const s = this.status(racerId);
    s.violations += 1;
    s.penaltyMs += ms;
    return {
      kind: 'collision-penalty',
      penaltyMs: ms,
      warnings: s.warnings,
      violations: s.violations,
      lapInvalidated: s.lapInvalidated,
    };
  }
}

/**
 * Build a deterministic rules-profile string for record & ghost bucketing.
 * Prefixes with the ruleset id ('arcade' | 'circuit') so records from
 * incompatible regulations never mix.
 */
export function buildRulesProfile(
  rulesetId: RulesetId,
  opts: {
    difficulty?: string;
    career?: boolean;
    timeTrial?: boolean;
    settings?: Pick<GameSettings, 'autoGas' | 'steeringAssist' | 'brakeAssist'>;
  },
): string {
  const parts: string[] = [rulesetId];
  if (opts.career) parts.push('career');
  if (opts.timeTrial) parts.push('timetrial');
  parts.push(opts.difficulty ?? 'pro');
  if (opts.settings) {
    const effective = clampSettingsForRuleset(
      {
        autoGas: opts.settings.autoGas,
        steeringAssist: opts.settings.steeringAssist,
        brakeAssist: opts.settings.brakeAssist,
        quality: 'auto',
        ghost: true,
        speedFx: true,
        showFps: false,
      },
      resolveRuleset(rulesetId),
    );
    if (effective.autoGas) parts.push('autogas');
    if (effective.steeringAssist) parts.push('steerassist');
    if (effective.brakeAssist !== 'off') parts.push(`brake-${effective.brakeAssist}`);
  }
  return parts.join('+');
}

/** Extract the ruleset id from a rulesProfile string; legacy profiles without prefix map to 'arcade'. */
export function rulesetFromProfile(rulesProfile?: string): RulesetId {
  if (!rulesProfile) return 'arcade';
  if (rulesProfile === 'circuit' || rulesProfile.startsWith('circuit+')) return 'circuit';
  return 'arcade';
}
