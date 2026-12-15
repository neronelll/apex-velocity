/**
 * Collision stages (06.04, body shape 31.02), split so each part can be
 * tested on its own:
 *
 *   1. contact detection   — `detectContacts`: overlapping body boxes with
 *      the contact normal, the depth and the contact point. The body is a
 *      compact oriented box built from `CarSpec.shape` (half length, half
 *      width, plus a small skin), so a staggered side graze is found even
 *      when the car centres are far apart.
 *   2. impulse             — `applyImpulse`: mass-weighted velocity change
 *      along the normal. A side contact must never accelerate the pair, so
 *      the impulse is capped at removing the closing speed, and a small
 *      inelastic loss (`SPEED_LOSS`) is always charged.
 *   3. overlap correction  — `correctOverlap`: positional separation along
 *      the normal, mass-weighted, capped per step so a pile-up resolves
 *      over several frames instead of exploding.
 *   4. speed loss          — the inelastic fraction above plus friction
 *      scrub proportional to the impulse.
 *   5. visual response     — per-car `contactFlash` and a yaw kick applied
 *      at the contact point (the lever arm from the car centre).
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

/**
 * Contact skin around the body box (metres). Two boxes touch when their
 * skins overlap, so a light rub registers without a visible gap.
 */
export const BODY_SKIN_M = 0.04;
/**
 * Safety cap for one positional push-out step. The oriented solver removes
 * the measured body overlap in the same step (a body never stays inside
 * another), so this only guards a pathological overlap such as a teleport.
 */
export const MAX_CORRECTION_M = 4.0;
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
  /** World contact point on the shared body edge (XZ). */
  px: number;
  pz: number;
  /** Closing speed along the normal, m/s (>= 0 when approaching). */
  closingSpeed: number;
  /** Angle of impact: 0 = head-on along the normal, PI/2 = pure graze. */
  impactAngleRad: number;
  /** Overlap depth of the body boxes in metres (0 when just touching). */
  overlapM: number;
  /** Impulse strength 0..0.5 for events/HUD (matches the old scale). */
  strength: number;
}

/** Half extents of the body box, including the contact skin. */
function halfExtents(car: Vehicle): { halfLength: number; halfWidth: number } {
  return {
    halfLength: car.spec.shape.length + BODY_SKIN_M,
    halfWidth: car.spec.shape.width + BODY_SKIN_M,
  };
}

/** Broad-phase reach of one body box (its diagonal), allocation-free. */
function bodyReach(car: Vehicle): number {
  return Math.hypot(
    car.spec.shape.length + BODY_SKIN_M,
    car.spec.shape.width + BODY_SKIN_M,
  );
}

/**
 * Stage 1: find every overlapping pair of body boxes with its normal,
 * penetration depth and contact point.
 *
 * The separating-axis test runs over the four box axes (two per car); the
 * cheapest overlapping axis is the contact normal. A pair separated on any
 * axis cannot touch, so cars in neighbouring lanes never register.
 */
