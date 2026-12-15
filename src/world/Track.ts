/**
 * Track model: a closed Catmull-Rom spline sampled into equally spaced points.
 * All racing logic (progress, surface, boundaries) works on those samples.
 *
 * Relief rule: the mesh is built by sweeping the road cross-section along
 * these very samples, and every height/bank query interpolates between
 * the two neighbouring samples (frameAt). Nothing uses the raw analytic
 * curve alone, so display, walls and physics heights agree everywhere.
 *
 */

import * as THREE from 'three';
import type { Projection, Surface, TrackSpec } from '../types';
import { clamp, wrapAngle } from '../utils/math';

export interface TrackSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  dist: number;
  /** Signed curvature in rad/m, positive turns right. */
  curvature: number;
  /** Bank angle of the road surface at this sample (radians). */
  bank: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const SPACING = 1.6;
/** Local projection window (± samples). A racing car moves less than one
 * sample per step and camera/contact queries stay within a few metres of
 * the car's hint, so a wide scan was pure repeated work. Far teleports still
 * trigger the full-track fallback below. */
const SEARCH_WINDOW = 12;

export class Track {
  readonly spec: TrackSpec;
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: TrackSample[] = [];
  readonly length: number;
  /** Exact distance between adjacent samples (metres). */
  readonly sampleSpacing: number;
  readonly halfWidth: number;
  /** Sample index where the start / finish line sits. */
  readonly startIndex = 0;
  /** Lateral limit the car body may reach before it hits a barrier. */
  readonly barrierOffset: number;

