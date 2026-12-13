import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { AIDriver, lapGap, type OvertakeSide } from '../src/entities/AIDriver';
import { CarSim } from '../src/sim/CarSim';
import { resolveCarContacts } from '../src/sim/Contact';
import { Track } from '../src/world/Track';
import type { Vehicle } from '../src/sim/Vehicle';

const DT = 1 / 60;

/**
 * Live overtake scenarios (06.03): the hero is driven by AIDriver.think on
 * the real CarSim; the slow leader is driven kinematically (fixed speed,
 * scripted lateral) so the corridor geometry is exact. Car contacts are
 * resolved with the shared code the game loop uses.
 */
interface ScenarioResult {
  ai: AIDriver;
  hero: CarSim;
  leader: CarSim;
  track: Track;
  attemptsAtGap: number | null;
  firstCommitGap: number | null;
  gapAtFirstAbort: number | null;
  committedSides: Set<OvertakeSide>;
  sawAborted: boolean;
}

function runScenario(opts: {
  leaderSpeed: number;
  heroSpeed: number;
  startGap: number;
  /** Move the leader toward this lateral once the hero commits (corridor close). */
  blockAfterCommit?: (side: OvertakeSide) => number;
  maxSeconds: number;
  stopWhen: (r: ScenarioResult) => boolean;
}): ScenarioResult {
  const track = new Track(getTrack('costa-aurora'));
  const hero = new CarSim(getCar('vipr'));
  const leader = new CarSim(getCar('apex'));
  hero.placeAt(track, 30, 0);
  hero.velocity.copy(hero.forward()).multiplyScalar(opts.heroSpeed);
  hero.boost = 0; // keep nitro out of the geometry scenario
  const ai = new AIDriver(hero, track, 'pro', 7);

  let leaderAlong = 30 + opts.startGap;
  let leaderLat = 0;
  const leaderSpeed = opts.leaderSpeed;
  const putLeader = (): void => {
    const wrapped = ((leaderAlong % track.length) + track.length) % track.length;
    leader.placeAt(track, wrapped, leaderLat);
    leader.velocity.copy(leader.forward()).multiplyScalar(leaderSpeed);
  };
  putLeader();

  const r: ScenarioResult = {
    ai,
    hero,
    leader,
    track,
    attemptsAtGap: null,
    firstCommitGap: null,
    gapAtFirstAbort: null,
    committedSides: new Set<OvertakeSide>(),
    sawAborted: false,
  };
  const racers: Vehicle[] = [hero, leader];
  const maxSteps = Math.round(opts.maxSeconds / DT);

  for (let step = 0; step < maxSteps; step++) {
    const beforeAttempts = ai.overtake.attempts;
    const beforeAborts = ai.overtake.aborts;
    const input = ai.think(DT, racers);
    hero.step(DT, input, track);

    // Leader advances kinematically; optionally blocks the chosen lane
    // once the hero has committed to a side.
    leaderAlong += leaderSpeed * DT;
    const snap = ai.overtake;
    if (opts.blockAfterCommit && snap.phase === 'committed' && snap.side !== 0) {
      const targetLat = opts.blockAfterCommit(snap.side);
      const dLat = 2.5 * DT;
      leaderLat += Math.max(-dLat, Math.min(dLat, targetLat - leaderLat));
    }
    putLeader();
    resolveCarContacts(racers, hero);

    if (snap.phase === 'committed' && snap.side !== 0) r.committedSides.add(snap.side);
    if (snap.phase === 'aborted') r.sawAborted = true;
    if (r.attemptsAtGap === null && snap.attempts > beforeAttempts) {
      r.attemptsAtGap = snap.gap;
      r.firstCommitGap = snap.gap;
    }
    if (r.gapAtFirstAbort === null && snap.aborts > beforeAborts) {
      r.gapAtFirstAbort = snap.gap;
    }
    if (opts.stopWhen(r)) break;
  }
  return r;
}

