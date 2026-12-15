import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore } from '../src/utils/storage';
import developedSample from '../docs/qa/00.05/fixtures/developed.json';

const KEY = 'apex-velocity:v1';
const GHOST = 'apex-velocity:ghost:';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;
// Same text as docs/qa/00.05/fixtures/corrupt.json (that file is not valid JSON).
const CORRUPT = '{"money": 900, "career": {"stage": 1, "standings": [{"name":';
const developed = () => JSON.stringify(developedSample);

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('save protection fixtures', () => {
  it('loads defaults from an absent or empty save', () => {
    const absent = new SaveStore();
    expect(absent.data.money).toBe(500);
    expect(absent.data.career).toBeNull();
    expect(absent.data.settings.autoGas).toBe(true);

    storage().setItem(KEY, '{}');
    const empty = new SaveStore();
    expect(empty.data.money).toBe(500);
    expect(empty.data.upgrades).toEqual({});
    expect(empty.data.settings.brakeAssist).toBe('high');
  });

  it('keeps a developed career, upgrades, money and records', () => {
    storage().setItem(KEY, developed());
    const save = new SaveStore();
    expect(save.data.money).toBe(4200);
    expect(save.data.career).toMatchObject({ stage: 2, completed: false, won: false });
    expect(save.data.career?.results).toHaveLength(2);
    expect(save.data.career?.standings[0]).toMatchObject({ name: 'YOU', points: 46 });
    expect(save.data.upgrades.vipr).toEqual({ engine: 2, tires: 1, brakes: 0, nitro: 3 });
    expect(save.getBestLap('costa-aurora')).toBe(93210);
    expect(save.data.settings).toMatchObject({
      autoGas: false, steeringAssist: false, brakeAssist: 'low', quality: 'medium', showFps: true,
    });
    expect(save.data.stats.tracksWon).toEqual(['costa-aurora', 'neon-bay']);
  });

  it('does not change the stored raw data when loading', () => {
    const raw = developed();
    storage().setItem(KEY, raw);
    new SaveStore();
    expect(storage().getItem(KEY)).toBe(raw);
  });

  it('round-trips a developed save without changing its values', () => {
    storage().setItem(KEY, developed());
    const first = new SaveStore();
    first.save();
    const second = new SaveStore();
    expect(second.data.money).toBe(first.data.money);
    expect(second.data.career).toEqual(first.data.career);
    expect(second.data.upgrades).toEqual(first.data.upgrades);
    expect(second.data.bestLaps).toEqual(first.data.bestLaps);
    expect(second.data.stats).toEqual(first.data.stats);
    expect(second.data.settings).toEqual(first.data.settings);
  });

  it('survives a corrupt save and stays usable', () => {
    storage().setItem(KEY, CORRUPT);
    let save: SaveStore | null = null;
    expect(() => { save = new SaveStore(); }).not.toThrow();
    expect(save!.data.money).toBe(500);
    expect(save!.data.career).toBeNull();
    save!.data.money = 700;
    save!.save();
    expect(new SaveStore().data.money).toBe(700);
  });

  it('fills defaults for an old save that has no settings or stats', () => {
    storage().setItem(KEY, JSON.stringify({
      money: 1500,
      career: { stage: 1, standings: [], results: [], completed: false, won: false },
      upgrades: { vipr: { engine: 1, tires: 0, brakes: 0, nitro: 0 } },
      bestLaps: { 'neon-bay': 91000 },
    }));
    const save = new SaveStore();
    expect(save.data.money).toBe(1500);
    expect(save.data.career?.stage).toBe(1);
    expect(save.data.upgrades.vipr.engine).toBe(1);
    expect(save.data.settings.autoGas).toBe(true);
    expect(save.data.stats.races).toBe(0);
  });

  it('keeps a valid ghost and rejects a corrupt one', () => {
    storage().setItem(GHOST + 'costa-aurora', JSON.stringify({
      lapTime: 93210, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4],
    }));
    storage().setItem(GHOST + 'neon-bay', '{broken');
    const save = new SaveStore();
    expect(save.getGhost('costa-aurora')?.lapTime).toBe(93210);
    expect(save.getGhost('neon-bay')).toBeNull();
  });

  it('keeps the developed ghost after loading the profile', () => {
    storage().setItem(KEY, developed());
    storage().setItem(GHOST + 'costa-aurora', JSON.stringify({
      lapTime: 93210, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4],
    }));
    const save = new SaveStore();
    save.save();
    expect(new SaveStore().getGhost('costa-aurora')?.lapTime).toBe(93210);
  });
});