  constructor(spec: TrackSpec) {
    this.spec = spec;
    this.halfWidth = spec.width / 2;
    // The car tests its footprint against the wall at the outer kerb edge.
    this.barrierOffset = this.halfWidth + 1.18;

    const pts = spec.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    this.curve.arcLengthDivisions = 2000;
    this.length = this.curve.getLength();

    const count = Math.max(96, Math.round(this.length / SPACING));
    const points = this.curve.getSpacedPoints(count);
    // getSpacedPoints returns count+1 points, last equals first for closed curves.
    for (let i = 0; i < count; i++) {
      const pos = points[i].clone();
      this.samples.push({
        pos,
        tangent: new THREE.Vector3(0, 0, 1),
        right: new THREE.Vector3(1, 0, 0),
        dist: (i / count) * this.length,
        curvature: 0,
        bank: 0,
      });
    }

    const n = this.samples.length;
    for (let i = 0; i < n; i++) {
      const a = this.samples[i];
      const b = this.samples[(i + 1) % n];
      a.tangent.subVectors(b.pos, a.pos).normalize();
      // Right-hand side of travel: cross(UP, tangent).
      // For tangent (0,0,1) this gives (1,0,0) = +X. On screen, with the
      // chase camera behind the car looking along +tangent, +right appears
      // on the viewer's right. Car.right() must use the same convention:
      // right = (cos yaw, 0, -sin yaw) for forward = (sin yaw, 0, cos yaw).
      a.right.crossVectors(UP, a.tangent).normalize();
    }

    // Curvature is computed from the turn rate of the tangent, then smoothed.
    for (let i = 0; i < n; i++) {
      const a = this.samples[i];
      const b = this.samples[(i + 1) % n];
      const seg = a.pos.distanceTo(b.pos) || 1;
      const cross = a.tangent.clone().cross(b.tangent).y;
      const dot = clamp(a.tangent.dot(b.tangent), -1, 1);
      const angle = Math.atan2(cross, dot);
      a.curvature = angle / seg;
    }

    const smoothed: number[] = [];
    const window = 6;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -window; k <= window; k++) {
        sum += this.samples[(i + k + n) % n].curvature;
      }
      smoothed.push(sum / (window * 2 + 1));
    }
    for (let i = 0; i < n; i++) {
      this.samples[i].curvature = smoothed[i];
    }

    // Banking: tilt the road into the corner a little for a nicer look.
    for (let i = 0; i < n; i++) {
      const c = this.samples[i].curvature;
      this.samples[i].bank = clamp(-c * 26, -0.12, 0.12);
    }
    this.sampleSpacing = this.length / this.samples.length;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  /** Wrap an index into the sample array. */
  wrapIndex(i: number): number {
    const n = this.samples.length;
    return ((i % n) + n) % n;
  }

  sampleAt(index: number): TrackSample {
    return this.samples[this.wrapIndex(index)];
  }

  /** Interpolated frame at a distance: position + right + bank + slope.
   *  Pass `out` to reuse its vectors (hot paths); otherwise allocates
   *  exactly as before. */
  frameAt(distance: number, out?: {
    pos: THREE.Vector3; right: THREE.Vector3; tangent: THREE.Vector3;
    bank: number; index: number; t: number;
  }): {
    pos: THREE.Vector3;
    right: THREE.Vector3;
    tangent: THREE.Vector3;
    bank: number;
    index: number;
    t: number;
  } {
    const d = ((distance % this.length) + this.length) % this.length;
    const f = d / this.sampleSpacing;
    const floor = Math.floor(f);
    const i0 = floor % this.samples.length;
    const i1 = (i0 + 1) % this.samples.length;
    const t = Math.max(0, Math.min(1, f - floor));
    const a = this.samples[i0];
    const b = this.samples[i1];
    const pos = out ? out.pos.lerpVectors(a.pos, b.pos, t) : new THREE.Vector3().lerpVectors(a.pos, b.pos, t);
    const right = out ? out.right.lerpVectors(a.right, b.right, t).normalize() : new THREE.Vector3().lerpVectors(a.right, b.right, t).normalize();
    const tangent = out ? out.tangent.lerpVectors(a.tangent, b.tangent, t).normalize() : new THREE.Vector3().lerpVectors(a.tangent, b.tangent, t).normalize();
    const bank = a.bank + (b.bank - a.bank) * t;
    if (out) { out.bank = bank; out.index = i0; out.t = t; return out; }
    return { pos, right, tangent, bank, index: i0, t };
  }

  /** Centre-line surface height at a distance/lateral — scalar, no allocation. */
  surfaceYAt(distance: number, lateral: number): number {
    const d = ((distance % this.length) + this.length) % this.length;
    const f = d / this.sampleSpacing;
    const floor = Math.floor(f);
    const n = this.samples.length;
    const a = this.samples[floor % n];
    const b = this.samples[(floor + 1) % n];
    const t = Math.max(0, Math.min(1, f - floor));
    const posY = a.pos.y + (b.pos.y - a.pos.y) * t;
    const bank = a.bank + (b.bank - a.bank) * t;
    return posY + this.sectionHeight(lateral, bank);
  }

  /** Interpolated bank at a distance — scalar, no allocation. */
  bankAt(distance: number): number {
    const d = ((distance % this.length) + this.length) % this.length;
    const f = d / this.sampleSpacing;
    const floor = Math.floor(f);
    const n = this.samples.length;
    const a = this.samples[floor % n];
    const b = this.samples[(floor + 1) % n];
    const t = Math.max(0, Math.min(1, f - floor));
    return a.bank + (b.bank - a.bank) * t;
  }

  /** Nearest sample index for a point (identical search rules to project()). */
  private nearestIndex(px: number, py: number, pz: number, hint: number): number {
    const n = this.samples.length;
    let bestIndex = hint >= 0 ? hint : 0;
    let bestDist = Infinity;
    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const s = this.samples[i].pos;
        const dx = s.x - px; const dy = s.y - py; const dz = s.z - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestDist) { bestDist = d; bestIndex = i; }
      }
    } else {
      for (let k = -SEARCH_WINDOW; k <= SEARCH_WINDOW; k++) {
        const i = (hint + k + n) % n;
        const s = this.samples[i];
        const dx = s.pos.x - px;
        const dz = s.pos.z - pz;
        const d = dx * dx + dz * dz;
        if (d < bestDist) { bestDist = d; bestIndex = i; }
      }
      if (bestDist > 60 * 60) {
        for (let i = 0; i < n; i++) {
          const s = this.samples[i].pos;
          const dx = s.x - px; const dy = s.y - py; const dz = s.z - pz;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestDist) { bestDist = d; bestIndex = i; }
        }
      }
    }
    return bestIndex;
  }

  /** Surface Y under a world point — scalar version of project().surfaceY. */
  surfaceYAtPoint(px: number, py: number, pz: number, hint = -1): number {
    const bestIndex = this.nearestIndex(px, py, pz, hint);
    const s = this.samples[bestIndex];
    const dx = px - s.pos.x; const dy = py - s.pos.y; const dz = pz - s.pos.z;
    const lateral = dx * s.right.x + dy * s.right.y + dz * s.right.z;
    const forwardDelta = dx * s.tangent.x + dy * s.tangent.y + dz * s.tangent.z;
    let along = s.dist + forwardDelta;
    along = ((along % this.length) + this.length) % this.length;
    return this.surfaceYAt(along, lateral);
  }

  /** Position at a distance along the lap, on the road surface.
   *  Pass `out` to reuse it (hot paths). */
  positionAt(distance: number, lateral = 0, out?: THREE.Vector3): THREE.Vector3 {
    const d = ((distance % this.length) + this.length) % this.length;
    const f = d / this.sampleSpacing;
    const floor = Math.floor(f);
    const n = this.samples.length;
    const i0 = floor % n;
    const a = this.samples[i0];
    const b = this.samples[(i0 + 1) % n];
    const t = Math.max(0, Math.min(1, f - floor));
    // Same arithmetic as frameAt(...).right.normalize(), without allocating.
    let rx = a.right.x + (b.right.x - a.right.x) * t;
    let ry = a.right.y + (b.right.y - a.right.y) * t;
    let rz = a.right.z + (b.right.z - a.right.z) * t;
    const inv = 1 / (Math.sqrt(rx * rx + ry * ry + rz * rz) || 1);
    rx *= inv; ry *= inv; rz *= inv;
    const pos = out ?? new THREE.Vector3();
    pos.set(
      a.pos.x + (b.pos.x - a.pos.x) * t + rx * lateral,
      a.pos.y + (b.pos.y - a.pos.y) * t + ry * lateral,
      a.pos.z + (b.pos.z - a.pos.z) * t + rz * lateral,
    );
    const bank = a.bank + (b.bank - a.bank) * t;
    pos.y += this.sectionHeight(lateral, bank);
    return pos;
  }

  /** Tangent at a distance along the lap. */
  tangentAt(distance: number): THREE.Vector3 {
    return this.frameAt(distance).tangent;
  }

  /** Nearest point on the spline, searched around a hint index.
   *  `windowSamples` lets per-step car queries use a tiny local window;
   *  a full scan still runs whenever the local best is too far to trust. */
  project(point: THREE.Vector3, hint = -1, out?: Projection, windowSamples = SEARCH_WINDOW): Projection {
    const n = this.samples.length;
    let bestIndex = hint >= 0 ? hint : 0;
    let bestDist = Infinity;

    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const s = this.samples[i].pos;
        const dx = s.x - point.x; const dy = s.y - point.y; const dz = s.z - point.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          bestIndex = i;
        }
      }
    } else {
      const w = Math.max(1, windowSamples | 0);
      for (let k = -w; k <= w; k++) {
        const i = (hint + k + n) % n;
        const s = this.samples[i].pos;
        // Cheap planar distance keeps the search stable on slopes.
        const dx = s.x - point.x;
        const dz = s.z - point.z;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          bestIndex = i;
        }
      }
      // If the local window did not get close (far hint / teleport), fall
      // back to a full scan. The margin covers road width and normal motion.
      const trust = w * this.sampleSpacing * 0.75;
      if (bestDist > trust * trust) {
        for (let i = 0; i < n; i++) {
          const s = this.samples[i].pos;
          const dx = s.x - point.x; const dy = s.y - point.y; const dz = s.z - point.z;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestDist) {
            bestDist = d;
            bestIndex = i;
          }
        }
      }
    }

    const s = this.samples[bestIndex];
    const dx = point.x - s.pos.x;
    const dy = point.y - s.pos.y;
    const dz = point.z - s.pos.z;
    const lateral = dx * s.right.x + dy * s.right.y + dz * s.right.z;
    const forwardDelta = dx * s.tangent.x + dy * s.tangent.y + dz * s.tangent.z;
    let along = s.dist + forwardDelta;
    along = ((along % this.length) + this.length) % this.length;

    // Height from the SAME interpolated frame the mesh is built with.
    // (surfaceHeight from the nearest sample floated/sank the car on
    // slopes — the "levitation" bug.) Scalar interpolation avoids three
    // vector allocations on every projection.
    const f = along / this.sampleSpacing;
    const floor = Math.floor(f);
    const fa = this.samples[floor % n];
    const fb = this.samples[(floor + 1) % n];
    const ft = Math.max(0, Math.min(1, f - floor));
    const posY = fa.pos.y + (fb.pos.y - fa.pos.y) * ft;
    const bank = fa.bank + (fb.bank - fa.bank) * ft;
    const surfaceY = posY + this.sectionHeight(lateral, bank);

    if (out) {
      out.index = bestIndex;
      out.along = along;
      out.lateral = lateral;
      out.tangent.copy(s.tangent);
      out.right.copy(s.right);
      out.center.copy(s.pos);
      out.surfaceY = surfaceY;
      return out;
    }
    return {
      index: bestIndex,
      along,
      lateral,
      tangent: s.tangent.clone(),
      right: s.right.clone(),
      center: s.pos.clone(),
      surfaceY,
    };
  }

  // Ribbon offsets — must match TrackBuilder exactly.
  static ROAD_Y = 0.04;
  static KERB_Y_INNER = 0.05;
  static KERB_Y_OUTER = 0.14;
  static VERGE_Y_INNER = 0.08;
  static VERGE_Y_OUTER = -0.02;
  static KERB_W = 1.2;
  static VERGE_W = 6.8;

  /** Height of the drivable surface at a lateral offset. */
  surfaceHeight(sample: TrackSample, lateral: number): number {
    const lat = clamp(lateral, -this.halfWidth, this.halfWidth);
    return sample.pos.y + Math.tan(sample.bank) * lat + Track.ROAD_Y;
  }

  /**
   * Cross-section height profile at a lateral offset, relative to the
   * centre-line height at the same distance. This is the single source
   * of truth used by BOTH the mesh (TrackBuilder) and the car physics:
   *   |lat| <= halfWidth            → road banks with the track
   *   halfWidth < |lat| <= +KERB_W  → kerb rises to KERB_Y_OUTER
   *   beyond                        → verge falls to VERGE_Y_OUTER
   * Centre heights come from frameAt(), so on slopes the centre is the
   * interpolated spline height — mesh and car can never disagree.
   */
  sectionHeight(lateral: number, bank: number): number {
    const abs = Math.abs(lateral);
    const bankAtEdge = Math.tan(bank) * Math.sign(lateral) * this.halfWidth;
    if (abs <= this.halfWidth) {
      return Math.tan(bank) * lateral + Track.ROAD_Y;
    }
    if (abs <= this.halfWidth + Track.KERB_W) {
      const t = (abs - this.halfWidth) / Track.KERB_W;
      return bankAtEdge + Track.KERB_Y_INNER + (Track.KERB_Y_OUTER - Track.KERB_Y_INNER) * t;
    }
    const t = Math.min(1, (abs - this.halfWidth - Track.KERB_W) / Track.VERGE_W);
    return bankAtEdge + Track.VERGE_Y_INNER + (Track.VERGE_Y_OUTER - Track.VERGE_Y_INNER) * t;
  }

  /**
   * True mesh height under the car: centre height interpolated along
   * the lap (frameAt at the car's along-distance) + sectionHeight.
   * The +0.02 lift keeps tyres on the visible surface.
   */
  meshHeight(proj: Projection): number {
    return this.surfaceYAt(proj.along, proj.lateral) + 0.02;
  }

  /** Total turn of the spline between two sample indices (forward only). */
  private headingChange(from: number, steps: number): number {
    let sum = 0;
    for (let k = 0; k < steps; k++) {
      const a = this.sampleAt(from + k);
      const b = this.sampleAt(from + k + 1);
      const cross = a.tangent.x * b.tangent.z - a.tangent.z * b.tangent.x;
      const dot = a.tangent.x * b.tangent.x + a.tangent.z * b.tangent.z;
      sum += Math.atan2(cross, dot);
    }
    return sum;
  }

  /** Peak absolute curvature in the next `distance` metres. */
  maxCurvatureAhead(index: number, distance: number): number {
    const steps = Math.max(1, Math.round(distance / SPACING));
    const samples = this.samples;
    const n = samples.length;
    let i = this.wrapIndex(index);
    let max = 0;
    for (let k = 0; k < steps; k++) {
      const c = Math.abs(samples[i].curvature);
      if (c > max) max = c;
      i++; if (i === n) i = 0;
    }
    return max;
  }

  /** Yaw angle aligned with the track at a sample index. */
  yawAt(index: number): number {
    const t = this.sampleAt(index).tangent;
    return Math.atan2(t.x, t.z);
  }

  /** Grid slot placement: cars line up behind the line, two per row. */
  gridSlot(slot: number): { position: THREE.Vector3; yaw: number; sampleIndex: number } {
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -1 : 1;
    const backDistance = 12 + row * 8;
    const along = ((this.length - backDistance) % this.length + this.length) % this.length;
    const lateral = side * this.halfWidth * 0.42;
    const frame = this.frameAt(along);
    const position = this.positionAt(along, lateral);
    return {
      position,
      yaw: Math.atan2(frame.tangent.x, frame.tangent.z),
      sampleIndex: frame.index,
    };
  }

  /** Surface type for a projection. */
  surfaceAt(projection: Projection): Surface {
    const abs = Math.abs(projection.lateral);
    if (abs <= this.halfWidth - 0.15) return 'road';
    if (abs <= this.halfWidth + 1.15) return 'kerb';
    return 'grass';
  }

  /** Clamp a lateral offset inside the barriers. */
  clampLateral(lateral: number): number {
    return clamp(lateral, -this.barrierOffset, this.barrierOffset);
  }

  /** 2D outline for the minimap, normalised to 0..1. */
  flatOutline(): { x: number; y: number }[] {
    const pts = this.samples.filter((_, i) => i % 3 === 0).map((s) => ({ x: s.pos.x, y: s.pos.z }));
    return pts;
  }

  /** How far the car has to drive before the next corner at a sample. */
  distanceToCorner(index: number, threshold = 0.012): number {
    const samples = this.samples;
    const n = samples.length;
    let i = this.wrapIndex(index);
    for (let k = 0; k < 300; k++) {
      if (Math.abs(samples[i].curvature) > threshold) {
        return k * SPACING;
      }
      i++; if (i === n) i = 0;
    }
    return -1;
  }

  /** Relative heading between a yaw and the track direction (wrapped). */
  headingError(yaw: number, index: number): number {
    return wrapAngle(yaw - this.yawAt(index));
  }
}
