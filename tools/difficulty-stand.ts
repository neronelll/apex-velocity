/**
 * Difficulty stand (32.03): measure how far the three difficulty levels
 * separate on pace, mistakes and overtakes, and whether a grid result
 * repeats from the same seed.
 *
 * Each run is an 8-car grid on one track at one difficulty. For every car
 * the stand records:
 *  - finish time and grid slot (pace, start-position effect);
 *  - off-track excursions, contacts and recoveries (mistakes);
 *  - completed overtakes.
 *
 * Limitation: the drivers are the game's AI, not recorded human players.
 * The card also asks for novice and experienced player recordings, which
 * this stand cannot replace.
 *
 * Run: npx vite-node tools/difficulty-stand-cli.ts [seedsPerCell]
 */

import { CarSim } from '../src/sim/CarSim';
import { ZERO_INPUT } from '../src/sim/Vehicle';
import { deriveSeed } from '../src/sim/Streams';
import { AIDriver } from '../src/entities/AIDriver';
import { RaceManager } from '../src/systems/RaceManager';
import { TRACKS, getTrack } from '../src/data/tracks';
import { CARS, RIVAL_COLORS, RIVAL_NAMES } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { resolveCarContacts } from '../src/sim/Contact';
import type { Difficulty } from '../src/types';

const STEP = 1 / 60;
const LAPS = 2;
const CAP_MS = 300000;
const DIFFS: Difficulty[] = ['rookie', 'pro', 'elite'];

export interface DifficultyRun {
  trackId: string;
  difficulty: Difficulty;
  seed: number;
  finishMs: (number | null)[];
  /** Seconds spent fully past the kerb, per car. */
  offTrackSec: number[];
  /** Number of separate off-track excursions, per car. */
  excursions: number[];
  contacts: number[];
  recoveries: number[];
  overtakes: number[];
  /** Share of driving time with the brake applied, per car, 0..1. */
  brakeShare: number[];
  /** Mean distance from the driver's racing line, metres, per car. */
  lineErrorM: number[];
  stuck: number;
  steps: number;
}

export interface DifficultyCell {
  trackId: string;
  difficulty: Difficulty;
  runs: number;
  finished: number;
  started: number;
  /** Median finish time of all finishing cars, ms. */
  medianFinishMs: number | null;
  bestFinishMs: number | null;
  worstFinishMs: number | null;
  /** Median finish time by grid slot; null for a slot with no finisher. */
  slotMedianMs: (number | null)[];
  /** (max - min) / median of the slot medians, as a share of pace. */
  slotSpreadPct: number | null;
  /** Median off-track seconds per car per lap. */
  offTrackSecPerCarLap: number;
  /** Median (excursions + contacts + recoveries) per car per lap. */
  mistakesPerCarLap: number;
  brakeSharePct: number;
  meanLineErrorM: number;
  overtakesPerRace: number;
  contactTotal: number;
  recoveryTotal: number;
  stuck: number;
}

