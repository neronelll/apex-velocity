/**
 * Daily trial generation.
 *
 * One challenge per calendar day. Everything is derived from the date key
 * with a small deterministic hash, so every device that opens the same day
 * gets the same circuit, car, category and modifiers — no network needed.
 */

import type { TrialCategory, TrialDef, TrialMedals } from '../data/trials';
import {
  TRIAL_CATEGORIES,
  buildMedals,
  createTrial,
  metricForCategory,
  metricHigherIsBetter,
  rewardTiers,
  TRACK_LENGTH_M,
} from '../data/trials';
import { CARS, getCar } from '../data/cars';
import { TRACKS, getTrack } from '../data/tracks';
import { Rng } from '../utils/math';

export type DailyModifierId = 'pressure' | 'clean-sweep' | 'limitless' | 'long-haul';

export interface DailyModifierDef {
  id: DailyModifierId;
  name: string;
  description: string;
  /** Reward multiplier applied on top of the daily bonus. */
  rewardMult: number;
  /** > 1 makes the medal targets harder for every metric. */
  difficulty: number;
  /** Requires clean laps on every counted lap. */
  requireClean?: boolean;
  /** Any track-limit warning voids the medal. */
  requireNoPenalty?: boolean;
  /** Adds laps to the stint (targets are rebuilt for the longer run). */
  extraLaps?: number;
}

export const DAILY_MODIFIERS: DailyModifierDef[] = [
  {
    id: 'pressure',
    name: 'PRESSURE',
    description: 'Medal targets are 5% stricter.',
    rewardMult: 1.2,
    difficulty: 1.05,
  },
  {
    id: 'clean-sweep',
    name: 'CLEAN SWEEP',
    description: 'Every lap must be clean: no grass, no contact, no cuts.',
    rewardMult: 1.25,
    difficulty: 1,
    requireClean: true,
  },
  {
    id: 'limitless',
    name: 'NO LIMITS',
    description: 'Any track-limit warning voids the medal.',
    rewardMult: 1.15,
    difficulty: 1,
    requireNoPenalty: true,
  },
  {
    id: 'long-haul',
    name: 'LONG HAUL',
    description: 'One extra lap, bigger pay-out.',
    rewardMult: 1.3,
    difficulty: 1,
    extraLaps: 1,
  },
];

const MODIFIER_MAP = new Map<DailyModifierId, DailyModifierDef>(
  DAILY_MODIFIERS.map((m) => [m.id, m]),
);

export function getDailyModifier(id: string): DailyModifierDef | null {
  return MODIFIER_MAP.get(id as DailyModifierId) ?? null;
}

/** Daily events pay a flat bonus over the regular trial rewards. */
export const DAILY_REWARD_BONUS = 1.6;
/** Daily events run one step shorter than the full trials. */
const DAILY_LAPS: Record<TrialCategory, number[]> = {
  drift: [2],
  time: [2, 3],
  speed: [2],
  clean: [1, 2],
};

const DAILY_CARS: Record<TrialCategory, string[]> = {
  drift: ['nightowl', 'gecko', 'kodiak', 'zephyr'],
  time: ['vipr', 'wasp', 'titan', 'gecko'],
  speed: ['bolide', 'meridian', 'nightowl'],
  clean: ['vipr', 'kodiak', 'wasp'],
};

const DAILY_NAMES: Record<TrialCategory, string[]> = {
  drift: ['DAILY SLIDE', 'SIDEWAYS SPECIAL', 'DAILY DRIFT'],
  time: ['DAILY SPRINT', 'CLOCK RUN', 'DAILY TIME ATTACK'],
  speed: ['DAILY FLYER', 'TOP SPEED SPECIAL', 'DAILY SPEED RUN'],
  clean: ['DAILY CLEAN RUN', 'PERFECT LINE', 'NO MISTAKES'],
};

