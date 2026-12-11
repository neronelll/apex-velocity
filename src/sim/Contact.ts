/**
 * Collision stages (06.04), split so each part can be tested on its own:
 *
 *   1. contact detection   — `detectContacts`: overlapping pairs, the
 *      contact normal and the closing speed along it (angle of impact).
 *   2. impulse             — `applyImpulse`: mass-weighted velocity change.
 *      A side contact must never accelerate the pair, so the impulse is
 *      capped at removing the closing speed, and a small inelastic loss
 *      (`SPEED_LOSS`) is always charged.
 *   3. overlap correction  — `correctOverlap`: positional separation along
 *      the normal, mass-weighted, capped per step so a pile-up resolves
 *      over several frames instead of exploding.
 *   4. speed loss          — the inelastic fraction above plus friction
 *      scrub proportional to the impulse.
 *   5. visual response     — per-car `contactFlash` and a yaw kick from the
 *      off-centre hit (lever arm), applied by the car sim next step.
 *
 * Barrier hits go through the same stages in `CarSim.step` via
 * `wallImpulse` here: the push-out can only move the car back inside, so
 * a hit can never throw it outside the track.
 *
 * Shared by the game loop (`Game`) and the headless tests, so events,
 * damage and contacts always come from the same code.
 */

import { clamp } from '../utils/math';
import type { Vehicle } from './Vehicle';

/** Distance at which two cars count as touching (metres). */
export const CONTACT_RADIUS = 2.15;
/** Single-step positional push-out cap, so pile-ups resolve smoothly. */
export const MAX_CORRECTION_M = 0.35;
/** Fraction of closing speed kept after a car-car impulse (inelastic). */
export const RESTITUTION_CAR = 0.25;
/** Fraction of closing speed kept after a wall hit (inelastic). */
export const RESTITUTION_WALL = 0.15;
/** Extra speed scrub per unit of applied impulse. */
export const FRICTION_SCRUB = 0.06;
/** Lever-arm yaw kick per unit of off-centre impulse (rad/s per m/s). */
export const YAW_KICK_PER_M = 0.06;

export interface Contact {
  /** 1-based slot of the first car. */
  a: number;
  /** 1-based slot of the second car. */
  b: number;
  /** 0..0.5, how hard the hit was. */
  strength: number;
}

export interface ContactInfo {
  /** Indices into the cars array. */
  a: number;
  b: number;
  /** Unit normal from a to b (XZ plane). */
  nx: number;
  nz: number;
  /** Closing speed along the normal, m/s (>= 0 when approaching). */
  closingSpeed: number;
  /** Angle of impact: 0 = head-on along the normal, PI/2 = pure graze. */
  impactAngleRad: number;
  /** Overlap depth in metres (0 when just touching). */
  overlapM: number;
  /** Impulse strength 0..0.5 for events/HUD (matches the old scale). */
  strength: number;
}

/** Stage 1: find every overlapping pair with its normal and closing speed. */
export function detectContacts(cars: Vehicle[], radius = CONTACT_RADIUS): ContactInfo[] {
  const out: ContactInfo[] = [];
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
      const relVx = b.velocity.x - a.velocity.x;
      const relVz = b.velocity.z - a.velocity.z;
      const sep = relVx * nx + relVz * nz;
      const closingSpeed = Math.max(0, -sep);
      const relSpeed = Math.max(0.0001, Math.hypot(relVx, relVz));
      const cosAngle = clamp(closingSpeed / relSpeed, 0, 1);
      out.push({
        a: i,
        b: j,
        nx,
        nz,
        closingSpeed,
        impactAngleRad: Math.acos(cosAngle),
        overlapM: radius - dist,
        strength: Math.min(0.5, closingSpeed / 22),
      });
    }
  }
  return out;
}

/**
 * Stage 2+4: apply the mass-weighted impulse along the normal.
 *
 * The impulse is capped so it can never remove more than the closing
 * speed times (1 + restitution): the pair separates gently, but a side
 * graze (mostly tangential motion) barely changes any speed, and no
 * component ever gains energy. A small friction scrub is charged on top.
 * Returns the applied impulse magnitude (for the visual response).
 */
export function applyImpulse(
  a: Vehicle,
  b: Vehicle,
  contact: Pick<ContactInfo, 'nx' | 'nz' | 'closingSpeed'>,
): number {
  if (contact.closingSpeed <= 0) return 0;
  const totalMass = a.spec.mass + b.spec.mass;
  const maxImpulse = (contact.closingSpeed * (1 + RESTITUTION_CAR)) / totalMass;
  const impulse = maxImpulse;
  const scrub = 1 - Math.min(0.3, impulse * FRICTION_SCRUB);
  a.velocity.x -= (contact.nx * impulse * b.spec.mass) * scrub;
  a.velocity.z -= (contact.nz * impulse * b.spec.mass) * scrub;
  b.velocity.x += (contact.nx * impulse * a.spec.mass) * scrub;
  b.velocity.z += (contact.nz * impulse * a.spec.mass) * scrub;
  return impulse;
}

