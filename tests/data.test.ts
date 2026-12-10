import { describe, expect, it } from 'vitest';
import { CARS, getCar } from '../src/data/cars';
import { TRACKS, getTrack } from '../src/data/tracks';
import { UPGRADE_DEFS, nextCost, totalSpent, applyUpgrades, EMPTY_UPGRADES } from '../src/data/upgrades';
import { CHAMPIONSHIP, POINTS_TABLE, pointsForPosition, stageCount } from '../src/data/championship';

describe('cars data', () => {
  it('ids are unique and lookup falls back safely', () => {
    const ids = CARS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CARS.length).toBeGreaterThanOrEqual(8);
    expect(getCar('nope').id).toBe(CARS[0].id);
    expect(getCar(CARS[1].id).id).toBe(CARS[1].id);
  });
  it('every car has sane physics values', () => {
    for (const c of CARS) {
      expect(c.topSpeed, c.id).toBeGreaterThan(40);
      expect(c.topSpeed, c.id).toBeLessThan(130);
      expect(c.accel, c.id).toBeGreaterThan(5);
      expect(c.grip, c.id).toBeGreaterThan(1);
      expect(c.steerRate, c.id).toBeGreaterThan(0.5);
      expect(c.brake, c.id).toBeGreaterThan(5);
      expect(c.mass, c.id).toBeGreaterThan(0.3);
      expect(c.tone, c.id).toBeGreaterThan(0.3);
      for (const k of ['speed', 'accel', 'handling', 'brakes'] as const) {
        expect(c.rating[k], `${c.id}.${k}`).toBeGreaterThanOrEqual(0);
        expect(c.rating[k], `${c.id}.${k}`).toBeLessThanOrEqual(10);
      }
    }
  });
});

describe('tracks data', () => {
  it('ids are unique and lookup falls back safely', () => {
    const ids = TRACKS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(TRACKS.length).toBeGreaterThanOrEqual(6);
    expect(getTrack('nope').id).toBe(TRACKS[0].id);
  });
  it('every track has a closed loop with enough points', () => {
    for (const t of TRACKS) {
      expect(t.points.length, t.id).toBeGreaterThanOrEqual(8);
      expect(t.width, t.id).toBeGreaterThanOrEqual(8);
      expect(t.laps, t.id).toBeGreaterThanOrEqual(1);
      for (const p of t.points) {
        expect(p).toHaveLength(3);
        expect(p.every(Number.isFinite), t.id).toBe(true);
      }
    }
  });
  it('championship stages reference real tracks', () => {
    expect(stageCount()).toBe(CHAMPIONSHIP.stages.length);
    const ids = new Set(TRACKS.map((t) => t.id));
    for (const s of CHAMPIONSHIP.stages) expect(ids.has(s.trackId)).toBe(true);
  });
});

describe('upgrades data', () => {
  it('defs have costs for every level', () => {
    for (const d of UPGRADE_DEFS) {
      expect(d.costs).toHaveLength(d.maxLevel);
      expect(d.costs.every((c) => c > 0)).toBe(true);
    }
  });
  it('nextCost and totalSpent agree', () => {
    expect(nextCost('engine', 0)).toBe(UPGRADE_DEFS[0].costs[0]);
    expect(nextCost('engine', 99)).toBe(0);
    const spent = totalSpent({ engine: 2, tires: 0, brakes: 0, nitro: 0 });
    expect(spent).toBe(UPGRADE_DEFS[0].costs[0] + UPGRADE_DEFS[0].costs[1]);
    expect(totalSpent(EMPTY_UPGRADES)).toBe(0);
  });
  it('applyUpgrades with no upgrades keeps base speed', () => {
    const base = CARS[0];
    const out = applyUpgrades(base, EMPTY_UPGRADES);
    expect(out.topSpeed).toBeCloseTo(base.topSpeed);
  });
  it('points table is clamped', () => {
    expect(pointsForPosition(1)).toBe(POINTS_TABLE[0]);
    expect(pointsForPosition(99)).toBe(POINTS_TABLE[POINTS_TABLE.length - 1]);
    expect(pointsForPosition(0)).toBe(POINTS_TABLE[0]);
  });
});
