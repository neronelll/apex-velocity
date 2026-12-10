/**
 * Track model: a closed Catmull-Rom spline sampled into equally spaced points.
 * All racing logic (progress, surface, boundaries) works on those samples.
 *
 * Relief rule: the mesh is built by sweeping the road cross-section along
 * these very samples, and every height/bank query interpolates between
 * the two neighbouring samples (frameAt). Nothing uses the raw analytic
 * curve alone, so display, walls and physics heights agree everywhere.
 *
 * Front face note: ribbons are indexed (a, a+2, b) — their geometric
 * front face points DOWN. Materials are DoubleSide so both sides render
 * and light correctly on slopes and at the edges.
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
const SEARCH_WINDOW = 48;

export class Track {
  readonly spec: TrackSpec;
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: TrackSample[] = [];
  readonly length: number;
  readonly halfWidth: number;
  /** Sample index where the start / finish line sits. */
  readonly startIndex = 0;
  /** Lateral limit the car body may reach before it hits a barrier. */
  readonly barrierOffset: number;

  constructor(spec: TrackSpec) {
    this.spec = spec;
    this.halfWidth = spec.width / 2;
    // Wall sits at the outer kerb edge. Car centre stops here, so the
    // body (half-width ~0.95 m) never crosses the wall line.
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
      this.samples[i].bank = clamp(c * 26, -0.12, 0.12);
    }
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

  /** Interpolated frame at a distance: position + right + bank + slope. */
  frameAt(distance: number): {
    pos: THREE.Vector3;
    right: THREE.Vector3;
    tangent: THREE.Vector3;
    bank: number;
    index: number;
    t: number;
  } {
    const d = ((distance % this.length) + this.length) % this.length;
    const exactSpacing = this.length / this.samples.length;
    const f = d / exactSpacing;
    const i0 = Math.floor(f) % this.samples.length;
    const i1 = (i0 + 1) % this.samples.length;
    const t = Math.max(0, Math.min(1, f - Math.floor(f)));
    const a = this.samples[i0];
    const b = this.samples[i1];
    const pos = new THREE.Vector3().lerpVectors(a.pos, b.pos, t);
    const right = new THREE.Vector3().lerpVectors(a.right, b.right, t).normalize();
    const tangent = new THREE.Vector3().lerpVectors(a.tangent, b.tangent, t).normalize();
    const bank = a.bank + (b.bank - a.bank) * t;
    return { pos, right, tangent, bank, index: i0, t };
  }

  /** Position at a distance along the lap, on the road surface. */
  positionAt(distance: number, lateral = 0): THREE.Vector3 {
    const fr = this.frameAt(distance);
    const pos = fr.pos.clone().addScaledVector(fr.right, lateral);
    pos.y += this.sectionHeight(lateral, fr.bank);
    return pos;
  }

  /** Tangent at a distance along the lap. */
  tangentAt(distance: number): THREE.Vector3 {
    const d = ((distance % this.length) + this.length) % this.length;
    const i = Math.floor(d / SPACING) % this.samples.length;
    return this.samples[i].tangent.clone();
  }

  /** Nearest point on the spline, searched around a hint index. */
  project(point: THREE.Vector3, hint = -1): Projection {
    const n = this.samples.length;
    let bestIndex = hint >= 0 ? hint : 0;
    let bestDist = Infinity;

    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const d = this.samples[i].pos.distanceToSquared(point);
        if (d < bestDist) {
          bestDist = d;
          bestIndex = i;
        }
      }
    } else {
      for (let k = -SEARCH_WINDOW; k <= SEARCH_WINDOW; k++) {
        const i = (hint + k + n) % n;
        const s = this.samples[i];
        // Cheap planar distance keeps the search stable on slopes.
        const dx = s.pos.x - point.x;
        const dz = s.pos.z - point.z;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          bestIndex = i;
        }
      }
      // If the car is far from the hint (teleported), fall back to a full scan.
      if (bestDist > 60 * 60) {
        for (let i = 0; i < n; i++) {
          const d = this.samples[i].pos.distanceToSquared(point);
          if (d < bestDist) {
            bestDist = d;
            bestIndex = i;
          }
        }
      }
    }

    const s = this.samples[bestIndex];
    const delta = new THREE.Vector3().subVectors(point, s.pos);
    const lateral = delta.dot(s.right);
    const forwardDelta = delta.dot(s.tangent);
    let along = s.dist + forwardDelta;
    along = ((along % this.length) + this.length) % this.length;

    // Height from the SAME interpolated frame the mesh is built with.
    // (surfaceHeight from the nearest sample floated/sank the car on
    // slopes — the "levitation" bug.)
    const frame = this.frameAt(along);
    const surfaceY = frame.pos.y + this.sectionHeight(lateral, frame.bank);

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
    const frame = this.frameAt(proj.along);
    return frame.pos.y + this.sectionHeight(proj.lateral, frame.bank) + 0.02;
  }

  /** Interpolated bank at a distance (for body roll / wall tilt). */
  bankAt(distance: number): number {
    return this.frameAt(distance).bank;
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
    let max = 0;
    for (let k = 0; k < steps; k++) {
      const c = Math.abs(this.sampleAt(index + k).curvature);
      if (c > max) max = c;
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
    const index = Math.round(along / SPACING);
    const position = this.positionAt(along, lateral);
    return {
      position,
      yaw: this.yawAt(index),
      sampleIndex: index,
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
    for (let k = 0; k < 300; k++) {
      if (Math.abs(this.sampleAt(index + k).curvature) > threshold) {
        return k * SPACING;
      }
    }
    return -1;
  }

  /** Relative heading between a yaw and the track direction (wrapped). */
  headingError(yaw: number, index: number): number {
    return wrapAngle(yaw - this.yawAt(index));
  }
}
