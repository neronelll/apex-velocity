import { describe, expect, it } from 'vitest';
import {
  FRAMING_TRACKS,
  ORIENTATIONS,
  SCENARIOS,
  runFramingStand,
} from '../tools/framing-stand';
import { CAMERA_MODES, VIEW_SEATS } from '../src/systems/CameraRig';

/**
 * 34.01 battle framing: in portrait and landscape the road centre and the
 * car stay in frame for a dense start, an overtake, a climb and a drift,
 * and the views keep their own seating instead of one shared offset.
 */
describe('34.01 battle framing', () => {
  it('keeps the trajectory centre and the car readable in every view and orientation', () => {
    const rows = runFramingStand();
    expect(rows).toHaveLength(FRAMING_TRACKS.length * CAMERA_MODES.length * ORIENTATIONS.length * SCENARIOS.length);

    for (const r of rows) {
      const tag = `${r.trackId}/${r.mode}/${r.orientation}/${r.scenario}`;
      expect(Number.isFinite(r.centreErrorNdc), tag).toBe(true);
      // Horizon stays level enough to read the road.
      expect(r.horizonRollDeg, `${tag} roll`).toBeLessThanOrEqual(30);

      if (r.mode === 'chase' || r.mode === 'far') {
        // Car body is the reference: in frame and not against the edge.
        expect(r.carInFrame, `${tag} car`).toBe(true);
        expect(Math.abs(r.carNdc.x), `${tag} car x`).toBeLessThanOrEqual(0.85);
      }
      if (r.mode === 'side') {
        // The side orbit frames the car, not the road centre.
        expect(r.carInFrame, `${tag} car`).toBe(true);
        continue;
      }
      // Driving views: the road centre ahead stays on screen and near the
      // middle, including a slide in a narrow portrait window.
      expect(r.roadVisiblePct, `${tag} road`).toBeGreaterThanOrEqual(90);
      expect(r.centreErrorNdc, `${tag} centre`).toBeLessThanOrEqual(0.65);
    }
  }, 300000);

  it('gives every view its own seat and widens the on-car view in portrait', () => {
    const seats = CAMERA_MODES.map((mode) => JSON.stringify(VIEW_SEATS[mode]));
    expect(new Set(seats).size).toBe(CAMERA_MODES.length);
    for (const mode of ['far', 'cockpit', 'hood'] as const) {
      expect(VIEW_SEATS[mode].portraitLookM, `${mode} look`).toBeGreaterThan(0);
      expect(VIEW_SEATS[mode].portraitHeightM, `${mode} height`).toBeGreaterThan(0);
    }
    // Only the on-car views need the horizontal field guard in portrait.
    expect(VIEW_SEATS.cockpit.minHorizontalFovDeg).toBeGreaterThan(30);
    expect(VIEW_SEATS.hood.minHorizontalFovDeg).toBeGreaterThan(30);
    expect(VIEW_SEATS.chase.minHorizontalFovDeg).toBe(0);
    expect(VIEW_SEATS.far.minHorizontalFovDeg).toBe(0);
  });

  it('switching views keeps the road and the car in frame', () => {
    const rows = runFramingStand().filter(
      (r) => r.trackId === 'costa-aurora' && r.orientation === 'portrait' && r.scenario === 'overtake',
    );
    expect(rows).toHaveLength(CAMERA_MODES.length);
    for (const r of rows) {
      if (r.mode === 'side') expect(r.carInFrame).toBe(true);
      else {
        expect(r.roadVisiblePct).toBeGreaterThanOrEqual(90);
        expect(r.centreErrorNdc).toBeLessThanOrEqual(0.65);
      }
    }
  }, 300000);
});
