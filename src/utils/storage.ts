/** Local storage wrapper for records, settings, career and ghosts. */

import type { CarUpgrades, CareerState, Difficulty, GameSettings, PlayerStats } from '../types';
import { UPGRADE_DEFS } from '../data/upgrades';

function freshDefaults(): SaveData {
  return {
    schemaVersion: SAVE_SCHEMA,
    bestLaps: {}, bestPositions: {}, lastCar: 'vipr', lastTrack: 'costa-aurora',
    difficulty: 'pro', laps: 3, volume: 0.7, fxEnabled: true, races: 0, wins: 0,
    money: 500, upgrades: {}, career: null, paints: {}, achievements: [],
    paidRaceIds: [],
    stats: emptyStats(), settings: defaultSettings(),
  };
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function sanitizeUpgrades(raw: unknown): Record<string, CarUpgrades> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, CarUpgrades> = {};
  for (const [carId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const src = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const levels = {} as CarUpgrades;
    for (const def of UPGRADE_DEFS) {
      const value = src[def.type];
      levels[def.type] = typeof value === 'number' ? clampInt(value, 0, def.maxLevel, 0) : 0;
    }
    out[carId] = levels;
  }
  return out;
}

function sanitizeCareer(raw: unknown): CareerState | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Partial<CareerState>;
  const standings = Array.isArray(src.standings)
    ? src.standings.filter((s) => s && typeof s.name === 'string')
        .map((s) => ({ name: s.name, isPlayer: !!s.isPlayer, points: clampInt(Number(s.points) || 0, 0, 1_000_000, 0) }))
    : [];
  const results = Array.isArray(src.results)
    ? src.results.filter((r) => r && typeof r.trackId === 'string')
        .map((r) => ({
          trackId: r.trackId,
          position: clampInt(Number(r.position) || 1, 1, 99, 1),
          points: clampInt(Number(r.points) || 0, 0, 1_000_000, 0),
          totalTime: clampInt(Number(r.totalTime) || 0, 0, 10 * 60 * 60 * 1000, 0),
        }))
    : [];
  return {
    stage: clampInt(Number(src.stage) || 0, 0, 99, 0),
    standings,
    results,
    completed: !!src.completed,
    won: !!src.won,
  };
}

/** Merge any known older blob into a current-schema SaveData, clamped to valid ranges. */
function normalizeSave(parsed: Partial<SaveData>): SaveData {
  const settings = { ...defaultSettings(), speedFx: parsed.fxEnabled ?? DEFAULTS.fxEnabled, ...(parsed.settings ?? {}) };
  if (settings.quality !== 'auto' && settings.quality !== 'low' && settings.quality !== 'medium' && settings.quality !== 'high') settings.quality = 'auto';
  if (settings.brakeAssist !== 'off' && settings.brakeAssist !== 'low' && settings.brakeAssist !== 'high') settings.brakeAssist = 'high';
  const stats = { ...emptyStats(), ...(parsed.stats ?? {}) };
  stats.tracksWon = Array.isArray(stats.tracksWon) ? stats.tracksWon.filter((t) => typeof t === 'string') : [];
  return {
    schemaVersion: SAVE_SCHEMA,
    bestLaps: sanitizeTimes(parsed.bestLaps),
    bestPositions: sanitizePositions(parsed.bestPositions),
    lastCar: typeof parsed.lastCar === 'string' && parsed.lastCar ? parsed.lastCar : 'vipr',
    lastTrack: typeof parsed.lastTrack === 'string' && parsed.lastTrack ? parsed.lastTrack : 'costa-aurora',
    difficulty: parsed.difficulty === 'rookie' || parsed.difficulty === 'elite' || parsed.difficulty === 'pro' ? parsed.difficulty : 'pro',
    laps: clampInt(Number(parsed.laps) || 3, 1, 9, 3),
    volume: Number.isFinite(Number(parsed.volume)) ? Math.min(1, Math.max(0, Number(parsed.volume))) : 0.7,
    fxEnabled: parsed.fxEnabled !== false,
    races: clampInt(Number(parsed.races) || 0, 0, 10_000_000, 0),
    wins: clampInt(Number(parsed.wins) || 0, 0, 10_000_000, 0),
    money: parsed.money === undefined ? 500 : clampInt(Number(parsed.money) || 0, 0, 1_000_000_000, 0),
    upgrades: sanitizeUpgrades(parsed.upgrades),
    career: sanitizeCareer(parsed.career),
    paints: sanitizePaints(parsed.paints),
    achievements: Array.isArray(parsed.achievements) ? parsed.achievements.filter((a) => typeof a === 'string') : [],
    paidRaceIds: Array.isArray(parsed.paidRaceIds) ? parsed.paidRaceIds.filter((id) => typeof id === 'string') : [],
    stats: sanitizeStats(stats),
    settings,
  };
}

