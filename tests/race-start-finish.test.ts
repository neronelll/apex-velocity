import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TRACKS } from '../src/data/tracks';
import type { Car } from '../src/entities/Car';
import { CarSim } from '../src/sim/CarSim';
import { getCar } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { RaceManager } from '../src/systems/RaceManager';

interface Rig {
  racer: ReturnType<RaceManager['addRacer']>;
  /** Move the car to `meters` along the lap (mod track length) and step race time by dt (s). */
  advance(meters: number, dt: number): void;
}

function createRace(laps = 1) {
  const track = new Track(TRACKS[0]);
  const onLapStart = vi.fn();
  const onLapComplete = vi.fn();
  const onPlayerFinish = vi.fn();
  const race = new RaceManager({
    track, laps, difficulty: 'pro', onLapStart, onLapComplete, onPlayerFinish,
  });

  function addRacer(id: number, alongMeters: number): Rig {
    const projection = { along: alongMeters, tangent: new Vector3(0, 0, 1) };
    const car = { projection, velocity: new Vector3(), telemetry: { speedKmh: 100 } } as unknown as Car;
    const racer = race.addRacer({
      id, car: car as never, ai: null, name: String(id), color: 0xffffff, isPlayer: id === 0,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
    return {
      racer,
      advance(meters, dt) {
        projection.along = meters;
        race.update(dt);
      },
    };
  }

  return { track, race, addRacer, onLapStart, onLapComplete, onPlayerFinish };
}

const LEN = new Track(TRACKS[0]).length;

describe('03.01 start and finish', () => {
  it('orders all eight grid slots front to back', () => {
    const track = new Track(TRACKS[0]);
    const slots = Array.from({ length: 8 }, (_, i) => track.gridSlot(i));
    const alongs = slots.map((s) => track.project(s.position, s.sampleIndex).along);
    // All eight slots are behind the line; rows are 12, 20, 28, 36 m back.
    const lineDistance = (i: number) => ((0 - alongs[i]) % track.length + track.length) % track.length;
    expect(lineDistance(0)).toBeCloseTo(12, 1);
    expect(lineDistance(2)).toBeCloseTo(20, 1);
    expect(lineDistance(4)).toBeCloseTo(28, 1);
    expect(lineDistance(6)).toBeCloseTo(36, 1);
    // The two columns of a row share the same along-distance.
    expect(lineDistance(1)).toBeCloseTo(lineDistance(0), 1);
    expect(lineDistance(7)).toBeCloseTo(lineDistance(6), 1);

    const { race, addRacer } = createRace();
    const rigs = alongs.map((along, i) => addRacer(i, along));
    race.start();
    expect(race.standings().map((r) => r.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(rigs.every((r) => !r.racer.lapStarted)).toBe(true);
  });

  it('does not add a lap on the start run-up across the line', () => {
    const { race, addRacer, onLapStart, onLapComplete } = createRace(2);
    const rig = addRacer(0, LEN - 15);
    race.start();
    rig.advance(5, 1); // crosses the line at ~500 ms
    expect(rig.racer.lap).toBe(1);
    expect(rig.racer.lapStarted).toBe(true);
    expect(rig.racer.finishTime).toBe(0);
    expect(onLapStart).toHaveBeenCalledTimes(1);
    expect(onLapComplete).not.toHaveBeenCalled();
  });

  it('does not add a lap when crossing the line backwards', () => {
    const { race, addRacer, onLapStart, onLapComplete } = createRace(2);
    const rig = addRacer(0, LEN - 15);
    race.start();
    rig.advance(5, 1); // lap starts
    rig.advance(LEN - 12, 1); // wheels back across the line
    expect(rig.racer.lap).toBe(1);
    expect(onLapComplete).not.toHaveBeenCalled();
    expect(rig.racer.lapStarted).toBe(true);
  });

  it('grants no lap after a turnaround back to the start', () => {
    const { race, addRacer, onLapComplete } = createRace(2);
    const rig = addRacer(0, LEN - 15);
    race.start();
    rig.advance(5, 1);
    rig.advance(LEN - 6, 1); // back across
    rig.advance(3, 1); // and forward again past the line
    expect(rig.racer.lap).toBe(1);
    expect(onLapComplete).not.toHaveBeenCalled();
  });

  it('picks the winner by crossing time at a same-tick finish with a bot', () => {
    const { race, addRacer, onPlayerFinish } = createRace(1);
    const player = addRacer(0, LEN - 20);
    const bot = addRacer(1, LEN - 20);
    race.start();
    // Same history, same step sizes: both cars cross the line in the final
    // update step, but the bot lands one metre further into that step, so
    // its interpolated crossing time is later and the player wins.
    player.advance(300, 1);
    bot.advance(300, 1);
    player.advance(LEN * 0.6, 1);
    bot.advance(LEN * 0.6, 1);
    player.advance(LEN - 10, 1);
    bot.advance(LEN - 10, 1);
    for (const rig of [player, bot]) {
      rig.racer.sector = 2;
      rig.racer.sectorStart = rig.racer.lapStart;
    }
    player.advance(2, 1); // 12 m into the step: crosses at ~83% of the step
    bot.advance(1, 1); // 11 m into its step (one metre earlier in space)
    expect(player.racer.finished && bot.racer.finished).toBe(true);
    expect(onPlayerFinish).toHaveBeenCalledTimes(1);
    expect(player.racer.finishTime).toBeLessThan(bot.racer.finishTime);
    expect(race.standings()[0]).toBe(player.racer);
    expect(bot.racer.position).toBe(2);
  });

  it('breaks an exact dead heat by stable grid order', () => {
    const { race, addRacer } = createRace(1);
    const first = addRacer(0, LEN - 20);
    const second = addRacer(1, LEN - 20);
    race.start();
    first.racer.lapStarted = true;
    first.racer.lap = 1;
    second.racer.lapStarted = true;
    second.racer.lap = 1;
    first.racer.finished = true;
    first.racer.finishTime = 4500;
    second.racer.finished = true;
    second.racer.finishTime = 4500;
    race.update(0.016);
    expect(first.racer.position).toBe(1);
    expect(second.racer.position).toBe(2);
  });

  it('runs a real lap start to finish on real physics without an extra lap', () => {
    const track = new Track(TRACKS[0]);
    const car = new CarSim(getCar('vipr'));
    const grid = track.gridSlot(0);
    car.position.copy(grid.position);
    car.yaw = grid.yaw;
    car.sampleIndex = grid.sampleIndex;
    car.projection = track.project(grid.position, grid.sampleIndex);
    car.position.y = car.projection.surfaceY;

    const race = new RaceManager({ track, laps: 1, difficulty: 'pro' });
    const racer = race.addRacer({
      id: 0, car, ai: null, name: 'YOU', color: 0xffffff, isPlayer: true,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
    race.start();
    expect(racer.lapStarted).toBe(false);

    const input = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };
    let steps = 0;
    const dt = 1 / 60;
    while (steps < 60 * 120 && !racer.finished) {
      car.step(dt, input, track);
      race.update(dt);
      // The start run-up must not register a lap before the line crossing...
      if (steps < 120) expect(racer.sectorTimes).toEqual([]);
      steps += 1;
      // ...and steer toward the track centre by targeting the frame at the car.
      const frame = track.frameAt(car.projection.along + 25);
      const toTarget = frame.pos.clone().sub(car.position);
      const desired = Math.atan2(toTarget.x, toTarget.z);
      let err = desired - car.yaw;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      input.steer = Math.max(-1, Math.min(1, err * 2.2));
    }
    expect(racer.finished).toBe(true);
    expect(racer.lapTimes).toHaveLength(1);
    expect(racer.finishTime).toBeGreaterThan(racer.lapStart);
    expect(racer.finishTime - racer.lapStart).toBeCloseTo(racer.lastLap, 0);
    expect(racer.position).toBe(1);
  });
});
