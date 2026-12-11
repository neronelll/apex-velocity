/**
 * Costa Aurora lap audit (09.01): corners are numbered by signed
 * curvature runs, apex visibility is ray-cast against the centerline
 * terrain proxy (sample heights), braking distances come from the
 * racing-line speed profile, and dangerous crests (blind apex over a
 * vertical kink) are flagged. The map is an SVG plan with corner
 * numbers, brake markers and sector bands.
 *
 * Run: npx vite-node tools/track-audit-cli.ts > docs/qa/09.01/audit.json
 */

import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { buildRacingLine, brakingDecel, type RacingLine } from '../src/sim/RacingLine';
import { clamp } from '../src/utils/math';
import type { CarSpec } from '../src/types';

export const TRACK_AUDIT_VERSION = 'apex-track-audit@1';
const CURVATURE_THRESHOLD = 0.004; // rad/m (~250 m radius)
const ROUND = (v: number, p = 2) => Math.round(v * 10 ** p) / 10 ** p;

export interface AuditCorner {
  number: number;
  direction: 'left' | 'right';
  startM: number;
  apexM: number;
  endM: number;
  lengthM: number;
  radiusM: number;
  peakCurvature: number;
  meanBankDeg: number;
  gradientPctMin: number;
  gradientPctMax: number;
  apexVisibleFromM: number;
  apexVisibilityM: number;
  blindApex: boolean;
  crest: boolean;
  danger: boolean;
  brakePointM: number;
  brakingDistanceM: number;
  entrySpeedKmh: number;
  apexSpeedKmh: number;
}

export interface AuditSection {
  id: string;
  name: string;
  startM: number;
  endM: number;
  lengthM: number;
  corners: number[];
  note: string;
}

export interface LapAudit {
  version: string;
  trackId: string;
  lengthM: number;
  widthM: number;
  sampleSpacingM: number;
  corners: AuditCorner[];
  sections: AuditSection[];
  hazards: { type: string; atM: number; corner?: number; note: string }[];
  mapSvg: string;
}

function signedRuns(track: Track): { start: number; end: number; sign: 1 | -1 }[] {
  const n = track.samples.length;
  const mask = track.samples.map((s) => Math.abs(s.curvature) >= CURVATURE_THRESHOLD);
  const runs: { start: number; end: number; sign: 1 | -1 }[] = [];
  let i = 0;
  while (i < n) {
    if (!mask[i]) { i++; continue; }
    const sign = (track.samples[i].curvature > 0 ? 1 : -1) as 1 | -1;
    let j = i;
    while (j < n && mask[j] && (track.samples[j].curvature > 0 ? 1 : -1) === sign) j++;
    if (j - i >= 3) runs.push({ start: i, end: j - 1, sign });
    i = j;
  }
  // Wrap merge: first/last can be one corner crossing sample 0.
  if (runs.length > 1 && runs[0].start === 0 && runs[runs.length - 1].end === n - 1 && runs[0].sign === runs[runs.length - 1].sign) {
    runs[runs.length - 1].end = n - 1 + (runs[0].end + 1);
    runs.shift();
  }
  return runs;
}

function visibility(track: Track, fromIndex: number, toIndex: number): number {
  // Sight line from driver eye (+1.2 m at fromIndex) to the apex point;
  // blocked when an intervening centreline sample rises above it.
  // Returns clear sight distance in metres, capped at 160 m.
  const n = track.samples.length;
  const spacing = track.length / n;
  const wrap = (i: number) => ((i % n) + n) % n;
  const from = track.samples[wrap(fromIndex)];
  const to = track.samples[wrap(toIndex)];
  const steps = Math.max(1, Math.round(((toIndex - fromIndex) % n + n) % n));
  const cap = 160;
  const eyeY = from.pos.y + 1.2;
  const apexY = to.pos.y + 0.6;
  for (let s = 1; s < steps; s++) {
    const f = s / steps;
    const sample = track.samples[wrap(fromIndex + s)];
    const lineY = eyeY + (apexY - eyeY) * f;
    if (sample.pos.y > lineY + 0.3) return Math.min(cap, Math.round(s * spacing));
  }
  return cap;
}