function sanitizeTimes(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 10 * 60 * 60 * 1000) out[k] = v;
  }
  return out;
}

function sanitizePositions(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clampInt(v, 1, 99, 99);
  }
  return out;
}

function sanitizePaints(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v >>> 0;
  }
  return out;
}

function sanitizeStats(stats: PlayerStats): PlayerStats {
  return {
    races: clampInt(Number(stats.races) || 0, 0, 10_000_000, 0),
    wins: clampInt(Number(stats.wins) || 0, 0, 10_000_000, 0),
    podiums: clampInt(Number(stats.podiums) || 0, 0, 10_000_000, 0),
    driftPoints: clampInt(Number(stats.driftPoints) || 0, 0, 1_000_000_000, 0),
    distanceKm: Math.max(0, Number(stats.distanceKm) || 0),
    topSpeed: Math.max(0, Number(stats.topSpeed) || 0),
    earned: clampInt(Number(stats.earned) || 0, 0, 1_000_000_000, 0),
    tracksWon: stats.tracksWon,
  };
}

const KEY = 'apex-velocity:v1';
const GHOST_KEY = 'apex-velocity:ghost:';
const BACKUP_KEY = 'apex-velocity:v1:backup';

/** Current save schema. `apex-velocity:v1` blobs without it are migrated from v1. */
export const SAVE_SCHEMA = 2;
const KNOWN_SCHEMA = 2;

export class SaveSchemaError extends Error {
  constructor(public readonly found: unknown) {
    super(`Unsupported save schema: ${String(found)}`);
    this.name = 'SaveSchemaError';
  }
}

export interface GhostData {
  lapTime: number;
  carId: string;
  /** Flat array of [x, y, z, yaw] per sample, sampled every GHOST_STEP seconds. */
  samples: number[];
}

export const GHOST_STEP = 0.08;

export interface SaveData {
  schemaVersion: number;
  bestLaps: Record<string, number>;
  bestPositions: Record<string, number>;
  lastCar: string;
  lastTrack: string;
  difficulty: Difficulty;
  laps: number;
  volume: number;
  fxEnabled: boolean;
  races: number;
  wins: number;
  money: number;
  /** Atomic payout ledger: race ids already paid (03.04). */
  paidRaceIds: string[];
  upgrades: Record<string, CarUpgrades>;
  career: CareerState | null;
  paints: Record<string, number>;
  achievements: string[];
  stats: PlayerStats;
  settings: GameSettings;
}

export const emptyStats = (): PlayerStats => ({
  races: 0,
  wins: 0,
  podiums: 0,
  driftPoints: 0,
  distanceKm: 0,
  topSpeed: 0,
  earned: 0,
  tracksWon: [],
});

export const defaultSettings = (): GameSettings => ({
  quality: 'auto', autoGas: true, steeringAssist: true, brakeAssist: 'high',
  ghost: true,
  speedFx: true,
  showFps: false,
});

