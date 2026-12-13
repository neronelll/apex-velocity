import { describe, expect, it } from 'vitest';
import { runAll, runScenario, SCENARIOS } from '../tools/scenarios';
import { CarSim } from '../src/sim/CarSim';
import { deriveSeed, rngFor, type RandomStream } from '../src/sim/Streams';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import type { CarInput } from '../src/types';

const INPUT: CarInput = { throttle: 1, brake: 0, steer: 0.1, handbrake: false, boost: false };

describe('random streams', () => {
  it('gives every subsystem its own stable seed', () => {
    const streams: RandomStream[] = ['ai', 'grid', 'visual'];
    const seeds = streams.map((s) => deriveSeed(20261211, s));
    expect(new Set(seeds).size).toBe(3);
    expect(deriveSeed(20261211, 'ai')).toBe(seeds[0]);
    expect(deriveSeed(20261212, 'ai')).not.toBe(seeds[0]);
  });

  it('repeats one seed three times with the same checksums', () => {
    const first = runAll().map((r) => r.checksum).join(',');
    expect(runAll().map((r) => r.checksum).join(',')).toBe(first);
    expect(runAll().map((r) => r.checksum).join(',')).toBe(first);
  });

  it('changes the race when the seed changes', () => {
    const base = SCENARIOS[0];
    const withBase = runScenario(base);
    const withOther = runScenario({ ...base, seed: base.seed + 1 });
    expect(withOther.aiSeed).not.toBe(withBase.aiSeed);
    expect(withOther.checksum).not.toBe(withBase.checksum);
  });

  it('does not let the visual stream touch the race', () => {
    const reference = runScenario(SCENARIOS[2]).checksum;
    const visual = rngFor(0x5eed, 'visual');
    for (let i = 0; i < 500; i++) visual.next();
    expect(runScenario(SCENARIOS[2]).checksum).toBe(reference);
  });

  it('does not read wall-clock time', async () => {
    const track = new Track(getTrack('costa-aurora'));
    const spec = getCar('vipr');
    const run = (): CarSim => {
      const sim = new CarSim(spec);
      sim.placeAt(track, 20, 0);
      for (let i = 0; i < 180; i++) sim.step(1 / 60, INPUT, track);
      return sim;
    };
    const first = run();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const second = run();
    expect(second.position.x).toBe(first.position.x);
    expect(second.position.z).toBe(first.position.z);
    expect(second.telemetry.rpm01).toBe(first.telemetry.rpm01);
    expect(second.telemetry.speedKmh).toBe(first.telemetry.speedKmh);
  });
});
