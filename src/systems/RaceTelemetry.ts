/**
 * Pure helpers for the realistic race dashboard.
 *
 * Everything here is free of DOM and Three.js so the HUD math can be
 * unit-tested: shift-light counts, tyre temperatures, sector index,
 * gap formatting, lap delta and damage.
 */

import { clamp } from '../utils/math';

export type TyreTemps = [number, number, number, number]; // FL, FR, RL, RR (deg C)

export const TYRE_COLD = 62;
export const TYRE_IDEAL_MIN = 82;
export const TYRE_IDEAL_MAX = 102;
export const TYRE_HOT = 118;

/** Number of shift lights (of `total`) that should be lit for an rpm fraction. */
export function shiftLightsLit(rpm01: number, total = 12): number {
  const r = clamp(rpm01, 0, 1);
  return Math.round(r * total);
}

/** Zone for a shift light index: 'low' | 'mid' | 'high' | 'flash'. */
export function shiftLightZone(index: number, total = 12): 'low' | 'mid' | 'high' {
  const f = total <= 1 ? 1 : index / (total - 1);
  if (f < 0.34) return 'low';
  if (f < 0.72) return 'mid';
  return 'high';
}

/** True when the revs are in the red zone and the lights should flash. */
export function shiftLightsFlash(rpm01: number): boolean {
  return clamp(rpm01, 0, 1) >= 0.92;
}

export interface TyreInput {
  /** Slip ratio from car telemetry (abs lateral slip). */
  slip: number;
  /** Longitudinal speed, m/s. */
  speedMs: number;
  surface: string;
  /** Steering input -1..1. Loading the outside tyre heats it up. */
  steer: number;
  /** Lateral velocity, m/s (positive = sliding right). */
  latVel: number;
  /** Longitudinal acceleration, m/s^2 (positive = accelerating). */
  accel: number;
  /** Tyre heat build-up multiplier from the compound (default 1). */
  heat?: number;
  dt: number;
}

/**
 * Advance tyre temperatures by one step.
 *
 * Sliding and cornering load heat the tyres, driving heats the rears,
 * braking heats the fronts. Clean rolling cools them toward a rolling
 * baseline. Grass cools faster. The result is clamped to a sane range.
 */
function tyreStep(
  temp: number,
  f: number,
  rolling: number,
  slipHeat: number,
  heat: number,
  grassFactor: number,
  coolBase: number,
  d: number,
): number {
  const heatRate = (rolling + slipHeat * 0.22) * f * heat * grassFactor;
  const coolRate = coolBase * (0.55 + clamp((temp - 70) / 90, 0, 1));
  let next = temp + (heatRate - coolRate) * d;
  next += (76 - next) * Math.min(1, d * 0.015);
  return clamp(next, TYRE_COLD - 12, 142);
}

/** Allocation-free tyre update for the simulation hot path. */
export function advanceTyreTemps(
  current: TyreTemps,
  slip: number,
  speedMs: number,
  surface: string,
  steer: number,
  latVel: number,
  accel: number,
  dt: number,
  heat = 1,
): TyreTemps {
  const d = Math.max(0, Math.min(dt, 0.1));
  const speed = Math.abs(speedMs);
  const rolling = speed > 3 ? 0.028 * speed : 0;
  const slipHeat = clamp(slip, 0, 2) * speed * 0.9;
  const onGrass = surface === 'grass';
  const surfaceCool = onGrass ? 3.2 : surface === 'kerb' ? 0.8 : 0;
  const steerLoad = clamp(Math.abs(steer) * speed * 0.012, 0, 1.6);
  const outsideBonus = steer >= 0 ? steerLoad : -steerLoad;
  const driveLoad = accel > 0.5 ? clamp(accel * 0.06, 0, 1) : 0;
  const brakeLoad = accel < -1 ? clamp(-accel * 0.05, 0, 1) : 0;
  const slideSide = clamp(latVel * 0.02, -1, 1);
  const f0 = 1 + outsideBonus + brakeLoad * 0.8 + Math.max(0, -slideSide) * 0.5;
  const f1 = 1 - outsideBonus + brakeLoad * 0.8 + Math.max(0, slideSide) * 0.5;
  const f2 = 1 + outsideBonus * 0.7 + driveLoad + Math.max(0, -slideSide) * 0.4;
  const f3 = 1 - outsideBonus * 0.7 + driveLoad + Math.max(0, slideSide) * 0.4;
  const grassFactor = onGrass ? 0.45 : 1;
  const coolBase = 2.1 + surfaceCool + (speed > 20 ? 0.6 : 0);
  current[0] = tyreStep(current[0], f0, rolling, slipHeat, heat, grassFactor, coolBase, d);
  current[1] = tyreStep(current[1], f1, rolling, slipHeat, heat, grassFactor, coolBase, d);
  current[2] = tyreStep(current[2], f2, rolling, slipHeat, heat, grassFactor, coolBase, d);
  current[3] = tyreStep(current[3], f3, rolling, slipHeat, heat, grassFactor, coolBase, d);
  return current;
}

