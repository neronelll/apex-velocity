import { describe, expect, it } from 'vitest';
import { Car } from '../src/entities/Car';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import { runAll } from '../tools/scenarios';
import type { CarInput } from '../src/types';

const input: CarInput = { throttle: 1, brake: 0, steer: 0.2, handbrake: false, boost: false };

describe('headless car simulation', () => {
  it('runs all three scenarios without one scene car', () => {
    const before = Car.created;
    const results = runAll();
    expect(Car.created).toBe(before);
    expect(results.map((r) => r.finished)).toEqual([true, true, true]);
  });

  it('keeps the reference trajectories of the current physics', () => {
    // Re-seeded in 06.01: AI now follows the precomputed racing line
    // (entry/apex/exit + speed profile) instead of the heuristic
    // inside-of-corner target (all scenarios still finish).
    // Re-seeded in 06.02: difficulty profiles split into driver styles
    // (caution/risk/precision/reaction), pro runs the new pro style.
    // Re-seeded in 06.03: the costa-dry pro AI now commits to explicit
    // overtake manoeuvres (held side, brake-reserve checks), which moves
    // its trajectory; car physics and the other scenarios are unchanged.
    // Re-seeded in 31.03: tyres now carry a type, surface and temperature
    // model, and braking uses the same surface grip as the handling. All
    // three scenarios still finish and the player wins each one.
    // A following AI now brakes for a braking leader, even during passes.
    // Hashes include all seven rivals. All three two-lap runs still finish
    // with the player first and the same tyre and contact model.
    // Re-seeded in 32.01/32.02: the standing-start procedure and the
    // defensive line change for a rival close behind move the rivals'
    // trajectories. Physics and the three finishing runs are unchanged.
    const expected: Record<string, string> = {
      'costa-dry': '51677f71',
      'tokyo-wet': 'fb1905ac',
      'neon-night': 'c0543c29',
    };
    for (const result of runAll()) {
      expect(result.checksum).toBe(expected[result.id]);
    }
  });

  it('gives the adapter and the bare simulation the same numbers', () => {
    const track = new Track(getTrack('costa-aurora'));
    const spec = getCar('vipr');
    const bare = new CarSim(spec);
    const scene = new Car(spec, 'flat');
    bare.placeAt(track, 40, 0);
    scene.placeAt(track, 40, 0);

    for (let i = 0; i < 400; i++) {
      bare.step(1 / 60, input, track);
      scene.update(1 / 60, input, track);
    }

    expect(scene.position.x).toBe(bare.position.x);
    expect(scene.position.y).toBe(bare.position.y);
    expect(scene.position.z).toBe(bare.position.z);
    expect(scene.yaw).toBe(bare.yaw);
    expect(scene.telemetry.speedKmh).toBe(bare.telemetry.speedKmh);
    expect(scene.boost).toBe(bare.boost);
  });

  it('keeps two identical runs identical', () => {
    const track = new Track(getTrack('neon-bay'));
    const spec = getCar('vipr');
    const step = (): CarSim => {
      const sim = new CarSim(spec);
      sim.placeAt(track, 0, 0);
      for (let i = 0; i < 350; i++) sim.step(1 / 60, input, track);
      return sim;
    };
    const a = step();
    const b = step();
    expect([b.position.x, b.position.y, b.position.z, b.yaw])
      .toEqual([a.position.x, a.position.y, a.position.z, a.yaw]);
  });
});
