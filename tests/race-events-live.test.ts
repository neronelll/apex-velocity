import { describe, expect, it } from 'vitest';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import { RaceManager } from '../src/systems/RaceManager';
import { RaceEventBus, type RaceEvent } from '../src/sim/RaceEvents';
import { RaceEventFeed } from '../src/sim/RaceEventFeed';
import { resolveCarContacts } from '../src/sim/Contact';
import { raceReward } from '../src/sim/RaceReward';
import { FixedStepClock, FIXED_STEP } from '../src/sim/FixedStep';
import { Driving } from '../src/core/Driving';
import { defaultSettings } from '../src/utils/storage';
import type { CarInput } from '../src/types';

const STEP = FIXED_STEP;
const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

function place(car: CarSim, track: Track, slot: number): void {
  const grid = track.gridSlot(slot);
  car.position.copy(grid.position);
  car.yaw = grid.yaw;
  car.sampleIndex = grid.sampleIndex;
  car.projection = track.project(grid.position, grid.sampleIndex);
  car.position.y = car.projection.surfaceY;
}

describe('live race events', () => {
  it('delivers a collision from a real car contact exactly once', () => {
    const track = new Track(getTrack('costa-aurora'));
    const player = new CarSim(getCar('vipr'));
    const rival = new CarSim(getCar('apex'));
    place(player, track, 0);
    place(rival, track, 0);
    const forward = player.forward();
    rival.position.addScaledVector(forward, 5);
    rival.projection = track.project(rival.position, rival.sampleIndex);

    const bus = new RaceEventBus(21);
    const feed = new RaceEventFeed(bus);
    const delivered: RaceEvent[] = [];
    bus.subscribe((event) => delivered.push(event));

    const cars = [player, rival];
    for (let i = 0; i < 300; i++) {
      bus.tick += 1;
      player.step(STEP, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, track);
      rival.step(STEP, IDLE, track);
      feed.contacts(resolveCarContacts(cars, player));
      bus.flush();
    }

    const collisions = delivered.filter((e) => e.type === 'collision');
    expect(collisions.length).toBeGreaterThan(0);
    const first = collisions[0];
    expect(first).toMatchObject({ raceId: 21, a: 1, b: 2 });
    expect(first.tick).toBeGreaterThan(0);
    const sameMoment = delivered.filter((e) => e.type === 'collision' && e.tick === first.tick);
    expect(sameMoment).toHaveLength(1);
  });

  it('delivers a drift event once when a slide banks', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new CarSim(getCar('vipr'));
    car.placeAt(track, 80, 0);
    const forward = car.forward();
    car.velocity.copy(forward).multiplyScalar(30);

    const bus = new RaceEventBus(22);
    const feed = new RaceEventFeed(bus);
    const delivered: RaceEvent[] = [];
    bus.subscribe((event) => delivered.push(event));

    const racers = [{ id: 0, car }];
    for (let tick = 1; tick <= 180; tick++) {
      bus.tick = tick;
      const drifting = tick <= 30;
      const input: CarInput = drifting
        ? { throttle: 1, brake: 0, steer: 0.5, handbrake: true, boost: false }
        : { throttle: 0.35, brake: 0, steer: 0, handbrake: false, boost: false };
      car.step(STEP, input, track);
      feed.drift(racers);
      bus.flush();
    }

    const drifts = delivered.filter((e) => e.type === 'drift');
    expect(drifts).toHaveLength(1);
    expect(drifts[0]).toMatchObject({ raceId: 22, racerId: 0 });
    expect(drifts[0].tick).toBeGreaterThan(30);
    if (drifts[0].type === 'drift') expect(drifts[0].points).toBeGreaterThan(0);
  });

  it('delivers one reward after a finished race', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new CarSim(getCar('vipr'));
    place(car, track, 0);

    const bus = new RaceEventBus(23);
    const feed = new RaceEventFeed(bus);
    const delivered: RaceEvent[] = [];
    bus.subscribe((event) => delivered.push(event));

    const race = new RaceManager({ track, laps: 1, difficulty: 'pro', events: bus });
    race.addRacer({
      id: 0, car, ai: null, name: 'YOU', color: car.spec.bodyColor, isPlayer: true,
      lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0,
    });
    race.start();

    const driving = new Driving();
    const settings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };
    const clock = new FixedStepClock();
    let steps = 0;
    while (steps < 60 * 120 && !race.player?.finished) {
      for (let i = 0; i < clock.advance(1 / 60); i++) {
        bus.tick += 1;
        const input = driving.sample(IDLE, car, track, settings, STEP);
        car.step(STEP, input, track);
        feed.drift([{ id: 0, car }]);
        race.update(STEP);
        bus.flush();
        steps += 1;
      }
    }
    expect(race.player?.finished).toBe(true);

    bus.tick += 1;
    const reward = raceReward({
      position: race.player!.position,
      newBestLap: race.player!.bestLap > 0,
      careerRace: false,
    });
    feed.reward(reward, 0, race.player!.position);
    bus.flush();

    const rewards = delivered.filter((e) => e.type === 'reward');
    expect(rewards).toHaveLength(1);
    expect(rewards[0]).toMatchObject({ raceId: 23, money: reward.money });
    expect(rewards[0].tick).toBeGreaterThan(0);
    expect(reward.money).toBeGreaterThan(0);
  });
});
