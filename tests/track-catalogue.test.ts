import { beforeEach, describe, expect, it } from 'vitest';
import {
  catalogueTrackIds,
  TRACK_CATALOGUE,
  TRACK_CATALOGUE_VERSION,
  TRACKS,
} from '../src/data/tracks';
import { SaveStore, recordKey } from '../src/utils/storage';
import { Achievements } from '../src/systems/Achievements';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}

const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

function makeAchievements(save: SaveStore) {
  const unlocked: string[] = [];
  const achievements = new Achievements(save, (def) => unlocked.push(def.id));
  return { achievements, unlocked };
}

const baseRace = {
  position: 1,
  difficulty: 'pro' as const,
  topSpeed: 100,
  bestDrift: 0,
  stock: true,
  isRecord: false,
};

describe('03.06 versioned track catalogue and records', () => {
  it('catalogue lists every current track, versioned, and keeps older versions frozen', () => {
    expect(TRACK_CATALOGUE.version).toBe(TRACK_CATALOGUE_VERSION);
    expect(TRACK_CATALOGUE.trackIds).toEqual(TRACKS.map((t) => t.id));
    expect(TRACK_CATALOGUE.trackIds).toContain('salt-flats');
    expect(TRACK_CATALOGUE.trackIds).toContain('azure-coast');
    expect(TRACKS).toHaveLength(8);
    // Version 1 stays the original seven-track set after 33.05 added a route.
    expect(catalogueTrackIds(1)).toEqual([
      'costa-aurora', 'neon-bay', 'canyon-run', 'alpine-pass',
      'harbor-loop', 'tokyo-spiral', 'salt-flats',
    ]);
    expect(catalogueTrackIds(2)).toEqual(TRACK_CATALOGUE.trackIds);
  });

  it('GRAND SLAM needs every catalogue track, not a hard-coded six', () => {
    const save = new SaveStore();
    const { achievements, unlocked } = makeAchievements(save);
    const catalogue = catalogueTrackIds(TRACK_CATALOGUE_VERSION);

    // Win on all but the last catalogue track: no trophy yet.
    for (const trackId of catalogue.slice(0, -1)) {
      save.data.stats.tracksWon.push(trackId);
    }
    achievements.check({ type: 'race', trackId: catalogue[catalogue.length - 1], ...baseRace });
    expect(unlocked).not.toContain('grand-slam');

    // The last catalogue track completes the catalogue.
    save.data.stats.tracksWon.push(catalogue[catalogue.length - 1]);
    achievements.check({ type: 'race', trackId: catalogue[catalogue.length - 1], ...baseRace });
    expect(unlocked).toContain('grand-slam');
  });

  it('an unlocked trophy is never revoked when the check runs again', () => {
    const save = new SaveStore();
    save.data.stats.tracksWon = [...catalogueTrackIds(1)];
    const { achievements, unlocked } = makeAchievements(save);
    achievements.check({ type: 'race', trackId: 'costa-aurora', ...baseRace });
    expect(unlocked).toContain('grand-slam');
    expect(save.data.achievements).toContain('grand-slam');

    // A fresh instance reloads the unlocked set from the save.
    const reloaded = new Achievements(save, () => undefined);
    expect(reloaded.has('grand-slam')).toBe(true);
  });

  it('a series keeps its frozen catalogue version when a later check runs', () => {
    const save = new SaveStore();
    const { achievements, unlocked } = makeAchievements(save);
    // Started series recorded version 1; winning under that version must not
    // be rejudged against a different list.
    save.data.stats.tracksWon = [...catalogueTrackIds(1)];
    achievements.check({
      type: 'race', trackId: 'salt-flats', ...baseRace, catalogueVersion: 1,
    });
    expect(unlocked).toContain('grand-slam');
  });

  it('best laps are separated by route, class and rules profile', () => {
    const save = new SaveStore();
    expect(save.setBestLap('costa-aurora', 90000, 'Sport', 'pro+autogas')).toBe(true);
    expect(save.setBestLap('costa-aurora', 95000, 'Hyper', 'pro+autogas')).toBe(true);
    expect(save.setBestLap('costa-aurora', 88000, 'Sport', 'elite')).toBe(true);
    expect(save.setBestLap('costa-aurora', 92000, 'Sport', 'pro+autogas')).toBe(false);

    expect(save.getBestLap('costa-aurora', 'Sport', 'pro+autogas')).toBe(90000);
    expect(save.getBestLap('costa-aurora', 'Hyper', 'pro+autogas')).toBe(95000);
    expect(save.getBestLap('costa-aurora', 'Sport', 'elite')).toBe(88000);
    expect(save.data.bestLaps[recordKey('costa-aurora', 'Sport', 'pro+autogas')]).toBe(90000);
    // Legacy plain key follows the best across buckets for older displays.
    expect(save.getBestLap('costa-aurora')).toBe(88000);
  });

  it('legacy plain best laps stay readable and act as the scoped floor once', () => {
    storage().setItem('apex-velocity:v1', JSON.stringify({
      schemaVersion: 2, money: 500, bestLaps: { 'neon-bay': 91000 },
    }));
    const save = new SaveStore();
    expect(save.getBestLap('neon-bay')).toBe(91000);
    // The scoped bucket starts empty, so the first lap there is its best…
    expect(save.setBestLap('neon-bay', 95000, 'Sport', 'pro')).toBe(true);
    expect(save.getBestLap('neon-bay', 'Sport', 'pro')).toBe(95000);
    // …while the legacy plain key keeps the overall fastest time.
    expect(save.getBestLap('neon-bay')).toBe(91000);
    // A faster lap updates both the scoped bucket and the legacy key.
    expect(save.setBestLap('neon-bay', 90000, 'Sport', 'pro')).toBe(true);
    expect(save.getBestLap('neon-bay', 'Sport', 'pro')).toBe(90000);
    expect(save.getBestLap('neon-bay')).toBe(90000);
  });

  it('ghosts are separated by route, class and rules, with legacy fallback', () => {
    const save = new SaveStore();
    const sport = { lapTime: 90000, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4] };
    const hyper = { lapTime: 80000, carId: 'bolide', samples: [0, 0, 0, 0, 1, 2, 3, 4] };
    save.setGhost('costa-aurora', sport, 'Sport', 'pro');
    save.setGhost('costa-aurora', hyper, 'Hyper', 'pro');
    expect(save.getGhost('costa-aurora', 'Sport', 'pro')?.carId).toBe('vipr');
    expect(save.getGhost('costa-aurora', 'Hyper', 'pro')?.carId).toBe('bolide');
    // Unknown bucket falls back to the legacy plain ghost.
    expect(save.getGhost('costa-aurora', 'Rally', 'pro')?.carId).toBe('bolide');
    expect(save.getGhost('costa-aurora')?.carId).toBe('bolide');
  });
});
