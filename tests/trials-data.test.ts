import { describe, expect, it } from 'vitest';
import {
  CATEGORY_META,
  MEDAL_LABEL,
  MEDAL_TIERS,
  TRACK_LENGTH_M,
  TRIALS,
  TRIAL_CATEGORIES,
  TRIAL_COUNT_BY_CATEGORY,
  buildMedals,
  createTrial,
  driftMedals,
  findTrial,
  getTrial,
  isMedalTier,
  medalFor,
  medalRank,
  medalReward,
  medalTarget,
  metricForCategory,
  metricHigherIsBetter,
  nextMedalTier,
  previousMedalTier,
  referenceStintMs,
  rewardTiers,
  speedMedals,
  timeMedals,
  trialFromId,
  trialSetupLabel,
  trialsForCar,
  trialsForCategory,
  trialsForTrack,
  validateTrials,
  type TrialDef,
} from '../src/data/trials';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';

describe('Apex Trials data', () => {
  it('has 32 valid events: 4 per circuit and 8 per category', () => {
    expect(TRIALS).toHaveLength(32);
    expect(validateTrials()).toEqual([]);
    expect(TRIAL_CATEGORIES).toEqual(['drift', 'time', 'speed', 'clean']);
    for (const category of TRIAL_CATEGORIES) {
      expect(TRIAL_COUNT_BY_CATEGORY[category]).toBe(8);
      expect(trialsForCategory(category)).toHaveLength(8);
    }
    for (const track of TRACKS) {
      const list = trialsForTrack(track.id);
      expect(list, track.id).toHaveLength(4);
      expect(new Set(list.map((t) => t.category)).size, track.id).toBe(4);
    }
  });

  it('uses unique ids and unique names, and only real circuits and cars', () => {
    const ids = TRIALS.map((t) => t.id);
    const names = TRIALS.map((t) => t.name);
    expect(new Set(ids).size).toBe(TRIALS.length);
    expect(new Set(names).size).toBe(TRIALS.length);
    for (const def of TRIALS) {
      expect(TRACKS.some((t) => t.id === def.trackId), def.id).toBe(true);
      expect(CARS.some((c) => c.id === def.carId), def.id).toBe(true);
      expect(def.brief.length).toBeGreaterThan(10);
      expect(def.tip.length).toBeGreaterThan(10);
      expect(def.laps).toBeGreaterThanOrEqual(1);
      expect(def.laps).toBeLessThanOrEqual(4);
    }
  });

  it('keeps medal targets ordered in the scoring direction', () => {
    for (const def of TRIALS) {
      const { bronze, silver, gold } = def.medals;
      if (metricHigherIsBetter(def.metric)) {
        expect(bronze, def.id).toBeLessThan(silver);
        expect(silver, def.id).toBeLessThan(gold);
      } else {
        expect(bronze, def.id).toBeGreaterThan(silver);
        expect(silver, def.id).toBeGreaterThan(gold);
      }
      expect(def.reward.bronze, def.id).toBeGreaterThan(0);
      expect(def.reward.silver, def.id).toBeGreaterThan(def.reward.bronze);
      expect(def.reward.gold, def.id).toBeGreaterThan(def.reward.silver);
    }
  });

  it('marks only clean-category events as requiring clean laps', () => {
    for (const def of TRIALS) {
      if (def.category === 'clean') {
        expect(def.requireClean, def.id).toBe(true);
        expect(def.metric, def.id).toBe('time');
      } else {
        expect(def.requireClean, def.id).toBeUndefined();
      }
    }
    for (const def of TRIALS) {
      if (def.category === 'drift') expect(def.metric).toBe('drift');
      if (def.category === 'speed') expect(def.metric).toBe('speed');
      if (def.category === 'time') expect(def.metric).toBe('time');
    }
  });

  it('exposes category metadata for every category', () => {
    for (const category of TRIAL_CATEGORIES) {
      const meta = CATEGORY_META[category];
      expect(meta.label.length).toBeGreaterThan(2);
      expect(meta.metricLabel.length).toBeGreaterThan(2);
      expect(meta.icon.length).toBeGreaterThan(0);
      expect(meta.blurb.length).toBeGreaterThan(10);
      expect(metricForCategory(category)).toBe(TRIALS.find((t) => t.category === category)?.metric);
    }
    expect(metricForCategory('drift')).toBe('drift');
    expect(metricForCategory('speed')).toBe('speed');
    expect(metricForCategory('time')).toBe('time');
    expect(metricForCategory('clean')).toBe('time');
  });

  it('looks up trials by id and falls back safely', () => {
    expect(findTrial('drift-costa-aurora')?.name).toBe('LIGHTHOUSE SIDEWAYS');
    expect(findTrial('missing')).toBeUndefined();
    expect(getTrial('missing').id).toBe(TRIALS[0].id);
    expect(trialsForCar('vipr').length).toBeGreaterThan(0);
    expect(trialsForCar('vipr').every((t) => t.carId === 'vipr')).toBe(true);
    expect(trialsForTrack('salt-flats')).toHaveLength(4);
  });

  it('resolves fixed and daily ids through a resolver', () => {
    expect(trialFromId('time-neon-bay')?.id).toBe('time-neon-bay');
    expect(trialFromId('missing')).toBeNull();
    expect(trialFromId(null)).toBeNull();
    expect(trialFromId(undefined)).toBeNull();
    const daily: TrialDef = createTrial({
      id: 'daily-2026-12-15', name: 'DAILY', category: 'time',
      trackId: 'costa-aurora', carId: 'vipr', laps: 2, brief: 'Daily brief', tip: 'Daily tip',
    });
    daily.daily = true;
    const resolver = (key: string) => (key === '2026-12-15' ? daily : null);
    expect(trialFromId('daily-2026-12-15', resolver)?.id).toBe('daily-2026-12-15');
    expect(trialFromId('daily-2026-12-16', resolver)).toBeNull();
    expect(trialFromId('daily-evening', resolver)).toBeNull();
  });

  it('builds a one-line setup label', () => {
    const label = trialSetupLabel({ trackId: 'costa-aurora', carId: 'vipr', laps: 2 });
    expect(label).toContain('COSTA AURORA');
    expect(label).toContain('VIPR GT');
    expect(label).toContain('2 LAPS');
    expect(trialSetupLabel({ trackId: 'neon-bay', carId: 'wasp', laps: 1 })).toContain('1 LAP');
  });

  it('validateTrials reports broken entries', () => {
    const broken: TrialDef[] = [
      { ...TRIALS[0], id: 'x', trackId: 'nowhere' },
      { ...TRIALS[0], id: 'y', carId: 'ghost' },
      { ...TRIALS[0], id: 'z', laps: 0 },
      { ...TRIALS[0], id: 'x' },
      { ...TRIALS[0], id: 'bad-order', medals: { bronze: 500, silver: 100, gold: 900 } },
      { ...TRIALS[1], id: 'clean-flag', category: 'clean', metric: 'time', requireClean: false },
    ];
    const problems = validateTrials(broken);
    expect(problems.length).toBeGreaterThanOrEqual(5);
    expect(problems.some((p) => p.includes('unknown track'))).toBe(true);
    expect(problems.some((p) => p.includes('unknown car'))).toBe(true);
    expect(problems.some((p) => p.includes('duplicate'))).toBe(true);
    expect(problems.some((p) => p.includes('out of order'))).toBe(true);
    expect(problems.some((p) => p.includes('clean trial'))).toBe(true);
  });
});

