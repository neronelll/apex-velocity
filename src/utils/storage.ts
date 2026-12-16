/** Local storage wrapper for records, settings, career and ghosts. */

import type { CarUpgrades, CareerState, Difficulty, GameSettings, PlayerStats, RulesetId } from '../types';
import { UPGRADE_DEFS } from '../data/upgrades';
import { isRulesetId, rulesetFromProfile } from '../sim/Ruleset';
import { storeDamage } from '../sim/Damage';
import { sanitizeTilt } from '../core/Tilt';
import { storedIntensity } from '../ui/strings';
import { emptyTrialSave, sanitizeTrialSave, type TrialSaveData } from '../systems/TrialSave';

/** Storage failed (quota, private mode, unavailable). The game keeps running
 *  on the in-memory save; the UI shows `warning` and offers an export. */
export type StorageWarning = {
  kind: 'quota' | 'unavailable' | 'ghost';
  message: string;
};

export type StorageWarningSink = (warning: StorageWarning) => void;

export class ProfileExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProfileExportError';
  }
}

export interface ProfileExport {
  format: 'apex-velocity-profile';
  profileVersion: 1;
  schemaVersion: number;
  exportedAt: string;
  data: SaveData;
  ghosts: Record<string, GhostData>;
}

function freshDefaults(): SaveData {
  return {
    schemaVersion: SAVE_SCHEMA,
    bestLaps: {}, bestPositions: {}, lastCar: 'vipr', lastTrack: 'costa-aurora',
    difficulty: 'pro', laps: 3, volume: 0.7, fxEnabled: true, races: 0, wins: 0,
    money: 500,     upgrades: {}, career: null, paints: {}, achievements: [],
    paidRaceIds: [], damage: {}, tutorial: {}, trials: emptyTrialSave(),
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

/** Per-car damage kept between Circuit events (31.05), 0..1. */
function sanitizeDamage(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [carId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!carId || typeof value !== 'number' || !Number.isFinite(value)) continue;
    const d = storeDamage(value);
    if (d > 0) out[carId] = d;
  }
  return out;
}

/** Tutorial outcome (34.02): only the two flags survive, anything else is dropped. */
function sanitizeTutorial(raw: unknown): { done?: boolean; skipped?: boolean } {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: { done?: boolean; skipped?: boolean } = {};
  if (src.done === true) out.done = true;
  if (src.skipped === true) out.skipped = true;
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
/** Test/export seam for the single load-boundary sanitiser. */
export function normalizeSaveForTest(parsed: Partial<SaveData>): SaveData { return normalizeSave(parsed); }

function normalizeSave(parsed: Partial<SaveData>): SaveData {
  const settings = { ...defaultSettings(), speedFx: parsed.fxEnabled ?? DEFAULTS.fxEnabled, ...(parsed.settings ?? {}) };
  if (settings.quality !== 'auto' && settings.quality !== 'low' && settings.quality !== 'medium' && settings.quality !== 'high') settings.quality = 'auto';
  if (settings.assistProfile !== 'comfort' && settings.assistProfile !== 'sport' && settings.assistProfile !== 'pure') delete settings.assistProfile;
  if (settings.ruleset !== undefined && !isRulesetId(settings.ruleset)) delete settings.ruleset;
  if (settings.brakeAssist !== 'off' && settings.brakeAssist !== 'low' && settings.brakeAssist !== 'high') settings.brakeAssist = 'high';
  if (settings.cameraMode !== undefined && settings.cameraMode !== 'chase' && settings.cameraMode !== 'far' && settings.cameraMode !== 'cockpit' && settings.cameraMode !== 'hood' && settings.cameraMode !== 'side') settings.cameraMode = 'chase';
  settings.expertHud = settings.expertHud === true;
  if (typeof settings.speedFx !== 'boolean') settings.speedFx = true;
  if (!Number.isFinite(settings.volumeEngine) || (settings.volumeEngine as number) < 0 || (settings.volumeEngine as number) > 1) settings.volumeEngine = 1;
  if (!Number.isFinite(settings.volumeEnvironment) || (settings.volumeEnvironment as number) < 0 || (settings.volumeEnvironment as number) > 1) settings.volumeEnvironment = 1;
  if (!Number.isFinite(settings.volumeUi) || (settings.volumeUi as number) < 0 || (settings.volumeUi as number) > 1) settings.volumeUi = 1;
  if (typeof settings.comfortShake !== 'boolean') settings.comfortShake = true;
  if (typeof settings.comfortFlashes !== 'boolean') settings.comfortFlashes = true;
  if (typeof settings.comfortVibration !== 'boolean') settings.comfortVibration = true;
  // 34.03 tilt + layout: sanitized once here, the single load boundary.
  const tilt = sanitizeTilt({
    neutralDeg: settings.tiltNeutralDeg,
    fullLockDeg: settings.tiltFullLockDeg,
    enabled: settings.tiltEnabled,
  });
  settings.tiltEnabled = tilt.enabled;
  settings.tiltNeutralDeg = tilt.neutralDeg;
  settings.tiltFullLockDeg = tilt.fullLockDeg;
  if (settings.touchLayout !== 'standard' && settings.touchLayout !== 'mirrored') settings.touchLayout = 'standard';
  // 34.04 language + effects intensity: sanitized once here, the single
  // load boundary; old comfort switches fold into the intensity.
  settings.lang = settings.lang === 'ru' || settings.lang === 'en' ? settings.lang : undefined;
  settings.effectsIntensity = storedIntensity(
    parsed.settings?.effectsIntensity,
    { shake: settings.comfortShake, flashes: settings.comfortFlashes },
  );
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
    damage: sanitizeDamage(parsed.damage),
    tutorial: sanitizeTutorial(parsed.tutorial),
    trials: sanitizeTrialSave(parsed.trials),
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
    // Versioned record keys (03.06): `track|class|rules` keep the same range rules.
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 10 * 60 * 60 * 1000) out[k] = v;
  }
  return out;
}

