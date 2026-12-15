import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { BODY_SKIN_M, detectContacts, resolveCarContacts } from '../src/sim/Contact';
import { Track } from '../src/world/Track';
import { ZERO_INPUT } from '../src/sim/Vehicle';

const DT = 1 / 60;
const track = new Track(getTrack('costa-aurora'));

function pair(carA: string, carB: string, alongGap: number, lateralA: number, lateralB: number): [CarSim, CarSim] {
  const a = new CarSim(getCar(carA));
  const b = new CarSim(getCar(carB));
  a.placeAt(track, 60, lateralA);
  b.placeAt(track, 60 + alongGap, lateralB);
  return [a, b];
}

function kinetic(cars: CarSim[]): number {
  return cars.reduce((sum, car) => sum + 0.5 * car.spec.mass * car.velocity.lengthSq(), 0);
}

describe('31.02 oriented body contact', () => {
  it('uses the car body extents, not a circle', () => {
    // Side by side: touching only when the body widths actually meet.
    const halfWidth = getCar('vipr').shape.width + getCar('kodiak').shape.width;
    const [clearA, clearB] = pair('vipr', 'kodiak', 0, -halfWidth / 2 - 0.2, halfWidth / 2 + 0.2);
    expect(detectContacts([clearA, clearB])).toHaveLength(0);

    const [rubA, rubB] = pair('vipr', 'kodiak', 0, -halfWidth / 2 + 0.05, halfWidth / 2 - 0.05);
    const found = detectContacts([rubA, rubB]);
    expect(found.length).toBeGreaterThan(0);
    // Skin included: a 0.1 m overlap is reported, not hidden by a diameter.
    expect(found[0].overlapM).toBeCloseTo(0.1 + BODY_SKIN_M * 2, 2);
  });

  it('reports a normal along the closing axis and a point on the body edges', () => {
    const [a, b] = pair('vipr', 'kodiak', 3.9, 0, 0);
    a.velocity.copy(a.forward()).multiplyScalar(20);
    b.velocity.copy(b.forward()).multiplyScalar(12);
    const [contact] = detectContacts([a, b]);
    expect(contact).toBeDefined();
    const fwd = a.forward();
    expect(contact.nx * fwd.x + contact.nz * fwd.z).toBeCloseTo(1, 3);
    expect(contact.closingSpeed).toBeCloseTo(8, 1);
    expect(contact.overlapM).toBeGreaterThan(0);
    // Contact point sits between the two centres, near the front of a.
    const centre = (a.position.x + b.position.x) / 2;
    expect(Math.abs(contact.px - centre)).toBeLessThan(4);
  });

  it('never adds kinetic energy on a body hit', () => {
    const [a, b] = pair('vipr', 'kodiak', 2.2, -0.4, 0.5);
    a.velocity.copy(a.forward()).multiplyScalar(26);
    b.velocity.copy(b.forward()).multiplyScalar(9);
    const before = kinetic([a, b]);
    resolveCarContacts([a, b], a);
    expect(kinetic([a, b])).toBeLessThanOrEqual(before + 1e-6);
  });

  it('does not let a fast car tunnel through a slow one', () => {
    const [a, b] = pair('vipr', 'kodiak', 3.0, 0, 0);
    a.velocity.copy(a.forward()).multiplyScalar(40);
    b.velocity.copy(b.forward()).multiplyScalar(3);
    let sameOrder = true;
    for (let step = 0; step < 60; step++) {
      a.step(DT, ZERO_INPUT, track);
      b.step(DT, ZERO_INPUT, track);
      resolveCarContacts([a, b], a);
      const gap =
        (b.position.x - a.position.x) * a.forward().x + (b.position.z - a.position.z) * a.forward().z;
      // b stays ahead of a: no pass-through, no deep residual overlap.
      if (gap < 1.0) sameOrder = false;
      expect(detectContacts([a, b])[0]?.overlapM ?? 0).toBeLessThan(0.2);
    }
    expect(sameOrder).toBe(true);
  });

  it('keeps the neighbouring lane clean during a straight run', () => {
    const [a, b] = pair('vipr', 'kodiak', 0, -1.2, 1.2);
    a.velocity.copy(a.forward()).multiplyScalar(20);
    b.velocity.copy(b.forward()).multiplyScalar(20);
    let contacts = 0;
    for (let step = 0; step < 120; step++) {
      a.step(DT, ZERO_INPUT, track);
      b.step(DT, ZERO_INPUT, track);
      contacts += detectContacts([a, b]).length;
      resolveCarContacts([a, b], a);
    }
    expect(contacts).toBe(0);
  });
});
