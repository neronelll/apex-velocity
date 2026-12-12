/**
 * Independent random streams derived from one race seed.
 *
 * The simulation must not read wall-clock time or a shared global generator:
 * the AI, the start grid and the visual effects each get their own stream.
 * A visual stream can be consumed at any frame rate without changing the race.
 */

import { Rng } from '../utils/math';

export type RandomStream = 'ai' | 'grid' | 'visual';

const SALT: Record<RandomStream, number> = {
  ai: 0x9e3779b1,
  grid: 0x85ebca6b,
  visual: 0xc2b2ae35,
};

/** Stable 32-bit seed for one subsystem of a race seed. */
export function deriveSeed(raceSeed: number, stream: RandomStream): number {
  let h = (raceSeed ^ SALT[stream]) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** A fresh generator for one subsystem. */
export function rngFor(raceSeed: number, stream: RandomStream): Rng {
  return new Rng(deriveSeed(raceSeed, stream));
}
