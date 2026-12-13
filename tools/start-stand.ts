/**
 * Start stand (32.01): eight-car standing starts measured per seed.
 *
 * A race is started from the grid with every car driven by the AI. The
 * stand counts contacts in the opening 400 m and over the whole race,
 * stuck cars, recoveries and finishers, so a change to the start
 * behaviour can be compared with the baseline.
 *
 * Run: npx vite-node tools/start-stand-cli.ts [--seeds=5]
 */

import { CarSim } from '../src/sim/CarSim';
import { ZERO_INPUT } from '../src/sim/Vehicle';
import { deriveSeed } from '../src/sim/Streams';
import { AIDriver } from '../src/entities/AIDriver';
import { RaceManager } from '../src/systems/RaceManager';
import { getTrack } from '../src/data/tracks';
import { CARS, RIVAL_COLORS, RIVAL_NAMES } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { resolveCarContacts } from '../src/sim/Contact';
import type { Difficulty } from '../src/types';

const STEP = 1 / 60;
const GRID = 8;
const LAPS = 1;
const CAP_MS = 180000;
export const START_WINDOW_M = 400;

export interface StartRun {
  trackId: string;
  difficulty: Difficulty;
  seed: number;
  /** Contacts inside the first START_WINDOW_M, both cars counted. */
  contactsStart: number;
  contactsTotal: number;
  /** Cars that never finished inside the cap. */
  dnfCount: number;
  /** Cars stuck for 3.5 s or more at least once. */
  stuckCars: number;
  /** Finishing time of the winner, ms (null when nobody finished). */
  winnerMs: number | null;
  /** Spread between the winner and the last finisher, ms. */
  spreadMs: number | null;
}

export interface StartStandReport {
  runs: StartRun[];
  /** Sum over all runs. */
  contactsStart: number;
  contactsTotal: number;
  dnfCount: number;
  stuckCars: number;
  /** Deterministic per-seed contact pattern, for the report. */
  bySeed: { seed: number; contactsStart: number; dnfCount: number }[];
}

function runStart(trackId: string, difficulty: Difficulty, seed: number): StartRun {
  const track = new Track(getTrack(trackId));
  const cars: CarSim[] = [];
  const ais: AIDriver[] = [];
  const race = new RaceManager({ track, laps: LAPS, difficulty });
  const stuckTime = new Array(GRID).fill(0);
  const stuckFlag = new Array(GRID).fill(false);
  const stuckCars = new Array(GRID).fill(false);
  const startIndex = new Set<number>();

  for (let slot = 0; slot < GRID; slot++) {
    const spec = { ...CARS[slot % CARS.length], bodyColor: RIVAL_COLORS[slot % RIVAL_COLORS.length] };
    const car = new CarSim(spec);
    const g = track.gridSlot(slot);
    car.position.copy(g.position);
    car.yaw = g.yaw;
    car.sampleIndex = g.sampleIndex;
    car.projection = track.project(g.position, g.sampleIndex);
    car.position.y = car.projection.surfaceY;
    cars.push(car);
    const ai = new AIDriver(car, track, difficulty, deriveSeed(seed, 'ai') + slot + 1, {
      gridSlot: slot,
      gridSize: GRID,
    });
    ais.push(ai);
    race.addRacer({
      id: slot, car, ai, name: RIVAL_NAMES[slot] ?? `RIVAL ${slot + 1}`, color: car.spec.bodyColor,
      isPlayer: false, lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
  }
  for (let slot = 0; slot < GRID; slot++) startIndex.add(slot);

  race.start();
  let contactsStart = 0;
  let contactsTotal = 0;
  let steps = 0;
  const maxSteps = Math.round(CAP_MS / 1000 / STEP);
  while (steps < maxSteps) {
    if (race.racers.every((r) => r.finished)) break;
    for (let i = 0; i < cars.length; i++) {
      const racer = race.racers[i];
      const input = racer.finished ? ZERO_INPUT : ais[i].think(STEP, cars);
      cars[i].update(STEP, input, track, !racer.finished);
    }
    const hits = resolveCarContacts(cars, null);
    const inWindow = cars.some((c) => (c.projection?.along ?? 0) < START_WINDOW_M);
    for (const h of hits) {
      contactsTotal++;
      if (inWindow) contactsStart++;
    }
    race.update(STEP);
    for (let i = 0; i < cars.length; i++) {
      const racer = race.racers[i];
      if (racer.finished) continue;
      const sit = ais[i].recoveryState.situation;
      const spd = cars[i].velocity.length();
      if ((sit === 'blocked' || sit === 'lost') && spd < 6) {
        stuckTime[i] += STEP;
        if (stuckTime[i] >= 3.5 && !stuckFlag[i]) {
          stuckFlag[i] = true;
          stuckCars[i] = true;
        }
      } else {
        stuckTime[i] = 0;
        stuckFlag[i] = false;
      }
    }
    steps++;
  }

  const times = race.racers.filter((r) => r.finished).map((r) => r.finishTime).sort((a, b) => a - b);
  return {
    trackId,
    difficulty,
    seed,
    contactsStart,
    contactsTotal,
    dnfCount: race.racers.filter((r) => !r.finished).length,
    stuckCars: stuckCars.filter(Boolean).length,
    winnerMs: times.length ? Math.round(times[0]) : null,
    spreadMs: times.length > 1 ? Math.round(times[times.length - 1] - times[0]) : null,
  };
}

export function runStartStand(
  trackIds: string[] = ['costa-aurora', 'alpine-pass'],
  seeds = 5,
  seedBase = 20261213,
  difficulties: Difficulty[] = ['pro', 'elite'],
): StartStandReport {
  const runs: StartRun[] = [];
  for (const trackId of trackIds) {
    for (const difficulty of difficulties) {
      for (let i = 0; i < seeds; i++) {
        runs.push(runStart(trackId, difficulty, seedBase + i * 7919));
      }
    }
  }
  return {
    runs,
    contactsStart: runs.reduce((s, r) => s + r.contactsStart, 0),
    contactsTotal: runs.reduce((s, r) => s + r.contactsTotal, 0),
    dnfCount: runs.reduce((s, r) => s + r.dnfCount, 0),
    stuckCars: runs.reduce((s, r) => s + r.stuckCars, 0),
    bySeed: runs.map((r) => ({ seed: r.seed, contactsStart: r.contactsStart, dnfCount: r.dnfCount })),
  };
}
