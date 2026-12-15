/** Career progress: money, per-car upgrades and the championship season. */

import type { CarSpec, CarUpgrades, CareerState, CareerStanding, UpgradeType } from '../types';
import { CAREER_RIVALS, championshipDefaults, pointsForPosition, stageCount } from '../data/championship';
import {
  applyUpgrades,
  cloneUpgrades,
  getUpgradeDef,
  nextCost,
} from '../data/upgrades';
import type { SaveStore } from '../utils/storage';

export interface StageOutcome {
  position: number;
  points: number;
  stageIndex: number;
  completed: boolean;
  won: boolean;
  playerStanding: number;
}

export class Progress {
  constructor(private save: SaveStore) {}

  // ------------------------------------------------------------- money
  get money(): number {
    return this.save.data.money;
  }

  addMoney(amount: number): number {
    const value = Math.round(amount);
    this.save.data.money = Math.max(0, this.save.data.money + value);
    this.save.save();
    return value;
  }

  // ------------------------------------------------------------- upgrades
  upgradesFor(carId: string): CarUpgrades {
    const stored = this.save.data.upgrades[carId];
    return cloneUpgrades(stored);
  }

  levelFor(carId: string, type: UpgradeType): number {
    return this.upgradesFor(carId)[type];
  }

  priceFor(carId: string, type: UpgradeType): number {
    return nextCost(type, this.levelFor(carId, type));
  }

  canBuy(carId: string, type: UpgradeType): boolean {
    const price = this.priceFor(carId, type);
    return price > 0 && this.money >= price;
  }

  /** Returns true when the part was bought. */
  buyUpgrade(carId: string, type: UpgradeType): boolean {
    const price = this.priceFor(carId, type);
    if (price <= 0 || this.money < price) return false;
    const current = this.upgradesFor(carId);
    current[type] += 1;
    this.save.data.upgrades[carId] = current;
    this.save.data.money -= price;
    this.save.save();
    return true;
  }

  /** Base spec plus every bought part. */
  tuneCar(spec: CarSpec): CarSpec {
    return applyUpgrades(spec, this.upgradesFor(spec.id));
  }

  maxUpgradeLevel(type: UpgradeType): number {
    return getUpgradeDef(type).maxLevel;
  }

  // ------------------------------------------------------------- career
  get career(): CareerState | null {
    return this.save.data.career;
  }

  get hasCareer(): boolean {
    return this.save.data.career !== null;
  }

  get careerDone(): boolean {
    const c = this.career;
    return !!c && (c.completed || c.stage >= stageCount());
  }

  startCareer(): CareerState {
    const state = championshipDefaults();
    this.save.data.career = state;
    this.save.save();
    return state;
  }

  resetCareer(): void {
    this.save.data.career = null;
    this.save.save();
  }

  /** Sorted standings, highest points first. */
  standings(): CareerStanding[] {
    const c = this.career;
    if (!c) return [];
    return [...c.standings].sort((a, b) => b.points - a.points);
  }

  playerStanding(): number {
    return this.standings().findIndex((s) => s.isPlayer) + 1;
  }

  /**
   * Record a finished stage. `order` is the final race classification,
   * one entry per driver, already ordered from first to last.
   */
  recordStage(
    trackId: string,
    order: { name: string; isPlayer: boolean }[],
    playerTime: number,
  ): StageOutcome {
    let career = this.career;
    if (!career) career = this.startCareer();

    const stageIndex = career.stage;
    const points = pointsForPosition(order.findIndex((r) => r.isPlayer) + 1);

    order.forEach((racer, index) => {
      const gained = pointsForPosition(index + 1);
      const entry = career!.standings.find((s) => s.name === racer.name);
      if (entry) entry.points += gained;
      else career!.standings.push({ name: racer.name, isPlayer: racer.isPlayer, points: gained });
    });

    career.results.push({ trackId, position: order.findIndex((r) => r.isPlayer) + 1, points, totalTime: playerTime });
    career.stage = Math.min(stageCount(), career.stage + 1);
    career.completed = career.stage >= stageCount();
    if (career.completed) {
      const best = this.standings()[0];
      career.won = !!best && best.isPlayer;
    }

    this.save.save();

    return {
      position: order.findIndex((r) => r.isPlayer) + 1,
      points,
      stageIndex,
      completed: career.completed,
      won: career.won,
      playerStanding: this.playerStanding(),
    };
  }

  /** Career rival names, in the order used by the championship. */
  rivals(): string[] {
    return [...CAREER_RIVALS];
  }
}