export function detectContacts(cars: Vehicle[]): ContactInfo[] {
  const out: ContactInfo[] = [];
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    const reachA = bodyReach(a);
    const syA = Math.sin(a.yaw), cyA = Math.cos(a.yaw);
    const fwdA = { x: syA, z: cyA }, rightA = { x: cyA, z: -syA };
    const hlA = a.spec.shape.length + BODY_SKIN_M;
    const hwA = a.spec.shape.width + BODY_SKIN_M;
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const limit = reachA + bodyReach(b);
      if (dx * dx + dz * dz > limit * limit) continue;

      const syB = Math.sin(b.yaw), cyB = Math.cos(b.yaw);
      const fwdBX = syB, fwdBZ = cyB, rightBX = cyB, rightBZ = -syB;
      const hlB = b.spec.shape.length + BODY_SKIN_M;
      const hwB = b.spec.shape.width + BODY_SKIN_M;
      const relVx = b.velocity.x - a.velocity.x;
      const relVz = b.velocity.z - a.velocity.z;
      let depth = Infinity;
      let approachDepth = Infinity;
      let nx = 0;
      let nz = 0;
      let approachX = 0;
      let approachZ = 0;
      let separated = false;
      // Separating-axis test over the four body axes. Kept scalar and
      // allocation-free: only pairs that truly touch build corner data.
      for (let k = 0; k < 4; k++) {
        const ax = k === 0 ? fwdA.x : k === 1 ? rightA.x : k === 2 ? fwdBX : rightBX;
        const az = k === 0 ? fwdA.z : k === 1 ? rightA.z : k === 2 ? fwdBZ : rightBZ;
        const overlap =
          Math.abs(ax * fwdA.x + az * fwdA.z) * hlA + Math.abs(ax * rightA.x + az * rightA.z) * hwA +
          Math.abs(ax * fwdBX + az * fwdBZ) * hlB + Math.abs(ax * rightBX + az * rightBZ) * hwB -
          Math.abs(dx * ax + dz * az);
        if (overlap <= 0) {
          separated = true;
          break;
        }
        // Orient the axis from a to b.
        const sign = dx * ax + dz * az >= 0 ? 1 : -1;
        const signedX = ax * sign;
        const signedZ = az * sign;
        if (overlap < depth) {
          depth = overlap;
          nx = signedX;
          nz = signedZ;
        }
        // A body can be deeply overlapping on a side axis while the cars
        // close along another one (a rear-end is laterally aligned). The
        // impulse must act along an axis that actually closes, so the
        // shallowest closing axis wins over the shallowest axis overall.
        const closing = -(relVx * signedX + relVz * signedZ);
        if (closing > 0.05 && overlap < approachDepth) {
          approachDepth = overlap;
          approachX = signedX;
          approachZ = signedZ;
        }
      }
      if (separated || depth <= 0 || !Number.isFinite(depth)) continue;
      const usingApproach = Number.isFinite(approachDepth);
      const contactDepth = usingApproach ? approachDepth : depth;
      const cnx = usingApproach ? approachX : nx;
      const cnz = usingApproach ? approachZ : nz;

      // Contact point: the deepest body corner of each car inside the other.
      // A corner (not an edge midpoint) keeps the lever arm of an off-centre
      // hit large and of a centred hit near zero.
      const fwdB = { x: fwdBX, z: fwdBZ }, rightB = { x: rightBX, z: rightBZ };
      const cornerDepth = (corner: { x: number; z: number }, car: Vehicle, fwd: { x: number; z: number }, rgt: { x: number; z: number }, hl: number, hw: number): number => {
        const cx = corner.x - car.position.x;
        const cz = corner.z - car.position.z;
        const along = cx * fwd.x + cz * fwd.z;
        const lateral = cx * rgt.x + cz * rgt.z;
        if (Math.abs(along) > hl || Math.abs(lateral) > hw) return -1;
        return Math.min(hl - Math.abs(along), hw - Math.abs(lateral));
      };
      const corners = (car: Vehicle, fwd: { x: number; z: number }, rgt: { x: number; z: number }, hl: number, hw: number): { x: number; z: number }[] => [
        { x: car.position.x + fwd.x * hl + rgt.x * hw, z: car.position.z + fwd.z * hl + rgt.z * hw },
        { x: car.position.x + fwd.x * hl - rgt.x * hw, z: car.position.z + fwd.z * hl - rgt.z * hw },
        { x: car.position.x - fwd.x * hl + rgt.x * hw, z: car.position.z - fwd.z * hl + rgt.z * hw },
        { x: car.position.x - fwd.x * hl - rgt.x * hw, z: car.position.z - fwd.z * hl - rgt.z * hw },
      ];
      const deepestCorner = (
        inside: { x: number; z: number }[],
        insideCar: Vehicle, insideFwd: { x: number; z: number }, insideRgt: { x: number; z: number }, insideHl: number, insideHw: number,
      ): { x: number; z: number } | null => {
        let best: { x: number; z: number } | null = null;
        let bestDepth = 0;
        for (const corner of inside) {
          const value = cornerDepth(corner, insideCar, insideFwd, insideRgt, insideHl, insideHw);
          if (value > bestDepth) {
            bestDepth = value;
            best = corner;
          }
        }
        return best;
      };
      const aCorner = deepestCorner(corners(a, fwdA, rightA, hlA, hwA), b, fwdB, rightB, hlB, hwB);
      const bCorner = deepestCorner(corners(b, fwdB, rightB, hlB, hwB), a, fwdA, rightA, hlA, hwA);
      let px: number;
      let pz: number;
      if (aCorner && bCorner) {
        px = (aCorner.x + bCorner.x) / 2;
        pz = (aCorner.z + bCorner.z) / 2;
      } else if (aCorner ?? bCorner) {
        const only = (aCorner ?? bCorner)!;
        px = only.x;
        pz = only.z;
      } else {
        px = (a.position.x + b.position.x) / 2;
        pz = (a.position.z + b.position.z) / 2;
      }

      const sep = relVx * cnx + relVz * cnz;
      const closingSpeed = Math.max(0, -sep);
      const relSpeed = Math.max(0.0001, Math.hypot(relVx, relVz));
      const cosAngle = clamp(closingSpeed / relSpeed, 0, 1);
      out.push({
        a: i,
        b: j,
        nx: cnx,
        nz: cnz,
        px,
        pz,
        closingSpeed,
        impactAngleRad: Math.acos(cosAngle),
        overlapM: contactDepth,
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
 * The yaw kick comes from the lever arm: the torque of the impulse
 * applied at the contact point about the car centre (cross product of the
 * offset and the contact normal). Corner hits spin a little; centred hits
 * do not twist the car.
 */
function applyVisualResponse(car: Vehicle, contact: ContactInfo, impulse: number): void {
  const running = car.telemetry.contactFlash;
  car.telemetry.contactFlash = Math.min(1, Math.max(running, contact.strength * 2));
  // Class-aware damage (31.05): an open-wheel car pays more on a side hit.
  if (contact.strength > 0.05) car.applyContactDamage(contact.strength, contact.impactAngleRad);

  // Lever arm: the perpendicular offset of the contact point from the
  // impulse line. A centred hit has no lever, a corner hit does.
  const lever =
    (contact.px - car.position.x) * contact.nz - (contact.pz - car.position.z) * contact.nx;
  const kick = clamp(lever * impulse * YAW_KICK_PER_M, -0.9, 0.9);
  if (Math.abs(kick) > 1e-4) car.applyContactYawKick(kick);
}

/**
 * Resolve every overlapping pair through the five stages and return the
 * contacts where `player` took part (strongest last), for race events.
 */
export function resolveCarContacts(cars: Vehicle[], player: Vehicle | null): Contact[] {
  const contacts = detectContacts(cars);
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
      applyVisualResponse(a, c, impulse);
      // The other car's normal points the opposite way; mirror it.
      const _nx = c.nx, _nz = c.nz;
      c.nx = -_nx; c.nz = -_nz;
      applyVisualResponse(b, c, impulse);
      c.nx = _nx; c.nz = _nz;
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
