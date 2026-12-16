/**
 * Standard route format (07.04): one importable description of a
 * circuit — spline, elevation/banking profile, boundaries, gates,
 * grid slots, recovery points, AI zones and the minimap outline —
 * plus a validator report that catches the classic route defects:
 * seam breaks, self-intersection (terrain crossing), wrong surface
 * normals, overlapping grid slots and blind respawns.
 *
 * `buildRouteData` derives the format from a live `TrackSpec` (the
 * procedural authoring path); `validateRouteData` works on the plain
 * data, so imported routes are checked exactly like built-in ones.
 */

import type { TrackSpec } from '../types';
import { Track } from './Track';

export const ROUTE_VERSION = 1;

export interface RouteSample {
  pos: [number, number, number];
  tangent: [number, number, number];
  right: [number, number, number];
  dist: number;
  curvature: number;
  bank: number;
}

export interface RouteGate {
  name: string;
  sampleIndex: number;
  distM: number;
}

export interface RouteGridSlot {
  slot: number;
  sampleIndex: number;
  alongM: number;
  lateralM: number;
  position: [number, number, number];
  yawRad: number;
}

export interface RouteRecoveryPoint {
  name: string;
  /** Claimed nearest sample — the respawn targets this part of the lap. */
  sampleIndex: number;
  position: [number, number, number];
  lateralM: number;
}

export interface RouteAiZone {
  kind: 'corner';
  fromIndex: number;
  toIndex: number;
  /** Signed peak curvature in rad/m (positive = right-hand corner). */
  peakCurvature: number;
  entryDistM: number;
  exitDistM: number;
  wraps: boolean;
}

export interface RouteData {
  version: number;
  id: string;
  name: string;
  location: string;
  units: 'metres';
  /** Control points of the closed spline, [x, y, z] metres. */
  spline: [number, number, number][];
  widthM: number;
  lengthM: number;
  samples: RouteSample[];
  boundaries: { halfWidthM: number; barrierOffsetM: number; kerbWidthM: number; vergeWidthM: number };
  gates: RouteGate[];
  gridSlots: RouteGridSlot[];
  recoveryPoints: RouteRecoveryPoint[];
  aiZones: RouteAiZone[];
  /** Minimap outline normalised to 0..1 in both axes. */
  map: { x: number; y: number }[];
}

export type RouteIssueCode =
  | 'seam-break'
  | 'self-intersection'
  | 'wrong-normal'
  | 'grid-overlap'
  | 'blind-respawn'
  | 'bad-boundary'
  | 'incompatible-version';

export interface RouteIssue {
  code: RouteIssueCode;
  message: string;
}

const CORNER_CURVATURE = 0.018;

/** Contiguous high-curvature runs = AI corner zones. */
function cornerZones(samples: RouteSample[]): RouteAiZone[] {
  const zones: RouteAiZone[] = [];
  const n = samples.length;
  let start = -1;
  const push = (from: number, to: number, wraps: boolean): void => {
    let peak = 0;
    for (let i = from; ; i = (i + 1) % n) {
      if (Math.abs(samples[i].curvature) > Math.abs(peak)) peak = samples[i].curvature;
      if (i === to) break;
    }
    zones.push({
      kind: 'corner',
      fromIndex: from,
      toIndex: to,
      peakCurvature: peak,
      entryDistM: samples[from].dist,
      exitDistM: samples[to].dist,
      wraps,
    });
  };
  for (let i = 0; i < n; i++) {
    if (Math.abs(samples[i].curvature) >= CORNER_CURVATURE) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      push(start, i - 1, false);
      start = -1;
    }
  }
  if (start >= 0) push(start, n - 1, false);
  // A corner crossing the seam reads as two runs; stitch it into one.
  if (zones.length >= 2) {
    const first = zones[0];
    const last = zones[zones.length - 1];
    if (first.fromIndex === 0 && last.toIndex === n - 1) {
      zones.shift();
      zones.pop();
      let peak = 0;
      let i = last.fromIndex;
      for (;;) {
        if (Math.abs(samples[i].curvature) > Math.abs(peak)) peak = samples[i].curvature;
        if (i === first.toIndex) break;
        i = (i + 1) % n;
      }
      zones.push({
        kind: 'corner',
        fromIndex: last.fromIndex,
        toIndex: first.toIndex,
        peakCurvature: peak,
        entryDistM: samples[last.fromIndex].dist,
        exitDistM: samples[first.toIndex].dist,
        wraps: true,
      });
    }
  }
  return zones;
}

