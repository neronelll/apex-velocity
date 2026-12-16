/**
 * Car classes and damage (31.05).
 *
 * The three reference classes feel different on contact:
 *  - GT (Sport/Hyper): the baseline. A strong body absorbs a hit.
 *  - Lightweight (WASP R): more fragile than the GT, but cheaper to fix.
 *  - Open-wheel (TITAN X): exposed wheels take the hit, so damage is the
 *    highest and a side contact costs more than a head-on one.
 *  - Touring (Rally/Electric/Touring/Muscle): between GT and lightweight.
 *
 * Damage is 0..1 per car. Under `arcade` it is cosmetic: it resets when the
 * event ends and never costs money. Under `circuit` the damage left on the
 * car is stored in the save and a pit repair is charged from the balance;
 * when the player cannot pay, the damage stays on the car for the next event.
 *
 * Pure module: no DOM, no scene objects, so the save and the simulation
 * share one model.
 */

import type { RulesetId } from '../types';
import { clamp } from '../utils/math';

export const DAMAGE_VERSION = 'apex-damage@1';

export type DamageFamily = 'gt' | 'lightweight' | 'open-wheel' | 'touring';

export interface DamageProfile {
  family: DamageFamily;
  /** Short label for reports and the results screen. */
  label: string;
  /** Contact damage multiplier for this class. */
  impactMultiplier: number;
  /** Open-wheel cars take extra damage when a wheel is hit sideways. */
  exposedWheels: boolean;
  /** Money to fix one full unit (1.0) of damage. */
  repairCost: number;
}

export const DAMAGE_PROFILES: Record<DamageFamily, DamageProfile> = {
  gt: {
    family: 'gt',
    label: 'GT',
    impactMultiplier: 1.0,
    exposedWheels: false,
    repairCost: 520,
  },
  lightweight: {
    family: 'lightweight',
    label: 'LIGHT',
    impactMultiplier: 1.15,
    exposedWheels: false,
    repairCost: 420,
  },
  'open-wheel': {
    family: 'open-wheel',
    label: 'OPEN WHEEL',
    impactMultiplier: 1.4,
    exposedWheels: true,
    repairCost: 860,
  },
  touring: {
    family: 'touring',
    label: 'TOURING',
    impactMultiplier: 1.1,
    exposedWheels: false,
    repairCost: 480,
  },
};

/** Extra damage for a sideways wheel hit on an open-wheel car. */
export const OPEN_WHEEL_SIDE_EXTRA = 0.6;
/** Impacts below this do not damage any class: a rub is feedback, not damage. */
export const MIN_DAMAGE_IMPACT = 0.08;
/** Damage below this is not worth a repair bill. */
export const MIN_REPAIR_DAMAGE = 0.05;
/** Stored damage below this is treated as fully repaired. */
export const MIN_STORED_DAMAGE = 0.01;

const FAMILY_BY_CLASS: Record<string, DamageFamily> = {
  sport: 'gt',
  gt: 'gt',
  gran: 'gt',
  hyper: 'gt',
  lightweight: 'lightweight',
  light: 'lightweight',
  prototype: 'open-wheel',
  'open-wheel': 'open-wheel',
  openwheel: 'open-wheel',
  formula: 'open-wheel',
};

/** Map a `CarSpec.className` to its damage family. Unknown classes are touring. */
export function damageFamilyFor(className: string): DamageFamily {
  return FAMILY_BY_CLASS[className.trim().toLowerCase()] ?? 'touring';
}

export function damageProfileFor(className: string): DamageProfile {
  return DAMAGE_PROFILES[damageFamilyFor(className)];
}

/**
 * Class-aware version of `damageFromImpact`.
 * `impactAngleRad` is the contact angle from `ContactInfo`: 0 = head-on,
 * PI/2 = pure side graze. Open-wheel cars pay extra on a side hit.
 */
export function classImpactDamage(
  current: number,
  impact: number,
  className: string,
  impactAngleRad = 0,
): number {
  const i = clamp(impact, 0, 1);
  if (i < MIN_DAMAGE_IMPACT) return clamp(current, 0, 1);
  const profile = damageProfileFor(className);
  let gain = i * i * 0.55 * profile.impactMultiplier;
  if (profile.exposedWheels) {
    const side = Math.abs(Math.sin(impactAngleRad));
    gain *= 1 + OPEN_WHEEL_SIDE_EXTRA * side;
  }
  return clamp(current + gain, 0, 1);
}

/** Pit repair quote for the damage on a car, rounded to 10 credits. */
export function repairBill(damage01: number, className: string): number {
  const d = clamp(damage01, 0, 1);
  if (d < MIN_REPAIR_DAMAGE) return 0;
  const { repairCost } = damageProfileFor(className);
  return Math.round((d * repairCost) / 10) * 10;
}

export interface MaintenanceInput {
  className: string;
  /** Damage collected in the event that just finished. */
  raceDamage: number;
  /** Damage stored on this car before the event (Circuit only). */
  carriedDamage?: number;
  ruleset: RulesetId;
  /** Balance after the race payout. */
  money: number;
}

export interface MaintenanceResult {
  ruleset: RulesetId;
  /** Full repair quote for the damage carried into the pit. */
  bill: number;
  /** Money actually taken now (0 when the player cannot pay). */
  charged: number;
  /** Balance after the repair. */
  money: number;
  /** Damage stored for the next event (0 once repaired). */
  carried: number;
  repaired: boolean;
  /** Damage on the car at the end of the event, 0..1. */
  totalDamage: number;
  /** Short feedback label for the results screen. */
  label: string;
}

/**
 * Settle damage and maintenance by regulation.
 * - arcade: cosmetic damage only; no bill, nothing stored.
 * - circuit: the damage carried plus this event's damage is repaired when
 *   the balance covers the quote. Otherwise nothing is charged and the full
 *   damage stays on the car for the next event.
 */
export function settleMaintenance(input: MaintenanceInput): MaintenanceResult {
  const totalDamage = clamp(
    Math.max(0, input.carriedDamage ?? 0) + clamp(input.raceDamage, 0, 1),
    0,
    1,
  );
  if (input.ruleset === 'arcade') {
    return {
      ruleset: 'arcade',
      bill: 0,
      charged: 0,
      money: input.money,
      carried: 0,
      repaired: true,
      totalDamage,
      label: 'ARCADE · BODY RESET',
    };
  }
  const bill = repairBill(totalDamage, input.className);
  if (bill <= 0) {
    return {
      ruleset: 'circuit',
      bill: 0,
      charged: 0,
      money: input.money,
      carried: 0,
      repaired: true,
      totalDamage,
      label: 'NO REPAIR NEEDED',
    };
  }
  const canPay = input.money >= bill;
  return {
    ruleset: 'circuit',
    bill,
    charged: canPay ? bill : 0,
    money: canPay ? input.money - bill : input.money,
    carried: canPay ? 0 : totalDamage,
    repaired: canPay,
    totalDamage,
    label: canPay ? 'PIT REPAIR' : 'REPAIR DEFERRED',
  };
}

/** Damage below the stored threshold is dropped, so a repaired car is clean. */
export function storeDamage(damage01: number): number {
  const d = clamp(damage01, 0, 1);
  return d < MIN_STORED_DAMAGE ? 0 : d;
}
