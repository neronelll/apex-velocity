import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore } from '../src/utils/storage';
import {
  DAILY_RESULTS_LIMIT,
  TRIAL_HISTORY_LIMIT,
  TRIAL_SAVE_VERSION,
  emptyDailyState,
  emptyTrialSave,
  isTrialSaveEmpty,
  sanitizeTrialId,
  sanitizeTrialSave,
  type TrialSaveData,
} from '../src/systems/TrialSave';

const KEY = 'apex-velocity:v1';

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

describe('trial save sanitizer', () => {
  it('returns an empty structure for missing or broken input', () => {
    for (const raw of [undefined, null, 0, 'x', [], true]) {
      const clean = sanitizeTrialSave(raw);
      expect(clean).toEqual(emptyTrialSave());
      expect(clean.version).toBe(TRIAL_SAVE_VERSION);
      expect(isTrialSaveEmpty(clean)).toBe(true);
    }
  });

  it('accepts valid records and drops invalid ids and shapes', () => {
    const clean = sanitizeTrialSave({
      version: 99,
      records: {
        'drift-costa-aurora': {
          medal: 'silver', metric: 4200, paid: 630, attempts: 4,
          firstCompletedAt: 1700000000000, updatedAt: 1700000001000,
        },
        'BAD ID!': { medal: 'gold', metric: 10, paid: 10, attempts: 1 },
        '': { medal: 'gold', metric: 10, paid: 10, attempts: 1 },
        'time-neon-bay': { medal: 'diamond', metric: 'x', paid: -50, attempts: -2 },
        'speed-salt-flats': { medal: 'gold', metric: 0, paid: 900, attempts: 2 },
        'clean-alpine-pass': null,
      },
    });
    expect(clean.version).toBe(TRIAL_SAVE_VERSION);
    expect(Object.keys(clean.records).sort()).toEqual([
      'drift-costa-aurora', 'speed-salt-flats', 'time-neon-bay',
    ]);
    const drift = clean.records['drift-costa-aurora'];
    expect(drift).toEqual({
      medal: 'silver', metric: 4200, paid: 630, attempts: 4,
      firstCompletedAt: 1700000000000, updatedAt: 1700000001000,
    });
    // Unknown medal falls back to none, numbers clamp, attempts cannot go negative.
    const time = clean.records['time-neon-bay'];
    expect(time.medal).toBe('none');
    expect(time.metric).toBe(0);
    expect(time.paid).toBe(0);
    expect(time.attempts).toBe(0);
    // A medal claim without a metric is dropped together with its pay-out.
    const speed = clean.records['speed-salt-flats'];
    expect(speed.medal).toBe('none');
    expect(speed.paid).toBe(0);
    expect(speed.metric).toBe(0);
    expect(speed.attempts).toBe(2);
  });

  it('clamps huge numbers and drops bad timestamps', () => {
    const clean = sanitizeTrialSave({
      records: {
        'a1': {
          medal: 'bronze', metric: 1e15, paid: 1e15, attempts: 1e15,
          firstCompletedAt: -5, updatedAt: 1e20,
        },
      },
    });
    const rec = clean.records.a1;
    expect(rec.metric).toBe(1_000_000_000);
    expect(rec.paid).toBe(10_000_000);
    expect(rec.attempts).toBe(1_000_000);
    expect(rec.firstCompletedAt).toBeUndefined();
    expect(rec.updatedAt).toBeUndefined();
  });

  it('sanitizes daily results, drops invalid dates and keeps the newest days', () => {
    const results: Record<string, unknown> = {
      'not-a-date': { medal: 'gold', paid: 500 },
      '2026-02-29': { medal: 'gold', paid: 500 },
      '2026-12-15': { medal: 'gold', paid: 900 },
      '2026-12-14': { medal: 'silver', paid: 400 },
      '2026-12-13': { medal: 'none', paid: 0 },
      '2026-12-12': 'garbage',
      '2026-12-11': { medal: 'bronze', paid: -10 },
    };
    for (let day = 1; day <= 150; day++) {
      const d = new Date(2026, 5, day);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      results[key] = { medal: 'bronze', paid: 100 };
    }
    const clean = sanitizeTrialSave({ daily: { results, streak: -1, bestStreak: 4, totalCompleted: 99 } });
    expect(clean.daily.streak).toBe(0);
    expect(clean.daily.bestStreak).toBe(4);
    expect(clean.daily.totalCompleted).toBe(99);
    expect(clean.daily.results['not-a-date']).toBeUndefined();
    expect(clean.daily.results['2026-02-29']).toBeUndefined();
    expect(clean.daily.results['2026-12-13']).toBeUndefined();
    expect(clean.daily.results['2026-12-12']).toBeUndefined();
    expect(clean.daily.results['2026-12-15']).toEqual({ medal: 'gold', paid: 900 });
    expect(clean.daily.results['2026-12-11']).toEqual({ medal: 'bronze', paid: 0 });
    expect(Object.keys(clean.daily.results).length).toBeLessThanOrEqual(DAILY_RESULTS_LIMIT);
    // The newest day survives the cap and the oldest is dropped.
    const newest = new Date(2026, 5, 150);
    const newestKey = `${newest.getFullYear()}-${String(newest.getMonth() + 1).padStart(2, '0')}-${String(newest.getDate()).padStart(2, '0')}`;
    expect(clean.daily.results[newestKey]).toEqual({ medal: 'bronze', paid: 100 });
    expect(clean.daily.results['2026-06-01']).toBeUndefined();
  });

  it('keeps the streak consistent with the stored last date', () => {
    const withDate = sanitizeTrialSave({
      daily: { lastCompletedDate: '2026-12-15', streak: 5, bestStreak: 2, totalCompleted: 3, results: {} },
    });
    expect(withDate.daily.lastCompletedDate).toBe('2026-12-15');
    expect(withDate.daily.streak).toBe(5);
    expect(withDate.daily.bestStreak).toBe(5);
    const badDate = sanitizeTrialSave({
      daily: { lastCompletedDate: '2026-02-30', streak: 5, bestStreak: 1, totalCompleted: 3, results: {} },
    });
    expect(badDate.daily.lastCompletedDate).toBeUndefined();
    expect(badDate.daily.streak).toBe(0);
    expect(badDate.daily.bestStreak).toBe(5);
  });

  it('sanitizes and caps history entries', () => {
    const raw = [];
    for (let i = 0; i < 30; i++) {
      raw.push({
        trialId: i % 3 === 0 ? 'daily-2026-12-15' : 'drift-costa-aurora',
        medal: i % 4 === 0 ? 'gold' : i % 4 === 1 ? 'silver' : i % 4 === 2 ? 'bronze' : 'none',
        metric: 1000 + i,
        at: 1700000000000 + i,
        daily: i % 3 === 0,
      });
    }
    raw.push({ trialId: 'bad id', medal: 'gold', metric: 1, at: 1, daily: false });
    raw.push('garbage');
    const clean = sanitizeTrialSave({ history: raw });
    expect(clean.history).toHaveLength(TRIAL_HISTORY_LIMIT);
    expect(clean.history[0].metric).toBe(1000);
    expect(clean.history[0].daily).toBe(true);
    expect(clean.history[0].at).toBe(1700000000000);
    expect(clean.history.every((h) => h.trialId !== 'bad id')).toBe(true);
    // Daily flag is forced for daily ids even when missing.
    const cleanDaily = sanitizeTrialSave({
      history: [{ trialId: 'daily-2026-12-14', medal: 'gold', metric: 50000, at: 10 }],
    });
    expect(cleanDaily.history[0].daily).toBe(true);
    expect(cleanDaily.history[0].metric).toBe(50000);
  });

  it('sanitizes trial ids', () => {
    expect(sanitizeTrialId('drift-costa-aurora')).toBe('drift-costa-aurora');
    expect(sanitizeTrialId('  Daily-2026-12-15 ')).toBe('daily-2026-12-15');
    expect(sanitizeTrialId('bad id')).toBeNull();
    expect(sanitizeTrialId('')).toBeNull();
    expect(sanitizeTrialId('x'.repeat(80))).toBeNull();
    expect(sanitizeTrialId(42)).toBeNull();
  });

  it('is idempotent', () => {
    const once = sanitizeTrialSave({
      records: { 'drift-costa-aurora': { medal: 'gold', metric: 5000, paid: 900, attempts: 3 } },
      daily: { lastCompletedDate: '2026-12-15', streak: 2, bestStreak: 2, totalCompleted: 2, results: { '2026-12-15': { medal: 'gold', paid: 900 } } },
      history: [{ trialId: 'drift-costa-aurora', medal: 'gold', metric: 5000, at: 1700000000000, daily: false }],
    });
    expect(sanitizeTrialSave(once)).toEqual(once);
    expect(isTrialSaveEmpty(once)).toBe(false);
    expect(isTrialSaveEmpty(emptyTrialSave())).toBe(true);
  });
});