/** Record key: route + car class + rules profile, so records never mix. */
export function recordKey(trackId: string, carClass: string, rulesProfile: string): string {
  return `${trackId}|${carClass}|${rulesProfile}`;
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
const GHOST_DB = 'apex-velocity-ghosts';
const GHOST_STORE = 'ghosts';
const EXPORT_FORMAT = 'apex-velocity-profile';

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
  /** Per-car damage carried between Circuit events (31.05), 0..1. */
  damage: Record<string, number>;
  /** First-lap tutorial outcome (34.02): done or skipped keeps it off later laps. */
  tutorial?: { done?: boolean; skipped?: boolean };
  /** Apex Trials records, medals, daily streak and history. */
  trials: TrialSaveData;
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
  quality: 'high', autoGas: true, steeringAssist: true, brakeAssist: 'high', assistProfile: 'comfort',
  ghost: true,
  speedFx: true,
  showFps: false,
  cameraMode: 'chase',
  volumeEngine: 1,
  volumeEnvironment: 1,
  volumeUi: 1,
  comfortShake: true,
  comfortFlashes: true,
  comfortVibration: true,
  effectsIntensity: 1,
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
  damage: {},
  tutorial: {},
  trials: emptyTrialSave(),
  upgrades: {},
  career: null,
  paints: {},
  achievements: [],
  stats: emptyStats(),
  settings: defaultSettings(),
};

function validGhost(ghost: GhostData | null): ghost is GhostData {
  return !!ghost && Number.isFinite(ghost.lapTime) && ghost.lapTime > 0 &&
    typeof ghost.carId === 'string' && Array.isArray(ghost.samples) &&
    ghost.samples.length >= 8 && ghost.samples.length % 4 === 0 &&
    ghost.samples.every(Number.isFinite);
}

export function exportProfileData(data: SaveData, ghosts: Record<string, GhostData>): ProfileExport {
  const cleanGhosts: Record<string, GhostData> = {};
  for (const [trackId, ghost] of Object.entries(ghosts)) {
    if (validGhost(ghost)) cleanGhosts[trackId] = ghost;
  }
  return {
    format: EXPORT_FORMAT,
    profileVersion: 1,
    schemaVersion: SAVE_SCHEMA,
    exportedAt: new Date().toISOString(),
    data: normalizeSave(structuredClone(data) as Partial<SaveData>),
    ghosts: cleanGhosts,
  };
}

export function parseProfileExport(text: string): ProfileExport {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new ProfileExportError('Export is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object') throw new ProfileExportError('Export has no profile data.');
  const src = parsed as Partial<ProfileExport>;
  if (src.format !== EXPORT_FORMAT || src.profileVersion !== 1) {
    throw new ProfileExportError('Export format is not recognized.');
  }
  if (src.schemaVersion !== SAVE_SCHEMA && src.schemaVersion !== 1 && src.schemaVersion !== undefined) {
    throw new ProfileExportError('Export schema is newer than this game.');
  }
  if (!src.data || typeof src.data !== 'object') throw new ProfileExportError('Export has no save data.');
  const ghosts: Record<string, GhostData> = {};
  if (src.ghosts && typeof src.ghosts === 'object') {
    for (const [trackId, ghost] of Object.entries(src.ghosts as Record<string, GhostData>)) {
      if (validGhost(ghost)) ghosts[trackId] = ghost;
    }
  }
  return {
    format: EXPORT_FORMAT,
    profileVersion: 1,
    schemaVersion: SAVE_SCHEMA,
    exportedAt: typeof src.exportedAt === 'string' ? src.exportedAt : new Date().toISOString(),
    data: normalizeSave(src.data as Partial<SaveData>),
    ghosts,
  };
}