export interface DifficultyStandReport {
  version: string;
  laps: number;
  seedsPerCell: number;
  cells: DifficultyCell[];
  /** Same seed re-run: finish times must repeat exactly. */
  repeat: { cell: string; seed: number; identical: boolean }[];
  checks: {
    allFinished: boolean;
    paceOrder: boolean;
    repeatable: boolean;
    slotSpreadUnder8Pct: boolean;
    rookieMakesMoreMistakes: boolean;
    rookieBrakesMore: boolean;
    eliteOvertakesMore: boolean;
  };
  allPassed: boolean;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function runRace(trackId: string, difficulty: Difficulty, seed: number): DifficultyRun {
  const track = new Track(getTrack(trackId));
  const cars: CarSim[] = [];
  const ais: AIDriver[] = [];
  const race = new RaceManager({ track, laps: LAPS, difficulty });

  // Shuffle the car order per seed, so a grid slot is not tied to one car.
  const order = [...CARS];
  const gridSeed = deriveSeed(seed, 'grid');
  let s = gridSeed >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  for (let slot = 0; slot < 8; slot++) {
    const spec = { ...order[slot % order.length], bodyColor: RIVAL_COLORS[slot % RIVAL_COLORS.length] };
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
      gridSize: 8,
    });
    ais.push(ai);
    race.addRacer({
      id: slot, car, ai, name: RIVAL_NAMES[slot] ?? `RIVAL ${slot + 1}`, color: car.spec.bodyColor,
      isPlayer: false, lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0,
      finished: false, finishTime: 0,
    });
  }

  const offTrackSec = cars.map(() => 0);
  const excursions = cars.map(() => 0);
  const offNow = cars.map(() => false);
  const contacts = cars.map(() => 0);
  const recoveries = cars.map(() => 0);
  const overtakes = cars.map(() => 0);
  const prevCompleted = cars.map(() => 0);
  const brakeSec = cars.map(() => 0);
  const lineErrSum = cars.map(() => 0);
  const errSamples = cars.map(() => 0);
  const stuckTime = cars.map(() => 0);
  const stuckCounted = cars.map(() => false);
  let stuck = 0;

  const kerbOuter = track.halfWidth + Track.KERB_W;
  const limit = kerbOuter + 1.0;

  race.start();
  let steps = 0;
  const maxSteps = Math.round(CAP_MS / 1000 / STEP);
  while (steps < maxSteps) {
    if (race.racers.every((r) => r.finished)) break;
    for (let i = 0; i < cars.length; i++) {
      const racer = race.racers[i];
      const input = racer.finished ? ZERO_INPUT : ais[i].think(STEP, cars);
      if (!racer.finished) {
        if (input.brake > 0.05) brakeSec[i] += STEP;
        const p = cars[i].projection;
        if (p) {
          lineErrSum[i] += Math.abs(p.lateral - ais[i].racingLine.lateral[p.index]);
          errSamples[i]++;
        }
      }
      cars[i].update(STEP, input, track, !racer.finished);
    }
    const hits = resolveCarContacts(cars, null);
    for (const h of hits) {
      if (h.a >= 1 && h.a <= 8) contacts[h.a - 1]++;
      if (h.b >= 1 && h.b <= 8) contacts[h.b - 1]++;
    }
    race.update(STEP);
    for (let i = 0; i < cars.length; i++) {
      if (race.racers[i].finished) continue;
      const lat = Math.abs(cars[i].projection?.lateral ?? 0);
      if (lat > limit) {
        offTrackSec[i] += STEP;
        if (!offNow[i]) {
          excursions[i]++;
          offNow[i] = true;
        }
      } else if (lat < kerbOuter) {
        offNow[i] = false;
      }
      const sit = ais[i].recoveryState.situation;
      if ((sit === 'blocked' || sit === 'lost') && cars[i].velocity.length() < 6) {
        stuckTime[i] += STEP;
        if (stuckTime[i] >= 3.5 && !stuckCounted[i]) {
          stuck++;
          stuckCounted[i] = true;
        }
      } else {
        stuckTime[i] = 0;
        stuckCounted[i] = false;
      }
      const rec = ais[i].recoveryState.recoveries;
      if (rec > recoveries[i]) recoveries[i] = rec;
      const done = ais[i].overtake.completed;
      if (done > prevCompleted[i]) {
        overtakes[i] += done - prevCompleted[i];
        prevCompleted[i] = done;
      }
    }
    steps++;
  }

  return {
    trackId,
    difficulty,
    seed,
    finishMs: race.racers.map((r) => (r.finished ? Math.round(r.finishTime) : null)),
    offTrackSec: offTrackSec.map((s) => Math.round(s * 100) / 100),
    excursions,
    contacts,
    recoveries,
    overtakes,
    brakeShare: brakeSec.map((b) => Math.round((b / (steps * STEP)) * 1000) / 1000),
    lineErrorM: lineErrSum.map((e, i) => Math.round((e / Math.max(1, errSamples[i])) * 100) / 100),
    stuck,
    steps,
  };
}

function summarise(runs: DifficultyRun[]): DifficultyCell {
  const trackId = runs[0]?.trackId ?? '';
  const difficulty = runs[0]?.difficulty ?? 'pro';
  const finishes: number[] = [];
  const slotTimes: number[][] = Array.from({ length: 8 }, () => []);
  for (const r of runs) {
    r.finishMs.forEach((ms, slot) => {
      if (ms !== null) {
        finishes.push(ms);
        slotTimes[slot].push(ms);
      }
    });
  }
  const slotMedianMs = slotTimes.map((t) => median(t));
  const filled = slotMedianMs.filter((v): v is number => v !== null);
  const med = median(finishes);
  const slotSpreadPct =
    filled.length > 1 && med
      ? ((Math.max(...filled) - Math.min(...filled)) / med) * 100
      : null;

  const offTrackSec = runs.reduce((a, r) => a + r.offTrackSec.reduce((x, y) => x + y, 0), 0);
  const excursions = runs.reduce((a, r) => a + r.excursions.reduce((x, y) => x + y, 0), 0);
  const contacts = runs.reduce((a, r) => a + r.contacts.reduce((x, y) => x + y, 0), 0);
  const recoveries = runs.reduce((a, r) => a + r.recoveries.reduce((x, y) => x + y, 0), 0);
  const overtakes = runs.reduce((a, r) => a + r.overtakes.reduce((x, y) => x + y, 0), 0);
  const brakeShare = runs.reduce((a, r) => a + r.brakeShare.reduce((x, y) => x + y, 0), 0);
  const lineError = runs.reduce((a, r) => a + r.lineErrorM.reduce((x, y) => x + y, 0), 0);
  const carLaps = runs.length * 8 * LAPS;

  return {
    trackId,
    difficulty,
    runs: runs.length,
    finished: finishes.length,
    started: runs.length * 8,
    medianFinishMs: med !== null ? Math.round(med) : null,
    bestFinishMs: finishes.length ? Math.min(...finishes) : null,
    worstFinishMs: finishes.length ? Math.max(...finishes) : null,
    slotMedianMs: slotMedianMs.map((v) => (v !== null ? Math.round(v) : null)),
    slotSpreadPct: slotSpreadPct !== null ? Math.round(slotSpreadPct * 100) / 100 : null,
    offTrackSecPerCarLap: Math.round((offTrackSec / carLaps) * 1000) / 1000,
    mistakesPerCarLap: Math.round(((excursions + contacts + recoveries) / carLaps) * 10000) / 10000,
    brakeSharePct: Math.round((brakeShare / (runs.length * 8)) * 1000) / 10,
    meanLineErrorM: Math.round((lineError / (runs.length * 8)) * 100) / 100,
    overtakesPerRace: Math.round((overtakes / runs.length) * 100) / 100,
    contactTotal: contacts,
    recoveryTotal: recoveries,
    stuck: runs.reduce((a, r) => a + r.stuck, 0),
  };
}