// ---------------------------------------------------------------- date keys

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Local calendar date as YYYY-MM-DD. */
export function dateKeyFor(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** True for a valid YYYY-MM-DD calendar date. */
export function isValidDateKey(key: unknown): key is string {
  if (typeof key !== 'string' || !DATE_KEY_RE.test(key)) return false;
  const [y, m, d] = key.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(y, m - 1, d);
  return probe.getFullYear() === y && probe.getMonth() === m - 1 && probe.getDate() === d;
}

/** Local midnight of the day after `key`, as a timestamp in ms. */
export function nextResetAt(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d + 1, 0, 0, 0, 0).getTime();
}

/** Milliseconds until the next daily reset (local midnight). */
export function msUntilReset(now: Date): number {
  return Math.max(0, nextResetAt(dateKeyFor(now)) - now.getTime());
}

/** The date key of the day before `key`. */
export function previousDateKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return dateKeyFor(new Date(y, m - 1, d - 1));
}

/** True when `key` is exactly the day after `previousKey`. */
export function isNextDay(previousKey: string, key: string): boolean {
  return isValidDateKey(previousKey) && isValidDateKey(key) && previousDateKey(key) === previousKey;
}

/** Human countdown like "7h 12m" or "14m". */
export function formatResetCountdown(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0) return `${hours}h ${String(rest).padStart(2, '0')}m`;
  return `${rest}m`;
}

// ---------------------------------------------------------------- generation

/** FNV-1a 32-bit hash of a string. */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Scale medal thresholds by a difficulty factor (>1 = harder). */
export function scaleMedals(medals: TrialMedals, higherIsBetter: boolean, difficulty: number): TrialMedals {
  const factor = higherIsBetter ? difficulty : 1 / difficulty;
  const round = (v: number): number => Math.round(v * factor);
  return { bronze: round(medals.bronze), silver: round(medals.silver), gold: round(medals.gold) };
}

export interface DailyPlan {
  dateKey: string;
  category: TrialCategory;
  trackId: string;
  carId: string;
  laps: number;
  modifiers: DailyModifierId[];
}

/** Deterministic plan for a date key: category, circuit, car, laps, modifiers. */
export function dailyPlanFor(dateKey: string): DailyPlan {
  const rng = new Rng(hashString(`apex-daily:${dateKey}`));
  const category = rng.pick(TRIAL_CATEGORIES);
  const track = rng.pick(TRACKS);
  const cars = DAILY_CARS[category];
  const carId = rng.pick(cars);
  const laps = rng.pick(DAILY_LAPS[category]);

  // One modifier always; a second one on half of the days.
  const first = rng.pick(DAILY_MODIFIERS);
  const modifiers: DailyModifierId[] = [first.id];
  if (rng.chance(0.5)) {
    const pool = DAILY_MODIFIERS.filter((m) => m.id !== first.id && !(first.requireClean && m.requireClean));
    const second = rng.pick(pool);
    if (second) modifiers.push(second.id);
  }
  return { dateKey, category, trackId: track.id, carId, laps, modifiers };
}

const dailyCache = new Map<string, TrialDef>();