/** Stage 3: positional separation along the normal, capped per step. */
export function correctOverlap(a: Vehicle, b: Vehicle, contact: ContactInfo): void {
  if (contact.overlapM <= 0) return;
  const total = a.spec.mass + b.spec.mass;
  const push = Math.min(contact.overlapM, MAX_CORRECTION_M);
  const pushA = push * (b.spec.mass / total);
  const pushB = push * (a.spec.mass / total);
  a.position.x -= contact.nx * pushA;
  a.position.z -= contact.nz * pushA;
  b.position.x += contact.nx * pushB;
  b.position.z += contact.nz * pushB;
}

/**
 * Stage 5 (car part): visual flash + contact damage + yaw kick.
 *
 * The yaw kick comes from the lever arm: the impulse applied at the
 * contact point, offset from the car's centre along its forward axis,
 * twists the car. Off-centre side hits spin a little; centred hits don't.
 */
function applyVisualResponse(car: Vehicle, other: Vehicle, contact: ContactInfo, impulse: number): void {
  const running = car.telemetry.contactFlash;
  car.telemetry.contactFlash = Math.min(1, Math.max(running, contact.strength * 2));
  if (contact.strength > 0.05) car.applyContactDamage(contact.strength);

  // Lever arm: contact point relative to the car centre, along forward.
  const mx = (car.position.x + other.position.x) / 2 - car.position.x;
  const mz = (car.position.z + other.position.z) / 2 - car.position.z;
  const fwd = car.forward();
  const lever = mx * fwd.x + mz * fwd.z;
  const kick = clamp(lever * impulse * YAW_KICK_PER_M, -0.9, 0.9);
  if (Math.abs(kick) > 1e-4) car.applyContactYawKick(kick);
}

/**
 * Resolve every overlapping pair through the five stages and return the
 * contacts where `player` took part (strongest last), for race events.
 */
export function resolveCarContacts(
  cars: Vehicle[],
  player: Vehicle | null,
  radius = CONTACT_RADIUS,
): Contact[] {
  const contacts = detectContacts(cars, radius);
  const hits: { a: number; b: number; strength: number }[] = [];
  for (const c of contacts) {
    const a = cars[c.a];
    const b = cars[c.b];
    // Recovery protection (06.05): a just-repositioned car ignores the
    // impulse/overlap stages, so a pile-up cannot instantly re-wedge it.
    // Detection and events still ran; only physics is skipped.
    if (a.contactProtected || b.contactProtected) continue;
    const impulse = applyImpulse(a, b, c);
    correctOverlap(a, b, c);
    if (impulse > 0) {
      applyVisualResponse(a, b, c, impulse);
      // The other car's normal points the opposite way; mirror it.
      applyVisualResponse(b, a, { ...c, nx: -c.nx, nz: -c.nz }, impulse);
    }
    if (player && (a === player || b === player) && c.strength > 0.05) {
      hits.push({ a: c.a + 1, b: c.b + 1, strength: c.strength });
    }
  }
  return hits;
}

/**
 * Wall impulse (stages 2+4 for barriers): reflect the into-wall velocity
 * component with restitution, then scrub. The caller clamps the position
 * back inside the barrier first, so nothing here can add outward motion.
 * Returns the impact strength 0..1 for telemetry/damage.
 */
export function wallImpulse(
  velocity: { x: number; z: number },
  rightX: number,
  rightZ: number,
  dir: 1 | -1,
): number {
  const latVel = velocity.x * rightX + velocity.z * rightZ;
  if (latVel * dir <= 0) return 0;
  const impact = Math.min(1, Math.abs(latVel) / 14);
  const reflected = -latVel * (1 + RESTITUTION_WALL);
  const delta = reflected - latVel;
  velocity.x += rightX * delta;
  velocity.z += rightZ * delta;
  const scrub = 1 - Math.min(0.45, Math.abs(latVel) * 0.02);
  velocity.x *= scrub;
  velocity.z *= scrub;
  // Hard guarantee: no outward (into-wall) lateral component may remain.
  const after = velocity.x * rightX + velocity.z * rightZ;
  if (after * dir > 0) {
    velocity.x -= rightX * after;
    velocity.z -= rightZ * after;
  }
  return impact;
}