export function runDifficultyStand(
  seedsPerCell = 4,
  seedBase = 20261213,
  trackIds?: string[],
): DifficultyStandReport {
  const chosen = trackIds?.length ? TRACKS.filter((t) => trackIds.includes(t.id)) : TRACKS;
  const runsByCell = new Map<string, DifficultyRun[]>();
  const cells: DifficultyCell[] = [];
  for (const track of chosen) {
    for (const difficulty of DIFFS) {
      const runs: DifficultyRun[] = [];
      for (let s = 0; s < seedsPerCell; s++) {
        const seed = seedBase + s * 7919 + difficulty.length * 31 + track.id.length * 104729;
        runs.push(runRace(track.id, difficulty, seed));
      }
      runsByCell.set(`${track.id}|${difficulty}`, runs);
      cells.push(summarise(runs));
    }
  }

  // Repeat one seed per cell: the same inputs must give the same finish times.
  const repeat: DifficultyStandReport['repeat'] = [];
  for (const [key, runs] of runsByCell) {
    const first = runs[0];
    const again = runRace(first.trackId, first.difficulty, first.seed);
    repeat.push({
      cell: key,
      seed: first.seed,
      identical: JSON.stringify(again.finishMs) === JSON.stringify(first.finishMs),
    });
  }

  const cellFor = (trackId: string, d: Difficulty) => cells.find((c) => c.trackId === trackId && c.difficulty === d);
  const tracks = chosen.map((t) => t.id);
  const paceOrder = tracks.every((t) => {
    const r = cellFor(t, 'rookie')?.medianFinishMs ?? null;
    const p = cellFor(t, 'pro')?.medianFinishMs ?? null;
    const e = cellFor(t, 'elite')?.medianFinishMs ?? null;
    return r !== null && p !== null && e !== null && r > p && p > e;
  });
  const finishesAll = cells.reduce((a, c) => a + c.finished, 0);
  const startedAll = cells.reduce((a, c) => a + c.started, 0);
  const mistakes = (d: Difficulty) =>
    cells.filter((c) => c.difficulty === d).reduce((a, c) => a + c.mistakesPerCarLap, 0) /
    Math.max(1, cells.filter((c) => c.difficulty === d).length);
  const brakeShareAvg = (d: Difficulty) =>
    cells.filter((c) => c.difficulty === d).reduce((a, c) => a + c.brakeSharePct, 0) /
    Math.max(1, cells.filter((c) => c.difficulty === d).length);
  const overtakes = (d: Difficulty) =>
    cells.filter((c) => c.difficulty === d).reduce((a, c) => a + c.overtakesPerRace, 0) /
    Math.max(1, cells.filter((c) => c.difficulty === d).length);

  const checks = {
    allFinished: finishesAll === startedAll,
    paceOrder,
    repeatable: repeat.every((r) => r.identical),
    slotSpreadUnder8Pct: cells.every((c) => c.slotSpreadPct === null || c.slotSpreadPct < 8),
    rookieMakesMoreMistakes: mistakes('rookie') > mistakes('elite'),
    rookieBrakesMore: brakeShareAvg('rookie') > brakeShareAvg('elite'),
    eliteOvertakesMore: overtakes('elite') > overtakes('rookie'),
  };

  return {
    version: 'apex-difficulty-stand@1',
    laps: LAPS,
    seedsPerCell,
    cells,
    repeat,
    checks,
    allPassed: Object.values(checks).every(Boolean),
  };
}