/** Build the standard route data from a track spec via the live Track. */
export function buildRouteData(spec: TrackSpec): RouteData {
  const track = new Track(spec);
  const samples: RouteSample[] = track.samples.map((s) => ({
    pos: [s.pos.x, s.pos.y, s.pos.z],
    tangent: [s.tangent.x, s.tangent.y, s.tangent.z],
    right: [s.right.x, s.right.y, s.right.z],
    dist: s.dist,
    curvature: s.curvature,
    bank: s.bank,
  }));

  const n = samples.length;
  const gates: RouteGate[] = [
    { name: 'start-finish', sampleIndex: 0, distM: 0 },
    { name: 'checkpoint-1', sampleIndex: Math.floor(n / 3), distM: samples[Math.floor(n / 3)].dist },
    { name: 'checkpoint-2', sampleIndex: Math.floor((2 * n) / 3), distM: samples[Math.floor((2 * n) / 3)].dist },
  ];

  const gridSlots: RouteGridSlot[] = [];
  for (let slot = 0; slot < 8; slot++) {
    const g = track.gridSlot(slot);
    const proj = track.project(g.position, g.sampleIndex);
    gridSlots.push({
      slot,
      sampleIndex: g.sampleIndex,
      alongM: proj.along,
      lateralM: proj.lateral,
      position: [g.position.x, g.position.y, g.position.z],
      yawRad: g.yaw,
    });
  }

  const recoveryPoints: RouteRecoveryPoint[] = [];
  const step = Math.max(24, Math.floor(n / 12));
  for (let k = 0; k < n; k += step) {
    const s = samples[k];
    recoveryPoints.push({
      name: `recovery-${recoveryPoints.length}`,
      sampleIndex: k,
      position: [s.pos[0], s.pos[1], s.pos[2]],
      lateralM: 0,
    });
  }

  const raw = track.flatOutline();
  const xs = raw.map((p) => p.x);
  const ys = raw.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const map = raw.map((p) => ({
    x: maxX > minX ? (p.x - minX) / (maxX - minX) : 0,
    y: maxY > minY ? (p.y - minY) / (maxY - minY) : 0,
  }));

  return {
    version: ROUTE_VERSION,
    id: spec.id,
    name: spec.name,
    location: spec.location,
    units: 'metres',
    spline: spec.points.map((p) => [p[0], p[1], p[2]] as [number, number, number]),
    widthM: spec.width,
    lengthM: track.length,
    samples,
    boundaries: {
      halfWidthM: track.halfWidth,
      barrierOffsetM: track.barrierOffset,
      kerbWidthM: Track.KERB_W,
      vergeWidthM: Track.VERGE_W,
    },
    gates,
    gridSlots,
    recoveryPoints,
    aiZones: cornerZones(samples),
    map,
  };
}

