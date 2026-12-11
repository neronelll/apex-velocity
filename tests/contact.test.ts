import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { detectContacts, resolveCarContacts, wallImpulse } from '../src/sim/Contact';
import { Track } from '../src/world/Track';
import type { CarInput } from '../src/types';

const DT = 1 / 60;
const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

function kinetic(car: CarSim): number {
  return 0.5 * car.spec.mass * car.velocity.lengthSq();
}

function placePair(track: Track, along: number, lateralA: number, lateralB: number, speedA: number, speedB: number): [CarSim, CarSim] {
  const a = new CarSim(getCar('vipr')); // mass 1.00
  const b = new CarSim(getCar('kodiak')); // mass 1.30
  a.placeAt(track, along, lateralA);
  b.placeAt(track, along, lateralB);
  a.velocity.copy(a.forward()).multiplyScalar(speedA);
  b.velocity.copy(b.forward()).multiplyScalar(speedB);
  return [a, b];
}

describe('06.04 staged collisions', () => {
  it('side contact: no energy gain, mass-weighted, closes gently', () => {
    const track = new Track(getTrack('costa-aurora'));
    // Side-by-side at the same speed, closing laterally at 6 m/s:
    // a (mass 1.00) climbs toward b (mass 1.30), b holds its line.
    const [a, b] = placePair(track, 60, -0.9, 0.9, 18, 18);
    a.velocity.addScaledVector(a.right(), 6);

    const found = detectContacts([a, b]);
    expect(found).toHaveLength(1);
    expect(found[0].closingSpeed).toBeGreaterThan(3);
    // Closing is along the normal, but most of the *relative* motion is
    // forward (both cars run at 18 m/s): the graze shows up as a high
    // forward speed with only 6 m/s closing — the impulse must stay small.
    expect(found[0].closingSpeed).toBeLessThan(9);

    const keBefore = kinetic(a) + kinetic(b);
    const speedBefore = a.velocity.length() + b.velocity.length();
    resolveCarContacts([a, b], a);
    const keAfter = kinetic(a) + kinetic(b);
    const speedAfter = a.velocity.length() + b.velocity.length();

    expect(keAfter).toBeLessThanOrEqual(keBefore + 1e-6);
    expect(speedAfter).toBeLessThanOrEqual(speedBefore + 1e-6);
    // The heavier car (kodiak, 1.3) barely changes speed; the lighter one
    // takes most of the lateral impulse.
    const dvA = Math.abs(a.velocity.length() - Math.hypot(18, 6));
    const dvB = Math.abs(b.velocity.length() - 18);
    expect(dvA).toBeGreaterThan(dvB);
  });

  it('head-on: separating, energy strictly lost, positions corrected', () => {
    const track = new Track(getTrack('costa-aurora'));
    const [a, b] = placePair(track, 60, 0, 0, 24, 18); // rear-end: a runs into b
    // Bring them into contact range along the track direction.
    b.placeAt(track, 61.8, 0);
    b.velocity.copy(b.forward()).multiplyScalar(18);
    const distBefore = a.position.distanceTo(b.position);
    expect(distBefore).toBeLessThan(2.15);
    const keBefore = kinetic(a) + kinetic(b);
    const hits = resolveCarContacts([a, b], a);
    expect(hits.length).toBe(1);
    // Separation along the contact normal is non-negative afterwards.
    const dx = b.position.x - a.position.x;
    const dz = b.position.z - a.position.z;
    const d = Math.hypot(dx, dz) || 1;
    const sep = ((b.velocity.x - a.velocity.x) * dx + (b.velocity.z - a.velocity.z) * dz) / d;
    expect(sep).toBeGreaterThanOrEqual(0);
    expect(kinetic(a) + kinetic(b)).toBeLessThan(keBefore);
    expect(a.position.distanceTo(b.position)).toBeGreaterThan(distBefore);
    // Both flashes fired (visual stage).
    expect(a.telemetry.contactFlash).toBeGreaterThan(0);
    expect(b.telemetry.contactFlash).toBeGreaterThan(0);
  });

  it('off-centre side hit kicks yaw; a centred hit does not', () => {
    const track = new Track(getTrack('costa-aurora'));
    // Front-corner graze: b sits ahead-right of a, slower, so a closes in.
    const [a1, b1] = placePair(track, 60, -0.9, 0.9, 24, 16);
    b1.placeAt(track, 61.1, 0.9);
    expect(a1.position.distanceTo(b1.position)).toBeLessThan(2.15);
    b1.velocity.copy(b1.forward()).multiplyScalar(16);
    const yaw1 = a1.yaw;
    resolveCarContacts([a1, b1], a1);
    expect(Math.abs(a1.telemetry.contactYawKick)).toBeGreaterThan(0.01);
    a1.step(DT, IDLE, track);
    expect(a1.yaw).not.toBe(yaw1);

    // Dead-centre rear-end: lever arm ~0, no kick.
    const [a2, b2] = placePair(track, 60, 0, 0, 24, 18);
    b2.placeAt(track, 61.8, 0);
    b2.velocity.copy(b2.forward()).multiplyScalar(18);
    const yaw2 = a2.yaw;
    resolveCarContacts([a2, b2], a2);
    a2.step(DT, IDLE, track);
    expect(Math.abs(a2.yaw - yaw2)).toBeLessThan(0.02);
  });

  it('wall hit: never throws the car out, kills the into-wall velocity', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new CarSim(getCar('vipr'));
    // Push the car into the right barrier with strong lateral velocity.
    car.placeAt(track, 60, track.halfWidth - 0.4);
    car.velocity.copy(car.forward()).multiplyScalar(12).addScaledVector(car.right(), 14);
    let maxLat = 0;
    for (let i = 0; i < 120; i++) {
      car.step(DT, { throttle: 0.6, brake: 0, steer: 0, handbrake: false, boost: false }, track);
      maxLat = Math.max(maxLat, Math.abs(car.projection!.lateral));
      // Corner bound: centre can reach at most halfWidth + kerb-ish, never
      // beyond the barrier line by more than the push-out tolerance.
      expect(Math.abs(car.projection!.lateral)).toBeLessThanOrEqual(track.barrierOffset + 1.2);
      const intoWall = car.velocity.dot(car.projection!.right) * Math.sign(car.projection!.lateral || 1);
      if (Math.abs(car.projection!.lateral) > track.barrierOffset - 0.5) {
        expect(intoWall).toBeLessThanOrEqual(0.5);
      }
    }
    expect(maxLat).toBeGreaterThan(track.halfWidth - 1); // it really reached the wall
    expect(car.damage).toBeGreaterThan(0); // damage stage ran
  });

  it('wallImpulse: energy lost, outward component removed', () => {
    const v = { x: 10, z: 14 }; // right = (1,0), moving +x into the wall
    const impact = wallImpulse(v, 1, 0, 1);
        // v=(10,14) with right=(1,0): into-wall component is 10 m/s,
    // eight m/s below the 14 m/s scale -> impact = 10/14 capped.
    expect(impact).toBeCloseTo(10 / 14, 2);
    expect(v.x).toBeLessThanOrEqual(0);
    const keBefore = 0.5 * (10 * 10 + 14 * 14);
    expect(0.5 * (v.x * v.x + v.z * v.z)).toBeLessThan(keBefore * 0.75);
  });

  it('eight cars on a grid do not glue together at the start', () => {
    const track = new Track(getTrack('costa-aurora'));
    const cars: CarSim[] = [];
    for (let i = 0; i < 8; i++) {
      const car = new CarSim(getCar('vipr'));
      const g = track.gridSlot(i);
      car.position.copy(g.position);
      car.yaw = g.yaw;
      car.sampleIndex = g.sampleIndex;
      car.projection = track.project(g.position, g.sampleIndex);
      cars.push(car);
    }
    const input: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false };
    let maxOverlap = 0;
    for (let step = 0; step < 180; step++) {
      for (const car of cars) car.step(DT, input, track);
      resolveCarContacts(cars, cars[0]);
      const found = detectContacts(cars, 1.2);
      for (const c of found) maxOverlap = Math.max(maxOverlap, c.overlapM);
    }
    // No pair stays welded: separating speed appears within 3 simulated
    // seconds and cars travel.
    const speeds = cars.map((c) => c.velocity.length());
    expect(Math.max(...speeds)).toBeGreaterThan(10);
    expect(maxOverlap).toBeLessThan(1.0);
    // All cars still on the road.
    for (const car of cars) {
      expect(Math.abs(car.projection!.lateral)).toBeLessThanOrEqual(track.barrierOffset + 0.5);
    }
  }, 120000);
});
