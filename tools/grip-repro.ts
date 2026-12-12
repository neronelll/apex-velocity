/**
 * Grip and braking reproduction (31.03).
 *
 * Fixed manoeuvres on dry (Costa Aurora), wet (Tokyo Spiral) and kerb
 * surfaces, plus a slide recovery. Every manoeuvre runs twice with the
 * same inputs; a digest mismatch means the physics is not repeatable.
 *
 * The report also compares the three tyre types on the roster: one sport
 * car (VIPR GT), one slick open-type car (BOLIDE RS) and one gravel car
 * (KODIAK 4X).
 */

import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { CarSim } from '../src/sim/CarSim';
import { PHYSICS_VERSION, TYRES, tyreFor, type TyreCompound } from '../src/sim/Tyres';
import type { CarInput } from '../src/types';
import { Track } from '../src/world/Track';
import { ZERO_INPUT } from '../src/sim/Vehicle';

const DT = 1 / 60;

/** Accepted ranges for the control manoeuvres (metres, m/s). */
export const GRIP_BANDS = {
  /** 100 km/h to stop on a dry road. */
  brakeDryM: [12, 22],
  /** The same stop in rain: sport tyres lose grip, so it is longer. */
  brakeWetM: [14, 28],
  /** The same stop with the car on a kerb. */
  brakeKerbM: [13, 26],
  /** Rain must cost at least 15% of braking distance, not 5%. */
  wetOverDryMin: 1.15,
  /** A kerb must be slower than the road but faster than rain. */
  kerbOverDryMin: 1.02,
  /** Slide built by the pull test; lower means the car never let go. */
  peakSlipMin: 0.35,
  /** Time to bring the slide back under control. */
  catchMsMax: 3500,
  /** Repeat runs must agree within this many metres. */
  repeatM: 0.05,
} as const;

export interface BrakeResult {
  m: number;
  ms: number;
  surface: string;
  wet: boolean;
  peakDecelMs2: number;
}

export interface SlideResult {
  peakSlip: number;
  catchMs: number | null;
  finalSlip: number;
  recovered: boolean;
}

export interface TyreComparison {
  carId: string;
  compound: TyreCompound;
  label: string;
  brakeDryM: number;
  brakeWetM: number;
  brakeKerbM: number;
  /** Rain cost over dry, as a ratio (1.0 = no loss). */
  wetRatio: number;
  kerbRatio: number;
  /** Peak lateral G in the steady corner. */
  latG: number;
}

export interface GripRun {
  id: string;
  label: string;
  kind: 'brake' | 'slide';
  trackId: string;
  carId: string;
  wet: boolean;
  surface: string;
  brakeM: number | null;
  brakeMs: number | null;
  peakSlip: number | null;
  catchMs: number | null;
  recovered: boolean | null;
  digest: string;
  replayDigest: string;
  reproducible: boolean;
}

export interface GripReport {
  physicsVersion: string;
  runs: GripRun[];
  tyres: TyreComparison[];
  checks: {
    dryInBand: boolean;
    wetInBand: boolean;
    kerbInBand: boolean;
    wetSlower: boolean;
    kerbBetween: boolean;
    slideCatchable: boolean;
    allRepeat: boolean;
  };
  allPassed: boolean;
}

const IDLE: CarInput = ZERO_INPUT;

