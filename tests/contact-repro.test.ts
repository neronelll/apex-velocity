import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { detectContacts } from '../src/sim/Contact';
import { Track } from '../src/world/Track';
import {
  CONTACT_REPRO_SEED,
  CONTACT_RUNS,
  bodyOverlapDepth,
  runContact,
  runContactRepro,
} from '../tools/contact-repro';

const track = new Track(getTrack('costa-aurora'));

function pair(alongGap: number, lateralA: number, lateralB: number): [CarSim, CarSim] {
  const a = new CarSim(getCar('vipr'));
  const b = new CarSim(getCar('kodiak'));
  a.placeAt(track, 60, lateralA);
  b.placeAt(track, 60 + alongGap, lateralB);
  return [a, b];
}

describe('31.01 contact reproduction (oriented bodies)', () => {
  it('keeps three fixed runs with pairs, seed, speeds and cameras', () => {
    expect(CONTACT_RUNS).toHaveLength(3);
    expect(CONTACT_RUNS.map((run) => run.id)).toEqual(['side-touch', 'rear-end', 'wall-contact']);
    for (const run of CONTACT_RUNS) {
      expect(run.seed).toBe(CONTACT_REPRO_SEED);
      expect(run.pair).toHaveLength(2);
      expect(run.speedA).toBeGreaterThan(0);
      expect(['chase', 'far', 'side', 'cockpit', 'hood']).toContain(run.camera);
    }
    expect(new Set(CONTACT_RUNS.map((run) => run.camera)).size).toBe(3);
  });

  it('finds the staggered side bodies the circle used to miss', () => {
    // Staggered nose-to-door: the body boxes overlap along the car length.
    const [a, b] = pair(3.4, -0.3, 0.3);
    expect(bodyOverlapDepth(a, b)).toBeGreaterThan(0.5);
    const found = detectContacts([a, b]);
    expect(found).toHaveLength(1);
    expect(found[0].overlapM).toBeGreaterThan(0.5);
    expect(found[0].closingSpeed).toBe(0); // parked pair, no approach
  });

  it('separated bodies and the next lane report no contact', () => {
    const [a, b] = pair(6, -1, 1);
    expect(detectContacts([a, b])).toHaveLength(0);
    // Two cars side by side, 2.4 m apart at the centre: bodies never touch.
    const [c, d] = pair(0, -1.2, 1.2);
    expect(bodyOverlapDepth(c, d)).toBe(0);
    expect(detectContacts([c, d])).toHaveLength(0);
  });

  it('side touch now contacts and leaves no body penetration', () => {
    const run = runContact(CONTACT_RUNS[0]);
    expect(run.reproducible).toBe(true);
    expect(run.digest).toBe(run.replayDigest);
    expect(run.missedContactSteps).toBe(0);
    expect(run.contactSteps).toBeGreaterThan(0);
    expect(run.maxBodyOverlapM).toBeLessThanOrEqual(0.05);
    expect(run.passedThrough).toBe(false);
  });

  it('rear impact now contacts and leaves no body penetration', () => {
    const run = runContact(CONTACT_RUNS[1]);
    expect(run.reproducible).toBe(true);
    expect(run.missedContactSteps).toBe(0);
    expect(run.firstContactMs).not.toBeNull();
    expect(run.maxBodyOverlapM).toBeLessThanOrEqual(0.05);
    expect(run.maxBodyOverlapM).toBeLessThan(run.maxDetectedOverlapM);
  });

  it('wall contact pins the body at the barrier, never past it', () => {
    const run = runContact(CONTACT_RUNS[2]);
    expect(run.reproducible).toBe(true);
    expect(run.wallContact).toBe(true);
    expect(run.maxCornerLateralM).toBeCloseTo(9.18, 1);
    expect(run.maxBarrierOverlapM).toBe(0);
  });

  it('records braking distances and the reference apex speed', () => {
    const report = runContactRepro();
    expect(report.allPassed).toBe(true);
    expect(report.penetrationReproduced).toBe(false);
    expect(report.braking).toHaveLength(2);
    const slow = report.braking.find((b) => b.fromKmh === 100)!;
    const fast = report.braking.find((b) => b.fromKmh === 160)!;
    expect(slow.distanceM).toBeGreaterThan(5);
    expect(fast.distanceM).toBeGreaterThan(slow.distanceM);
    expect(fast.timeMs).toBeGreaterThan(slow.timeMs);
    expect(report.apex.apexSpeedKmh).toBeGreaterThan(20);
    expect(report.apex.apexSpeedKmh).toBeLessThan(200);
    expect(report.apex.corner).toBeGreaterThan(0);
  }, 120000);
});