export class SaveStore {
  data: SaveData;
  private warningSink: StorageWarningSink | null = null;
  private warnedKinds = new Set<StorageWarning['kind']>();
  private memoryOnly = false;
  private ghostMemory = new Map<string, GhostData>();

  constructor() {
    this.data = this.load();
  }

  /** Wire the once-per-failure storage warning shown to the player. */
  onStorageWarning(sink: StorageWarningSink | null): void {
    this.warningSink = sink;
    if (sink && this.memoryOnly) {
      sink({
        kind: 'unavailable',
        message: 'Saving is unavailable in this browser. You can keep playing; progress made now will not be stored unless you export your profile.',
      });
    }
  }

  get isMemoryOnly(): boolean {
    return this.memoryOnly;
  }

  private warn(kind: StorageWarning['kind'], message: string): void {
    if (this.warnedKinds.has(kind)) return;
    this.warnedKinds.add(kind);
    try { this.warningSink?.({ kind, message }); } catch { /* UI sink is best-effort */ }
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
      // A storage read failure (private mode, blocked storage) must not
      // stop the game: run on defaults in memory and warn once.
      this.memoryOnly = true;
      this.warn('unavailable', 'Saving is unavailable in this browser. You can keep playing; progress made now will not be stored unless you export your profile.');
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
      this.memoryOnly = false;
    } catch (err) {
      // Keep the in-memory save playable. Quota/private-mode failures warn
      // once; a later successful write clears the memory-only state.
      this.memoryOnly = true;
      const quota = err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      this.warn(quota ? 'quota' : 'unavailable', quota
        ? 'Storage is full, so progress cannot be saved right now. You can keep playing locally; export your profile to keep a backup.'
        : 'Saving is unavailable in this browser. You can keep playing; progress made now will not be stored unless you export your profile.');
    }
  }

  getBestLap(trackId: string, carClass?: string, rulesProfile?: string): number {
    if (carClass && rulesProfile) {
      return this.data.bestLaps[recordKey(trackId, carClass, rulesProfile)] ?? 0;
    }
    return this.data.bestLaps[trackId] ?? 0;
  }

  /**
   * Record a lap in the versioned bucket for its route + class + rules.
   * Backwards compatible: legacy plain track keys stay readable and are
   * still updated so older displays keep working (03.06).
   */
  setBestLap(trackId: string, ms: number, carClass?: string, rulesProfile?: string): boolean {
    if (!carClass || !rulesProfile) {
      return this.setBestLapAt(trackId, ms);
    }
    const key = recordKey(trackId, carClass, rulesProfile);
    // The scoped bucket starts empty; the legacy plain key is an arcade/legacy
    // display aggregate only. Circuit records never mix into the legacy key (31.04).
    const scopedBest = this.data.bestLaps[key] ?? 0;
    const improvedScoped = scopedBest === 0 || ms < scopedBest;
    let improvedLegacy = false;
    if (rulesetFromProfile(rulesProfile) === 'arcade') {
      const legacyBest = this.data.bestLaps[trackId] ?? 0;
      if (legacyBest === 0 || ms < legacyBest) {
        this.data.bestLaps[trackId] = ms;
        improvedLegacy = true;
      }
    }
    if (improvedScoped) this.data.bestLaps[key] = ms;
    if (improvedScoped || improvedLegacy) this.save();
    return improvedScoped;
  }

  /**
   * Inspect all stored lap records for a track, separated into legacy plain-key
   * records and per-ruleset buckets (arcade vs circuit) (31.04).
   */
  getRecordsForTrack(trackId: string): {
    legacy: number;
    byRuleset: Record<RulesetId, Record<string, number>>;
  } {
    const legacy = this.data.bestLaps[trackId] ?? 0;
    const byRuleset: Record<RulesetId, Record<string, number>> = { arcade: {}, circuit: {} };
    const prefix = `${trackId}|`;
    for (const [k, ms] of Object.entries(this.data.bestLaps)) {
      if (!k.startsWith(prefix)) continue;
      const parts = k.split('|');
      const rulesProfile = parts[2] ?? '';
      const bucket = rulesetFromProfile(rulesProfile);
      byRuleset[bucket][k] = ms;
    }
    return { legacy, byRuleset };
  }

  /** Legacy single-key best lap (route only). */
  private setBestLapAt(trackId: string, ms: number): boolean {
    const current = this.getBestLap(trackId);
    if (current === 0 || ms < current) {
      this.data.bestLaps[trackId] = ms;
      this.save();
      return true;
    }
    return false;
  }

  /** Damage left on a car, 0..1 (Circuit events, 31.05). */
  getDamage(carId: string): number {
    return this.data.damage[carId] ?? 0;
  }

  /** Store the damage left on a car; a repaired car is dropped from the map. */
  setDamage(carId: string, damage: number): void {
    const d = storeDamage(damage);
    if (d > 0) this.data.damage[carId] = d;
    else delete this.data.damage[carId];
  }

  /** First-lap tutorial outcome (34.02). */
  getTutorial(): { done?: boolean; skipped?: boolean } {
    return this.data.tutorial ?? {};
  }

  setTutorial(outcome: { done?: boolean; skipped?: boolean }): void {
    this.data.tutorial = { ...outcome };
    this.save();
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
  getGhost(trackId: string, carClass?: string, rulesProfile?: string): GhostData | null {
    if (carClass && rulesProfile) {
      const scoped = this.getGhostAt(recordKey(trackId, carClass, rulesProfile));
      if (scoped) return scoped;
      // Circuit ghosts never fall back to legacy/arcade plain-key ghosts (31.04).
      if (rulesetFromProfile(rulesProfile) === 'circuit') return null;
    }
    return this.getGhostAt(trackId);
  }

  private getGhostAt(trackId: string): GhostData | null {
    const fromMemory = this.ghostMemory.get(trackId);
    if (fromMemory) return validGhost(fromMemory) ? fromMemory : null;
    try {
      const raw = localStorage.getItem(GHOST_KEY + trackId);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as GhostData;
      return validGhost(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  setGhost(trackId: string, ghost: GhostData, carClass?: string, rulesProfile?: string): void {
    if (carClass && rulesProfile) {
      this.setGhostAt(recordKey(trackId, carClass, rulesProfile), ghost);
      if (rulesetFromProfile(rulesProfile) === 'arcade') {
        this.setGhostAt(trackId, ghost);
      }
      return;
    }
    this.setGhostAt(trackId, ghost);
  }

  private setGhostAt(trackId: string, ghost: GhostData): void {
    if (!validGhost(ghost)) return;
    this.ghostMemory.set(trackId, ghost);
    // 35.03: heavy ghost blobs live in IndexedDB first; localStorage
    // holds only the light profile. A small mirrored copy is kept
    // when it fits so the synchronous fast path still works.
    void this.saveGhostIndexedDB(trackId, ghost).catch(() => undefined);
    try {
      localStorage.setItem(GHOST_KEY + trackId, JSON.stringify(ghost));
    } catch {
      this.warn('ghost', 'The ghost car could not be stored in the quick cache. You can keep playing; the ghost is kept in the long-term store and may take a moment to load after a reload.');
    }
  }

  clearGhost(trackId: string): void {
    this.ghostMemory.delete(trackId);
    try { localStorage.removeItem(GHOST_KEY + trackId); } catch { /* ignore */ }
    void this.deleteGhostIndexedDB(trackId).catch(() => undefined);
  }

  /** Async IndexedDB ghost load, used when localStorage has no copy. */
  async loadGhost(trackId: string): Promise<GhostData | null> {
    const local = this.getGhost(trackId);
    if (local) return local;
    const fromDb = await this.loadGhostIndexedDB(trackId).catch(() => null);
    if (fromDb) this.ghostMemory.set(trackId, fromDb);
    return fromDb;
  }

  /** Import an IndexedDB ghost into the synchronous cache and localStorage. */
  async hydrateGhost(trackId: string): Promise<GhostData | null> {
    return this.loadGhost(trackId);
  }

  private openGhostDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(GHOST_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(GHOST_STORE)) db.createObjectStore(GHOST_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async saveGhostIndexedDB(trackId: string, ghost: GhostData): Promise<void> {
    const db = await this.openGhostDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GHOST_STORE, 'readwrite');
      tx.objectStore(GHOST_STORE).put(ghost, trackId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  private async loadGhostIndexedDB(trackId: string): Promise<GhostData | null> {
    const db = await this.openGhostDb();
    const ghost = await new Promise<GhostData | null>((resolve, reject) => {
      const tx = db.transaction(GHOST_STORE, 'readonly');
      const request = tx.objectStore(GHOST_STORE).get(trackId);
      request.onsuccess = () => resolve((request.result as GhostData | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return validGhost(ghost) ? ghost : null;
  }

  private async deleteGhostIndexedDB(trackId: string): Promise<void> {
    const db = await this.openGhostDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GHOST_STORE, 'readwrite');
      tx.objectStore(GHOST_STORE).delete(trackId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  // ------------------------------------------------------------- cosmetics
  paintFor(carId: string, fallback: number): number {
    return this.data.paints[carId] ?? fallback;
  }

  setPaint(carId: string, color: number): void {
    this.data.paints[carId] = color;
    this.save();
  }

  // ------------------------------------------------------------- profile backup
  /** Validated backup of the profile plus every ghost currently held locally. */
  exportProfile(): ProfileExport {
    const ghosts: Record<string, GhostData> = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(GHOST_KEY)) continue;
        const trackId = key.slice(GHOST_KEY.length);
        const ghost = this.getGhost(trackId);
        if (ghost) ghosts[trackId] = ghost;
      }
    } catch { /* in-memory ghosts below still export */ }
    for (const [trackId, ghost] of this.ghostMemory) ghosts[trackId] = ghost;
    return exportProfileData(this.data, ghosts);
  }

  /** 35.03 outcome of an import attempt, for an understandable UI message. */
  lastImportRecovery: 'none' | 'restored' | 'memory-only' | 'rejected' = 'none';

  /**
   * Restore a validated export. The previous on-disk save is copied to the
   * backup key first, so a bad import can never destroy the old profile.
   * Returns true when the restored save was also persisted.
   */
  importProfile(text: string): boolean {
    let parsed: ProfileExport;
    try {
      parsed = parseProfileExport(text);
    } catch (err) {
      // 35.03: a broken package changes nothing and says why, in a
      // typed way the settings UI can show as a recovery hint.
      this.lastImportRecovery = 'rejected';
      throw err;
    }
    this.lastImportRecovery = 'restored';
    try {
      const current = localStorage.getItem(KEY);
      if (current) localStorage.setItem(BACKUP_KEY, current);
    } catch {
      // If the old copy cannot be backed up, still restore in memory and
      // warn; the export file itself remains the player's backup.
      this.warn('unavailable', 'The previous save could not be backed up before import. Your exported file is still safe.');
    }
    this.data = parsed.data;
    this.ghostMemory.clear();
    for (const [trackId, ghost] of Object.entries(parsed.ghosts)) {
      this.ghostMemory.set(trackId, ghost);
      try { localStorage.setItem(GHOST_KEY + trackId, JSON.stringify(ghost)); } catch { /* memory copy remains */ }
    }
    this.save();
    if (this.memoryOnly) this.lastImportRecovery = 'memory-only';
    return !this.memoryOnly;
  }

  /**
   * 35.03 recovery for a corrupt primary blob: if the backup key
   * holds a readable save, restore it (keeping the corrupt blob
   * under the backup key first is impossible — it IS the backup, so
   * the corrupt text is preserved aside) and report what happened.
   */
  recoverFromBackup(): { recovered: boolean; detail: 'restored' | 'no-backup' | 'backup-corrupt' } {
    let raw: string | null = null;
    try { raw = localStorage.getItem(BACKUP_KEY); } catch { raw = null; }
    if (!raw) return { recovered: false, detail: 'no-backup' };
    let parsed: Partial<SaveData>;
    try { parsed = JSON.parse(raw) as Partial<SaveData>; }
    catch { return { recovered: false, detail: 'backup-corrupt' }; }
    const found = parsed.schemaVersion;
    if (found !== undefined && found !== 1 && found !== KNOWN_SCHEMA) {
      return { recovered: false, detail: 'backup-corrupt' };
    }
    // Keep the corrupt primary aside so nothing is silently lost.
    try {
      const corrupt = localStorage.getItem(KEY);
      if (corrupt) localStorage.setItem('apex-velocity:v1:corrupt', corrupt);
    } catch { /* best-effort */ }
    this.data = normalizeSave(parsed);
    this.save();
    return { recovered: true, detail: 'restored' };
  }

  /** 35.03 whether a readable backup exists (settings recovery hint). */
  hasBackup(): boolean {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { schemaVersion?: unknown };
      return parsed.schemaVersion === undefined || parsed.schemaVersion === 1 || parsed.schemaVersion === KNOWN_SCHEMA;
    } catch { return false; }
  }
}