describe('medal scoring', () => {
  const timeDef = createTrial({
    id: 't-time', name: 'TIME', category: 'time', trackId: 'costa-aurora',
    carId: 'vipr', laps: 1, brief: 'b', tip: 't',
  });
  const scoreDef = createTrial({
    id: 't-drift', name: 'DRIFT', category: 'drift', trackId: 'costa-aurora',
    carId: 'vipr', laps: 1, brief: 'b', tip: 't',
  });

  it('ranks tiers and steps between them', () => {
    expect(MEDAL_TIERS).toEqual(['none', 'bronze', 'silver', 'gold']);
    expect(medalRank('none')).toBe(0);
    expect(medalRank('bronze')).toBe(1);
    expect(medalRank('silver')).toBe(2);
    expect(medalRank('gold')).toBe(3);
    expect(nextMedalTier('none')).toBe('bronze');
    expect(nextMedalTier('bronze')).toBe('silver');
    expect(nextMedalTier('silver')).toBe('gold');
    expect(nextMedalTier('gold')).toBeNull();
    expect(previousMedalTier('gold')).toBe('silver');
    expect(previousMedalTier('silver')).toBe('bronze');
    expect(previousMedalTier('bronze')).toBeNull();
    expect(previousMedalTier('none')).toBeNull();
    expect(isMedalTier('gold')).toBe(true);
    expect(isMedalTier('diamond')).toBe(false);
    expect(isMedalTier(null)).toBe(false);
  });

  it('returns the right medal for time thresholds', () => {
    const { bronze, silver, gold } = timeDef.medals;
    expect(medalFor(timeDef, gold - 1)).toBe('gold');
    expect(medalFor(timeDef, gold)).toBe('gold');
    expect(medalFor(timeDef, gold + 1)).toBe('silver');
    expect(medalFor(timeDef, silver)).toBe('silver');
    expect(medalFor(timeDef, silver + 1)).toBe('bronze');
    expect(medalFor(timeDef, bronze)).toBe('bronze');
    expect(medalFor(timeDef, bronze + 1)).toBe('none');
    expect(medalFor(timeDef, 0)).toBe('none');
    expect(medalFor(timeDef, -5)).toBe('none');
    expect(medalFor(timeDef, Number.NaN)).toBe('none');
    expect(medalFor(timeDef, Number.POSITIVE_INFINITY)).toBe('none');
  });

  it('returns the right medal for higher-is-better thresholds', () => {
    const { bronze, silver, gold } = scoreDef.medals;
    expect(medalFor(scoreDef, bronze - 1)).toBe('none');
    expect(medalFor(scoreDef, bronze)).toBe('bronze');
    expect(medalFor(scoreDef, silver - 1)).toBe('bronze');
    expect(medalFor(scoreDef, silver)).toBe('silver');
    expect(medalFor(scoreDef, gold - 1)).toBe('silver');
    expect(medalFor(scoreDef, gold)).toBe('gold');
    expect(medalFor(scoreDef, gold * 2)).toBe('gold');
    expect(medalFor(scoreDef, 0)).toBe('none');
  });

  it('pays the reward tier for the medal and nothing for none', () => {
    expect(medalReward(timeDef, 'none')).toBe(0);
    expect(medalReward(timeDef, 'bronze')).toBe(timeDef.reward.bronze);
    expect(medalReward(timeDef, 'silver')).toBe(timeDef.reward.silver);
    expect(medalReward(timeDef, 'gold')).toBe(timeDef.reward.gold);
    expect(medalTarget(timeDef.medals, 'none')).toBe(0);
    expect(medalTarget(timeDef.medals, 'bronze')).toBe(timeDef.medals.bronze);
    expect(medalTarget(timeDef.medals, 'silver')).toBe(timeDef.medals.silver);
    expect(medalTarget(timeDef.medals, 'gold')).toBe(timeDef.medals.gold);
  });

  it('exposes labels in English and Russian', () => {
    for (const tier of MEDAL_TIERS) {
      expect(MEDAL_LABEL[tier].en.length).toBeGreaterThan(2);
      expect(MEDAL_LABEL[tier].ru.length).toBeGreaterThan(2);
    }
  });
});

