/**
 * Standard race scenarios: one command runs three fixed configurations.
 *
 * Run: npm run scenarios
 * Run twice and compare the output to check repeatability.
 */

import * as THREE from 'three';
import { CarSim } from '../src/sim/CarSim';
import { ZERO_INPUT } from '../src/sim/Vehicle';
import { deriveSeed } from '../src/sim/Streams';
import { AIDriver } from '../src/entities/AIDriver';
import { Driving, updateDrafts } from '../src/core/Driving';
import { RaceManager } from '../src/systems/RaceManager';
import { getTrack } from '../src/data/tracks';
import { CARS, getCar, RIVAL_COLORS, RIVAL_NAMES } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { defaultSettings } from '../src/utils/storage';
import type { CarInput, Difficulty, GameSettings } from '../src/types';

export const SCENARIO_CONFIG_VERSION = 'apex-scenario@1';
export const SCENARIO_PHYSICS_VERSION = 'apex-physics@2';

export interface Scenario {
  id: string;
  trackId: string;
  carId: string;
  laps: number;
  difficulty: Difficulty;
  seed: number;
  weather: string;
  timeOfDay: string;
}

export const SCENARIOS: Scenario[] = [
  { id: 'costa-dry', trackId: 'costa-aurora', carId: 'vipr', laps: 2, difficulty: 'pro', seed: 20261211, weather: 'dry', timeOfDay: 'golden-hour' },
  { id: 'tokyo-wet', trackId: 'tokyo-spiral', carId: 'vipr', laps: 2, difficulty: 'pro', seed: 20261212, weather: 'wet', timeOfDay: 'night' },
  { id: 'neon-night', trackId: 'neon-bay', carId: 'vipr', laps: 2, difficulty: 'pro', seed: 20261213, weather: 'clear', timeOfDay: 'night' },
];

const STEP = 1 / 60;
const MAX_SECONDS = 180;
const PLAYER_SLOT = 3;

export interface ScenarioResult {
  id: string;
  configVersion: string;
  physicsVersion: string;
  seed: number;
  /** Seed of the AI stream, derived from the scenario seed. */
  aiSeed: number;
  track: { id: string; name: string; weather: string; timeOfDay: string };
  car: { id: string; name: string };
  laps: number;
  difficulty: Difficulty;
  rivals: number;
  steps: number;
  simulatedMs: number;
  finished: boolean;
  player: { position: number; lap: number; bestLapMs: number; topSpeedKmh: number };
  standings: { name: string; position: number; lap: number; finished: boolean }[];
  checksum: string;
}

/** FNV-1a over the quantised car poses so two runs can be compared. */
function checksum(cars: CarSim[], race: RaceManager): string {
  let hash = 0x811c9dc5;
  const feed = (value: number): void => {
    hash ^= value & 0xffffffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  for (const car of cars) {
    feed(Math.round(car.position.x * 100));
    feed(Math.round(car.position.y * 100));
    feed(Math.round(car.position.z * 100));
    feed(Math.round(car.yaw * 10000));
  }
  feed(Math.round(race.time));
  return hash.toString(16).padStart(8, '0');
}

export function runScenario(scenario: Scenario): ScenarioResult {
  const track = new Track(getTrack(scenario.trackId));
  const playerCar = new CarSim(getCar(scenario.carId));
  const grid = track.gridSlot(PLAYER_SLOT);
  playerCar.position.copy(grid.position);
  playerCar.yaw = grid.yaw;
  playerCar.sampleIndex = grid.sampleIndex;
  playerCar.projection = track.project(grid.position, grid.sampleIndex);
  playerCar.position.y = playerCar.projection.surfaceY;

  const cars = [playerCar];
  const race = new RaceManager({ track, laps: scenario.laps, difficulty: scenario.difficulty });
  race.addRacer({
    id: 0, car: playerCar, ai: null, name: 'YOU', color: playerCar.spec.bodyColor,
    isPlayer: true, lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
    finished: false, finishTime: 0,
  });

  const pool = CARS.filter((c) => c.id !== scenario.carId);
  const names = [...RIVAL_NAMES].slice(0, 7);
  let slot = 0;
  for (let i = 0; i < 7; i++) {
    if (slot === PLAYER_SLOT) slot++;
    const spec = { ...pool[i % pool.length], bodyColor: RIVAL_COLORS[i % RIVAL_COLORS.length] };
    const car = new CarSim(spec);
    const g = track.gridSlot(slot);
    car.position.copy(g.position);
    car.yaw = g.yaw;
    car.sampleIndex = g.sampleIndex;
    car.projection = track.project(g.position, g.sampleIndex);
    car.position.y = car.projection.surfaceY;
    cars.push(car);
    slot++;
    const ai = new AIDriver(car, track, scenario.difficulty, deriveSeed(scenario.seed, 'ai') + i + 1);
    race.addRacer({
      id: i + 1, car, ai, name: names[i] ?? `RIVAL ${i + 1}`, color: car.spec.bodyColor,
      isPlayer: false, lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
  }

  race.start();
  const settings: GameSettings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' };
  const driving = new Driving();
  const maxSteps = Math.round(MAX_SECONDS / STEP);
  let steps = 0;

  while (steps < maxSteps && !race.player?.finished) {
    const p = race.player!;
    const raw: CarInput = {
      throttle: 1,
      brake: 0,
      steer: 0,
      handbrake: false,
      boost: p.car.boost > 0.6 && track.distanceToCorner(p.car.sampleIndex, 0.01) > 60,
    };
    const input = driving.sample(raw, p.car, track, settings, STEP);
    updateDrafts(cars, STEP);
    for (const racer of race.racers) {
      const racerInput = racer.isPlayer ? input : racer.ai?.think(STEP, cars) ?? ZERO_INPUT;
      racer.car.update(STEP, racer.finished ? ZERO_INPUT : racerInput, track, !racer.finished);
    }
    race.update(STEP);
    steps++;
  }

  const standings = race.standings();
  return {
    id: scenario.id,
    configVersion: SCENARIO_CONFIG_VERSION,
    physicsVersion: SCENARIO_PHYSICS_VERSION,
    seed: scenario.seed,
    aiSeed: deriveSeed(scenario.seed, 'ai'),
    track: { id: track.spec.id, name: track.spec.name, weather: scenario.weather, timeOfDay: scenario.timeOfDay },
    car: { id: playerCar.spec.id, name: playerCar.spec.name },
    laps: scenario.laps,
    difficulty: scenario.difficulty,
    rivals: 7,
    steps,
    simulatedMs: Math.round(race.time),
    finished: !!race.player?.finished,
    player: {
      position: race.player?.position ?? 0,
      lap: race.player?.lap ?? 0,
      bestLapMs: Math.round(race.player?.bestLap ?? 0),
      topSpeedKmh: Math.round(playerCar.topSpeedReached),
    },
    standings: standings.map((r) => ({ name: r.name, position: r.position, lap: r.lap, finished: r.finished })),
    checksum: checksum(cars, race),
  };
}

export function runAll(): ScenarioResult[] {
  return SCENARIOS.map(runScenario);
}

