import { beforeEach, describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { resolveCarContacts } from '../src/sim/Contact';
import {
  DAMAGE_PROFILES,
  MIN_DAMAGE_IMPACT,
  classImpactDamage,
  damageFamilyFor,
  repairBill,
  settleMaintenance,
} from '../src/sim/Damage';
import { damageState } from '../src/systems/RaceTelemetry';
import { SAVE_SCHEMA, SaveStore } from '../src/utils/storage';
import { Track } from '../src/world/Track';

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

describe('31.05 car classes and damage', () => {
  it('maps GT, light sportscar and open-wheel classes to their families', () => {
    expect(damageFamilyFor(getCar('vipr').className)).toBe('gt');
    expect(damageFamilyFor(getCar('wasp').className)).toBe('lightweight');
    expect(damageFamilyFor(getCar('titan').className)).toBe('open-wheel');
    expect(damageFamilyFor(getCar('gecko').className)).toBe('touring');
    // Unknown names fall back to touring, never crash.
    expect(damageFamilyFor('Unknown Class')).toBe('touring');
  });

  it('the same hit hurts the open-wheel car most and the GT least', () => {
    const gt = classImpactDamage(0, 0.5, 'Sport');
    const light = classImpactDamage(0, 0.5, 'Lightweight');
    const open = classImpactDamage(0, 0.5, 'Prototype');
    expect(light).toBeGreaterThan(gt);
    expect(open).toBeGreaterThan(light);
    // The gain follows the profile multipliers, not a hidden constant.
    expect(light / gt).toBeCloseTo(
      DAMAGE_PROFILES.lightweight.impactMultiplier / DAMAGE_PROFILES.gt.impactMultiplier,
      5,
    );
    expect(open / gt).toBeCloseTo(
      DAMAGE_PROFILES['open-wheel'].impactMultiplier / DAMAGE_PROFILES.gt.impactMultiplier,
      5,
    );
  });

  it('a light rub is feedback, not damage, for every class', () => {
    for (const car of ['vipr', 'wasp', 'titan', 'kodiak', 'zephyr']) {
      const className = getCar(car).className;
      expect(classImpactDamage(0, MIN_DAMAGE_IMPACT - 0.01, className)).toBe(0);
      expect(classImpactDamage(0.4, MIN_DAMAGE_IMPACT - 0.01, className)).toBeCloseTo(0.4, 5);
    }
  });

  it('open wheels take more on a side hit; closed bodies do not', () => {
    const openHead = classImpactDamage(0, 0.4, 'Prototype', 0);
    const openSide = classImpactDamage(0, 0.4, 'Prototype', Math.PI / 2);
    expect(openSide).toBeGreaterThan(openHead);
    const gtHead = classImpactDamage(0, 0.4, 'Sport', 0);
    const gtSide = classImpactDamage(0, 0.4, 'Sport', Math.PI / 2);
    expect(gtSide).toBeCloseTo(gtHead, 8);
  });

  it('a live contact gives clear feedback: flash, damage and a state label', () => {
    const track = new Track(getTrack('costa-aurora'));
    const light = new CarSim(getCar('wasp'));
    const gt = new CarSim(getCar('vipr'));
    light.placeAt(track, 60, -0.4);
    gt.placeAt(track, 63.9, 0.5);
    light.velocity.copy(light.forward()).multiplyScalar(26);
    gt.velocity.copy(gt.forward()).multiplyScalar(9);

    resolveCarContacts([light, gt], light);
    expect(light.telemetry.contactFlash).toBeGreaterThan(0);
    expect(light.damage).toBeGreaterThan(0);
    expect(gt.damage).toBeGreaterThan(0);
    // The lighter car pays more than the GT for the same contact.
    expect(light.damage).toBeGreaterThan(gt.damage);

    // A hard hit reads as worn or bad on the dash, never clean.
    light.applyContactDamage(1);
    expect(['worn', 'bad']).toContain(damageState(light.damage));
  });

  it('repair quotes follow the class and ignore trivial damage', () => {
    expect(repairBill(0.5, 'Prototype')).toBeGreaterThan(repairBill(0.5, 'Sport'));
    expect(repairBill(0.5, 'Sport')).toBeGreaterThan(repairBill(0.5, 'Lightweight'));
    expect(repairBill(0.01, 'Prototype')).toBe(0);
    expect(repairBill(1.5, 'Prototype')).toBe(DAMAGE_PROFILES['open-wheel'].repairCost);
    expect(repairBill(1, 'Sport') % 10).toBe(0);
  });

  it('arcade carries no damage and charges nothing', () => {
    const result = settleMaintenance({
      className: 'Prototype',
      raceDamage: 0.8,
      carriedDamage: 0,
      ruleset: 'arcade',
      money: 1000,
    });
    expect(result.bill).toBe(0);
    expect(result.charged).toBe(0);
    expect(result.carried).toBe(0);
    expect(result.money).toBe(1000);
    expect(result.totalDamage).toBeCloseTo(0.8, 5);
  });

  it('circuit repairs from the balance and the next settle is free', () => {
    const result = settleMaintenance({
      className: 'Prototype',
      raceDamage: 0.5,
      carriedDamage: 0,
      ruleset: 'circuit',
      money: 2000,
    });
    expect(result.bill).toBe(430);
    expect(result.charged).toBe(430);
    expect(result.money).toBe(1570);
    expect(result.carried).toBe(0);
    expect(result.repaired).toBe(true);

    const next = settleMaintenance({
      className: 'Prototype',
      raceDamage: 0,
      carriedDamage: result.carried,
      ruleset: 'circuit',
      money: result.money,
    });
    expect(next.bill).toBe(0);
    expect(next.charged).toBe(0);
    expect(next.money).toBe(1570);
  });

  it('circuit keeps unpaid damage on the car instead of going into debt', () => {
    const result = settleMaintenance({
      className: 'Prototype',
      raceDamage: 0.6,
      carriedDamage: 0.3,
      ruleset: 'circuit',
      money: 100,
    });
    expect(result.totalDamage).toBeCloseTo(0.9, 5);
    expect(result.bill).toBe(770);
    expect(result.charged).toBe(0);
    expect(result.money).toBe(100);
    expect(result.carried).toBeCloseTo(0.9, 5);
    expect(result.repaired).toBe(false);
  });

  it('stores per-car damage across saves and clears it after a paid repair', () => {
    const save = new SaveStore();
    save.setDamage('titan', 0.6);
    save.save();
    expect(new SaveStore().getDamage('titan')).toBeCloseTo(0.6, 5);

    const repaired = settleMaintenance({
      className: 'Prototype',
      raceDamage: 0.2,
      carriedDamage: save.getDamage('titan'),
      ruleset: 'circuit',
      money: 5000,
    });
    save.setDamage('titan', repaired.carried);
    save.data.money = repaired.money;
    save.save();

    const reloaded = new SaveStore();
    expect(reloaded.getDamage('titan')).toBe(0);
    expect(reloaded.data.money).toBe(5000 - repaired.charged);
  });

  it('save sanitizer clamps damage and drops junk and repaired cars', () => {
    storage().setItem(
      KEY,
      JSON.stringify({
        schemaVersion: SAVE_SCHEMA,
        damage: { vipr: 2, wasp: -1, kodiak: 'x', gecko: 0.004, titan: 0.5 },
      }),
    );
    const save = new SaveStore();
    expect(save.data.damage).toEqual({ vipr: 1, titan: 0.5 });
    save.save();
    expect(new SaveStore().data.damage).toEqual({ vipr: 1, titan: 0.5 });
  });
});
