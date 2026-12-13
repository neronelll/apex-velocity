import { describe, expect, it } from 'vitest';
import { CarSim } from '../src/sim/CarSim';
import { Track } from '../src/world/Track';
import { getTrack } from '../src/data/tracks';
import { getCar } from '../src/data/cars';
import {
  ENGINE_VERSIONS,
  ReplayFormatError,
  assertCompatible,
  createHeader,
  firstDivergence,
  recordReplay,
  verifyReplay,
  type Replay,
  type ReplayFrame,
} from '../src/sim/Replay';

const track = new Track(getTrack('costa-aurora'));
const spec = getCar('vipr');

function inputFrames(count: number): ReplayFrame[] {
  const frames: ReplayFrame[] = [];
  for (let tick = 1; tick <= count; tick++) {
    frames.push({
      tick,
      throttle: 1,
      brake: 0,
      steer: Math.sin(tick / 40) * 0.15,
      handbrake: false,
      boost: false,
    });
  }
  return frames;
}

function freshSim(): CarSim {
  const sim = new CarSim(spec);
  sim.placeAt(track, 30, 0);
  return sim;
}

describe('replay compatibility', () => {
  it('replays the same inputs with the same checkpoints', () => {
    const header = createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 7, checkpointEvery: 40 });
    const replay = recordReplay(freshSim(), track, inputFrames(240), header);
    expect(replay.checkpoints).toHaveLength(6);

    const check = verifyReplay(replay, freshSim(), track);
    expect(check.ok).toBe(true);
    expect(check.divergence).toBeNull();
    expect(check.warnings).toEqual([]);
  });

  it('reports the first tick that diverges', () => {
    const header = createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 7, checkpointEvery: 40 });
    const replay = recordReplay(freshSim(), track, inputFrames(240), header);
    const broken: Replay = {
      ...replay,
      checkpoints: replay.checkpoints.map((c, i) =>
        i === 2 ? { tick: c.tick, checksum: 'deadbeef' } : c),
    };
    const check = verifyReplay(broken, freshSim(), track);
    expect(check.ok).toBe(false);
    expect(check.divergence).toMatchObject({ tick: 120, expected: 'deadbeef' });
    expect(check.divergence?.actual).not.toBe('deadbeef');
  });

  it('rejects an incompatible input format explicitly', () => {
    const header = createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 7 });
    const replay = recordReplay(freshSim(), track, inputFrames(30), header);
    const oldFormat: Replay = {
      ...replay,
      header: { ...header, versions: { ...header.versions, input: 'apex-input@0' } },
    };
    expect(() => assertCompatible(oldFormat)).toThrow(ReplayFormatError);
    try {
      assertCompatible(oldFormat);
    } catch (err) {
      const error = err as ReplayFormatError;
      expect(error.code).toBe('input');
      expect(error.message).toContain('apex-input@0');
    }
  });

  it('rejects an unknown replay format and a bad step', () => {
    const header = createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 7 });
    const replay = recordReplay(freshSim(), track, inputFrames(10), header);
    expect(() => assertCompatible({ ...replay, header: { ...header, format: 'apex-replay@0' } }))
      .toThrow(ReplayFormatError);
    expect(() => assertCompatible({ ...replay, header: { ...header, step: 0 } }))
      .toThrow(ReplayFormatError);
  });

  it('warns instead of assuming equality on another platform', () => {
    const header = createHeader({
      trackId: 'costa-aurora', carId: 'vipr', seed: 7, platform: 'webkit-ios', checkpointEvery: 40,
    });
    const replay = recordReplay(freshSim(), track, inputFrames(120), header);
    const warnings = assertCompatible(replay, ENGINE_VERSIONS, 'node');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('not checked');

    const check = verifyReplay(replay, freshSim(), track);
    expect(check.ok).toBe(true);
  });

  it('reports a missing checkpoint as a divergence', () => {
    const header = createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 7, checkpointEvery: 40 });
    const replay = recordReplay(freshSim(), track, inputFrames(200), header);
    const shorter: Replay = { ...replay, checkpoints: replay.checkpoints.slice(0, 3) };
    const check = verifyReplay(shorter, freshSim(), track);
    expect(check.ok).toBe(false);
    expect(check.divergence?.expected).toBe('missing');
    expect(check.divergence?.actual).not.toBe('missing');
  });

  it('returns null when the lists match exactly', () => {
    const list = [{ tick: 40, checksum: 'a1' }, { tick: 80, checksum: 'b2' }];
    expect(firstDivergence(list, list)).toBeNull();
  });
});
