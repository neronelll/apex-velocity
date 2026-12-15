import { describe, expect, it } from 'vitest';
import { RacePayout, type PayoutSaveData } from '../src/sim/RacePayout';
import type { CareerState } from '../src/types';

function freshData(): PayoutSaveData {
  return {
    money: 500, races: 0, wins: 0, earned: 0, paidRaceIds: [], career: null,
  };
}

function stageCareer(stage = 0): CareerState {
  return { stage, standings: [], results: [], completed: false, won: false };
}

const order = [
  { name: 'YOU', isPlayer: true },
  { name: 'RIVAL A', isPlayer: false },
  { name: 'RIVAL B', isPlayer: false },
];

describe('03.04 atomic race payout', () => {
  it('pays money, counters and career points together, exactly once', () => {
    const data = freshData();
    const payout = new RacePayout({
      load: () => structuredClone(data) as PayoutSaveData,
      persist: (next) => Object.assign(data, structuredClone(next)),
    });

    const result = payout.settle({
      raceId: 'race:7',
      position: 1,
      money: 1050,
      trackId: 'costa-aurora',
      stage: { trackId: 'costa-aurora', order, playerTime: 90000 },
      stageCount: 120,
    });

    expect(result.applied).toBe(true);
    expect(result.balance).toBe(1550);
    expect(data.money).toBe(1550);
    expect(data.races).toBe(1);
    expect(data.wins).toBe(1);
    expect(data.earned).toBe(1050);
    expect(data.paidRaceIds).toEqual(['race:7']);
    expect(result.points).toBe(25);
    expect(data.career?.results).toHaveLength(1);
    expect(data.career?.standings.find((s) => s.isPlayer)?.points).toBe(25);
    expect(payout.isPaid('race:7')).toBe(true);
    expect(payout.isPaid('race:8')).toBe(false);
  });

  it('a repeated event for the same race neither pays nor records again', () => {
    const data = freshData();
    data.career = stageCareer();
    const payout = new RacePayout({
      load: () => structuredClone(data) as PayoutSaveData,
      persist: (next) => Object.assign(data, structuredClone(next)),
    });
    const input = {
      raceId: 'race:9', position: 2, money: 400, trackId: 'neon-bay',
      stage: { trackId: 'neon-bay', order, playerTime: 80000 }, stageCount: 120,
    };

    const first = payout.settle(input);
    const second = payout.settle(input);
    const third = payout.settle(input);

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(third.applied).toBe(false);
    expect(second.balance).toBe(first.balance);
    expect(data.money).toBe(900);
    expect(data.races).toBe(1);
    expect(data.wins).toBe(0);
    expect(data.earned).toBe(400);
    expect(data.career?.results).toHaveLength(1);
  });

  it('a reload between settle and results re-entry still pays only once', () => {
    // The paid id lives in the persisted save, so a brand-new payout object
    // over the same stored data rejects the repeat.
    const stored = freshData();

    const before = new RacePayout({
      load: () => structuredClone(stored) as PayoutSaveData,
      persist: (next) => Object.assign(stored, structuredClone(next)),
    });
    before.settle({ raceId: 'race:11', position: 3, money: 250, trackId: 'costa-aurora' });

    const after = new RacePayout({
      load: () => structuredClone(stored) as PayoutSaveData,
      persist: (next) => Object.assign(stored, structuredClone(next)),
    });
    const repeat = after.settle({ raceId: 'race:11', position: 3, money: 250, trackId: 'costa-aurora' });

    expect(repeat.applied).toBe(false);
    expect(stored.money).toBe(750);
    expect(stored.races).toBe(1);
    expect(stored.paidRaceIds).toEqual(['race:11']);
  });

  it('different race ids pay separately and advance the career once each', () => {
    const data = freshData();
    data.career = stageCareer();
    const payout = new RacePayout({
      load: () => structuredClone(data) as PayoutSaveData,
      persist: (next) => Object.assign(data, structuredClone(next)),
    });

    payout.settle({
      raceId: 'race:1', position: 1, money: 100, trackId: 'a',
      stage: { trackId: 'a', order, playerTime: 1 }, stageCount: 2,
    });
    const second = payout.settle({
      raceId: 'race:2', position: 1, money: 200, trackId: 'b',
      stage: { trackId: 'b', order, playerTime: 2 }, stageCount: 2,
    });

    expect(data.money).toBe(800);
    expect(data.races).toBe(2);
    expect(data.wins).toBe(2);
    expect(data.paidRaceIds).toEqual(['race:1', 'race:2']);
    expect(second.outcome?.completed).toBe(true);
    expect(second.outcome?.won).toBe(true);
    expect(data.career?.results).toHaveLength(2);
    expect(data.career?.stage).toBe(2);
  });

  it('an idle-only first-place finish pays money but never counts as a rated win (04.03)', () => {
    const data = freshData();
    const payout = new RacePayout({
      load: () => structuredClone(data) as PayoutSaveData,
      persist: (next) => Object.assign(data, structuredClone(next)),
    });

    const idle = payout.settle({
      raceId: 'race:idle', position: 1, money: 1000, trackId: 'costa-aurora', playerDrove: false,
    });
    expect(idle.applied).toBe(true);
    expect(idle.ratedWin).toBe(false);
    expect(data.money).toBe(1500);
    expect(data.races).toBe(1);
    expect(data.wins).toBe(0);

    const driven = payout.settle({
      raceId: 'race:driven', position: 1, money: 500, trackId: 'costa-aurora', playerDrove: true,
    });
    expect(driven.ratedWin).toBe(true);
    expect(data.wins).toBe(1);

    const repeat = payout.settle({ raceId: 'race:idle', position: 1, money: 1000, trackId: 'costa-aurora', playerDrove: false });
    expect(repeat.ratedWin).toBe(false);
    expect(data.wins).toBe(1);
  });

  it('stage points are stable on a repeat so results text does not change', () => {
    const data = freshData();
    data.career = stageCareer();
    const payout = new RacePayout({
      load: () => structuredClone(data) as PayoutSaveData,
      persist: (next) => Object.assign(data, structuredClone(next)),
    });
    const input = {
      raceId: 'race:5', position: 1, money: 0, trackId: 'x',
      stage: { trackId: 'x', order, playerTime: 3 }, stageCount: 120,
    };

    expect(payout.settle(input).points).toBe(25);
    expect(payout.settle(input).points).toBe(25);
    expect(payout.stagePoints({ position: 2, stage: input.stage })).toBe(25);
  });
});