function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** FNV-1a digest over a list of numbers, rounded to 3 decimals. */
function digest(values: number[]): string {
  let hash = 0x811c9dc5;
  for (const value of values) {
    const text = value.toFixed(3);
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function alongDelta(track: Track, prev: number, now: number): number {
  let d = now - prev;
  if (d > track.length / 2) d -= track.length;
  if (d < -track.length / 2) d += track.length;
  return d;
}

/** Brake from 100 km/h to a stop at a fixed lateral offset. */
export function measureBrake(
  carId: string,
  trackId: string,
  place: { lateral?: number; onKerb?: boolean } = {},
): BrakeResult {
  const spec = getCar(carId);
  const trackSpec = getTrack(trackId);
  const track = new Track(trackSpec);
  // Kerb band: halfWidth - 0.15 < |lat| <= halfWidth + 1.15.
  const lateral = place.onKerb ? track.halfWidth + 0.5 : place.lateral ?? 0;
  const car = new CarSim(spec);
  car.placeAt(track, 20, lateral);
  car.velocity.copy(car.forward()).multiplyScalar(100 / 3.6);
  car.boost = 0;
  let prev = car.projection!.along;
  let dist = 0;
  let peakDecel = 0;
  const startSpeed = car.velocity.length();
  for (let i = 1; i < 60 * 20; i++) {
    const before = car.velocity.length();
    car.step(DT, { ...IDLE, brake: 1 }, track);
    peakDecel = Math.max(peakDecel, (before - car.velocity.length()) / DT);
    dist += alongDelta(track, prev, car.projection!.along);
    prev = car.projection!.along;
    if (car.telemetry.speedKmh < 1) {
      return {
        m: round(dist),
        ms: Math.round(i * DT * 1000),
        surface: car.telemetry.surface,
        wet: !!trackSpec.theme.wet,
        peakDecelMs2: round(peakDecel, 1),
      };
    }
  }
  return {
    m: round(dist),
    ms: 20000,
    surface: car.telemetry.surface,
    wet: !!trackSpec.theme.wet,
    peakDecelMs2: round(peakDecel, 1),
  };
}

/** Steer that points the velocity back at the nose (counter-steer). */
function catchSteer(car: CarSim): number {
  const vLong = car.velocity.dot(car.forward());
  const vLat = car.velocity.dot(car.right());
  const angle = Math.atan2(vLat, Math.max(4, Math.abs(vLong)) * Math.sign(vLong || 1));
  return Math.max(-0.7, Math.min(0.7, angle * 2.4));
}

/**
 * Build a slide with the handbrake, then catch it with counter-steer.
 * A recoverable slide is the acceptance point for "занос можно поймать".
 */
export function measureSlide(carId: string, trackId: string): SlideResult {
  const spec = getCar(carId);
  const track = new Track(getTrack(trackId));
  const car = new CarSim(spec);
  car.placeAt(track, 0, 0);
  // Build speed.
  for (let i = 0; i < 60 * 6 && car.telemetry.speedKmh < 110; i++) {
    car.step(DT, { ...IDLE, throttle: 1 }, track);
  }
  // Pull: handbrake + steer.
  let peakSlip = car.telemetry.slip;
  for (let i = 0; i < 36; i++) {
    car.step(DT, { ...IDLE, throttle: 0.4, steer: 0.55, handbrake: true }, track);
    peakSlip = Math.max(peakSlip, car.telemetry.slip);
  }
  // Catch: opposite lock, keep some throttle.
  let catchMs: number | null = null;
  for (let i = 0; i < 60 * 5; i++) {
    car.step(DT, { ...IDLE, throttle: 0.45, steer: catchSteer(car) }, track);
    peakSlip = Math.max(peakSlip, car.telemetry.slip);
    if (car.telemetry.slip < 0.06) {
      catchMs = Math.round((i + 1) * DT * 1000);
      break;
    }
  }
  // Hold the car for a second: a caught slide must stay caught.
  let finalSlip = car.telemetry.slip;
  for (let i = 0; i < 60; i++) {
    car.step(DT, { ...IDLE, throttle: 0.35, steer: catchSteer(car) * 0.7 }, track);
    finalSlip = car.telemetry.slip;
  }
  return {
    peakSlip: round(peakSlip, 3),
    catchMs,
    finalSlip: round(finalSlip, 3),
    recovered: catchMs !== null && finalSlip < 0.12,
  };
}

/** Steady corner: peak lateral G and slip at 20 m/s with fixed lock. */
function measureCornerLatG(carId: string, trackId: string): number {
  const spec = getCar(carId);
  const track = new Track(getTrack(trackId));
  const car = new CarSim(spec);
  car.placeAt(track, 0, 0);
  for (let i = 0; i < 60 * 4 && car.telemetry.speedKmh < 72; i++) {
    car.step(DT, { ...IDLE, throttle: 1 }, track);
  }
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    car.step(DT, { ...IDLE, throttle: 0.55, steer: 0.4 }, track);
    peak = Math.max(peak, Math.abs(car.telemetry.latG));
  }
  return round(peak / 9.81, 2);
}

interface RunSpec {
  id: string;
  label: string;
  kind: 'brake' | 'slide';
  trackId: string;
  carId: string;
  lateral?: number;
  onKerb?: boolean;
}

export const GRIP_RUNS: RunSpec[] = [
  { id: 'brake-dry', label: '100 km/h stop on a dry road', kind: 'brake', trackId: 'costa-aurora', carId: 'vipr' },
  { id: 'brake-wet', label: '100 km/h stop in rain', kind: 'brake', trackId: 'tokyo-spiral', carId: 'vipr' },
  { id: 'brake-kerb', label: '100 km/h stop with the car on the kerb', kind: 'brake', trackId: 'costa-aurora', carId: 'vipr', onKerb: true },
  { id: 'slide-dry', label: 'Handbrake slide caught on a dry road', kind: 'slide', trackId: 'costa-aurora', carId: 'vipr' },
  { id: 'slide-wet', label: 'Handbrake slide caught in rain', kind: 'slide', trackId: 'tokyo-spiral', carId: 'vipr' },
];

function runOnce(spec: RunSpec): { run: Omit<GripRun, 'digest' | 'replayDigest' | 'reproducible'>; values: number[] } {
  if (spec.kind === 'brake') {
    const brake = measureBrake(spec.carId, spec.trackId, { lateral: spec.lateral, onKerb: spec.onKerb });
    return {
      run: {
        id: spec.id,
        label: spec.label,
        kind: 'brake',
        trackId: spec.trackId,
        carId: spec.carId,
        wet: brake.wet,
        surface: brake.surface,
        brakeM: brake.m,
        brakeMs: brake.ms,
        peakSlip: null,
        catchMs: null,
        recovered: null,
      },
      values: [brake.m, brake.ms, brake.peakDecelMs2],
    };
  }
  const slide = measureSlide(spec.carId, spec.trackId);
  return {
    run: {
      id: spec.id,
      label: spec.label,
      kind: 'slide',
      trackId: spec.trackId,
      carId: spec.carId,
      wet: !!getTrack(spec.trackId).theme.wet,
      surface: 'road',
      brakeM: null,
      brakeMs: null,
      peakSlip: slide.peakSlip,
      catchMs: slide.catchMs,
      recovered: slide.recovered,
    },
    values: [slide.peakSlip, slide.catchMs ?? -1, slide.finalSlip],
  };
}

function runGrip(spec: RunSpec): GripRun {
  const first = runOnce(spec);
  const second = runOnce(spec);
  const digestA = digest(first.values);
  const digestB = digest(second.values);
  return { ...first.run, digest: digestA, replayDigest: digestB, reproducible: digestA === digestB };
}

/** Compare the three tyre types on the roster. */
export function compareTyres(): TyreComparison[] {
  const cars = ['vipr', 'bolide', 'kodiak'];
  return cars.map((carId) => {
    const compound = tyreFor(getCar(carId));
    const dry = measureBrake(carId, 'costa-aurora');
    const wet = measureBrake(carId, 'tokyo-spiral');
    const kerb = measureBrake(carId, 'costa-aurora', { onKerb: true });
    return {
      carId,
      compound,
      label: TYRES[compound].label,
      brakeDryM: dry.m,
      brakeWetM: wet.m,
      brakeKerbM: kerb.m,
      wetRatio: round(wet.m / Math.max(0.1, dry.m), 2),
      kerbRatio: round(kerb.m / Math.max(0.1, dry.m), 2),
      latG: measureCornerLatG(carId, 'costa-aurora'),
    };
  });
}

const inBand = (value: number, band: readonly [number, number]): boolean =>
  value >= band[0] && value <= band[1];

export function runGripRepro(): GripReport {
  const runs = GRIP_RUNS.map(runGrip);
  const tyres = compareTyres();
  const dry = runs.find((run) => run.id === 'brake-dry')!;
  const wet = runs.find((run) => run.id === 'brake-wet')!;
  const kerb = runs.find((run) => run.id === 'brake-kerb')!;
  const drySlide = runs.find((run) => run.id === 'slide-dry')!;
  const wetSlide = runs.find((run) => run.id === 'slide-wet')!;

  const dryM = dry.brakeM ?? 0;
  const wetM = wet.brakeM ?? 0;
  const kerbM = kerb.brakeM ?? 0;

  const sport = tyres.find((t) => t.carId === 'vipr')!;
  const slick = tyres.find((t) => t.carId === 'bolide')!;
  const gravel = tyres.find((t) => t.carId === 'kodiak')!;

  const checks = {
    dryInBand: inBand(dryM, GRIP_BANDS.brakeDryM as unknown as [number, number]),
    wetInBand: inBand(wetM, GRIP_BANDS.brakeWetM as unknown as [number, number]),
    kerbInBand: inBand(kerbM, GRIP_BANDS.brakeKerbM as unknown as [number, number]),
    // Rain costs grip for every type; slicks lose the most.
    wetSlower:
      wetM >= dryM * GRIP_BANDS.wetOverDryMin &&
      slick.wetRatio > sport.wetRatio &&
      sport.wetRatio > gravel.wetRatio,
    // A kerb is slower than the road, and rain is always worst.
    kerbBetween: kerbM >= dryM * GRIP_BANDS.kerbOverDryMin && kerbM < wetM,
    slideCatchable:
      (drySlide.peakSlip ?? 0) >= GRIP_BANDS.peakSlipMin &&
      drySlide.recovered === true &&
      (drySlide.catchMs ?? 99999) <= GRIP_BANDS.catchMsMax &&
      wetSlide.recovered === true &&
      (wetSlide.catchMs ?? 99999) <= GRIP_BANDS.catchMsMax,
    allRepeat: runs.every((run) => run.reproducible),
  };

  const allPassed = Object.values(checks).every(Boolean);
  return { physicsVersion: PHYSICS_VERSION, runs, tyres, checks, allPassed };
}

