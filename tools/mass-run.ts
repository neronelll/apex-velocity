/**
 * Mass run (06.06): 20 grids × every track × every difficulty, 8 AI
 * cars each, collecting stuck cars, contacts, finish spread and
 * overtakes, plus the worst replays (slowest finishers per cell).
 *
 * Control time is derived per track: the median finishing time of
 * elite runs. A car counts as finished inside the 2× control time
 * when it crosses the line by then.
 *
 * Run: npx vite-node tools/mass-run-cli.ts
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

export interface MassRunResult {
  trackId: string;
  difficulty: Difficulty;
  seed: number;
  gridSeed: number;
  gridOrder: string[];
  finishedCount: number;
  finishMs: (number | null)[];
  stuckCounts: number[];
  recoveryCounts: number[];
  contactCounts: number[];
  overtakeCounts: number[];
  steps: number;
}

export interface CellReport {
  trackId: string;
  difficulty: Difficulty;
  runs: number;
  startedBots: number;
  finishedBots: number;
  finishRatePct: number;
  worstFinishMs: number | null;
  controlMs: number | null;
  stuckTotal: number;
  recoveriesTotal: number;
  contactsTotal: number;
  overtakesTotal: number;
  slotFinishRate: number[];
  worstSeeds: number[];
}

function runRace(trackId: string, difficulty: Difficulty, seed: number): MassRunResult {
  const track = new Track(getTrack(trackId));
  const gridSeed = deriveSeed(seed, 'grid');
  let s = gridSeed >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const order = [...CARS];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  const cars: CarSim[] = [];
  const race = new RaceManager({ track, laps: LAPS, difficulty });
  const ais: AIDriver[] = [];
  const stuckTime = CARS.map(() => 0);
  const stuckCounted = CARS.map(() => false);
  const stuckCounts = CARS.map(() => 0);
  const recoveryCounts = CARS.map(() => 0);
  const contactCounts = CARS.map(() => 0);
  const overtakeCounts = CARS.map(() => 0);
  const prevCompleted = CARS.map(() => 0);

  for (let slot = 0; slot < 8; slot++) {
    const spec = { ...order[slot], bodyColor: RIVAL_COLORS[slot % RIVAL_COLORS.length] };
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

  race.start();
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
    for (const h of hits) {
      // Contact.a/b are 1-based slots.
      if (h.a >= 1 && h.a <= 8) contactCounts[h.a - 1]++;
      if (h.b >= 1 && h.b <= 8) contactCounts[h.b - 1]++;
    }
    race.update(STEP);
    for (let i = 0; i < cars.length; i++) {
      const racer = race.racers[i];
      if (racer.finished) continue;
      const ai = ais[i];
      const sit = ai.recoveryState.situation;
      const spd = cars[i].velocity.length();
      if ((sit === 'blocked' || sit === 'lost') && spd < 6) {
        stuckTime[i] += STEP;
        if (stuckTime[i] >= 3.5 && !stuckCounted[i]) {
          stuckCounts[i]++;
          stuckCounted[i] = true;
        }
      } else {
        stuckTime[i] = 0;
        stuckCounted[i] = false;
      }
      const rec = ai.recoveryState.recoveries;
      if (rec > recoveryCounts[i]) recoveryCounts[i] = rec;
      const done = ai.overtake.completed;
      if (done > prevCompleted[i]) {
        overtakeCounts[i] += done - prevCompleted[i];
        prevCompleted[i] = done;
      }
    }
    steps++;
  }

  return {
    trackId,
    difficulty,
    seed,
    gridSeed,
    gridOrder: order.map((c) => c.id),
    finishedCount: race.racers.filter((r) => r.finished).length,
    finishMs: race.racers.map((r) => (r.finished ? Math.round(r.finishTime) : null)),
    stuckCounts,
    recoveryCounts,
    contactCounts,
    overtakeCounts,
    steps,
  };
}

export function runMassRun(gridsPerCell = 20, seedBase = 20261211): { cells: CellReport[]; runs: MassRunResult[] } {
  const difficulties: Difficulty[] = ['rookie', 'pro', 'elite'];
  const runs: MassRunResult[] = [];
  const cells: CellReport[] = [];
  const cellRuns = new Map<string, MassRunResult[]>();
  for (const t of TRACKS) {
    for (const d of difficulties) {
      const rs: MassRunResult[] = [];
      for (let g = 0; g < gridsPerCell; g++) {
        const seed = seedBase + g * 7919 + d.length * 31 + t.id.length * 104729;
        const r = runRace(t.id, d, seed);
        rs.push(r);
        runs.push(r);
      }
      cellRuns.set(`${t.id}|${d}`, rs);
    }
  }

  const controlByTrack = new Map<string, number>();
  for (const t of TRACKS) {
    const elite = cellRuns.get(`${t.id}|elite`) ?? [];
    const times: number[] = [];
    for (const r of elite) for (const f of r.finishMs) if (f !== null) times.push(f);
    times.sort((a, b) => a - b);
    if (times.length) controlByTrack.set(t.id, times[Math.floor(times.length / 2)]);
  }

  for (const t of TRACKS) {
    const control = controlByTrack.get(t.id) ?? null;
    for (const d of difficulties) {
      const rs = cellRuns.get(`${t.id}|${d}`) ?? [];
      let started = 0;
      let finished = 0;
      let stuckTotal = 0;
      let recoveriesTotal = 0;
      let contactsTotal = 0;
      let overtakesTotal = 0;
      let worstFinishMs: number | null = null;
      const slotFinished = new Array(8).fill(0);
      const slotStarted = new Array(8).fill(0);
      const worst: { seed: number; ms: number }[] = [];
      for (const r of rs) {
        started += 8;
        for (let i = 0; i < 8; i++) {
          slotStarted[i]++;
          const f = r.finishMs[i];
          if (f !== null && (control === null || f <= 2 * control)) {
            finished++;
            slotFinished[i]++;
            if (worstFinishMs === null || f > worstFinishMs) worstFinishMs = f;
            worst.push({ seed: r.seed, ms: f });
          }
          stuckTotal += r.stuckCounts[i] ?? 0;
          recoveriesTotal += r.recoveryCounts[i] ?? 0;
          contactsTotal += r.contactCounts[i] ?? 0;
          overtakesTotal += r.overtakeCounts[i] ?? 0;
        }
      }
      worst.sort((a, b) => b.ms - a.ms);
      cells.push({
        trackId: t.id,
        difficulty: d,
        runs: rs.length,
        startedBots: started,
        finishedBots: finished,
        finishRatePct: started ? Math.round((finished / started) * 1000) / 10 : 0,
        worstFinishMs,
        controlMs: control,
        stuckTotal,
        recoveriesTotal,
        contactsTotal,
        overtakesTotal,
        slotFinishRate: slotFinished.map((f, i) => (slotStarted[i] ? Math.round((f / slotStarted[i]) * 1000) / 10 : 0)),
        worstSeeds: worst.slice(0, 3).map((w) => w.seed),
      });
    }
  }
  return { cells, runs };
}