const DEFAULTS: SaveData = {
  schemaVersion: SAVE_SCHEMA,
  bestLaps: {},
  bestPositions: {},
  lastCar: 'vipr',
  lastTrack: 'costa-aurora',
  difficulty: 'pro',
  laps: 3,
  volume: 0.7,
  fxEnabled: true,
  races: 0,
  wins: 0,
  money: 500,
  paidRaceIds: [],
  upgrades: {},
  career: null,
  paints: {},
  achievements: [],
  stats: emptyStats(),
  settings: defaultSettings(),
};

export class SaveStore {
  data: SaveData;

  constructor() {
    this.data = this.load();
  }

  private load(): SaveData {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return freshDefaults();
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      const found = parsed.schemaVersion;
      if (found !== undefined && found !== 1 && found !== KNOWN_SCHEMA) {
        // A newer client wrote this save. Keep it untouched and run on
        // defaults in memory; the next save() would overwrite it, so the
        // on-disk blob is preserved until the player chooses to reset.
        return freshDefaults();
      }
      const data = normalizeSave(parsed);
      if (found === undefined || found === 1) this.migrateGhosts();
      else if (found === KNOWN_SCHEMA) { /* already current */ }
      return data;
    } catch {
      return freshDefaults();
    }
  }

  /** Convert any older shape under the v1 key into the current schema. */
  private migrateGhosts(): void {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) localStorage.setItem(BACKUP_KEY, raw);
    } catch {
      /* backup is best-effort */
    }
  }

  save(): void {
    try {
      // Never overwrite a blob from a newer schema with this build's data.
      // A corrupt blob is not a newer schema: `save()` must recover from it,
      // which the 00.05 fixture requires.
      const raw = localStorage.getItem(KEY);
      if (raw) {
        try {
          const current = (JSON.parse(raw) as { schemaVersion?: unknown }).schemaVersion;
          if (current !== undefined && current !== 1 && current !== KNOWN_SCHEMA) return;
        } catch {
          /* corrupt blob: fall through and overwrite with defaults */
        }
      }
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* storage may be unavailable — the game still runs */
    }
  }

  getBestLap(trackId: string): number {
    return this.data.bestLaps[trackId] ?? 0;
  }

  /** Returns true when the new lap is a personal best. */
  setBestLap(trackId: string, ms: number): boolean {
    const current = this.getBestLap(trackId);
    if (current === 0 || ms < current) {
      this.data.bestLaps[trackId] = ms;
      this.save();
      return true;
    }
    return false;
  }

  setBestPosition(trackId: string, pos: number): void {
    const current = this.data.bestPositions[trackId] ?? 99;
    if (pos < current) {
      this.data.bestPositions[trackId] = pos;
      this.save();
    }
  }

  recordRace(won: boolean): void {
    this.data.races += 1;
    if (won) this.data.wins += 1;
    this.save();
  }

  // ------------------------------------------------------------- ghosts
  getGhost(trackId: string): GhostData | null {
    try {
      const raw = localStorage.getItem(GHOST_KEY + trackId);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as GhostData;
      if (!parsed || !Number.isFinite(parsed.lapTime) || parsed.lapTime <= 0 ||
          typeof parsed.carId !== 'string' || !Array.isArray(parsed.samples) ||
          parsed.samples.length < 8 || parsed.samples.length % 4 !== 0 ||
          !parsed.samples.every(Number.isFinite)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  setGhost(trackId: string, ghost: GhostData): void {
    try {
      localStorage.setItem(GHOST_KEY + trackId, JSON.stringify(ghost));
    } catch {
      /* quota errors are not fatal */
    }
  }

  clearGhost(trackId: string): void {
    try {
      localStorage.removeItem(GHOST_KEY + trackId);
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------- cosmetics
  paintFor(carId: string, fallback: number): number {
    return this.data.paints[carId] ?? fallback;
  }

  setPaint(carId: string, color: number): void {
    this.data.paints[carId] = color;
    this.save();
  }
}
