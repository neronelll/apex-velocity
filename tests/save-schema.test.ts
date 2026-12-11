import { beforeEach, describe, expect, it } from 'vitest';
import { SAVE_SCHEMA, SaveStore } from '../src/utils/storage';

const KEY = 'apex-velocity:v1';
const BACKUP = 'apex-velocity:v1:backup';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('03.03 save schema', () => {
  it('stamps the current schema on new saves', () => {
    const save = new SaveStore();
    save.save();
    const raw = JSON.parse(storage().getItem(KEY)!) as { schemaVersion: number };
    expect(raw.schemaVersion).toBe(SAVE_SCHEMA);
    expect(SAVE_SCHEMA).toBe(2);
  });

  it('migrates a v1 blob without schemaVersion and keeps a backup', () => {
    storage().setItem(KEY, JSON.stringify({ money: 1500, races: 3 }));
    const save = new SaveStore();
    expect(save.data.schemaVersion).toBe(SAVE_SCHEMA);
    expect(save.data.money).toBe(1500);
    expect(save.data.races).toBe(3);
    expect(storage().getItem(BACKUP)).toContain('"money":1500');
    save.save();
    expect(new SaveStore().data.money).toBe(1500);
  });

  it('treats schemaVersion 1 as the legacy shape', () => {
    storage().setItem(KEY, JSON.stringify({ schemaVersion: 1, money: 900 }));
    const save = new SaveStore();
    expect(save.data.schemaVersion).toBe(SAVE_SCHEMA);
    expect(save.data.money).toBe(900);
    expect(storage().getItem(BACKUP)).not.toBeNull();
  });

  it('does not overwrite an unknown newer schema', () => {
    const future = JSON.stringify({ schemaVersion: 99, money: 777777 });
    storage().setItem(KEY, future);
    const save = new SaveStore();
    expect(save.data.schemaVersion).toBe(SAVE_SCHEMA);
    expect(save.data.money).toBe(500); // in-memory defaults, blob untouched
    save.data.money = 1;
    save.save();
    expect(storage().getItem(KEY)).toBe(future);
  });

  it('keeps defaults for an empty object', () => {
    storage().setItem(KEY, '{}');
    const save = new SaveStore();
    expect(save.data.schemaVersion).toBe(SAVE_SCHEMA);
    expect(save.data.money).toBe(500);
  });

  it('clamps out-of-range values on load', () => {
    storage().setItem(KEY, JSON.stringify({
      schemaVersion: 2,
      money: -50,
      laps: 99,
      races: -3,
      upgrades: { vipr: { engine: 99, tires: -1, brakes: 2.7, nitro: 'x' } },
      bestLaps: { 'costa-aurora': -5, 'neon-bay': 90000 },
      bestPositions: { 'costa-aurora': 0 },
      career: {
        stage: 999,
        standings: [{ name: 'YOU', isPlayer: true, points: -10 }, { name: 5 }],
        results: [{ trackId: 'costa-aurora', position: 0, points: 25, totalTime: 90000 }],
        completed: false, won: false,
      },
      settings: { brakeAssist: 'banana', quality: 'ultra' },
    }));
    const save = new SaveStore();
    expect(save.data.money).toBe(0);
    expect(save.data.laps).toBe(9);
    expect(save.data.races).toBe(0);
    expect(save.data.upgrades.vipr.engine).toBeGreaterThan(0);
    expect(save.data.upgrades.vipr.engine).toBeLessThanOrEqual(5);
    expect(save.data.upgrades.vipr.tires).toBe(0);
    expect(save.data.bestLaps['costa-aurora']).toBeUndefined();
    expect(save.data.bestLaps['neon-bay']).toBe(90000);
    expect(save.data.bestPositions['costa-aurora']).toBe(1);
    expect(save.data.career?.standings).toHaveLength(1);
    expect(save.data.career?.results[0].position).toBe(1);
    expect(save.data.settings.brakeAssist).toBe('high');
    expect(save.data.settings.quality).toBe('auto');
  });

  it('is idempotent: migrating twice does not change money or schema', () => {
    storage().setItem(KEY, JSON.stringify({ money: 1234, races: 7 }));
    const first = new SaveStore();
    first.save();
    const second = new SaveStore();
    second.save();
    const third = new SaveStore();
    expect([second.data.schemaVersion, third.data.schemaVersion]).toEqual([SAVE_SCHEMA, SAVE_SCHEMA]);
    expect(third.data.money).toBe(1234);
    expect(third.data.races).toBe(7);
  });

  it('recovers from a corrupt blob and can save again', () => {
    storage().setItem(KEY, '{"money": 900, "career": {"stage": 1, "standings": [{"name":');
    const save = new SaveStore();
    expect(save.data.money).toBe(500);
    save.data.money = 800;
    save.save();
    expect(new SaveStore().data.money).toBe(800);
  });
});
