import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TRACKS } from '../src/data/tracks';
import type { Car } from '../src/entities/Car';
import { RaceManager } from '../src/systems/RaceManager';
import { Track } from '../src/world/Track';

function createRace(laps = 1) {
  const track = new Track(TRACKS[0]);
  const onLapStart = vi.fn();
  const onLapComplete = vi.fn();
  const onPlayerFinish = vi.fn();
  const race = new RaceManager({
    track, laps, difficulty: 'pro', onLapStart, onLapComplete, onPlayerFinish,
  });

  function addRacer(id: number, gridPosition: number) {
    const projection = { along: track.length * gridPosition, tangent: new Vector3(0, 0, 1) };
    const car = { projection, velocity: new Vector3(), telemetry: { speedKmh: 100 } } as Car;
    const racer = race.addRacer({
      id, car, ai: null, name: String(id), color: 0xffffff, isPlayer: id === 0,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
    function advance(fraction: number, dt = 1) {
      projection.along = track.length * fraction;
      race.update(dt);
    }
    return { racer, advance };
  }

  return { track, race, addRacer, onLapStart, onLapComplete, onPlayerFinish };
}

describe('race timing', () => {
  it('starts on the timing line, preserves all sectors, and excludes the grid run-up', () => {
    const { race, addRacer, onLapStart, onLapComplete, onPlayerFinish } = createRace();
    const { racer, advance } = addRacer(0, 0.98);
    race.start();
    expect(racer.lapStarted).toBe(false);
    advance(0.02);
    expect(racer.lapStart).toBeCloseTo(500);
    expect(racer.sector).toBe(0);
    advance(0.35);
    advance(0.68);
    advance(0.99);
    advance(0.01);
    expect(racer.lastLap).toBeCloseTo(4000);
    expect(racer.finishTime).toBeCloseTo(4500);
    expect(racer.sectorTimes).toHaveLength(3);
    expect(racer.sectorTimes.reduce((sum, split) => sum + split, 0)).toBeCloseTo(racer.lastLap);
    expect(onLapStart).toHaveBeenCalledTimes(1);
    expect(onLapComplete).toHaveBeenCalledTimes(1);
    expect(onPlayerFinish).toHaveBeenCalledTimes(1);
    const finishedProgress = racer.progress;
    advance(0.08);
    expect(racer.progress).toBe(finishedProgress);
  });

  it('orders grid slots and does not award laps or repeat sectors on reversals', () => {
    const { race, addRacer, onLapStart, onLapComplete } = createRace(2);
    const player = addRacer(0, 0.97);
    const leader = addRacer(1, 0.99);
    expect(race.standings()[0]).toBe(leader.racer);
    race.start();
    player.advance(0.02);
    player.advance(0.98);
    player.advance(0.02);
    expect(player.racer.lap).toBe(1);
    expect(onLapStart).toHaveBeenCalledTimes(1);
    player.advance(0.4);
    const split = player.racer.sectorTimes[0];
    player.advance(0.30);
    player.advance(0.4);
    expect(player.racer.sectorTimes).toEqual([split]);
    expect(onLapComplete).not.toHaveBeenCalled();
    player.advance(0.7);
    player.advance(0.98);
    player.advance(0.01);
    expect(player.racer.lap).toBe(2);
    expect(player.racer.sectorTimes).toEqual([]);
    expect(onLapStart).toHaveBeenCalledTimes(2);
    expect(onLapComplete).toHaveBeenCalledTimes(1);
  });
});

describe('circuit start grids', () => {
  it.each(TRACKS)('aligns the grid and heading to the sampled path on $name', (spec) => {
    const track = new Track(spec);
    const slot = track.gridSlot(7);
    const frame = track.frameAt(-36);
    expect(slot.sampleIndex).toBe(frame.index);
    expect(slot.yaw).toBeCloseTo(Math.atan2(frame.tangent.x, frame.tangent.z));
    expect(track.tangentAt(-36).distanceTo(frame.tangent)).toBeLessThan(1e-10);
    const corner = track.samples.find((sample) => Math.abs(sample.curvature) > 0.012);
    expect(corner && corner.bank * corner.curvature).toBeLessThan(0);
    expect(track.project(slot.position, slot.sampleIndex).surfaceY).toBeCloseTo(slot.position.y, 1);
  });
});