describe('threshold calibration', () => {
  it('knows every circuit length', () => {
    for (const track of TRACKS) {
      expect(TRACK_LENGTH_M[track.id], track.id).toBeGreaterThan(500);
    }
  });

  it('builds ordered time medals near the reference stint', () => {
    const reference = referenceStintMs('costa-aurora', 'vipr', 2);
    const medals = timeMedals('costa-aurora', 'vipr', 2);
    expect(medals.gold).toBeLessThan(medals.silver);
    expect(medals.silver).toBeLessThan(medals.bronze);
    expect(medals.silver).toBeGreaterThan(reference * 0.95);
    expect(medals.silver).toBeLessThan(reference * 1.05);
    expect(medals.bronze).toBeGreaterThan(medals.silver);
    expect(medals.gold).toBeLessThan(medals.bronze);
    // Faster cars get faster targets.
    const bolide = timeMedals('costa-aurora', 'bolide', 2);
    expect(bolide.silver).toBeLessThan(medals.silver);
    // More laps cost more time.
    const threeLaps = timeMedals('costa-aurora', 'vipr', 3);
    expect(threeLaps.silver).toBeGreaterThan(medals.silver);
  });

  it('keeps speed medals reachable but under the car limit', () => {
    const car = CARS.find((c) => c.id === 'vipr')!;
    const medals = speedMedals('salt-flats', 'vipr');
    expect(medals.bronze).toBeLessThan(medals.silver);
    expect(medals.silver).toBeLessThan(medals.gold);
    expect(medals.gold).toBeLessThan(car.topSpeed * 3.6);
    expect(medals.gold).toBeGreaterThan(car.topSpeed * 3.6 * 0.8);
    // A faster car gets a higher target.
    expect(speedMedals('salt-flats', 'bolide').gold).toBeGreaterThan(medals.gold);
    // A twisty circuit gets a lower target.
    expect(speedMedals('tokyo-spiral', 'vipr').gold).toBeLessThan(medals.gold);
  });

  it('builds drift medals that scale with laps', () => {
    const two = driftMedals('nightowl', 2);
    const three = driftMedals('nightowl', 3);
    expect(two.bronze).toBeLessThan(two.silver);
    expect(two.silver).toBeLessThan(two.gold);
    expect(three.gold).toBeGreaterThan(two.gold);
    // Multiples of 50 keep the targets tidy.
    for (const value of Object.values(two)) expect(value % 50).toBe(0);
  });

  it('builds reward tiers that grow with laps and medals', () => {
    for (const laps of [1, 2, 3]) {
      const r = rewardTiers(laps);
      expect(r.bronze).toBeGreaterThan(0);
      expect(r.silver).toBeGreaterThan(r.bronze);
      expect(r.gold).toBeGreaterThan(r.silver);
    }
    expect(rewardTiers(3).gold).toBeGreaterThan(rewardTiers(1).gold);
  });

  it('buildMedals picks the right table for each category', () => {
    expect(buildMedals('drift', 'neon-bay', 'gecko', 2)).toEqual(driftMedals('gecko', 2));
    expect(buildMedals('speed', 'neon-bay', 'gecko', 2)).toEqual(speedMedals('neon-bay', 'gecko'));
    expect(buildMedals('time', 'neon-bay', 'gecko', 3)).toEqual(timeMedals('neon-bay', 'gecko', 3));
    expect(buildMedals('clean', 'neon-bay', 'gecko', 2)).toEqual(timeMedals('neon-bay', 'gecko', 2));
  });

  it('createTrial fills metric, medals, reward and clean flag', () => {
    const def = createTrial({
      id: 'x', name: 'X', category: 'clean', trackId: 'harbor-loop', carId: 'vipr', laps: 2,
      brief: 'brief', tip: 'tip',
    });
    expect(def.metric).toBe('time');
    expect(def.requireClean).toBe(true);
    expect(def.medals).toEqual(timeMedals('harbor-loop', 'vipr', 2));
    expect(def.reward).toEqual(rewardTiers(2));
    const drift = createTrial({
      id: 'y', name: 'Y', category: 'drift', trackId: 'harbor-loop', carId: 'vipr', laps: 2,
      brief: 'brief', tip: 'tip',
    });
    expect(drift.requireClean).toBeUndefined();
    expect(drift.metric).toBe('drift');
  });
});