describe('SaveStore trial blob', () => {
  it('starts with empty trials on a new save', () => {
    const save = new SaveStore();
    expect(save.data.trials).toEqual(emptyTrialSave());
    expect(isTrialSaveEmpty(save.data.trials)).toBe(true);
  });

  it('sanitizes trials loaded from disk and persists them', () => {
    storage().setItem(KEY, JSON.stringify({
      schemaVersion: 2,
      money: 1200,
      trials: {
        records: { 'drift-costa-aurora': { medal: 'gold', metric: 5000, paid: 900, attempts: 3 } },
        daily: { lastCompletedDate: '2026-12-15', streak: 2, bestStreak: 2, totalCompleted: 2, results: { '2026-12-15': { medal: 'silver', paid: 300 } } },
        history: [{ trialId: 'drift-costa-aurora', medal: 'gold', metric: 5000, at: 1700000000000, daily: false }],
      },
    }));
    const save = new SaveStore();
    expect(save.data.money).toBe(1200);
    expect(save.data.trials.records['drift-costa-aurora'].medal).toBe('gold');
    expect(save.data.trials.daily.streak).toBe(2);
    expect(save.data.trials.history).toHaveLength(1);
    save.save();
    const reloaded = new SaveStore();
    expect(reloaded.data.trials).toEqual(save.data.trials);
  });

  it('replaces a corrupt trials blob with a clean one but keeps other data', () => {
    storage().setItem(KEY, JSON.stringify({ schemaVersion: 2, money: 777, trials: 'broken' }));
    const save = new SaveStore();
    expect(save.data.money).toBe(777);
    expect(save.data.trials).toEqual(emptyTrialSave());
  });

  it('keeps trial progress through profile export and import', () => {
    const save = new SaveStore();
    save.data.trials = {
      records: { 'time-neon-bay': { medal: 'silver', metric: 90000, paid: 760, attempts: 2 } },
      daily: { lastCompletedDate: '2026-12-15', streak: 3, bestStreak: 4, totalCompleted: 6, results: {} },
      history: [{ trialId: 'time-neon-bay', medal: 'silver', metric: 90000, at: 1700000000000, daily: false }],
      version: 1,
    };
    save.save();
    const exported = JSON.stringify(save.exportProfile());
    storage().clear();
    const restored = new SaveStore();
    expect(restored.data.trials).toEqual(emptyTrialSave());
    restored.importProfile(exported);
    expect(restored.data.trials.records['time-neon-bay'].medal).toBe('silver');
    expect(restored.data.trials.daily.streak).toBe(3);
    expect(restored.data.trials.history).toHaveLength(1);
  });
});