function crestNear(track: Track, apexIndex: number): boolean {
  const n = track.samples.length;
  const wrap = (i: number) => ((i % n) + n) % n;
  const grad = (i: number) => {
    const a = track.samples[wrap(i)];
    const b = track.samples[wrap(i + 1)];
    const horizontal = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1;
    return (b.pos.y - a.pos.y) / horizontal;
  };
  // Crest = local height maximum near the apex: gradient changes sign
  // from uphill to downhill with at least 4% total change in the window.
  const window = 50; // samples ~80 m each side
  let prevSign = 0;
  for (let k = -window; k <= window; k++) {
    const g = grad(apexIndex + k);
    const sign = g > 0.01 ? 1 : g < -0.01 ? -1 : 0;
    if (prevSign > 0 && sign < 0) {
      const before = grad(apexIndex + k - 8);
      const after = grad(apexIndex + k + 8);
      if (before - after > 0.04) return true;
    }
    if (sign !== 0) prevSign = sign;
  }
  return false;
}

export function auditLap(trackId = 'costa-aurora', spec?: CarSpec): LapAudit {
  const track = new Track(getTrack(trackId));
  const n = track.samples.length;
  const spacing = track.length / n;
  const car: CarSpec = spec ?? getCar('vipr');
  const wet = !!track.spec.theme.wet;
  const line: RacingLine = buildRacingLine(track, {
    topSpeed: car.topSpeed,
    latAccel: 16,
    brakeDecel: brakingDecel(car.brake, wet),
    accelLimit: car.accel * 0.6,
    wet,
  });

  const runs = signedRuns(track).sort((x, y) => x.start - y.start);
  const corners: AuditCorner[] = runs.map((run, number0) => {
    const start = run.start;
    const end = run.end;
    let apex = start;
    for (let i = start; i <= end; i++) {
      if (Math.abs(track.samples[((i % n) + n) % n].curvature) > Math.abs(track.samples[((apex % n) + n) % n].curvature)) apex = i;
    }
    const wrap = (idx: number) => ((idx % n) + n) % n;
    const peak = Math.abs(track.samples[wrap(apex)].curvature);
    const radius = peak > 1e-6 ? 1 / peak : 0;
    let bankSum = 0;
    let gMin = Infinity;
    let gMax = -Infinity;
    for (let i = start; i <= end; i++) {
      const a = track.samples[wrap(i)];
      const b = track.samples[wrap(i + 1)];
      bankSum += a.bank;
      const horizontal = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1;
      const g = ((b.pos.y - a.pos.y) / horizontal) * 100;
      gMin = Math.min(gMin, g);
      gMax = Math.max(gMax, g);
    }
    const count = end - start + 1;
    const entryIndex = wrap(apex - Math.round(120 / spacing)); // probe 120 m before apex
    const visM = visibility(track, entryIndex, apex);
    // Probe starts 120 m before apex: clear sight < 120 m means terrain blocks the apex.
    const blind = visM < 115;
    const crest = crestNear(track, apex);
    let localGMin = Infinity;
    let localGMax = -Infinity;
    for (let i = apex! - 16; i <= apex! + 16; i++) {
      const w1 = track.samples[wrap(i)];
      const w2 = track.samples[wrap(i + 1)];
      const hh = Math.hypot(w2.pos.x - w1.pos.x, w2.pos.z - w1.pos.z) || 1;
      const gg = ((w2.pos.y - w1.pos.y) / hh) * 100;
      localGMin = Math.min(localGMin, gg);
      localGMax = Math.max(localGMax, gg);
    }
    const brakeDecel = brakingDecel(car.brake, wet);
    const apexSpeed = line.speed[wrap(apex)];
    const entrySpeed = line.speed[wrap(start)];
    const brakingDistance = entrySpeed > apexSpeed
      ? Math.max(0, (entrySpeed * entrySpeed - apexSpeed * apexSpeed) / (2 * brakeDecel))
      : 0;
    return {
      number: number0 + 1,
      direction: run.sign > 0 ? 'right' : 'left',
      startM: ROUND(track.samples[wrap(start)].dist),
      apexM: ROUND(track.samples[wrap(apex)].dist),
      endM: ROUND(track.samples[wrap(end)].dist),
      lengthM: ROUND(count * spacing),
      radiusM: ROUND(radius, 1),
      peakCurvature: ROUND(peak, 4),
      meanBankDeg: ROUND((bankSum / count) * 180 / Math.PI, 1),
      gradientPctMin: ROUND(gMin, 1),
      gradientPctMax: ROUND(gMax, 1),
      apexVisibleFromM: visM >= 115 ? 120 : ROUND(visM),
      apexVisibilityM: visM >= 115 ? 120 : ROUND(visM),
      blindApex: blind,
      crest,
      danger: blind || crest || (localGMin < -1 && localGMax > 1),
      brakePointM: ROUND(((track.samples[wrap(start)].dist - brakingDistance) % track.length + track.length) % track.length),
      brakingDistanceM: ROUND(brakingDistance),
      entrySpeedKmh: ROUND(entrySpeed * 3.6, 0),
      apexSpeedKmh: ROUND(apexSpeed * 3.6, 0),
    };
  });

  const hazards = corners.filter((c) => c.danger).map((c) => ({
    type: c.blindApex && c.crest ? 'blind-crest' : c.blindApex ? 'blind-apex' : 'crest',
    atM: c.apexM,
    corner: c.number,
    note: `T${c.number} ${c.direction} apex sight ${c.apexVisibilityM} m${c.crest ? ', crest at apex' : ''}${c.blindApex ? ', blind entry' : ''}`,
  }));

  const sections: AuditSection[] = buildSections(track, corners);
  const mapSvg = buildMap(track, corners, sections);
  return {
    version: TRACK_AUDIT_VERSION,
    trackId,
    lengthM: ROUND(track.length, 1),
    widthM: track.spec.width,
    sampleSpacingM: ROUND(spacing, 2),
    corners,
    sections,
    hazards,
    mapSvg,
  };
}

