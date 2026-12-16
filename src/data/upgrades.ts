/** Upgrade definitions: costs, effects, and how they change a car spec. */

import type { CarSpec, CarUpgrades, UpgradeType } from '../types';

export interface UpgradeDef {
  type: UpgradeType;
  name: string;
  short: string;
  description: string;
  maxLevel: number;
  /** Cost of each level, index 0 buys level 1. */
  costs: number[];
  effect: (level: number) => string;
}

export const UPGRADE_DEFS: UpgradeDef[] = [
  {
    type: 'engine',
    name: 'ENGINE',
    short: 'ENG',
    description: 'More top speed and harder acceleration.',
    maxLevel: 4,
    costs: [400, 900, 1600, 2400],
    effect: (lvl) => `+${lvl * 8}% top speed · +${lvl * 10}% acceleration`,
  },
  {
    type: 'tires',
    name: 'TIRES',
    short: 'TYR',
    description: 'Sticky compound. The car slides less and carries more corner speed.',
    maxLevel: 4,
    costs: [350, 800, 1400, 2100],
    effect: (lvl) => `+${lvl * 7}% grip`,
  },
  {
    type: 'brakes',
    name: 'BRAKES',
    short: 'BRK',
    description: 'Bigger discs. Braking points come later.',
    maxLevel: 4,
    costs: [300, 700, 1200, 1800],
    effect: (lvl) => `+${lvl * 10}% braking force`,
  },
  {
    type: 'nitro',
    name: 'NITRO',
    short: 'NIT',
    description: 'Stronger boost and a faster recharge.',
    maxLevel: 4,
    costs: [450, 950, 1700, 2500],
    effect: (lvl) => `+${lvl * 12}% boost · +${lvl * 15}% recharge`,
  },
];

export const EMPTY_UPGRADES: CarUpgrades = { engine: 0, tires: 0, brakes: 0, nitro: 0 };

export const cloneUpgrades = (up: CarUpgrades | undefined): CarUpgrades => ({
  engine: up?.engine ?? 0,
  tires: up?.tires ?? 0,
  brakes: up?.brakes ?? 0,
  nitro: up?.nitro ?? 0,
});

export const getUpgradeDef = (type: UpgradeType): UpgradeDef =>
  UPGRADE_DEFS.find((d) => d.type === type) ?? UPGRADE_DEFS[0];

/** Cost of the next level, or 0 when the part is maxed out. */
export const nextCost = (type: UpgradeType, level: number): number => {
  const def = getUpgradeDef(type);
  if (level >= def.maxLevel) return 0;
  return def.costs[level] ?? 0;
};

export const totalSpent = (up: CarUpgrades): number =>
  UPGRADE_DEFS.reduce((sum, def) => {
    const lvl = up[def.type];
    for (let i = 0; i < lvl; i++) sum += def.costs[i] ?? 0;
    return sum;
  }, 0);

/** Rough upgrade score used in the UI. */
export const upgradeScore = (up: CarUpgrades): number =>
  up.engine * 3 + up.tires * 2.5 + up.brakes * 2 + up.nitro * 2;

/**
 * Apply owned upgrades to a base car spec. Every level changes the physics
 * numbers the simulation reads, so the change is felt on track.
 */
export function applyUpgrades(spec: CarSpec, up: CarUpgrades): CarSpec {
  const engine = up.engine * 0.08;
  const tires = up.tires * 0.07;
  const brakes = up.brakes * 0.1;
  const nitro = up.nitro * 0.12;

  return {
    ...spec,
    topSpeed: spec.topSpeed * (1 + engine),
    accel: spec.accel * (1 + engine * 1.25),
    grip: spec.grip * (1 + tires),
    brake: spec.brake * (1 + brakes),
    boostPower: 1 + nitro,
    boostRegen: 1 + up.nitro * 0.15,
    rating: {
      speed: Math.min(10, spec.rating.speed + up.engine * 0.6),
      accel: Math.min(10, spec.rating.accel + up.engine * 0.5),
      handling: Math.min(10, spec.rating.handling + up.tires * 0.5),
      brakes: Math.min(10, spec.rating.brakes + up.brakes * 0.6),
    },
  };
}

/** Prize money for a finishing position (1-based). */
export const PRIZE_MONEY = [900, 700, 580, 480, 400, 340, 290, 250];

export const moneyForPosition = (position: number): number =>
  PRIZE_MONEY[Math.min(PRIZE_MONEY.length - 1, Math.max(0, position - 1))];

export const BEST_LAP_BONUS = 150;
export const CAREER_STAGE_BONUS = 200;
