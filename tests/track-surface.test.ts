import { describe, expect, it } from 'vitest';
import { auditTrackSurface, auditWheelContact, SURFACE_STEP_M, TRACK_SURFACE_VERSION } from '../tools/track-surface';

describe('09.02 track surface: one surface for mesh and physics', () => {
  it('Costa Aurora: downward rays every <=2 m find no overlaps or holes across the full width', () => {
    expect(SURFACE_STEP_M).toBeLessThanOrEqual(2);
    const report = auditTrackSurface('costa-aurora');
    expect(report.version).toBe(TRACK_SURFACE_VERSION);
    // ~11 lateral probes (centre, edges, seams, prism edges) every 1.5 m.
    expect(report.pointsChecked).toBeGreaterThan(15000);
    expect(report.defects).toEqual([]);
    expect(report.overlapByMesh).toEqual({});
    expect(report.maxAbsHeightErrorM).toBeLessThanOrEqual(0.09);
  }, 300000);

  it('wheels sit on the visible mesh: sim travel matches triangle height', () => {
    const { index, track } = auditTrackSurface('costa-aurora');
    const wheels = auditWheelContact(track, index);
    expect(wheels.samples).toBeGreaterThan(400);
    // No floating wheels and no sunk wheels beyond mesh-chord tolerance.
    expect(wheels.maxAbsResidualM).toBeLessThanOrEqual(0.08);
  }, 300000);

  it('section profile is continuous at the seams (no steps at road/kerb/verge joins)', () => {
    const { track } = auditTrackSurface('costa-aurora');
    const hw = track.halfWidth;
    // Heights at the joins from left and right must agree (no cliff).
    for (let r = 0; r < 200; r++) {
      const dist = (r * track.length) / 200;
      for (const bank of [0, 0.1, -0.1]) {
        const atRoad = track.sectionHeight(hw, bank);
        const atRoadIn = track.sectionHeight(hw - 0.001, bank);
        expect(Math.abs(atRoad - atRoadIn)).toBeLessThan(0.01);
        const atKerb = track.sectionHeight(hw + 1.2, bank);
        const atKerbIn = track.sectionHeight(hw + 1.199, bank);
        expect(Math.abs(atKerb - atKerbIn)).toBeLessThan(0.01);
      }
    }
  }, 300000);
});
