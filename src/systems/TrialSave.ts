/**
 * Apex Trials save data: stored shape plus the single load-boundary sanitiser.
 *
 * The trials blob lives under SaveData.trials. Everything read from disk is
 * clamped or dropped here, so the rest of the trial code can trust its shape.
 */

import { isMedalTier, type MedalTier } from '../data/trials';
import { isValidDateKey } from './DailyTrials';

export const TRIAL_SAVE_VERSION = 1;
export const TRIAL_HISTORY_LIMIT = 20;
export const DAILY_RESULTS_LIMIT = 120;

export interface TrialRecord {
  /** Best medal earned so far. */
  medal: MedalTier;
  /** Best metric value (lowest time or highest score/speed). 0 when unset. */
  metric: number;
  /** Money already paid for this trial (the best medal's reward). */
  paid: number;
  /** Completed attempts, medal or not. */
  attempts: number;
  /** Timestamp of the first medal run. */
  firstCompletedAt?: number;
  /** Timestamp of the latest attempt. */
  updatedAt?: number;
}

export interface DailyTrialResult {
  medal: MedalTier;
  paid: number;
}

export interface DailyState {
  /** Date key of the latest day with a medal run. */
  lastCompletedDate?: string;
  /** Current streak of consecutive completed days ending at lastCompletedDate. */
  streak: number;
  bestStreak: number;
  totalCompleted: number;
  /** Per-date best result, capped to the newest DAILY_RESULTS_LIMIT days. */
  results: Record<string, DailyTrialResult>;
}

export interface TrialHistoryEntry {
  trialId: string;
  medal: MedalTier;
  metric: number;
  /** Timestamp in ms. */
  at: number;
  daily: boolean;
}

export interface TrialSaveData {
  version: number;
  records: Record<string, TrialRecord>;
  daily: DailyState;
  history: TrialHistoryEntry[];
}

export function emptyDailyState(): DailyState {
  return { streak: 0, bestStreak: 0, totalCompleted: 0, results: {} };
}

export function emptyTrialSave(): TrialSaveData {
  return { version: TRIAL_SAVE_VERSION, records: {}, daily: emptyDailyState(), history: [] };
}

const TRIAL_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_ATTEMPTS = 1_000_000;
const MAX_PAID = 10_000_000;
const MAX_METRIC = 1_000_000_000;
const MAX_TIMESTAMP = 4_102_444_800_000; // 2100-01-01

/** Sanitize a trial id or date-like key; returns null when unusable. */
export function sanitizeTrialId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toLowerCase();
  return TRIAL_ID_RE.test(id) ? id : null;
}

function finiteNumber(raw: unknown): number | null {
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value)) return null;
  return value;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const value = finiteNumber(raw);
  if (value === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeTimestamp(raw: unknown): number | undefined {
  const value = finiteNumber(raw);
  if (value === null || value <= 0 || value > MAX_TIMESTAMP) return undefined;
  return Math.round(value);
}

function sanitizeRecord(raw: unknown): TrialRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const medal: MedalTier = isMedalTier(src.medal) ? src.medal : 'none';
  const metricValue = finiteNumber(src.metric);
  const metric = metricValue !== null && metricValue > 0 ? Math.min(MAX_METRIC, metricValue) : 0;
  const record: TrialRecord = {
    medal,
    metric,
    paid: clampInt(src.paid, 0, MAX_PAID, 0),
    attempts: clampInt(src.attempts, 0, MAX_ATTEMPTS, 0),
  };
  const first = sanitizeTimestamp(src.firstCompletedAt);
  if (first !== undefined) record.firstCompletedAt = first;
  const updated = sanitizeTimestamp(src.updatedAt);
  if (updated !== undefined) record.updatedAt = updated;
  // A medal without a metric cannot be trusted; drop the medal claim.
  if (record.medal !== 'none' && record.metric === 0) {
    record.medal = 'none';
    record.paid = 0;
  }
  return record;
}

function sanitizeRecords(raw: unknown): Record<string, TrialRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, TrialRecord> = {};
  for (const [rawId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const id = sanitizeTrialId(rawId);
    if (!id) continue;
    const record = sanitizeRecord(entry);
    if (record) out[id] = record;
  }
  return out;
}

function sanitizeDailyResults(raw: unknown): Record<string, DailyTrialResult> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, DailyTrialResult]> = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidDateKey(key)) continue;
    if (!value || typeof value !== 'object') continue;
    const src = value as Record<string, unknown>;
    const medal: MedalTier = isMedalTier(src.medal) ? src.medal : 'none';
    const paid = clampInt(src.paid, 0, MAX_PAID, 0);
    if (medal === 'none' && paid === 0) continue;
    entries.push([key, { medal, paid: medal === 'none' ? 0 : paid }]);
  }
  // Newest days first; keys sort lexicographically for YYYY-MM-DD.
  entries.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  const out: Record<string, DailyTrialResult> = {};
  for (const [key, result] of entries.slice(0, DAILY_RESULTS_LIMIT)) out[key] = result;
  return out;
}

function sanitizeDaily(raw: unknown): DailyState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyDailyState();
  const src = raw as Record<string, unknown>;
  const results = sanitizeDailyResults(src.results);
  const state: DailyState = {
    streak: clampInt(src.streak, 0, 100_000, 0),
    bestStreak: clampInt(src.bestStreak, 0, 100_000, 0),
    totalCompleted: clampInt(src.totalCompleted, 0, MAX_ATTEMPTS, 0),
    results,
  };
  if (isValidDateKey(src.lastCompletedDate)) state.lastCompletedDate = src.lastCompletedDate;
  if (state.bestStreak < state.streak) state.bestStreak = state.streak;
  // A streak without a date cannot be continued; keep the count as history.
  if (!state.lastCompletedDate && state.streak > 0) {
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.streak = 0;
  }
  return state;
}

function sanitizeHistoryEntry(raw: unknown): TrialHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const trialId = sanitizeTrialId(src.trialId);
  if (!trialId) return null;
  const medal: MedalTier = isMedalTier(src.medal) ? src.medal : 'none';
  const metricValue = finiteNumber(src.metric);
  const metric = metricValue !== null && metricValue > 0 ? Math.min(MAX_METRIC, metricValue) : 0;
  const at = sanitizeTimestamp(src.at) ?? 0;
  return { trialId, medal, metric, at, daily: src.daily === true || trialId.startsWith('daily-') };
}

function sanitizeHistory(raw: unknown): TrialHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: TrialHistoryEntry[] = [];
  for (const entry of raw) {
    const clean = sanitizeHistoryEntry(entry);
    if (clean) out.push(clean);
    if (out.length >= TRIAL_HISTORY_LIMIT) break;
  }
  return out;
}

/** Merge any stored (or missing/corrupt) trials blob into a trustworthy shape. */
export function sanitizeTrialSave(raw: unknown): TrialSaveData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyTrialSave();
  const src = raw as Record<string, unknown>;
  return {
    version: TRIAL_SAVE_VERSION,
    records: sanitizeRecords(src.records),
    daily: sanitizeDaily(src.daily),
    history: sanitizeHistory(src.history),
  };
}

/** True when no trial has been started yet. */
export function isTrialSaveEmpty(data: TrialSaveData): boolean {
  return (
    Object.keys(data.records).length === 0 &&
    data.history.length === 0 &&
    data.daily.totalCompleted === 0
  );
}