function buildSections(track: Track, corners: AuditCorner[]): AuditSection[] {
  const n = track.samples.length;
  const longStraightRun = (from: number) => {
    let best = { start: 0, len: 0 };
    let curStart = from;
    let curLen = 0;
    for (let k = 0; k < n; k++) {
      const idx = (from + k) % n;
      if (Math.abs(track.samples[idx].curvature) < CURVATURE_THRESHOLD) {
        if (curLen === 0) curStart = idx;
        curLen++;
        if (curLen > best.len) best = { start: curStart, len: curLen };
      } else curLen = 0;
    }
    return best;
  };
  const straight = longStraightRun(0);
  const straightStartM = track.samples[wrapIndex(straight.start, n)].dist;
  const straightEndM = (straightStartM + straight.len * (track.length / n)) % track.length;
  const inStraight = (d: number) => {
    const len = track.length;
    const a = straightStartM;
    const b = straightEndM;
    return a <= b ? d >= a && d <= b : d >= a || d <= b;
  };
  // Lighthouse bend: the corner whose apex is nearest the easternmost point (max x).
  let lighthouse = corners[0];
  for (const c of corners) {
    const idx = track.samples.findIndex((s) => Math.abs(s.dist - c.apexM) < 1);
    const eidx = lighthouse ? track.samples.findIndex((s) => Math.abs(s.dist - lighthouse.apexM) < 1) : -1;
    if (eidx < 0 || (idx >= 0 && track.samples[idx].pos.x > track.samples[eidx].pos.x)) lighthouse = c;
  }
  const sectorOf = (c: AuditCorner) => inStraight(c.apexM) ? 'start-straight' : c === lighthouse ? 'lighthouse' : 'switchbacks';
  const swCorners = corners.filter((c) => sectorOf(c) === 'switchbacks').map((c) => c.number);
  const bySector = new Map<string, number[]>();
  for (const c of corners) {
    const id = sectorOf(c);
    bySector.set(id, [...(bySector.get(id) ?? []), c.number]);
  }
  const endOf = (id: string) => {
    const list = corners.filter((c) => sectorOf(c) === id);
    const last = list[list.length - 1];
    return last ? last.endM : 0;
  };
  const sections: AuditSection[] = [
    {
      id: 'start-straight', name: 'Main straight',
      startM: ROUND(straightStartM), endM: ROUND(straightEndM),
      lengthM: ROUND(straight.len * (track.length / n)),
      corners: bySector.get('start-straight') ?? [],
      note: 'Longest low-curvature run: top-speed straight into the braking zone.',
    },
    {
      id: 'lighthouse', name: 'Lighthouse bend',
      startM: lighthouse ? lighthouse.startM : 0,
      endM: lighthouse ? endOf('lighthouse') : 0,
      lengthM: lighthouse ? ROUND(lighthouse.lengthM) : 0,
      corners: bySector.get('lighthouse') ?? [],
      note: lighthouse ? `T${lighthouse.number} at the eastern headland (max x): sea landmark sector.` : '',
    },
    {
      id: 'switchbacks', name: 'Hillside switchbacks',
      startM: corners.length ? (endOf('lighthouse') || corners[0].startM) : 0,
      endM: corners.length ? corners[corners.length - 1].endM : track.length,
      lengthM: 0,
      corners: swCorners,
      note: 'Climbing linked bends with crests and blind entries (see hazards).',
    },
  ];
  const sb = sections[2];
  sb.lengthM = ROUND(((sb.endM - sb.startM + track.length) % track.length) || track.length, 1);
  return sections;
}

