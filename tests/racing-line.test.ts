import { describe, expect, it } from 'vitest';
import { CARS, getCar } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { AIDriver } from '../src/entities/AIDriver';
import { CarSim } from '../src/sim/CarSim';
import { buildRacingLine, brakingDecel, profileSpeedNow } from '../src/sim/RacingLine';
import { Track } from '../src/world/Track';

const DT = 1 / 60;
const LAT_ACCEL = 19.5;

function build(track: Track, wet: boolean) {
  return buildRacingLine(track, {
    topSpeed: getCar('vipr').topSpeed,
    latAccel: LAT_ACCEL,
    brakeDecel: brakingDecel(getCar('vipr').brake, wet),
    accelLimit: getCar('vipr').accel * 0.6,
    wet,
  });
}

function aiLap(trackSpec: (typeof TRACKS)[number], carId: string, difficulty: 'rookie' | 'pro' | 'elite', seed: number) {
  const track = new Track(trackSpec);
  const car = new CarSim(getCar(carId));
  car.placeAt(track, 0, 0);
  const ai = new AIDriver(car, track, difficulty, seed);
  let prev = car.projection!.along;
  let travelled = 0;
  let maxLat = 0;
  let steps = 0;
  while (travelled < track.length && steps < 60 * 300) {
    car.step(DT, ai.think(DT, [car]), track);
    steps++;
    let d = car.projection!.along - prev;
    if (d > track.length / 2) d -= track.length;
    if (d < -track.length / 2) d += track.length;
    travelled += d;
    prev = car.projection!.along;
    maxLat = Math.max(maxLat, Math.abs(car.projection!.lateral));
  }
  return { ms: steps * DT * 1000, finished: travelled >= track.length, maxLat, halfWidth: track.halfWidth, ai };
}

describe('06.01 racing line', () => {
  it('stays inside the corridor on every route', () => {
    for (const spec of TRACKS) {
      const track = new Track(spec);
      for (const wet of [false, true]) {
        const line = build(track, wet);
        const maxAbs = Math.max(...line.lateral.map(Math.abs));
        expect(maxAbs, `${spec.id} wet=${wet}`).toBeLessThanOrEqual(line.maxLateral + 1e-9);
        expect(line.maxLateral).toBeLessThanOrEqual(track.halfWidth);
        expect(line.lateral).toHaveLength(track.sampleCount);
        expect(line.speed).toHaveLength(track.sampleCount);
        expect(line.speed.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
      }
    }
  });

  it('a wet profile brakes earlier than a dry one on the same track', () => {
    const track = new Track(TRACKS[0]);
    const dry = build(track, false);
    const wet = build(track, true);
    const top = getCar('vipr').topSpeed;
    let zones = 0;
    let wetSlower = 0;
    for (let i = 0; i < dry.speed.length; i++) {
      if (dry.speed[i] >= top - 0.01) continue;
      zones++;
      const d = profileSpeedNow(dry, i, top, brakingDecel(getCar('vipr').brake, false), 250);
      const w = profileSpeedNow(wet, i, top, brakingDecel(getCar('vipr').brake, true), 250);
      if (w < d - 0.01) wetSlower++;
    }
    expect(zones).toBeGreaterThan(10);
    expect(wetSlower / zones).toBeGreaterThan(0.9);
    // The wet corner limits themselves are lower everywhere they bind.
    const wetMin = Math.min(...wet.speed);
    const dryMin = Math.min(...dry.speed);
    expect(wetMin).toBeLessThan(dryMin);
  });

  it('the AI follows its line around a full lap on dry and wet tracks, in the corridor', () => {
    for (const spec of TRACKS) {
      const r = aiLap(spec, 'vipr', 'pro', 4242);
      expect(r.finished, spec.id).toBe(true);
      expect(r.maxLat, spec.id).toBeLessThanOrEqual(r.halfWidth + 0.5);
      console.log('AI lap', spec.id, 'ms=' + Math.round(r.ms), 'maxLat=' + r.maxLat.toFixed(2), 'halfW=' + r.halfWidth);
    }
  });

  it('each difficulty has its own profiled line (same car)', () => {
    const spec = TRACKS[0];
    const track = new Track(spec);
    const lines = (['rookie', 'pro', 'elite'] as const).map((d) => {
      const car = new CarSim(getCar('vipr'));
      car.placeAt(track, 20, 0);
      return new AIDriver(car, track, d, 99).racingLine;
    });
    const min = (l: typeof lines[0]) => Math.min(...l.speed);
    expect(min(lines[0])).toBeLessThan(min(lines[1]));
    expect(min(lines[1])).toBeLessThan(min(lines[2]));
  });

  it('covers every base car on the wet track', () => {
    const wetSpec = TRACKS.find((t) => t.theme.wet)!;
    for (const carSpec of CARS) {
      const track = new Track(wetSpec);
      const line = buildRacingLine(track, {
        topSpeed: carSpec.topSpeed,
        latAccel: LAT_ACCEL,
        brakeDecel: brakingDecel(carSpec.brake, true),
        accelLimit: carSpec.accel * 0.6,
        wet: true,
      });
      const maxAbs = Math.max(...line.lateral.map(Math.abs));
      expect(maxAbs, carSpec.id).toBeLessThanOrEqual(line.maxLateral + 1e-9);
      expect(line.speed.every((v) => v > 0), carSpec.id).toBe(true);
    }
  });
});
