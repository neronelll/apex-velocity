/** Local storage wrapper for records, settings, career and ghosts. */

import type { CarUpgrades, CareerState, Difficulty, GameSettings, PlayerStats } from '../types';

const KEY = 'apex-velocity:v1';
const GHOST_KEY = 'apex-velocity:ghost:';

export interface GhostData {
  lapTime: number;
  carId: string;
  /** Flat array of [x, y, z, yaw] per sample, sampled every GHOST_STEP seconds. */
  samples: number[];
}

export const GHOST_STEP = 0.08;

export interface SaveData {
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
      if (!raw) return { ...DEFAULTS, bestLaps: {}, bestPositions: {}, upgrades: {}, paints: {}, achievements: [], stats: emptyStats(), settings: defaultSettings() };
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      return {
        ...DEFAULTS,
        ...parsed,
        bestLaps: parsed.bestLaps ?? {},
        bestPositions: parsed.bestPositions ?? {},
        upgrades: parsed.upgrades ?? {},
        career: parsed.career ?? null,
        paints: parsed.paints ?? {},
        achievements: parsed.achievements ?? [],
        stats: { ...emptyStats(), ...(parsed.stats ?? {}) },
        settings: { ...defaultSettings(), speedFx: parsed.fxEnabled ?? DEFAULTS.fxEnabled, ...(parsed.settings ?? {}) },
      };
    } catch {
      return { ...DEFAULTS, bestLaps: {}, bestPositions: {}, upgrades: {}, paints: {}, achievements: [], stats: emptyStats(), settings: defaultSettings() };
    }
  }

  save(): void {
    try {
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
