/** Achievement definitions and unlock checks. All state lives in the save file. */

import type { AchievementEvent } from './AchievementEvents';
import type { SaveStore } from '../utils/storage';
import type { Difficulty } from '../types';
import { catalogueTrackIds } from '../data/tracks';

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  icon: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-race', name: 'LIGHTS OUT', description: 'Finish your first race.', icon: '◐' },
  { id: 'first-win', name: 'TASTE OF GOLD', description: 'Win a race.', icon: '★' },
  { id: 'podium-5', name: 'REGULAR', description: 'Finish on the podium five times.', icon: '▲' },
  { id: 'grand-slam', name: 'GRAND SLAM', description: 'Win on every circuit in the current catalogue.', icon: '✦' },
  { id: 'champion', name: 'APEX CHAMPION', description: 'Win the APEX CUP championship.', icon: '♛' },
  { id: 'first-upgrade', name: 'WRENCH TIME', description: 'Buy your first upgrade.', icon: '⚙' },
  { id: 'maxed', name: 'FULL SEND', description: 'Max out any upgrade part.', icon: '⬆' },
  { id: 'speed-250', name: 'OVERDRIVE', description: 'Reach 250 km/h.', icon: '⏩' },
  { id: 'drift-5k', name: 'SIDEWAYS', description: 'Score 5,000 points in one drift.', icon: '◈' },
  { id: 'rich-10k', name: 'BIG SPENDER', description: 'Hold $10,000 at once.', icon: '$' },
  { id: 'veteran-25', name: 'VETERAN', description: 'Finish 25 races.', icon: '✦' },
  { id: 'elite-win', name: 'ELITE HUNTER', description: 'Win a race on Elite difficulty.', icon: '☠' },
  { id: 'stock-win', name: 'PURE DRIVER', description: 'Win with a stock car (no upgrades).', icon: '◎' },
  { id: 'record', name: 'TRACK RECORD', description: 'Set a new best lap on any circuit.', icon: '⏱' },
  { id: 'marathon', name: 'MARATHON', description: 'Drive 50 km in total.', icon: '⚑' },
];

export const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

export class Achievements {
  private unlocked: Set<string>;

  constructor(
    private save: SaveStore,
    private onUnlock: (def: AchievementDef) => void,
  ) {
    this.unlocked = new Set(save.data.achievements);
  }

  get all(): AchievementDef[] {
    return ACHIEVEMENTS;
  }

  get count(): number {
    return this.unlocked.size;
  }

  has(id: string): boolean {
    return this.unlocked.has(id);
  }

  get list(): AchievementDef[] {
    return ACHIEVEMENTS;
  }

  private unlock(id: string): void {
    if (this.unlocked.has(id)) return;
    const def = ACHIEVEMENT_BY_ID.get(id);
    if (!def) return;
    this.unlocked.add(id);
    this.save.data.achievements = [...this.unlocked];
    this.save.save();
    this.onUnlock(def);
  }

  /** Run every check that applies to an event. */
  check(ev: AchievementEvent): void {
    const stats = this.save.data.stats;

    switch (ev.type) {
      case 'race': {
        this.unlock('first-race');
        // Idle-only driving (assists alone) never counts as a rated win:
        // no first-win / elite / stock-win / grand-slam credit (04.03).
        const ratedWin = ev.position === 1 && ev.ratedWin !== false;
        if (ratedWin) {
          this.unlock('first-win');
          if (ev.difficulty === 'elite') this.unlock('elite-win');
          if (ev.stock) this.unlock('stock-win');
        }
        if (stats.podiums >= 5) this.unlock('podium-5');
        if (stats.races >= 25) this.unlock('veteran-25');
        if (ev.topSpeed >= 250) this.unlock('speed-250');
        if (ev.bestDrift >= 5000) this.unlock('drift-5k');
        const catalogue = catalogueTrackIds(ev.catalogueVersion ?? 1);
        if (ratedWin && catalogue.every((id) => stats.tracksWon.includes(id))) this.unlock('grand-slam');
        if (ev.isRecord) this.unlock('record');
        if (stats.distanceKm >= 50) this.unlock('marathon');
        if (this.save.data.money >= 10000) this.unlock('rich-10k');
        break;
      }
      case 'purchase': {
        this.unlock('first-upgrade');
        if (ev.level >= 4) this.unlock('maxed');
        if (this.save.data.money >= 10000) this.unlock('rich-10k');
        break;
      }
      case 'money': {
        if (ev.total >= 10000) this.unlock('rich-10k');
        break;
      }
      case 'record': {
        this.unlock('record');
        break;
      }
      case 'career-win': {
        this.unlock('champion');
        break;
      }
      case 'tick': {
        if (stats.podiums >= 5) this.unlock('podium-5');
        if (stats.races >= 25) this.unlock('veteran-25');
        if (stats.distanceKm >= 50) this.unlock('marathon');
        if (stats.topSpeed >= 250) this.unlock('speed-250');
        break;
      }
    }
  }

  /** Record a finished race into the lifetime stats. */
  recordRaceResult(opts: {
    position: number;
    trackId: string;
    topSpeed: number;
    distanceKm: number;
    driftPoints: number;
    bestDrift: number;
    earned: number;
    earnedTotal: number;
    difficulty: Difficulty;
    stock: boolean;
    isRecord: boolean;
    catalogueVersion?: number;
    /** Player gave at least one real command this race (04.03). */
    ratedWin?: boolean;
  }): void {
    const stats = this.save.data.stats;
    const ratedWin = opts.position === 1 && opts.ratedWin !== false;
    stats.races += 1;
    if (ratedWin) stats.wins += 1;
    if (opts.position <= 3) stats.podiums += 1;
    stats.topSpeed = Math.max(stats.topSpeed, opts.topSpeed);
    stats.distanceKm += opts.distanceKm;
    stats.driftPoints += opts.driftPoints;
    stats.earned += opts.earnedTotal;
    if (ratedWin && !stats.tracksWon.includes(opts.trackId)) {
      stats.tracksWon.push(opts.trackId);
    }
    this.save.save();

    this.check({
      type: 'race',
      position: opts.position,
      trackId: opts.trackId,
      difficulty: opts.difficulty,
      topSpeed: opts.topSpeed,
      bestDrift: opts.bestDrift,
      stock: opts.stock,
      isRecord: opts.isRecord,
      catalogueVersion: opts.catalogueVersion,
      ratedWin: opts.ratedWin,
    });
    if (opts.earned >= 0) this.check({ type: 'money', total: this.save.data.money });
  }
}
