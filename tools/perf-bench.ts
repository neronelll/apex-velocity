declare const process: { env: Record<string,string|undefined> };
import { CarSim } from '../src/sim/CarSim';
import { AIDriver } from '../src/entities/AIDriver';
import { RaceManager } from '../src/systems/RaceManager';
import { TRACKS, getTrack } from '../src/data/tracks';
import { CARS, RIVAL_COLORS, RIVAL_NAMES } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { resolveCarContacts } from '../src/sim/Contact';
import { deriveSeed } from '../src/sim/Streams';

const STEP = 1 / 60;
const TRIALS = Number(process.env.PERF_TRIALS ?? 3);
const STEPS = Number(process.env.PERF_STEPS ?? 3600);

function trial(): { ms: number; checksum: number; finished: number } {
  const track = new Track(getTrack(TRACKS[0].id));
  const seed = 20261211;
  const cars: CarSim[] = [];
  const ais: AIDriver[] = [];
  const race = new RaceManager({ track, laps: 2, difficulty: 'elite' });
  for (let slot = 0; slot < 8; slot++) {
    const car = new CarSim({ ...CARS[slot], bodyColor: RIVAL_COLORS[slot] });
    const g = track.gridSlot(slot);
    car.position.copy(g.position);
    car.yaw = g.yaw;
    car.sampleIndex = g.sampleIndex;
    car.projection = track.project(g.position, g.sampleIndex);
    car.position.y = car.projection.surfaceY;
    cars.push(car);
    const ai = new AIDriver(car, track, 'elite', deriveSeed(seed, 'ai') + slot + 1, { gridSlot: slot, gridSize: 8 });
    ais.push(ai);
    race.addRacer({ id: slot, car, ai, name: RIVAL_NAMES[slot] ?? `RIVAL ${slot + 1}`, color: car.spec.bodyColor, isPlayer: false, lap: 1, lapTimes: [], lastLap: 0, bestLap: 0, lapStart: 0, finished: false, finishTime: 0 });
  }
  race.start();
  const t0 = performance.now();
  for (let s = 0; s < STEPS; s++) {
    for (let i = 0; i < cars.length; i++) {
      const input = ais[i].think(STEP, cars);
      cars[i].update(STEP, input, track, true);
    }
    resolveCarContacts(cars, null);
    race.update(STEP);
  }
  const ms = performance.now() - t0;
  let checksum = 0;
  for (const c of cars) checksum += c.position.x * 1.7 + c.position.y * 2.3 + c.position.z * 3.1 + c.yaw * 13.7 + c.velocity.length();
  return { ms, checksum, finished: race.racers.filter((r) => r.finished).length };
}

const results = Array.from({ length: TRIALS }, trial);
for (const r of results) console.log(`trial ms=${r.ms.toFixed(2)} us/step=${((r.ms * 1000) / STEPS).toFixed(1)} checksum=${r.checksum.toFixed(6)} finished=${r.finished}`);
const sorted = [...results.map((r) => r.ms)].sort((a, b) => a - b);
console.log(`median ms=${sorted[Math.floor(sorted.length / 2)].toFixed(2)} median us/step=${((sorted[Math.floor(sorted.length / 2)] * 1000) / STEPS).toFixed(1)}`);
