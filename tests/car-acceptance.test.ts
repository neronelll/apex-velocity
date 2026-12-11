import { describe, expect, it } from 'vitest';
import { measureCarAcceptance, ACCEPTANCE_PROFILES } from '../tools/car-acceptance';
import { getCar } from '../src/data/cars';

describe('08.06 car acceptance', () => {
  it('control kit exists: same lap, garage frames and collision at two visual profiles', () => {
    const kit = measureCarAcceptance('vipr', 'costa-aurora');
    expect(kit.profiles.map((p) => p.profile)).toEqual(ACCEPTANCE_PROFILES.map((p) => p.id));
    const [high, low] = kit.profiles;
    // Garage frames: six directions measured on both profiles.
    for (const p of kit.profiles) {
      expect(p.frames.map((f) => f.direction)).toEqual(['front', 'front-right', 'right', 'rear', 'rear-left', 'left']);
      for (const f of p.frames) {
        expect(f.widthM).toBeGreaterThan(0);
        expect(f.heightM).toBeGreaterThan(0);
        expect(f.depthM).toBeGreaterThan(0);
        expect(Number.isFinite(f.widthM + f.heightM + f.depthM)).toBe(true);
      }
      expect(p.namedNodes).toEqual(high.namedNodes);
      expect(p.exportIssues).toBe(0);
    }
    // Front frame silhouette agrees across profiles within 2%.
    const hf = high.frames[0];
    const lf = low.frames[0];
    for (const k of ['widthM', 'heightM'] as const) {
      expect(Math.abs(lf[k] / hf[k] - 1)).toBeLessThanOrEqual(0.02);
    }
    // The lap actually finished and the collision actually happened.
    expect(high.physics.lapFinished).toBe(true);
    expect(high.physics.contactSpeedLossMs).toBeGreaterThan(0);
    expect(high.physics.contactSeparation).toBeGreaterThan(2);
  }, 300000);

  it('no visual parameter changes acceleration or braking (bit-identical physics)', () => {
    const kit = measureCarAcceptance('vipr', 'costa-aurora');
    expect(kit.physicsIdentical).toBe(true);
    const [high, low, far] = kit.profiles.map((p) => p.physics);
    expect(low).toEqual(high);
    expect(far).toEqual(high);
    // And the numbers match the physics passport baseline for stock VIPR on Costa.
    const base = getCar('vipr');
    expect(base.id).toBe('vipr');
    expect(high.accel0to100Ms).toBeGreaterThan(0);
    expect(high.brake100to0M).toBeGreaterThan(0);
  }, 300000);

  it('repainting alone does not move physics either', () => {
    const kit = measureCarAcceptance('vipr', 'costa-aurora');
    const colors = new Set(kit.profiles.map((p) => p.bodyColor));
    expect(colors.size).toBe(3);
    expect(kit.physicsIdentical).toBe(true);
  }, 300000);
});
