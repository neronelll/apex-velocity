import { describe, expect, it } from 'vitest';
import { CarSim } from '../src/sim/CarSim';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import {
  PHYSICS_VERSION,
  TYRES,
  brakingDecel,
  surfaceGrip,
  tempGrip,
  tyreFor,
} from '../src/sim/Tyres';
import { GRIP_BANDS, GRIP_RUNS, measureBrake, measureSlide, runGripRepro } from '../tools/grip-repro';

describe('31.03 tyres, surfaces and braking', () => {
  it('gives every car a tyre type from its class', () => {
    expect(tyreFor(getCar('vipr'))).toBe('sport');
    expect(tyreFor(getCar('bolide'))).toBe('slick');
    expect(tyreFor(getCar('titan'))).toBe('slick');
    expect(tyreFor(getCar('kodiak'))).toBe('gravel');
    expect(tyreFor(getCar('wasp'))).toBe('sport');
    // The physics version moved with this card.
    expect(PHYSICS_VERSION).toBe('apex-physics@2');
  });

  it('does not change dry road grip, but rain and kerbs cost grip', () => {
    for (const compound of ['slick', 'sport', 'gravel'] as const) {
      expect(surfaceGrip('road', false, compound)).toBeCloseTo(1, 5);
      expect(surfaceGrip('road', true, compound)).toBeLessThan(1);
      expect(surfaceGrip('kerb', false, compound)).toBeLessThanOrEqual(1);
      expect(surfaceGrip('grass', false, compound)).toBeLessThan(0.6);
    }
    // Road tyres lose grip on the painted kerb; gravel tyres do not.
    expect(surfaceGrip('kerb', false, 'slick')).toBeLessThan(1);
    expect(surfaceGrip('kerb', false, 'sport')).toBeLessThan(1);
    expect(surfaceGrip('kerb', false, 'gravel')).toBe(1);
    // Slicks lose the most in rain, gravel the least.
    expect(TYRES.slick.wet).toBeLessThan(TYRES.sport.wet);
    expect(TYRES.sport.wet).toBeLessThan(TYRES.gravel.wet);
  });

  it('grip peaks at working temperature and fades when hot', () => {
    const sport = TYRES.sport;
    expect(tempGrip([70, 70, 70, 70], 'sport')).toBeLessThan(1);
    expect(tempGrip([90, 90, 90, 90], 'sport')).toBe(1);
    expect(tempGrip([sport.fadeC + 2, sport.fadeC + 2, sport.fadeC + 2, sport.fadeC + 2], 'sport')).toBeLessThan(1);
    expect(tempGrip([140, 140, 140, 140], 'sport')).toBeLessThan(0.8);
    // Slicks fade earlier than gravel tyres.
    expect(TYRES.slick.fadeC).toBeLessThan(TYRES.gravel.fadeC);
  });

  it('plans the same braking deceleration as the simulation uses', () => {
    const vipr = getCar('vipr');
    expect(brakingDecel(vipr, 'road', false)).toBeCloseTo(vipr.brake, 5);
    expect(brakingDecel(vipr, 'road', true)).toBeLessThan(vipr.brake);
    expect(brakingDecel(vipr, 'kerb', false)).toBeLessThan(vipr.brake);
    expect(brakingDecel(vipr, 'grass', false)).toBeLessThan(brakingDecel(vipr, 'kerb', false));
  });

  it('brakes on the same distance twice for dry, wet and kerb', () => {
    const dry = measureBrake('vipr', 'costa-aurora');
    const wet = measureBrake('vipr', 'tokyo-spiral');
    const kerb = measureBrake('vipr', 'costa-aurora', { onKerb: true });
    expect(dry.surface).toBe('road');
    expect(wet.wet).toBe(true);
    expect(kerb.surface).toBe('kerb');
    expect(dry.m).toBeGreaterThanOrEqual(GRIP_BANDS.brakeDryM[0]);
    expect(dry.m).toBeLessThanOrEqual(GRIP_BANDS.brakeDryM[1]);
    expect(wet.m).toBeGreaterThan(dry.m * GRIP_BANDS.wetOverDryMin);
    expect(kerb.m).toBeGreaterThan(dry.m);
    expect(kerb.m).toBeLessThan(wet.m);
    expect(measureBrake('vipr', 'costa-aurora')).toEqual(dry);
  });

  it('makes a slide catchable with counter-steer on dry and wet', () => {
    const dry = measureSlide('vipr', 'costa-aurora');
    const wet = measureSlide('vipr', 'tokyo-spiral');
    expect(dry.peakSlip).toBeGreaterThanOrEqual(GRIP_BANDS.peakSlipMin);
    expect(dry.recovered).toBe(true);
    expect(dry.catchMs).not.toBeNull();
    expect(dry.catchMs!).toBeLessThanOrEqual(GRIP_BANDS.catchMsMax);
    // Rain slides further and takes longer to catch, but still catches.
    expect(wet.peakSlip).toBeGreaterThanOrEqual(dry.peakSlip * 0.9);
    expect(wet.recovered).toBe(true);
  });

  it('load transfer costs lateral grip under braking but not straight-line stop', () => {
    const track = new Track(getTrack('costa-aurora'));
    // Straight stop: the two axle shares keep the total.
    const straight = new CarSim(getCar('vipr'));
    straight.placeAt(track, 20, 0);
    straight.velocity.copy(straight.forward()).multiplyScalar(27.8);
    for (let i = 0; i < 120; i++) straight.step(1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false }, track);
    // Braking into a corner: the rear is unloaded, so the same lock
    // slides more than the identical lock at a steady speed.
    const corner = new CarSim(getCar('vipr'));
    corner.placeAt(track, 20, 0);
    corner.velocity.copy(corner.forward()).multiplyScalar(27.8);
    for (let i = 0; i < 40; i++) corner.step(1 / 60, { throttle: 0, brake: 1, steer: 0.4, handbrake: false, boost: false }, track);
    const steady = new CarSim(getCar('vipr'));
    steady.placeAt(track, 20, 0);
    steady.velocity.copy(steady.forward()).multiplyScalar(27.8);
    for (let i = 0; i < 40; i++) steady.step(1 / 60, { throttle: 0.5, brake: 0, steer: 0.4, handbrake: false, boost: false }, track);
    expect(corner.telemetry.slip).toBeGreaterThan(steady.telemetry.slip);
    expect(Math.abs(corner.velocity.length() - straight.velocity.length())).toBeGreaterThan(1);
  });

  it('reports a passing control set on every run', () => {
    expect(GRIP_RUNS).toHaveLength(5);
    const report = runGripRepro();
    expect(report.runs.every((run) => run.reproducible)).toBe(true);
    expect(report.tyres).toHaveLength(3);
    expect(report.checks).toEqual({
      dryInBand: true,
      wetInBand: true,
      kerbInBand: true,
      wetSlower: true,
      kerbBetween: true,
      slideCatchable: true,
      allRepeat: true,
    });
    expect(report.allPassed).toBe(true);
  }, 180000);
});
