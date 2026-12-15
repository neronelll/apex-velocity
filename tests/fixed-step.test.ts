import { describe, expect, it } from 'vitest';
import { FixedStepClock, FIXED_STEP, MAX_STEPS_PER_FRAME } from '../src/sim/FixedStep';
import { CarSim } from '../src/sim/CarSim';
import { RaceManager } from '../src/systems/RaceManager';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import type { CarInput } from '../src/types';

const INPUT: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };

/** Drive the same fixed input through frames at a given rate. */
function runRace(hz: number, seconds: number) {
  const track = new Track(getTrack('costa-aurora'));
  const car = new CarSim(getCar('vipr'));
  const grid = track.gridSlot(3);
  car.position.copy(grid.position);
  car.yaw = grid.yaw;
  car.sampleIndex = grid.sampleIndex;
  car.projection = track.project(grid.position, grid.sampleIndex);
  car.position.y = car.projection.surfaceY;

  const race = new RaceManager({ track, laps: 2, difficulty: 'pro' });
  race.addRacer({
    id: 0, car, ai: null, name: 'YOU', color: car.spec.bodyColor, isPlayer: true,
    lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
  });
  race.start();

  const clock = new FixedStepClock();
  const frame = 1 / hz;
  let frames = Math.round(seconds * hz);
  while (frames-- > 0) {
    const steps = clock.advance(frame);
    for (let i = 0; i < steps; i++) {
      car.step(FIXED_STEP, INPUT, track);
      race.update(FIXED_STEP);
    }
  }
  return { time: race.time, lap: race.player!.lap, simulatedMs: clock.simulatedMs, lostMs: clock.lostMs };
}

describe('fixed step clock', () => {
  it('runs the same race at 30, 60 and 120 Hz within one tick', () => {
    const at30 = runRace(30, 20);
    const at60 = runRace(60, 20);
    const at120 = runRace(120, 20);

    expect(at60.lap).toBe(at30.lap);
    expect(at120.lap).toBe(at30.lap);
    expect(Math.abs(at60.time - at30.time)).toBeLessThanOrEqual(FIXED_STEP * 1000);
    expect(Math.abs(at120.time - at30.time)).toBeLessThanOrEqual(FIXED_STEP * 1000);
    expect(at30.lostMs).toBeLessThan(2);
    expect(at120.lostMs).toBeLessThan(2);
  });

  it('drops the backlog of a hidden tab instead of replaying it', () => {
    const clock = new FixedStepClock();
    clock.advance(FIXED_STEP);
    const steps = clock.advance(2);
    expect(steps).toBe(MAX_STEPS_PER_FRAME);
    expect(clock.simulatedMs).toBeLessThan(120);
    expect(clock.lostMs).toBeGreaterThan(1800);
  });

  it('keeps a blend factor between the last two steps', () => {
    const clock = new FixedStepClock();
    expect(clock.advance(FIXED_STEP / 2)).toBe(0);
    expect(clock.alpha).toBeCloseTo(0.5, 5);
    expect(clock.advance(FIXED_STEP / 2)).toBe(1);
    expect(clock.alpha).toBeCloseTo(0, 5);
    expect(clock.advance(FIXED_STEP / 3)).toBe(0);
    expect(clock.alpha).toBeCloseTo(1 / 3, 5);
  });

  it('drops pending time on reset', () => {
    const clock = new FixedStepClock();
    clock.advance(FIXED_STEP / 2);
    clock.reset();
    expect(clock.alpha).toBe(0);
    expect(clock.advance(FIXED_STEP / 2)).toBe(0);
  });
});
