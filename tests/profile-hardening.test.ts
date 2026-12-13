/** 35.03: heavy data split, backup before update, old profile with
 *  career + ghost opens, quota/broken-package recovery is explicit. */
import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore, exportProfileData, type SaveData } from '../src/utils/storage';

const KEY = 'apex-velocity:v1';
const BACKUP = 'apex-velocity:v1:backup';
const CORRUPT = 'apex-velocity:v1:corrupt';

class FakeStorage {
  private m = new Map<string, string>();
  failNext = false;
  quotaMode = false;
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (this.failNext) { this.failNext = false; throw new Error('blocked'); }
    if (this.quotaMode) throw new DOMException('no space', 'QuotaExceededError');
    this.m.set(k, String(v));
  }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}
const storage = () => (globalThis as unknown as { localStorage: FakeStorage }).localStorage;
beforeEach(() => { (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage(); });

const career = {
  stage: 4, completed: false, won: false,
  standings: [{ name: 'YOU', isPlayer: true, points: 42 }, { name: 'Rival', isPlayer: false, points: 30 }],
  results: [{ trackId: 'costa-aurora', position: 1, points: 25, totalTime: 123456 }],
};
const ghost = { lapTime: 90.5, carId: 'vipr', samples: Array.from({ length: 40 }, (_, i) => i) };

describe('35.03 old profile migration', () => {
  it('v1 blob with career opens migrated, backup kept, ghost readable', () => {
    storage().setItem(KEY, JSON.stringify({ money: 3200, races: 12, career }));
    storage().setItem('apex-velocity:ghost:costa-aurora', JSON.stringify(ghost));
    const save = new SaveStore();
    expect(save.data.money).toBe(3200);
    expect(save.data.career?.stage).toBe(4);
    expect(save.data.career?.standings[0].points).toBe(42);
    expect(save.getGhost('costa-aurora')?.lapTime).toBe(90.5);
    expect(storage().getItem(BACKUP)).toContain('"money":3200');
    expect(save.hasBackup()).toBe(true);
  });
  it('export/import round-trips career and ghost', () => {
    const save = new SaveStore();
    save.setGhost('costa-aurora', ghost);
    (save.data as SaveData).career = career as never;
    const text = JSON.stringify(save.exportProfile());
    const fresh = new SaveStore();
    expect(fresh.importProfile(text)).toBe(true);
    expect(fresh.lastImportRecovery).toBe('restored');
    expect(fresh.data.career?.stage).toBe(4);
    expect(fresh.getGhost('costa-aurora')?.lapTime).toBe(90.5);
  });
});

describe('35.03 broken package recovery', () => {
  it('a bad import changes nothing and reports rejected', () => {
    const save = new SaveStore();
    save.data.money = 777;
    save.save();
    expect(() => save.importProfile('{"format":"apex-velocity-profile","profileVersion":1,"data":{"money":1')).toThrow();
    expect(save.lastImportRecovery).toBe('rejected');
    expect(save.data.money).toBe(777);
    expect(() => save.importProfile('{"format":"other","profileVersion":1,"data":{}}')).toThrow();
    expect(save.data.money).toBe(777);
  });
  it('corrupt primary recovers from backup and keeps the corrupt blob aside', () => {
    const save = new SaveStore();
    save.data.money = 4242;
    save.save();
    storage().setItem(BACKUP, storage().getItem(KEY)!);
    storage().setItem(KEY, '{not json');
    const after = new SaveStore(); // load falls back to defaults in memory
    const res = after.recoverFromBackup();
    expect(res).toEqual({ recovered: true, detail: 'restored' });
    expect(after.data.money).toBe(4242);
    expect(storage().getItem(CORRUPT)).toBe('{not json');
  });
  it('no backup and corrupt backup are reported, not hidden', () => {
    const save = new SaveStore();
    expect(save.recoverFromBackup()).toEqual({ recovered: false, detail: 'no-backup' });
    storage().setItem(BACKUP, '{broken');
    expect(save.recoverFromBackup()).toEqual({ recovered: false, detail: 'backup-corrupt' });
    expect(save.hasBackup()).toBe(false);
  });
});

describe('35.03 quota failure is playable and explicit', () => {
  it('quota on save keeps memory play, warns once, clearing quota recovers', () => {
    const save = new SaveStore();
    const warnings: string[] = [];
    save.onStorageWarning((w) => warnings.push(`${w.kind}`));
    storage().quotaMode = true;
    save.data.money = 999;
    save.save();
    expect(save.isMemoryOnly).toBe(true);
    expect(save.data.money).toBe(999); // playable in memory
    expect(warnings).toContain('quota');
    storage().quotaMode = false;
    save.save();
    expect(save.isMemoryOnly).toBe(false);
    expect(new SaveStore().data.money).toBe(999);
  });
  it('exportProfileData drops invalid ghosts but keeps valid ones', () => {
    const save = new SaveStore();
    const exported = exportProfileData(save.data, {
      good: ghost, bad: { lapTime: -1, carId: 'x', samples: [1, 2] },
    });
    expect(Object.keys(exported.ghosts)).toEqual(['good']);
  });
});
