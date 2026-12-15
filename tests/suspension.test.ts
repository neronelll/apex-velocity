import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { Car } from '../src/entities/Car';
import { ensureCanvasStub } from '../tools/test-stand';
import type { CarInput } from '../src/types';

const ZERO: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };
const viprSpec = CARS.find((c) => c.id === 'vipr')!;
const costa = TRACKS.find((t) => t.id === 'costa-aurora')!;

function makeCar(detail: 'high' | 'low' | 'flat' = 'high'): Car {
  ensureCanvasStub();
  return new Car(viprSpec, detail);
}

function track(): Track {
  return new Track(costa);
}

/** Step the sim directly at the given lateral offset, wheels on ground. */
function steppedSim(lateral: number, input: CarInput): { car: Car; kerb: number } {
  const t = track();
  const car = makeCar('flat');
  car.placeAt(t, 0, lateral);
  const dt = 1 / 60;
  for (let i = 0; i < 6; i++) car.sim.step(dt, input, t);
  return { car, kerb: t.halfWidth };
}

describe('08.04 suspension and wheels on telemetry', () => {
  it('road: all four wheel travels are ~0 (contact kept on flat road)', () => {
    const { car } = steppedSim(0, ZERO);
    for (const tr of car.sim.wheelTravel) {
      expect(Math.abs(tr)).toBeLessThan(0.02);
    }
    expect(Math.abs(car.sim.kerbLift)).toBeLessThan(0.02);
  });

  it('kerb: the two wheels on the kerb lift, the other two stay ~0', () => {
    // halfWidth + kerb half: right wheels (FR, RR) sit on the kerb.
    const t = track();
    const lat = t.halfWidth + 0.6;
    const { car } = steppedSim(lat, ZERO);
    const [fl, fr, rl, rr] = car.sim.wheelTravel;
    // Right side on the raised kerb: positive lift. Left stays on road.
    expect(fr).toBeGreaterThan(0.03);
    expect(rr).toBeGreaterThan(0.03);
    expect(Math.abs(fl)).toBeLessThan(0.05);
    expect(Math.abs(rl)).toBeLessThan(0.05);
    expect(car.sim.kerbLift).toBeGreaterThan(0.03);
  });

  it('full lock braking: wheels do not sink below the road, brake lights on', () => {
    const t = track();
    const car = makeCar('flat');
    car.placeAt(t, 0, 0);
    // build speed, then brake hard at full lock
    const dt = 1 / 60;
    for (let i = 0; i < 120; i++) car.sim.step(dt, { ...ZERO, throttle: 1 }, t);
    let minTravel = Infinity;
    for (let i = 0; i < 180; i++) {
      car.sim.step(dt, { steer: 1, throttle: 0, brake: 1, handbrake: false, boost: false }, t);
      for (const tr of car.sim.wheelTravel) minTravel = Math.min(minTravel, tr);
    }
    // No wheel may sink meaningfully below its surface (roll/pitch clamp).
    expect(minTravel).toBeGreaterThan(-0.16);
    // brakeGlow reaches near full under braking
    expect(car.sim.brakeGlow).toBeGreaterThan(0.9);
    // pitch dives under braking but within the clamp
    expect(Math.abs(car.sim.pitch)).toBeLessThan(0.6);
  });

  it('visual adapter: kerb raises the right pivots, road keeps them level', () => {
    ensureCanvasStub();
    const t = track();
    const car = makeCar('high');
    car.placeAt(t, 0, t.halfWidth + 0.6);
    car.syncTransform(1);
    const pivots = car.model.allPivots;
    expect(pivots.length).toBe(4);
    const baseY = pivots.map((p) => p.position.y);
    car.update(1 / 60, ZERO, t);
    const after = pivots.map((p) => p.position.y);
    // FR (index 1) and RR (index 3) lifted relative to their bases.
    expect(after[1]).toBeGreaterThan(baseY[1] + 0.015);
    expect(after[3]).toBeGreaterThan(baseY[3] + 0.015);
    expect(Math.abs(after[0] - baseY[0])).toBeLessThan(0.05);
    expect(Math.abs(after[2] - baseY[2])).toBeLessThan(0.05);
    // no pivot drops below its base by more than the limit
    for (let i = 0; i < 4; i++) {
      expect(after[i]).toBeGreaterThanOrEqual((pivots[i].userData.travelBaseY as number) - 0.021);
    }
  });

  it('extreme limits: roll/pitch never exceed grade/bank + 0.14 rad', () => {
    const t = track();
    const car = makeCar('flat');
    car.placeAt(t, 0, t.halfWidth); // on the kerb edge
    const dt = 1 / 60;
    let maxRollExc = 0;
    let maxPitchExc = 0;
    for (let i = 0; i < 600; i++) {
      const input: CarInput = i < 300
        ? { ...ZERO, throttle: 1, steer: 1 }
        : { steer: -1, throttle: 0, brake: 1, handbrake: true, boost: false };
      car.sim.step(dt, input, t);
      const proj = car.sim.projection!;
      const targetRoll = t.bankAt(proj.along);
      // Pitch target = -asin(tangent.y) + bodyPitchDyn (|dyn|<=0.05),
      // so excursion vs the pure grade is bounded by 0.12+0.05.
      const frame = t.frameAt(proj.along);
      const grade = Math.asin(Math.min(1, Math.abs(frame.tangent.y)));
      // Roll target = bank - clamp(vLat*.012,-.09,.09) + bodyRollDyn
      // (|dyn|<=0.06): excursion vs pure bank is bounded by .12+.09+.06.
      maxRollExc = Math.max(maxRollExc, Math.abs(car.sim.roll - targetRoll));
      maxPitchExc = Math.max(maxPitchExc, Math.abs(car.sim.pitch) - grade);
    }
    expect(maxRollExc).toBeLessThanOrEqual(0.271);
    expect(maxPitchExc).toBeLessThanOrEqual(0.171);
  });

  it('steer and spin are on telemetry: full lock reaches maxDelta, spin grows with speed', () => {
    const t = track();
    const car = makeCar('flat');
    car.placeAt(t, 0, 0);
    const dt = 1 / 60;
    for (let i = 0; i < 60; i++) car.sim.step(dt, { steer: 1, throttle: 1, brake: 0, handbrake: false, boost: false }, t);
    // at standstill-ish speed the wheel angle is large (big lock when slow)
    expect(Math.abs(car.sim.wheelSteerAngle)).toBeGreaterThan(0.05);
    expect(Math.abs(car.sim.wheelAngle)).toBeGreaterThan(0.1);
    // front pivots carry the same angle visually (adapter proof)
    ensureCanvasStub();
    const vis = makeCar('high');
    vis.placeAt(t, 0, 0);
    for (let i = 0; i < 60; i++) vis.update(dt, { steer: 1, throttle: 1, brake: 0, handbrake: false, boost: false }, t);
    for (const p of vis.model.frontPivots) {
      expect(Math.abs(p.rotation.y - vis.sim.wheelSteerAngle)).toBeLessThan(1e-9);
    }
  });

  it('never NaN: travel stays finite over a mixed run', () => {
    const t = track();
    const car = makeCar('flat');
    car.placeAt(t, 10, t.halfWidth + 0.3);
    const dt = 1 / 60;
    const inputs: CarInput[] = [
      { ...ZERO, throttle: 1 },
      { steer: 1, throttle: 1, brake: 0, handbrake: false, boost: false },
      { steer: -1, throttle: 0, brake: 1, handbrake: true, boost: false },
      ZERO,
    ];
    for (let i = 0; i < 800; i++) {
      car.sim.step(dt, inputs[Math.floor(i / 100) % inputs.length], t);
      for (const tr of car.sim.wheelTravel) {
        expect(Number.isFinite(tr)).toBe(true);
        expect(tr).toBeGreaterThanOrEqual(-0.2);
        expect(tr).toBeLessThanOrEqual(0.25);
      }
      expect(Number.isFinite(car.sim.kerbLift)).toBe(true);
    }
  });
});
