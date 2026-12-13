import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TRACKS, getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import { RaceManager } from '../src/systems/RaceManager';
import { Driving } from '../src/core/Driving';
import { defaultSettings } from '../src/utils/storage';
import type { CarInput } from '../src/types';

const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

function mockRace(laps = 1) {
  const track = new Track(TRACKS[0]);
  const onLapComplete = vi.fn();
  const onPlayerFinish = vi.fn();
  const race = new RaceManager({ track, laps, difficulty: 'pro', onLapComplete, onPlayerFinish });
  function addRacer(id: number, along: number) {
    const projection = { along, lateral: 0, tangent: new Vector3(0, 0, 1) };
    const velocity = new Vector3();
    const car = { projection, velocity, telemetry: { speedKmh: 0 } };
    const racer = race.addRacer({
      id, car: car as never, ai: null, name: String(id), color: 0, isPlayer: id === 0,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
    });
    return {
      racer,
      velocity,
      setLateral(meters: number) {
        projection.lateral = meters;
      },
      advance(meters: number, dt = 1) {
        projection.along = meters;
        race.update(dt);
      },
    };
  }
  return { track, race, addRacer, onLapComplete, onPlayerFinish };
}

describe('03.02 route protection (manager level)', () => {
  it('credits the finish only after sector gates 1 and 2', () => {
    const { track, race, addRacer, onLapComplete } = mockRace(1);
    const rig = addRacer(0, track.length - 20);
    race.start();
    rig.advance(10); // start line: lap starts
    expect(rig.racer.lapStarted).toBe(true);
    rig.advance(track.length * 0.4); // crosses gate 1 only
    expect(rig.racer.sector).toBe(1);
    expect(rig.racer.finished).toBe(false);
    rig.advance(track.length * 0.7); // crosses gate 2
    expect(rig.racer.sector).toBe(2);
    expect(rig.racer.finished).toBe(false);
    rig.advance(track.length - 100); // in sector three, before the line
    expect(rig.racer.finished).toBe(false);
    rig.advance(20); // line: lap complete
    expect(rig.racer.finished).toBe(true);
    expect(rig.racer.lapTimes).toHaveLength(1);
    expect(rig.racer.sectorTimes).toHaveLength(3);
    expect(onLapComplete).toHaveBeenCalledTimes(1);
  });

  it('gives no credit for a one-step jump of more than half a lap', () => {
    const { track, race, addRacer, onLapComplete } = mockRace(1);
    const rig = addRacer(0, 100);
    const len = track.length;
    rig.advance(120); // lap starts
    const before = rig.racer.progress;
    rig.advance(len - 30); // teleport: thousands of metres in one step
    expect(rig.racer.progress).toBeCloseTo(before, 6);
    expect(rig.racer.finished).toBe(false);
    expect(rig.racer.lapTimes).toEqual([]);
    expect(onLapComplete).not.toHaveBeenCalled();
    expect(race.isOnRoute(rig.racer)).toBe(true);
    rig.setLateral(track.halfWidth + 10);
    expect(race.isOnRoute(rig.racer)).toBe(false);
  });

  it('detects wrong-way driving for the player', () => {
    const { race, addRacer } = mockRace(1);
    const rig = addRacer(0, 100);
    race.start();
    rig.velocity.set(0, 0, -12); // against the tangent (0, 0, 1)
    rig.advance(95, 0.5);
    expect(rig.racer.wrongWayTimer).toBeGreaterThan(0);
    rig.velocity.set(0, 0, 12);
    rig.advance(110, 1);
    expect(rig.racer.wrongWayTimer).toBeLessThan(0.5);
  });
});

interface PhysicsRun {
  track: Track;
  car: CarSim;
  race: RaceManager;
  racer: ReturnType<RaceManager['addRacer']>;
}

function physicsRun(startAlong: number, lateral: number, action?: (car: CarSim, track: Track, tick: number) => void): PhysicsRun {
  const track = new Track(getTrack('costa-aurora'));
  const car = new CarSim(getCar('vipr'));
  car.placeAt(track, startAlong, lateral);
  const race = new RaceManager({ track, laps: 1, difficulty: 'pro' });
  const racer = race.addRacer({
    id: 0, car, ai: null, name: 'YOU', color: 0, isPlayer: true,
    lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
  });
  race.start();
  const driving = new Driving();
  const settings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };
  const dt = 1 / 60;
  let guard = 0;
  for (let tick = 1; tick <= 60 * 150 && !racer.finished; tick++) {
    action?.(car, track, tick);
    car.step(dt, driving.sample(IDLE, car, track, settings, dt), track);
    race.update(dt);
    guard = tick;
  }
  void guard;
  return { track, car, race, racer };
}

describe('03.02 route protection (physics level)', () => {
  it('rejects a mid-lap teleport: no finish, no progress jump', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new CarSim(getCar('vipr'));
    car.placeAt(track, track.length - 40, 0);
    const race = new RaceManager({ track, laps: 1, difficulty: 'pro' });
    const racer = race.addRacer({
      id: 0, car, ai: null, name: 'YOU', color: 0, isPlayer: true,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
    });
    race.start();
    const driving = new Driving();
    const settings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };
    const dt = 1 / 60;
    for (let tick = 1; tick <= 300; tick++) {
      car.step(dt, driving.sample(IDLE, car, track, settings, dt), track);
      race.update(dt);
    }
    const progressBefore = racer.progress;
    car.position.copy(track.positionAt(track.length - 30, 0));
    car.sampleIndex = track.project(car.position, -1).index;
    car.velocity.set(0, 0, 0);
    car.step(dt, driving.sample(IDLE, car, track, settings, dt), track);
    race.update(dt);
    expect(racer.finished).toBe(false);
    expect(racer.progress).toBeLessThan(progressBefore + 50);
    expect(racer.lapTimes).toEqual([]);
  });

  it('keeps the car inside the corridor on a grass cutting attempt', () => {
    const { track, car } = physicsRun(new Track(getTrack('costa-aurora')).length - 30, 30);
    expect(Math.abs(car.projection!.lateral)).toBeLessThanOrEqual(track.barrierOffset + 0.6);
  });

  it('finishes legally after a reset to the track', () => {
    const { racer } = physicsRun(new Track(getTrack('costa-aurora')).length - 40, 0, (car, track, tick) => {
      if (tick === 300) car.resetToTrack(track);
    });
    expect(racer.finished).toBe(true);
    expect(racer.lapTimes).toHaveLength(1);
  });
});