export function updateTyreTemps(current: TyreTemps, input: TyreInput): TyreTemps {
  return advanceTyreTemps(
    current, input.slip, input.speedMs, input.surface, input.steer,
    input.latVel, input.accel, input.dt, input.heat ?? 1,
  );
}

/** Heat state label for a tyre temperature. */
export function tyreState(temp: number): 'cold' | 'ideal' | 'warm' | 'hot' {
  if (temp >= TYRE_HOT) return 'hot';
  if (temp >= TYRE_IDEAL_MIN && temp <= TYRE_IDEAL_MAX) return 'ideal';
  if (temp > TYRE_IDEAL_MAX) return 'warm';
  return 'cold';
}

/** Sector index (0, 1, 2) for a lap progress fraction 0..1. */
export function sectorIndex(progress01: number): number {
  const f = clamp(progress01, 0, 0.999999);
  return f < 1 / 3 ? 0 : f < 2 / 3 ? 1 : 2;
}

/** Format a gap in seconds, e.g. 1.24 -> "+1.24". */
export function formatGap(seconds: number): string {
  if (!Number.isFinite(seconds)) return '--';
  const sign = seconds < 0 ? '-' : '+';
  return `${sign}${Math.abs(seconds).toFixed(2)}`;
}

/** Gap time (s) for a distance at a speed; speed floor avoids spikes at rest. */
export function gapSeconds(distanceM: number, speedMs: number): number {
  const speed = Math.max(10, Math.abs(speedMs));
  return distanceM / speed;
}

/**
 * Lap delta: current lap elapsed minus the best-lap pace at the same
 * progress. Negative = ahead (good, shown green). Null when there is
 * no best lap yet or progress is unknown.
 */
export function lapDelta(elapsedMs: number, progress01: number, bestLapMs: number): number | null {
  if (bestLapMs <= 0 || progress01 <= 0.01 || progress01 >= 0.999) return null;
  return elapsedMs - bestLapMs * clamp(progress01, 0, 1);
}

/** Format a signed delta in seconds, e.g. -0.42 -> "-0.42". */
export function formatDelta(deltaMs: number): string {
  const s = deltaMs / 1000;
  const sign = s < 0 ? '-' : '+';
  return `${sign}${Math.abs(s).toFixed(2)}`;
}

/** Accumulate damage from an impact (0..1). Gentle taps add almost nothing. */
export function damageFromImpact(current: number, impact: number): number {
  const i = clamp(impact, 0, 1);
  if (i < 0.08) return clamp(current, 0, 1);
  return clamp(current + i * i * 0.55, 0, 1);
}

/** Damage state label. */
export function damageState(damage: number): 'ok' | 'worn' | 'bad' {
  if (damage >= 0.75) return 'bad';
  if (damage >= 0.4) return 'worn';
  return 'ok';
}

/** Short surface label for the dash. */
export function surfaceLabel(surface: string): string {
  if (surface === 'grass') return 'GRASS';
  if (surface === 'kerb') return 'KERB';
  return 'ROAD';
}

/** Slip angle in degrees from a slip ratio. */
export function slipDegrees(slip: number): number {
  return Math.round((Math.atan(clamp(slip, 0, 3)) * 180) / Math.PI);
}