function dist3(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function angleBetween(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const la = Math.hypot(a[0], a[1], a[2]) || 1;
  const lb = Math.hypot(b[0], b[1], b[2]) || 1;
  return Math.acos(Math.max(-1, Math.min(1, dot / (la * lb))));
}

/** 2D segment intersection (XZ plane), proper crossings only. */
function orient2(
  a: [number, number], b: [number, number], c: [number, number],
): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Proper crossing: endpoints strictly on opposite sides of each segment. */
function segmentsCross(
  p1: [number, number], p2: [number, number],
  p3: [number, number], p4: [number, number],
): boolean {
  const d1 = orient2(p3, p4, p1);
  const d2 = orient2(p3, p4, p2);
  const d3 = orient2(p1, p2, p3);
  const d4 = orient2(p1, p2, p4);
  return (d1 > 0 !== d2 > 0) && (d3 > 0 !== d4 > 0) && d1 !== 0 && d2 !== 0 && d3 !== 0 && d4 !== 0;
}

/**
 * Validate route data. Every defect is reported; [] means the route
 * is sound. Thresholds are generous for real circuits and tight
 * enough to catch broken imports.
 */
export function validateRouteData(data: RouteData): RouteIssue[] {
  const issues: RouteIssue[] = [];
  if (!data || typeof data !== 'object') {
    return [{ code: 'bad-boundary', message: 'route data is not an object' }];
  }
  if (data.version !== ROUTE_VERSION) {
    issues.push({ code: 'incompatible-version', message: `version ${data.version} != ${ROUTE_VERSION}` });
  }
  const samples = data.samples ?? [];
  const n = samples.length;
  if (n < 8) {
    issues.push({ code: 'seam-break', message: `too few samples (${n}) to form a closed lap` });
    return issues;
  }

  // --- boundaries ---
  const b = data.boundaries;
  if (!(b?.halfWidthM > 0) || !(b?.barrierOffsetM > b.halfWidthM)) {
    issues.push({ code: 'bad-boundary', message: `barrier ${b?.barrierOffsetM} must exceed half-width ${b?.halfWidthM}` });
  }

  // --- seam: last -> first must look like every other step ---
  const spacings: number[] = [];
  for (let i = 0; i + 1 < n; i++) spacings.push(dist3(samples[i].pos, samples[i + 1].pos));
  const sorted = [...spacings].sort((a, b2) => a - b2);
  const medianSpacing = sorted[Math.floor(sorted.length / 2)] || 1.6;
  const seamGap = dist3(samples[n - 1].pos, samples[0].pos);
  const seamAngle = angleBetween(samples[n - 1].tangent, samples[0].tangent);
  if (seamGap > medianSpacing * 2.2) {
    issues.push({ code: 'seam-break', message: `seam gap ${seamGap.toFixed(2)} m vs median step ${medianSpacing.toFixed(2)} m` });
  }
  if (seamAngle > 0.6) {
    issues.push({ code: 'seam-break', message: `tangent jumps ${(seamAngle * 180 / Math.PI).toFixed(1)}deg across the seam` });
  }

  // --- self-intersection (XZ), skipping neighbours and the wrap pair ---
  let crossings = 0;
  for (let i = 0; i < n; i++) {
    const a = samples[i].pos;
    const a2 = samples[(i + 1) % n].pos;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // wrap neighbours share the seam point
      const c = samples[j].pos;
      const c2 = samples[(j + 1) % n].pos;
      if (segmentsCross([a[0], a[2]], [a2[0], a2[2]], [c[0], c[2]], [c2[0], c2[2]])) {
        crossings++;
        if (crossings === 1) {
          issues.push({ code: 'self-intersection', message: `centreline crosses itself near samples ${i} and ${j}` });
        }
      }
    }
  }

  // --- normals: right must be UP x tangent, surface normal must point up ---
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const tLen = Math.hypot(s.tangent[0], s.tangent[1], s.tangent[2]);
    const rLen = Math.hypot(s.right[0], s.right[1], s.right[2]);
    if (Math.abs(tLen - 1) > 0.05 || Math.abs(rLen - 1) > 0.05) {
      issues.push({ code: 'wrong-normal', message: `sample ${i} has non-unit frame (t=${tLen.toFixed(2)}, r=${rLen.toFixed(2)})` });
      break;
    }
    // expected right = (t.z, 0, -t.x) normalised (cross(UP, tangent) with y kept 0 in XZ)
    const ex = s.tangent[2];
    const ez = -s.tangent[0];
    const el = Math.hypot(ex, ez) || 1;
    const dot =
      (s.right[0] * ex + s.right[2] * ez) / el;
    // surface normal = cross(tangent, right); must point up
    const nx = s.tangent[1] * s.right[2] - s.tangent[2] * s.right[1];
    const ny = s.tangent[2] * s.right[0] - s.tangent[0] * s.right[2];
    const nz = s.tangent[0] * s.right[1] - s.tangent[1] * s.right[0];
    const nl = Math.hypot(nx, ny, nz) || 1;
    if (dot < 0.98 || ny / nl < 0.5) {
      issues.push({ code: 'wrong-normal', message: `sample ${i} right/normal does not match travel direction` });
      break;
    }
  }

  // --- grid slots must not overlap each other ---
  const slots = data.gridSlots ?? [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const d = dist3(slots[i].position, slots[j].position);
      if (d < 2.6) {
        issues.push({ code: 'grid-overlap', message: `slots ${slots[i].slot} and ${slots[j].slot} are ${d.toFixed(2)} m apart` });
      }
    }
  }

  // --- recovery points must respawn where they claim (no blind respawn) ---
  for (const rp of data.recoveryPoints ?? []) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = samples[i].pos[0] - rp.position[0];
      const dz = samples[i].pos[2] - rp.position[2];
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const claimed = ((rp.sampleIndex % n) + n) % n;
    let idxGap = Math.abs(best - claimed);
    idxGap = Math.min(idxGap, n - idxGap);
    if (idxGap > 3) {
      issues.push({ code: 'blind-respawn', message: `${rp.name} claims sample ${claimed} but nearest is ${best}` });
    }
    if (Math.abs(rp.lateralM) > (b?.halfWidthM ?? 0)) {
      issues.push({ code: 'blind-respawn', message: `${rp.name} lateral ${rp.lateralM.toFixed(2)} m is off the road` });
    }
  }

  return issues;
}

/** Build + validate; the report carries both the data and the issues. */
export function routeReport(spec: TrackSpec): { data: RouteData; issues: RouteIssue[] } {
  const data = buildRouteData(spec);
  return { data, issues: validateRouteData(data) };
}
