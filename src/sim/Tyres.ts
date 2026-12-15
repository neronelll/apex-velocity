/**
 * Tyre and surface model (31.03).
 *
 * One table maps a tyre type to its dry/wet/kerb grip, its heat build-up
 * and the temperature where it starts to fade. A car gets its tyre from
 * its class: open-type cars run slicks, rally cars run gravel tyres, the
 * rest run sport tyres. The dry road factor stays at 1.0, so the base
 * handling numbers do not move; the types differ in rain, on kerbs and
 * when the tyres overheat.
 *
 * Grip is applied in three places from one source:
 *   - lateral grip in `CarSim.step` (slide, yaw limit),
 *   - braking deceleration in `CarSim.step`,
 *   - the assist layer (`Driving`), which needs the same decel to plan
 *     the brake point.
 */

import type { CarSpec, Surface } from '../types';

/** Physics model version. Bump on any intentional handling change. */
export const PHYSICS_VERSION = 'apex-physics@2';

export type TyreCompound = 'slick' | 'sport' | 'gravel';

export interface TyreSpec {
  label: string;
  /** Grip factor on a dry road at ideal temperature (base handling). */
  dry: number;
  /** Grip factor in rain. Slicks lose the most. */
  wet: number;
  /** Grip factor on a kerb. */
  kerb: number;
  /** Heat build-up multiplier (slicks work harder and fade sooner). */
  heat: number;
  /** Temperature where grip starts to fade, °C. */
  fadeC: number;
}

export const TYRES: Record<TyreCompound, TyreSpec> = {
  slick: { label: 'Slick', dry: 1, wet: 0.7, kerb: 0.86, heat: 1.3, fadeC: 106 },
  sport: { label: 'Sport', dry: 1, wet: 0.84, kerb: 0.92, heat: 1, fadeC: 118 },
  gravel: { label: 'Gravel', dry: 1, wet: 0.96, kerb: 1, heat: 0.85, fadeC: 126 },
};

/** Tyre fitted to a car, from its class (no per-car table needed). */
export function tyreFor(car: Pick<CarSpec, 'className'>): TyreCompound {
  switch (car.className) {
    case 'Hyper':
    case 'Prototype':
      return 'slick';
    case 'Rally':
      return 'gravel';
    default:
      return 'sport';
  }
}

/**
 * Grip factor from tyre temperature (average of the four corners).
 * Cold tyres (below 82 °C) give a little less grip; between 82 and
 * `fadeC` the tyre is at its best; above that grip falls off, so a long
 * slide or a lock-up costs lap time instead of only dashboard numbers.
 */
export function tempGrip(temps: readonly number[], compound: TyreCompound): number {
  const spec = TYRES[compound];
  if (!temps.length) return 1;
  // Four-corner tyre arrays are the hot path; avoid reduce's closure.
  const avg = temps.length === 4
    ? (temps[0] + temps[1] + temps[2] + temps[3]) / 4
    : temps.reduce((sum, t) => sum + t, 0) / temps.length;
  if (avg < 62) return 0.9;
  if (avg < 82) return 0.9 + ((avg - 62) / 20) * 0.1;
  if (avg <= spec.fadeC) return 1;
  // Fade linearly to 0.76 at 142 °C.
  const t = Math.min(1, (avg - spec.fadeC) / (142 - spec.fadeC));
  return 1 - t * 0.24;
}

/** Grip factor from the surface and the weather, for one tyre type. */
export function surfaceGrip(surface: Surface, wet: boolean, compound: TyreCompound): number {
  const spec = TYRES[compound];
  if (surface === 'grass') return 0.55;
  const base = surface === 'kerb' ? spec.kerb : spec.dry;
  return wet ? base * spec.wet : base;
}

/**
 * Braking deceleration for a car on a surface, m/s². The assist layer
 * uses the same number as the simulation, so the planned brake point and
 * the real stop always agree.
 */
export function brakingDecel(
  spec: Pick<CarSpec, 'brake' | 'className'>,
  surface: Surface,
  wet: boolean,
): number {
  const compound = tyreFor(spec);
  const grip = surfaceGrip(surface, wet, compound);
  return spec.brake * grip * (surface === 'grass' ? 0.7 : 1);
}
