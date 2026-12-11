import { describe, expect, it } from 'vitest';
import { RaceEventBus, type RaceEvent } from '../src/sim/RaceEvents';
import { CarSim } from '../src/sim/CarSim';
import { RaceManager } from '../src/systems/RaceManager';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import { Driving } from '../src/core/Driving';
import { defaultSettings } from '../src/utils/storage';
import type { CarInput, GameSettings } from '../src/types';

const INPUT: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };

describe('race event stream', () => {
  it('delivers two events from one frame once each', () => {
    const bus = new RaceEventBus(3);
    const first: RaceEvent[] = [];
    const second: RaceEvent[] = [];
    bus.subscribe((e) => first.push(e));
    bus.subscribe((e) => second.push(e));

    bus.publish({ type: 'lap', racerId: 1, lap: 2, ms: 1000 });
    bus.publish({ type: 'drift', racerId: 1, points: 250 });
    expect(bus.pending).toBe(2);

    const batch = bus.flush();
    expect(batch).toHaveLength(2);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(first[1]).toMatchObject({ type: 'drift', points: 250, raceId: 3 });

    expect(bus.flush()).toEqual([]);
    expect(first).toHaveLength(2);
    expect(bus.pending).toBe(0);
  });

  it('drops old subscriptions on restart', () => {
    const bus = new RaceEventBus(1);
    const seen: RaceEvent[] = [];
    bus.subscribe((e) => seen.push(e));
    bus.publish({ type: 'start', trackId: 'costa-aurora', laps: 2 });
    expect(bus.flush()).toHaveLength(1);

    bus.clear();
    bus.setRace(2);
    expect(bus.listeners).toBe(0);
    bus.publish({ type: 'start', trackId: 'costa-aurora', laps: 2 });
    expect(bus.flush()).toHaveLength(1);
    expect(seen).toHaveLength(1);

    const fresh: RaceEvent[] = [];
    bus.subscribe((e) => fresh.push(e));
    bus.publish({ type: 'finish', racerId: 0, position: 1, ms: 9000 });
    bus.flush();
    expect(fresh).toHaveLength(1);
    expect(fresh[0].raceId).toBe(2);
    expect(seen).toHaveLength(1);
  });

  it('stamps the race id and the tick', () => {
    const bus = new RaceEventBus(7);
    bus.tick = 12;
    bus.publish({ type: 'sector', racerId: 0, lap: 1, sector: 2, ms: 500 });
    const [event] = bus.flush();
    expect(event).toMatchObject({ raceId: 7, tick: 12, type: 'sector', sector: 2 });
  });

  it('keeps other sinks alive when one sink throws', () => {
    const bus = new RaceEventBus(1);
    const seen: string[] = [];
    bus.subscribe(() => { throw new Error('sink failed'); });
    bus.subscribe((e) => seen.push(e.type));
    bus.publish({ type: 'lap', racerId: 0, lap: 2, ms: 1000 });
    expect(() => bus.flush()).not.toThrow();
    expect(seen).toEqual(['lap']);
  });

  it('emits start, sectors, a lap and the finish from a headless race', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new CarSim(getCar('vipr'));
    const grid = track.gridSlot(0);
    car.position.copy(grid.position);
    car.yaw = grid.yaw;
    car.sampleIndex = grid.sampleIndex;
    car.projection = track.project(grid.position, grid.sampleIndex);

    const bus = new RaceEventBus(11);
    const race = new RaceManager({ track, laps: 1, difficulty: 'pro', events: bus });
    race.addRacer({
      id: 0, car, ai: null, name: 'YOU', color: car.spec.bodyColor, isPlayer: true,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
    });
    race.start();

    const seen: RaceEvent[] = [];
    bus.subscribe((e) => seen.push(e));
    const driving = new Driving();
    const settings: GameSettings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' };
    for (let i = 0; i < 60 * 120 && !race.player?.finished; i++) {
      bus.tick += 1;
      const input = driving.sample(INPUT, car, track, settings, 1 / 60);
      car.step(1 / 60, input, track);
      race.update(1 / 60);
      bus.flush();
    }

    const types = new Set(seen.map((e) => e.type));
    expect(types.has('start')).toBe(true);
    expect(types.has('sector')).toBe(true);
    expect(types.has('lap')).toBe(true);
    expect(types.has('finish')).toBe(true);
    expect(seen.every((e) => e.raceId === 11)).toBe(true);
    expect(seen.every((e) => e.tick >= 0)).toBe(true);
    expect(seen.some((e) => e.tick > 0)).toBe(true);
    const ticks = seen.map((e) => e.tick);
    expect([...ticks].sort((a, b) => a - b)).toEqual(ticks);
  });
});