/** Build (and cache) the daily trial for a date key. Invalid keys return null. */
export function buildDailyTrial(dateKey: string): TrialDef | null {
  if (!isValidDateKey(dateKey)) return null;
  const cached = dailyCache.get(dateKey);
  if (cached) return cached;

  const plan = dailyPlanFor(dateKey);
  const mods = plan.modifiers.map((id) => getDailyModifier(id)).filter((m): m is DailyModifierDef => !!m);
  const extraLaps = mods.reduce((sum, m) => sum + (m.extraLaps ?? 0), 0);
  const laps = plan.laps + extraLaps;
  const category = plan.category;
  const metric = metricForCategory(category);
  const rng = new Rng(hashString(`apex-daily-name:${dateKey}`));
  const name = rng.pick(DAILY_NAMES[category]);

  const required = mods.some((m) => m.requireClean) || category === 'clean';
  // When the run must be clean, targets are built with a little slack: a
  // spotless lap is usually a touch slower than a ragged one.
  const cleanSlack = required && category !== 'clean' ? 1.04 : 1;
  let medals = buildMedals(category, plan.trackId, plan.carId, laps);
  if (cleanSlack !== 1) {
    medals = {
      bronze: Math.round(medals.bronze * cleanSlack),
      silver: Math.round(medals.silver * cleanSlack),
      gold: Math.round(medals.gold * cleanSlack),
    };
  }
  const difficulty = mods.reduce((max, m) => Math.max(max, m.difficulty), 1);
  medals = scaleMedals(medals, metricHigherIsBetter(metric), difficulty);

  const rewardMult = DAILY_REWARD_BONUS * mods.reduce((mult, m) => mult * m.rewardMult, 1);
  const baseReward = rewardTiers(laps);
  const reward = {
    bronze: Math.round((baseReward.bronze * rewardMult) / 10) * 10,
    silver: Math.round((baseReward.silver * rewardMult) / 10) * 10,
    gold: Math.round((baseReward.gold * rewardMult) / 10) * 10,
  };

  const track = getTrack(plan.trackId);
  const car = getCar(plan.carId);
  const modText = mods.map((m) => m.name).join(' + ');
  const def: TrialDef = {
    id: `daily-${dateKey}`,
    name,
    category,
    trackId: plan.trackId,
    carId: plan.carId,
    laps,
    metric,
    medals,
    reward,
    brief: `Daily challenge for ${dateKey}: ${track.name} in the ${car.name}. ${modText ? `Modifiers: ${modText}.` : ''}`.trim(),
    tip: dailyTip(category, plan.carId, required),
    daily: true,
    modifiers: plan.modifiers,
  };
  // Clean requirements can come from the category itself or a modifier.
  // createTrial only sets the flag for the clean category, so apply it here.
  if (required) def.requireClean = true;
  if (mods.some((m) => m.requireNoPenalty)) def.requireNoPenalty = true;
  dailyCache.set(dateKey, def);
  return def;
}

function dailyTip(category: TrialCategory, carId: string, clean: boolean): string {
  if (clean && category !== 'clean') {
    return 'No medal without a spotless run: stay on the tarmac and keep the bodywork clear of rivals.';
  }
  switch (category) {
    case 'drift':
      return `Chain your slides in the ${getCar(carId).name} and let the chain multiplier build before banking.`;
    case 'speed':
      return `Find the longest straight, keep the wheel straight and use nitro for the top end.`;
    case 'clean':
      return 'Brake early, turn once and leave the kerbs alone. Clean beats brave.';
    default:
      return 'Smooth inputs, early exits and nitro on the straights: every tenth counts.';
  }
}

/** The daily trial for a Date (defaults to now). */
export function dailyTrialFor(date: Date = new Date()): TrialDef {
  const key = dateKeyFor(date);
  const def = buildDailyTrial(key);
  if (def) return def;
  // Unreachable for a real Date, kept typed for safety.
  return createTrial({
    id: `daily-${key}`, name: 'DAILY TRIAL', category: 'time',
    trackId: TRACKS[0].id, carId: CARS[0].id, laps: 2,
    brief: 'Daily challenge.', tip: 'Drive clean.',
  });
}

/** All known car ids used by daily generation (kept for tests / tooling). */
export const DAILY_CAR_IDS: string[] = [...new Set(Object.values(DAILY_CARS).flat())];

/** Track id sanity check for a daily plan (kept for tests). */
export function dailyTrackExists(trackId: string): boolean {
  return TRACK_SCAN(trackId);
}

function TRACK_SCAN(trackId: string): boolean {
  return TRACKS.some((t) => t.id === trackId) && (TRACK_LENGTH_M[trackId] ?? 0) > 0;
}
