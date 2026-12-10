import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore } from '../src/utils/storage';
import { Progress } from '../src/systems/Progress';
import { getCar } from '../src/data/cars';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('SaveStore', () => {
  it('starts with defaults', () => {
    const s = new SaveStore();
    expect(s.data.money).toBe(500);
    expect(s.data.lastCar).toBe('vipr');
    expect(s.data.volume).toBeGreaterThanOrEqual(0);
    expect(s.data.volume).toBeLessThanOrEqual(1);
  });
  it('records only a faster best lap', () => {
    const s = new SaveStore();
    expect(s.setBestLap('neon-bay', 90000)).toBe(true);
    expect(s.setBestLap('neon-bay', 95000)).toBe(false);
    expect(s.setBestLap('neon-bay', 85000)).toBe(true);
    expect(s.getBestLap('neon-bay')).toBe(85000);
    expect(s.getBestLap('missing')).toBe(0);
  });
  it('keeps best position improvements only', () => {
    const s = new SaveStore();
    s.setBestPosition('a', 5);
    s.setBestPosition('a', 7);
    expect(s.data.bestPositions.a).toBe(5);
    s.setBestPosition('a', 2);
    expect(s.data.bestPositions.a).toBe(2);
  });
  it('recordRace counts wins', () => {
    const s = new SaveStore();
    s.recordRace(true);
    s.recordRace(false);
    expect(s.data.races).toBe(2);
    expect(s.data.wins).toBe(1);
  });
  it('ghost round-trip and short ghost rejected', () => {
    const s = new SaveStore();
    expect(s.getGhost('x')).toBeNull();
    s.setGhost('x', { lapTime: 1000, carId: 'vipr', samples: [0, 0, 0, 0, 1, 2, 3, 4] });
    expect(s.getGhost('x')?.lapTime).toBe(1000);
    s.setGhost('y', { lapTime: 1, carId: 'vipr', samples: [1, 2] });
    expect(s.getGhost('y')).toBeNull();
    s.clearGhost('x');
    expect(s.getGhost('x')).toBeNull();
  });
  it('reloads saved data', () => {
    const a = new SaveStore();
    a.data.money = 1234;
    a.setBestLap('t1', 1111);
    a.save();
    const b = new SaveStore();
    expect(b.data.money).toBe(1234);
    expect(b.getBestLap('t1')).toBe(1111);
  });
});

describe('Progress', () => {
  it('addMoney rounds and never goes below zero', () => {
    const p = new Progress(new SaveStore());
    p.addMoney(100.6);
    expect(p.money).toBe(601);
    p.addMoney(-5000);
    expect(p.money).toBe(0);
  });
  it('buyUpgrade respects money and max level', () => {
    const save = new SaveStore();
    save.data.money = 100000;
    const p = new Progress(save);
    const car = getCar('vipr');
    for (let i = 0; i < 4; i++) expect(p.buyUpgrade(car.id, 'engine')).toBe(true);
    expect(p.levelFor(car.id, 'engine')).toBe(4);
    expect(p.buyUpgrade(car.id, 'engine')).toBe(false);
    expect(p.priceFor(car.id, 'engine')).toBe(0);
    expect(p.canBuy(car.id, 'engine')).toBe(false);
  });
  it('cannot buy with no money', () => {
    const save = new SaveStore();
    save.data.money = 0;
    const p = new Progress(save);
    expect(p.buyUpgrade('vipr', 'tires')).toBe(false);
  });
  it('tuneCar boosts tuned stats', () => {
    const save = new SaveStore();
    save.data.money = 100000;
    const p = new Progress(save);
    const base = getCar('vipr');
    save.data.upgrades[base.id] = { engine: 4, tires: 4, brakes: 4, nitro: 4 };
    const tuned = p.tuneCar(base);
    expect(tuned.topSpeed).toBeGreaterThan(base.topSpeed);
    expect(tuned.grip).toBeGreaterThan(base.grip);
    expect(tuned.brake).toBeGreaterThan(base.brake);
  });
  it('career stage advances and completes', () => {
    const p = new Progress(new SaveStore());
    const order = [
      { name: 'YOU', isPlayer: true },
      ...p.rivals().map((name) => ({ name, isPlayer: false })),
    ];
    for (let i = 0; i < 5; i++) {
      const out = p.recordStage('neon-bay', order, 60000);
      expect(out.position).toBe(1);
      expect(out.stageIndex).toBe(i);
    }
    expect(p.careerDone).toBe(true);
    expect(p.career?.won).toBe(true);
    expect(p.playerStanding()).toBe(1);
  });
});