function wrapIndex(i: number, n: number): number { return ((i % n) + n) % n; }

function buildMap(track: Track, corners: AuditCorner[], sections: AuditSection[]): string {
  const W = 920;
  const H = 640;
  const pad = 50;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.pos.x); maxX = Math.max(maxX, s.pos.x);
    minZ = Math.min(minZ, s.pos.z); maxZ = Math.max(maxZ, s.pos.z);
  }
  const sx = (W - pad * 2) / Math.max(1, maxX - minX);
  const sz = (H - pad * 2) / Math.max(1, maxZ - minZ);
  const sc = Math.min(sx, sz);
  const X = (x: number) => pad + (x - minX) * sc;
  const Y = (z: number) => H - pad - (z - minZ) * sc;
  const path = track.samples.map((s, i) => `${i === 0 ? 'M' : 'L'}${X(s.pos.x).toFixed(1)},${Y(s.pos.z).toFixed(1)}`).join(' ') + ' Z';
  const sectorColors: Record<string, string> = { 'start-straight': '#3b82f6', lighthouse: '#f59e0b', switchbacks: '#22c55e' };
  const bands = sections.map((s) => {
    const a = track.samples.reduce((bi, smp, i) => Math.abs(smp.dist - s.startM) < Math.abs(track.samples[bi].dist - s.startM) ? i : bi, 0);
    const b = track.samples.reduce((bi, smp, i) => Math.abs(smp.dist - s.endM) < Math.abs(track.samples[bi].dist - s.endM) ? i : bi, 0);
    const pts: string[] = [];
    let i = a;
    for (let guard = 0; guard <= track.samples.length; guard++) {
      pts.push(`${X(track.samples[wrapIndex(i, track.samples.length)].pos.x).toFixed(1)},${Y(track.samples[wrapIndex(i, track.samples.length)].pos.z).toFixed(1)}`);
      if (i === b) break;
      i = wrapIndex(i + 1, track.samples.length);
    }
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="${sectorColors[s.id] ?? '#888'}" stroke-width="5" opacity="0.55"/>`;
  }).join('\n');
  const marks = corners.map((c) => {
    const s = track.samples.reduce((bi, smp, i) => Math.abs(smp.dist - c.apexM) < Math.abs(track.samples[bi].dist - c.apexM) ? i : bi, 0);
    const p = track.samples[s];
    const bp = track.samples.reduce((bi, smp, i) => Math.abs(smp.dist - c.brakePointM) < Math.abs(track.samples[bi].dist - c.brakePointM) ? i : bi, 0);
    const b = track.samples[bp];
    return `<g><circle cx="${X(p.pos.x)}" cy="${Y(p.pos.z)}" r="10" fill="${c.danger ? '#ef4444' : '#334155'}"/><text x="${X(p.pos.x)}" y="${Y(p.pos.z) + 4}" font-size="11" fill="#fff" text-anchor="middle" font-family="sans-serif">${c.number}</text>` +
      `<circle cx="${X(b.pos.x)}" cy="${Y(b.pos.z)}" r="3.5" fill="#f59e0b"/>` +
      `<text x="${X(p.pos.x) + 14}" y="${Y(p.pos.z) - 10}" font-size="11" fill="#fecaca" font-family="sans-serif">T${c.number} R${Math.round(c.radiusM)}m ${c.brakingDistanceM}m brake</text></g>`;
  }).join('\n');
  const start = track.samples[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#0b1220"/>` +
    `<path d="${path}" fill="none" stroke="#e2e8f0" stroke-width="3"/>${bands}${marks}` +
    `<circle cx="${X(start.pos.x)}" cy="${Y(start.pos.z)}" r="5" fill="#fff"/>` +
    `<text x="12" y="24" font-size="16" fill="#fff" font-family="sans-serif">Costa Aurora ${Math.round(track.length)} m — amber dot = brake point, red = danger (blind/crest)</text></svg>`;
}
