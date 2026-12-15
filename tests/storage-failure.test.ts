import { beforeEach, describe, expect, it } from 'vitest';
import {
  SaveStore,
  exportProfileData,
  parseProfileExport,
  type StorageWarning,
} from '../src/utils/storage';
import developedSample from '../docs/qa/00.05/fixtures/developed.json';

const KEY = 'apex-velocity:v1';
const BACKUP_KEY = 'apex-velocity:v1:backup';
const GHOST_KEY = 'apex-velocity:ghost:';

class FakeStorage {
  private m = new Map<string, string>();
  private failWrites = false;
  private failReads = false;

  setFailWrites(value: boolean) { this.failWrites = value; }
  setFailReads(value: boolean) { this.failReads = value; }

  getItem(k: string) {
    if (this.failReads) throw new DOMException('blocked', 'SecurityError');
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new DOMException('quota', 'QuotaExceededError');
    this.m.set(k, String(v));
  }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}

const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('03.05 storage failures', () => {
  it('quota failure warns once, keeps playing locally, and recovers on a later write', () => {
    const warnings: StorageWarning[] = [];
    const save = new SaveStore();
    save.onStorageWarning((w) => warnings.push(w));
    save.data.money = 1234;
    save.save();
    expect(storage().getItem(KEY)).toContain('"money":1234');

    storage().setFailWrites(true);
    save.data.money = 2000;
    expect(() => save.save()).not.toThrow();
    expect(() => save.save()).not.toThrow();
    expect(save.isMemoryOnly).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('quota');
    expect(save.data.money).toBe(2000);

    storage().setFailWrites(false);
    save.save();
    expect(save.isMemoryOnly).toBe(false);
    expect(new SaveStore().data.money).toBe(2000);
  });

  it('blocked reads load defaults and warn instead of crashing', () => {
    storage().setFailReads(true);
    let save!: SaveStore;
    expect(() => { save = new SaveStore(); }).not.toThrow();
    expect(save.data.money).toBe(500);
    expect(save.isMemoryOnly).toBe(true);

    const warnings: StorageWarning[] = [];
    save.onStorageWarning((w) => warnings.push(w));
    expect(warnings).toEqual([
      expect.objectContaining({ kind: 'unavailable' }),
    ]);
  });

  it('export validates and round-trips the developed profile with ghosts', () => {
    storage().setItem(KEY, JSON.stringify(developedSample));
    const save = new SaveStore();
    save.setGhost('costa-aurora', { lapTime: 93210, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4] });

    const exported = save.exportProfile();
    expect(exported.format).toBe('apex-velocity-profile');
    expect(exported.data.money).toBe(4200);
    expect(exported.ghosts['costa-aurora'].lapTime).toBe(93210);

    const parsed = parseProfileExport(JSON.stringify(exported));
    expect(parsed.data).toEqual(exported.data);
    expect(parsed.ghosts).toEqual(exported.ghosts);
  });

  it('import backs up the old save first and restores the exported profile', () => {
    storage().setItem(KEY, JSON.stringify(developedSample));
    const original = new SaveStore();
    original.setGhost('neon-bay', { lapTime: 80000, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4] });
    const text = JSON.stringify(original.exportProfile());

    const target = new SaveStore();
    target.data.money = 777;
    target.save();
    const beforeImport = storage().getItem(KEY);
    expect(target.importProfile(text)).toBe(true);

    expect(storage().getItem(BACKUP_KEY)).toBe(beforeImport);
    expect(target.data.money).toBe(4200);
    expect(target.getGhost('neon-bay')?.lapTime).toBe(80000);
    expect(new SaveStore().data.money).toBe(4200);
  });

  it('invalid exports are rejected without touching the current save', () => {
    const save = new SaveStore();
    save.data.money = 999;
    save.save();
    const before = storage().getItem(KEY);

    expect(() => save.importProfile('not json')).toThrow(/not valid JSON/);
    expect(() => save.importProfile(JSON.stringify({ format: 'other' }))).toThrow(/not recognized/);
    expect(() => save.importProfile(JSON.stringify({
      format: 'apex-velocity-profile', profileVersion: 1, schemaVersion: 99, data: {},
    }))).toThrow(/newer/);
    expect(save.data.money).toBe(999);
    expect(storage().getItem(KEY)).toBe(before);
    expect(storage().getItem(BACKUP_KEY)).toBeNull();
  });

  it('ghost storage failure keeps the ghost in memory and warns once', () => {
    const warnings: StorageWarning[] = [];
    const save = new SaveStore();
    save.onStorageWarning((w) => warnings.push(w));
    storage().setFailWrites(true);
    const ghost = { lapTime: 12345, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4] };
    expect(() => save.setGhost('costa-aurora', ghost)).not.toThrow();
    expect(() => save.setGhost('neon-bay', ghost)).not.toThrow();
    expect(save.getGhost('costa-aurora')).toEqual(ghost);
    expect(warnings).toEqual([expect.objectContaining({ kind: 'ghost' })]);
    expect(storage().getItem(GHOST_KEY + 'costa-aurora')).toBeNull();
  });

  it('export data itself is normalized before it leaves the game', () => {
    const save = new SaveStore();
    save.data.money = -50;
    save.data.paidRaceIds = ['race:1', 42 as unknown as string];
    const exported = exportProfileData(save.data, {
      bad: { lapTime: 1, carId: 'vipr', samples: [1, 2] },
    });
    expect(exported.data.money).toBe(0);
    expect(exported.data.paidRaceIds).toEqual(['race:1']);
    expect(exported.ghosts).toEqual({});
  });
});
