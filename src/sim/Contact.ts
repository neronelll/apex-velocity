/**
 * Car-versus-car contacts: separation, impulse and the list of hits the
 * player took part in. Shared by the game loop and the headless race, so the
 * collision events come from the same code in both.
 */

import type { Vehicle } from './Vehicle';

export interface Contact {
  /** 1-based slot of the first car. */
  a: number;
  /** 1-based slot of the second car. */
  b: number;
  /** 0..0.5, how hard the hit was. */
  strength: number;
}

/**
 * Resolve every overlapping pair. Returns the contacts where `player` is one
 * of the cars, strongest last. The cars are moved and their velocities change.
 */
export function resolveCarContacts(
  cars: Vehicle[],
  player: Vehicle | null,
  radius = 2.15,
): Contact[] {
  const contacts: Contact[] = [];
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > radius * radius || distSq < 0.0001) continue;
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = radius - dist;

      const totalMass = a.spec.mass + b.spec.mass;
      const pushA = overlap * (b.spec.mass / totalMass);
      const pushB = overlap * (a.spec.mass / totalMass);
      a.position.x -= nx * pushA;
      a.position.z -= nz * pushA;
      b.position.x += nx * pushB;
      b.position.z += nz * pushB;

      const relVx = b.velocity.x - a.velocity.x;
      const relVz = b.velocity.z - a.velocity.z;
      const sep = relVx * nx + relVz * nz;
      if (sep >= 0) continue;

      const impulse = (-sep * 1.4) / totalMass;
      a.velocity.x -= nx * impulse * b.spec.mass;
      a.velocity.z -= nz * impulse * b.spec.mass;
      b.velocity.x += nx * impulse * a.spec.mass;
      b.velocity.z += nz * impulse * a.spec.mass;

      if (player && (a === player || b === player)) {
        const strength = Math.min(0.5, Math.abs(sep) / 22);
        if (strength > 0.05) contacts.push({ a: i + 1, b: j + 1, strength });
      }
    }
  }
  return contacts;
}
