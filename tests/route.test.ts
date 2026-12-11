import { describe, expect, it } from 'vitest';
import { TRACKS, getTrack } from '../src/data/tracks';
import {
  ROUTE_VERSION,
  buildRouteData,
  routeReport,
  validateRouteData,
  type RouteData,
} from '../src/world/Route';

function clone(d: RouteData): RouteData {
  return JSON.parse(JSON.stringify(d)) as RouteData;
}

function codes(d: RouteData): string[] {
  return validateRouteData(d).map((i) => i.code);
}

describe('07.04 standard route', () => {
  it('every live track builds a clean route', () => {
    for (const spec of TRACKS) {
      const { data, issues } = routeReport(spec);
      expect(issues, spec.id).toEqual([]);
      expect(data.version).toBe(ROUTE_VERSION);
      expect(data.units).toBe('metres');
      expect(data.spline.length).toBe(spec.points.length);
      expect(data.samples.length).toBeGreaterThan(96);
      expect(data.gridSlots).toHaveLength(8);
      expect(data.recoveryPoints.length).toBeGreaterThanOrEqual(8);
      expect(data.aiZones.length).toBeGreaterThanOrEqual(1);
      for (const m of data.map) {
        expect(m.x).toBeGreaterThanOrEqual(0);
        expect(m.x).toBeLessThanOrEqual(1);
        expect(m.y).toBeGreaterThanOrEqual(0);
        expect(m.y).toBeLessThanOrEqual(1);
      }
    }
  });

  it('detects a seam break (last sample moved away)', () => {
    const d = clone(buildRouteData(getTrack('neon-bay')));
    const last = d.samples[d.samples.length - 1];
    last.pos = [last.pos[0] + 40, last.pos[1], last.pos[2] + 40];
    expect(codes(d)).toContain('seam-break');
  });

  it('detects self-intersection (figure-eight centreline)', () => {
    const d = clone(buildRouteData(getTrack('neon-bay')));
    // Rebuild the centreline as a figure eight: left loop out, cross the
    // middle, right loop back. The two lobes cross at the origin.
    const n = d.samples.length;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const x = Math.sin(t) * 80;
      const z = Math.sin(t) * Math.cos(t) * 90;
      d.samples[i].pos = [x, d.samples[i].pos[1], z];
    }
    expect(codes(d)).toContain('self-intersection');
  });

  it('detects a wrong normal (flipped right vector)', () => {
    const d = clone(buildRouteData(getTrack('costa-aurora')));
    const s = d.samples[100];
    s.right = [-s.right[0], s.right[1], -s.right[2]];
    expect(codes(d)).toContain('wrong-normal');
  });

  it('detects overlapping grid slots', () => {
    const d = clone(buildRouteData(getTrack('canyon-run')));
    d.gridSlots[1].position = [...d.gridSlots[0].position];
    expect(codes(d)).toContain('grid-overlap');
  });

  it('detects a blind respawn (recovery point far from its claim)', () => {
    const d = clone(buildRouteData(getTrack('alpine-pass')));
    // Move the point to the opposite side of the lap.
    const opp = d.samples[Math.floor(d.samples.length / 2)];
    d.recoveryPoints[0].position = [opp.pos[0], opp.pos[1], opp.pos[2]];
    expect(codes(d)).toContain('blind-respawn');
  });

  it('detects bad boundaries and an incompatible version', () => {
    const d = clone(buildRouteData(getTrack('tokyo-spiral')));
    d.boundaries.barrierOffsetM = d.boundaries.halfWidthM - 1;
    expect(codes(d)).toContain('bad-boundary');

    const d2 = clone(buildRouteData(getTrack('tokyo-spiral')));
    d2.version = ROUTE_VERSION + 1;
    expect(codes(d2)).toContain('incompatible-version');
  });
});
