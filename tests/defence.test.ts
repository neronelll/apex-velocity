import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { AIDriver } from '../src/entities/AIDriver';
import { resolveCarContacts } from '../src/sim/Contact';
import {
  DEFEND_GAP_M,
  DEFEND_SHIFT_M,
  DEFEND_SIDE_CLEARANCE_M,
  defendShift,
  smoothDefence,
} from '../src/sim/Defence';
import type { Vehicle } from '../src/sim/Vehicle';
import { Track } from '../src/world/Track';

const DT = 1 / 60;

describe('32.02 AI defence', () => {
  it('refuses to defend without a corner, without a threat or alongside a rival', () => {
    const base = { gapM: 8, closingMps: 4, insideSign: 1, alongsideLateral: null, currentLateral: 0 };
    expect(defendShift({ ...base, insideSign: 0 })).toBe(0);
    expect(defendShift({ ...base, gapM: 0 })).toBe(0);
    expect(defendShift({ ...base, gapM: DEFEND_GAP_M + 1 })).toBe(0);
    expect(defendShift({ ...base, closingMps: 0.2 })).toBe(0);
    // A rival in the lane the shift would take: hold the line.
    expect(defendShift({ ...base, alongsideLateral: 1.2 })).toBe(0);
  });

  it('covers the inside of the next corner within the shift limit', () => {
    const right = defendShift({ gapM: 6, closingMps: 5, insideSign: 1, alongsideLateral: null, currentLateral: 0 });
    const left = defendShift({ gapM: 6, closingMps: 5, insideSign: -1, alongsideLateral: null, currentLateral: 0 });
    expect(right).toBeGreaterThan(0);
    expect(left).toBeCloseTo(-right, 8);
    expect(right).toBeLessThanOrEqual(DEFEND_SHIFT_M);
    // A far, slowly closing rival gets a smaller move than a close one.
    const soft = defendShift({ gapM: 20, closingMps: 1, insideSign: 1, alongsideLateral: null, currentLateral: 0 });
    expect(soft).toBeGreaterThan(0);
    expect(soft).toBeLessThan(right);
  });

  it('smooths the shift instead of snapping across the road', () => {
    let v = 0;
    v = smoothDefence(v, 2, DT);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(2);
    for (let i = 0; i < 120; i++) v = smoothDefence(v, 2, DT);
    expect(v).toBeCloseTo(2, 2);
  });

  it('a defended rival behind makes the line cover the inside, with no contact', () => {
    const track = new Track(getTrack('costa-aurora'));
    // Find a straight that leads into a right-hand corner.
    let corner = -1;
    for (let i = 60; i < track.samples.length - 60; i++) {
      if (track.sampleAt(i).curvature < 0.004) continue;
      let straight = true;
      for (let k = i - 40; k < i - 15; k++) {
        if (Math.abs(track.sampleAt(k).curvature) > 0.008) straight = false;
      }
      if (straight) { corner = i; break; }
    }
    expect(corner).toBeGreaterThan(0);
    const startAlong = track.sampleAt(corner - 30).dist;

    const run = (withRival: boolean): { targets: number[]; contacts: number; limit: number } => {
      const hero = new CarSim(getCar('vipr'));
      const rival = new CarSim(getCar('bolide'));
      hero.placeAt(track, startAlong, 0);
      hero.velocity.copy(hero.forward()).multiplyScalar(40);
      hero.boost = 0;
      const ai = new AIDriver(hero, track, 'pro', 77);
      const racers: Vehicle[] = withRival ? [hero, rival] : [hero];
      const targets: number[] = [];
      let contacts = 0;
      for (let i = 0; i < 90; i++) {
        hero.update(DT, ai.think(DT, racers), track, false);
        targets.push(ai.targetLine);
        if (withRival && hero.projection) {
          const along = ((hero.projection.along - 9) % track.length + track.length) % track.length;
          rival.placeAt(track, along, hero.projection.lateral);
          rival.velocity.copy(hero.forward()).multiplyScalar(hero.velocity.length() + 5);
          contacts += resolveCarContacts([hero, rival], null).length;
        }
      }
      return { targets, contacts, limit: ai.racingLine.maxLateral };
    };

    const control = run(false);
    const defended = run(true);
    expect(defended.contacts).toBe(0);
    const diffs = defended.targets.map((v, i) => v - control.targets[i]);
    expect(Math.max(...diffs)).toBeGreaterThan(0.2);
    for (const t of defended.targets) expect(Math.abs(t)).toBeLessThanOrEqual(defended.limit + 1e-6);
    expect(Math.abs(control.targets[control.targets.length - 1])).toBeLessThanOrEqual(control.limit + 1e-6);
    // The refusal distance stays sensible next to the body widths.
    expect(DEFEND_SIDE_CLEARANCE_M).toBeGreaterThan(getCar('vipr').shape.width * 2);
  });
});