describe('06.03 AI overtake', () => {
  it('overtakes a slow leader on one held side, without aborting or darting', () => {
    const r = runScenario({
      leaderSpeed: 20,
      heroSpeed: 26,
      startGap: 38,
      maxSeconds: 30,
      stopWhen: (s) => s.ai.overtake.completed >= 1,
    });
    const snap = r.ai.overtake;
    console.log('06.03 pass', JSON.stringify({
      attempts: snap.attempts, completed: snap.completed, aborts: snap.aborts,
      sideSwitches: snap.sideSwitches, sides: [...r.committedSides],
      firstCommitGap: r.firstCommitGap,
    }));
    expect(snap.attempts).toBeGreaterThanOrEqual(1);
    expect(snap.completed).toBeGreaterThanOrEqual(1);
    expect(snap.aborts).toBe(0);
    expect(snap.sideSwitches).toBe(0);
    // One side for the whole manoeuvre: no darting between lanes.
    expect([...r.committedSides]).toHaveLength(1);
    // The pass is only committed inside the planning window.
    expect(r.firstCommitGap).not.toBeNull();
    expect(r.firstCommitGap!).toBeLessThanOrEqual(45);
    // The hero really ended up ahead of the leader.
    const gap = lapGap(r.hero.projection!.along, r.leader.projection!.along, r.track.length);
    expect(gap).toBeLessThan(0);
  }, 120000);

  it('aborts the manoeuvre when the corridor closes, while still behind', () => {
    const r = runScenario({
      leaderSpeed: 20,
      heroSpeed: 26,
      startGap: 38,
      blockAfterCommit: (side) => side * 6.0,
      maxSeconds: 30,
      stopWhen: (s) => s.ai.overtake.aborts >= 1,
    });
    const snap = r.ai.overtake;
    console.log('06.03 abort', JSON.stringify({
      attempts: snap.attempts, completed: snap.completed, aborts: snap.aborts,
      gapAtFirstAbort: r.gapAtFirstAbort, sides: [...r.committedSides],
    }));
    expect(snap.attempts).toBeGreaterThanOrEqual(1);
    expect(snap.completed).toBe(0);
    expect(snap.aborts).toBeGreaterThanOrEqual(1);
    expect(r.sawAborted).toBe(true);
    expect(r.committedSides.size).toBeGreaterThanOrEqual(1);
    // The abort fired from corridor closure (space), not from running
    // into the leader: the gap was still large.
    expect(r.gapAtFirstAbort).not.toBeNull();
    expect(r.gapAtFirstAbort!).toBeGreaterThan(6);
  }, 120000);

  it('lapGap wraps around the closed lap', () => {
    const L = 1000;
    expect(lapGap(100, 160, L)).toBe(60);
    expect(lapGap(160, 100, L)).toBe(-60);
    expect(lapGap(990, 20, L)).toBe(30);
    expect(lapGap(20, 990, L)).toBe(-30);
  });

  it('makes a following driver brake without throttle or boost until the lane clears', () => {
    const coast = new Track(getTrack('costa-aurora'));
    const leader = new CarSim(getCar('wasp'));
    const following = new CarSim(getCar('vipr'));
    following.placeAt(coast, 30, 0);
    leader.placeAt(coast, 37, 0);
    following.velocity.copy(following.forward()).multiplyScalar(32);
    leader.velocity.copy(leader.forward()).multiplyScalar(30);
    leader.telemetry.brake = 1;
    const driver = new AIDriver(following, coast, 'pro', 99);
    const traffic = [following, leader];
    const input = driver.think(DT, traffic);
    expect(input.brake).toBe(1);
    expect(input.throttle).toBe(0);
    expect(input.boost).toBe(false);
    leader.placeAt(coast, 37, 4);
    expect(driver.think(DT, traffic).brake).toBe(0);
  });
});
