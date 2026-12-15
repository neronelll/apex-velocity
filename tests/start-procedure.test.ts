import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { ZERO_INPUT } from '../src/sim/Vehicle';
import { AIDriver } from '../src/entities/AIDriver';
import { resolveCarContacts } from '../src/sim/Contact';
import {
  START_HOLD_M,
  START_JAM_CLEARANCE_M,
  START_LAUNCH_MIN,
  START_MERGE_M,
  jamExitLane,
  startGridLane,
  startLaneBlend,
  startMergeDistance,
  startThrottleRamp,
  startTravel,
} from '../src/sim/StartProcedure';
import { runStartStand } from '../tools/start-stand';
import { Track } from '../src/world/Track';

const DT = 1 / 60;

describe('32.01 standing start', () => {
  it('puts even slots on the left and odd slots on the right', () => {
    const half = 9;
    expect(startGridLane(half, 0)).toBeLessThan(0);
    expect(startGridLane(half, 1)).toBeGreaterThan(0);
    expect(startGridLane(half, 0)).toBeCloseTo(-startGridLane(half, 1), 8);
    expect(Math.abs(startGridLane(half, 2))).toBeCloseTo(half * 0.42, 8);
  });

  it('merges rows in order: front row finishes first', () => {
    const row0 = startMergeDistance(0);
    const row1 = startMergeDistance(2);
    const row3 = startMergeDistance(6);
    expect(row0).toBe(START_HOLD_M + START_MERGE_M);
    expect(row1).toBeGreaterThan(row0);
    expect(row3).toBeGreaterThan(row1);
  });

  it('holds the grid lane, then blends to the racing line without steps', () => {
    const grid = -3.5;
    const line = 1.2;
    expect(startLaneBlend(grid, line, 0)).toBeCloseTo(grid, 8);
    expect(startLaneBlend(grid, line, START_HOLD_M)).toBeCloseTo(grid, 8);
    expect(startLaneBlend(grid, line, START_HOLD_M + START_MERGE_M)).toBeCloseTo(line, 8);
    expect(startLaneBlend(grid, line, 1e6)).toBeCloseTo(line, 8);
    // Monotonic blend: no darting back to the grid lane.
    let prev = startLaneBlend(grid, line, 0);
    for (let d = 4; d <= START_HOLD_M + START_MERGE_M; d += 4) {
      const v = startLaneBlend(grid, line, d);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });

  it('start travel is forward distance around the lap, never negative', () => {
    expect(startTravel(100, 140, 1000)).toBe(40);
    expect(startTravel(980, 30, 1000)).toBe(50);
    // Well past the start: the old shortest-path gap went negative here.
    expect(startTravel(100, 700, 1000)).toBe(600);
  });

  it('launch ramp reaches full throttle and the jam exit picks the open side', () => {
    expect(startThrottleRamp(0)).toBeCloseTo(START_LAUNCH_MIN, 8);
    expect(startThrottleRamp(1e6)).toBe(1);
    // Rival on the left: aim right of it by the clearance.
    const lane = jamExitLane(-3.5, 9, 6.6);
    expect(lane).toBeGreaterThan(-3.5);
    expect(Math.abs(lane - -3.5)).toBeCloseTo(START_JAM_CLEARANCE_M, 5);
  });

  it('a jammed car steers out of the blocked lane instead of pushing', () => {
    const track = new Track(getTrack('costa-aurora'));
    const gridLane = startGridLane(track.halfWidth, 4);
    const follower = new CarSim(getCar('vipr'));
    const blocked = new CarSim(getCar('kodiak'));
    follower.placeAt(track, 31, gridLane);
    blocked.placeAt(track, 37, gridLane);
    blocked.velocity.set(0, 0, 0);
    const ai = new AIDriver(follower, track, 'pro', 424242, { gridSlot: 4, gridSize: 8 });

    ai.think(DT, [follower, blocked]);
    expect(Math.abs(ai.targetLine - gridLane)).toBeGreaterThan(1.5);

    let contacts = 0;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      follower.update(DT, ai.think(DT, [follower, blocked]), track, true);
      blocked.update(DT, ZERO_INPUT, track, true);
      contacts += resolveCarContacts([follower, blocked], null).length;
    }
    expect(contacts).toBe(0);
    // The car went round the blocked car instead of stopping behind it.
    expect(follower.projection!.along).toBeGreaterThan(40);
    expect(follower.velocity.length()).toBeGreaterThan(5);
  });

  it('eight-car starts keep the opening window clean across seeds', () => {
    const report = runStartStand(['costa-aurora', 'alpine-pass'], 2);
    expect(report.runs).toHaveLength(8);
    expect(report.contactsStart).toBe(0);
    expect(report.dnfCount).toBe(0);
    expect(report.stuckCars).toBe(0);
  }, 120000);
});
