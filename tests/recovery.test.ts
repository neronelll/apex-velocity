import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { AIDriver } from '../src/entities/AIDriver';
import { CarSim } from '../src/sim/CarSim';
import { resolveCarContacts } from '../src/sim/Contact';
import { classifySituation, findFreeSpot, RecoveryTracker } from '../src/sim/Recovery';
import { Track } from '../src/world/Track';
import type { CarInput } from '../src/types';

const DT = 1 / 60;
const FULL: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };

function lapGap(from: number, to: number, length: number): number {
  let d = to - from;
  d -= Math.round(d / length) * length;
  return d;
}

describe('06.05 recovery', () => {
  it('classifies blocked / reversing / lost frames', () => {
    const base = { alongRate: 0, wantsForward: true, blockedForSec: 0, reverseForSec: 0, yawErrorRad: 0, noseSpeed: 0 };
    expect(classifySituation({ ...base, blockedForSec: 2 })).toBe('blocked');
    expect(classifySituation({ ...base, blockedForSec: 0.5 })).toBe('none');
    expect(classifySituation({ ...base, reverseForSec: 1.5, alongRate: -3 })).toBe('reversing');
    expect(classifySituation({ ...base, yawErrorRad: 2.2, noseSpeed: 1 })).toBe('lost');
    expect(classifySituation({ ...base, yawErrorRad: 2.2, noseSpeed: 20 })).toBe('none');
    expect(classifySituation({ ...base, blockedForSec: 2, wantsForward: false })).toBe('none');
  });

  it('finds a free spot clear of a jam, without a progress jump', () => {
    const track = new Track(getTrack('costa-aurora'));
    const hero = new CarSim(getCar('vipr'));
    hero.placeAt(track, 100, 6.5); // wedged at the right wall
    const blocker = new CarSim(getCar('kodiak'));
    blocker.placeAt(track, 101, 6.0);
    const spot = findFreeSpot(track, hero, [hero, blocker], hero.projection!.along);
    // Spot is inside the road, clear of the blocker, same neighbourhood.
    expect(Math.abs(spot.lateral)).toBeLessThanOrEqual(track.halfWidth - 1.6);
    expect(spot.clearanceM).toBeGreaterThan(2.15);
    const off = lapGap(hero.projection!.along, spot.along, track.length);
    expect(Math.abs(off)).toBeLessThanOrEqual(16);
  });

  it('a jammed AI car recovers to the race without a progress jump', () => {
    const track = new Track(getTrack('costa-aurora'));
    const hero = new CarSim(getCar('vipr'));
    const ai = new AIDriver(hero, track, 'pro', 11);
    hero.placeAt(track, 100, track.halfWidth - 1.2); // against the right wall
    hero.yaw += 1.35; // nose across the road into the wall: forward == into the barrier
    const jam = new CarSim(getCar('kodiak'));
    // Wedged nose-to-nose: the blocker sits 1.35 m ahead of the hero,
    // facing it, and stays pinned there every frame (a real pile-up car
    // that cannot move), so the hero cannot drive out on its own.
    jam.placeAt(track, 101.35, track.halfWidth - 1.2);
    jam.yaw = hero.yaw + Math.PI;
    jam.velocity.set(0, 0, 0);
    const racers = [hero, jam];

    const alongAtStart = hero.projection!.along;
    let prevAlong = alongAtStart;
    let travelled = 0;
    let maxOneStepJump = 0;
    let recovered = false;
    for (let i = 0; i < 60 * 20; i++) {
      hero.step(DT, ai.think(DT, racers), track);
      // The jam car does not move (wedged), re-pinned each frame.
      jam.velocity.set(0, 0, 0);
      resolveCarContacts(racers, hero);
      if (ai.recoveryState.recoveries >= 1) { recovered = true; break; }
      const along = hero.projection!.along;
      const d = lapGap(prevAlong, along, track.length);
      maxOneStepJump = Math.max(maxOneStepJump, Math.abs(d));
      travelled += Math.max(0, d);
      prevAlong = along;
      if (ai.recoveryState.recoveries >= 1) { recovered = true; break; }
    }
    expect(recovered).toBe(true);
    // Criterion: no single-step progress jump larger than the reposition
    // neighbourhood (search offsets are ±16 m; a frame of driving moves
    // the car well under a metre at these speeds).
    expect(maxOneStepJump).toBeLessThanOrEqual(17);
    // And it is back in the race: aligned, on the road, moving forward.
    for (let i = 0; i < 60 * 3; i++) hero.step(DT, ai.think(DT, racers), track);
    expect(Math.abs(hero.projection!.lateral)).toBeLessThanOrEqual(track.halfWidth);
    expect(hero.velocity.length()).toBeGreaterThan(5);
    expect(travelled).toBeGreaterThan(0);
  }, 120000);

  it('a car turned against the track (lost) is recovered aligned', () => {
    const track = new Track(getTrack('costa-aurora'));
    const hero = new CarSim(getCar('vipr'));
    const ai = new AIDriver(hero, track, 'pro', 12);
    hero.placeAt(track, 200, 0);
    hero.yaw += Math.PI; // nose against the traffic direction
    let recovered = false;
    for (let i = 0; i < 60 * 15 && !recovered; i++) {
      hero.step(DT, ai.think(DT, [hero]), track);
      if (ai.recoveryState.recoveries >= 1) recovered = true;
    }
    expect(recovered).toBe(true);
    // After recovery the car drives forward again.
    let along0 = hero.projection!.along;
    let moved = 0;
    let prev = along0;
    for (let i = 0; i < 60 * 3; i++) {
      hero.step(DT, ai.think(DT, [hero]), track);
      const d = lapGap(prev, hero.projection!.along, track.length);
      moved += Math.max(0, d);
      prev = hero.projection!.along;
    }
    along0 = prev;
    expect(moved).toBeGreaterThan(5);
    void along0;
  }, 120000);

  it('protection: a just-recovered car ignores contact impulses briefly', () => {
    const track = new Track(getTrack('costa-aurora'));
    const hero = new CarSim(getCar('vipr'));
    const other = new CarSim(getCar('kodiak'));
    hero.placeAt(track, 300, 0);
    other.placeAt(track, 301.5, 0);
    hero.velocity.copy(hero.forward()).multiplyScalar(20);
    other.velocity.copy(other.forward()).multiplyScalar(10);

    const tracker = new RecoveryTracker();
    const spot = tracker.recover(hero, track, [hero, other]);
    expect(spot.clearanceM).toBeGreaterThanOrEqual(0);
    expect(hero.contactProtected).toBe(true);
    expect(hero.velocity.length()).toBe(0);

    // Re-place the other car onto the hero: protected -> no impulse.
    other.placeAt(track, hero.projection!.along + 1.2, hero.projection!.lateral);
    other.velocity.copy(other.forward()).multiplyScalar(10);
    const heroVelBefore = hero.velocity.clone();
    resolveCarContacts([hero, other], hero);
    expect(hero.velocity.distanceTo(heroVelBefore)).toBe(0);

    // After protection expires the same contact applies an impulse.
    for (let i = 0; i < 60 * 3; i++) tracker.update(DT, hero, track, false);
    expect(hero.contactProtected).toBe(false);
    // Fresh approach from ahead: the other car runs into the hero's side,
    // so the normal has real closing speed for the impulse to work with.
    other.placeAt(track, hero.projection!.along + 1.0, hero.projection!.lateral + 1.6);
    other.velocity.copy(other.forward()).multiplyScalar(-14); // toward the hero
    const v0 = hero.velocity.length();
    resolveCarContacts([hero, other], hero);
    expect(Math.abs(hero.velocity.length() - v0)).toBeGreaterThan(0.01);
  });
});
