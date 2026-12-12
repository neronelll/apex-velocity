/**
 * Contact reproduction (31.01): three fixed staged contacts that show body
 * interpenetration with the current circular contact model, plus the
 * reference braking distances and the reference apex speed.
 *
 * Runs are fully deterministic: fixed car pairs, fixed seed, fixed speeds,
 * fixed start offsets (the seed only jitters them inside ±5 cm) and a fixed
 * camera per run. Two runs of the same configuration produce the same digest.
 *
 * Penetration is measured on the real body boxes (`shape.length` and
 * `shape.width` are half extents) with the separating-axis test, so a value
 * above zero means the two bodies overlap in space even when the circle
 * detector reports nothing.
 *
 * Run: npx vite-node tools/contact-repro-cli.ts
 */

import * as THREE from 'three';
import { CarSim } from '../src/sim/CarSim';
import { ZERO_INPUT } from '../src/sim/Vehicle';
import type { Vehicle } from '../src/sim/Vehicle';
import { detectContacts, resolveCarContacts } from '../src/sim/Contact';
import { PHYSICS_VERSION } from '../src/sim/Tyres';
import { deriveSeed } from '../src/sim/Streams';
import { AIDriver } from '../src/entities/AIDriver';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import type { CameraMode } from '../src/systems/CameraRig';
import { auditLap } from './track-audit';

const STEP = 1 / 60;
export const CONTACT_REPRO_VERSION = 'apex-contact-repro@1';
/** One fixed seed for all staged contacts; the pair offsets derive from it. */
export const CONTACT_REPRO_SEED = 20261212;

export type ContactKind = 'side-touch' | 'rear-end' | 'wall-contact';

export interface ContactRunConfig {
  id: ContactKind;
  label: string;
  trackId: string;
  /** Fixed pair: the striking car and the car it meets. */
  pair: [string, string];
  seed: number;
  /** Forward speed of each car, m/s. */
  speedA: number;
  speedB: number;
  /** Start offset along the track, m (b runs ahead of a). */
  gapM: number;
  /** Lateral offset of each car from the centre line, m. */
  lateralA: number;
  lateralB: number;
  /** Extra lateral velocity given to a at the start, m/s (side touch). */
  lateralPushA: number;
  /** Camera used to watch the contact. */
  camera: CameraMode;
  steps: number;
}

export const CONTACT_RUNS: ContactRunConfig[] = [
  {
    id: 'side-touch',
    label: 'Side touch at 18 m/s, cars 3.4 m apart along the track',
    trackId: 'costa-aurora',
    pair: ['vipr', 'kodiak'],
    seed: CONTACT_REPRO_SEED,
    speedA: 18,
    speedB: 18,
    gapM: 3.4,
    lateralA: -0.3,
    lateralB: 0.3,
    lateralPushA: 3,
    camera: 'side',
    steps: 150,
  },
  {
    id: 'rear-end',
    label: 'Rear impact: 35 m/s into a car at 12 m/s',
    trackId: 'costa-aurora',
    pair: ['vipr', 'kodiak'],
    seed: CONTACT_REPRO_SEED,
    speedA: 35,
    speedB: 12,
    gapM: 6,
    lateralA: 0,
    lateralB: 0,
    lateralPushA: 0,
    camera: 'chase',
    steps: 180,
  },
  {
    id: 'wall-contact',
    label: 'Wall contact at 12 m/s with 14 m/s sideways',
    trackId: 'costa-aurora',
    pair: ['vipr', 'gecko'],
    seed: CONTACT_REPRO_SEED,
    speedA: 12,
    speedB: 0,
    gapM: 40,
    lateralA: 6.5,
    lateralB: 7.5,
    lateralPushA: 26,
    camera: 'far',
    steps: 180,
  },
];

export interface BrakingReference {
  trackId: string;
  surface: 'dry' | 'wet';
  carId: string;
  fromKmh: number;
  distanceM: number;
  timeMs: number;
  peakDecelMs2: number;
}

export interface ApexReference {
  trackId: string;
  carId: string;
  corner: number;
  apexM: number;
  apexSpeedKmh: number;
  auditApexSpeedKmh: number;
  brakePointM: number;
  auditBrakingDistanceM: number;
  lapsStepped: number;
}

export interface ContactRunResult {
  id: ContactKind;
  label: string;
  pair: [string, string];
  seed: number;
  trackId: string;
  camera: CameraMode;
  speedsMs: [number, number];
  jitterM: number;
  steps: number;
  /** Deepest body-box overlap left after the solver ran, m. */
  maxBodyOverlapM: number;
  /** Deepest body-box overlap the detector saw before the solver, m. */
  maxDetectionDepthM: number;
  /** Deepest overlap the circular detector saw, m. */
  maxDetectedOverlapM: number;
  /** Steps where the bodies overlapped but the circle saw no contact. */
  missedContactSteps: number;
  contactSteps: number;
  firstContactMs: number | null;
  maxClosingSpeedMs: number;
  /** Deepest body overlap with the barrier measured at the body corners, m. */
  maxBarrierOverlapM: number;
  /** True when a body corner reached the barrier line. */
  wallContact: boolean;
  maxCornerLateralM: number;
  maxLateralM: number;
  /** Centre distance at the deepest body overlap, m — the camera framing. */
  contactDistanceM: number;
  damage: number;
  passedThrough: boolean;
  digest: string;
  replayDigest: string;
  reproducible: boolean;
}

export interface ContactReproReport {
  version: string;
  seed: number;
  physicsVersion: string;
  runs: ContactRunResult[];
  braking: BrakingReference[];
  apex: ApexReference;
  /** Two cars side by side in neighbouring lanes must stay clean. */
  laneGap: { centreGapM: number; contacts: number };
  /** Old defect: body boxes still cut into each other after the solve. */
  penetrationReproduced: boolean;
  /** 31.02 acceptance: contacts fire and the bodies no longer pass through. */
  fixed: boolean;
  allPassed: boolean;
}

const forward = (car: Vehicle): THREE.Vector3 => car.forward(new THREE.Vector3());
const right = (car: Vehicle): THREE.Vector3 => car.right(new THREE.Vector3());

/**
 * Separating-axis depth of two upright oriented boxes (the car bodies).
 * 0 means separated; a positive value is how deep the boxes cut into
 * each other along the cheapest separating axis.
 */
export function bodyOverlapDepth(a: Vehicle, b: Vehicle): number {
  const axes = [forward(a), right(a), forward(b), right(b)];
  const delta = new THREE.Vector3().subVectors(b.position, a.position);
  const radius = (car: Vehicle, axis: THREE.Vector3): number =>
    Math.abs(axis.dot(forward(car))) * car.spec.shape.length +
    Math.abs(axis.dot(right(car))) * car.spec.shape.width;
  let depth = Infinity;
  for (const axis of axes) {
    const overlap = radius(a, axis) + radius(b, axis) - Math.abs(axis.dot(delta));
    if (overlap <= 0) return 0;
    depth = Math.min(depth, overlap);
  }
  return Number.isFinite(depth) ? depth : 0;
}

/**
 * Deepest body-corner reach past the barrier line, m. The car sim clamps
 * every body corner inside the wall (06.04), so this stays 0 and the wall
 * run doubles as the reference case where the body never enters the wall.
 */
export function barrierOverlap(car: Vehicle, track: Track): { overlapM: number; cornerLateralM: number } {
  const projection = car.projection;
  if (!projection) return { overlapM: 0, cornerLateralM: 0 };
  const fwd = forward(car);
  const rgt = right(car);
  const hl = car.spec.shape.length * 1.06 + 0.12;
  const hw = car.spec.shape.width + 0.12;
  let worst = 0;
  for (const sl of [-hl, hl]) {
    for (const sw of [-hw, hw]) {
      const dx = car.position.x + fwd.x * sl + rgt.x * sw - projection.center.x;
      const dz = car.position.z + fwd.z * sl + rgt.z * sw - projection.center.z;
      const lateral = dx * projection.right.x + dz * projection.right.z;
      if (Math.abs(lateral) > Math.abs(worst)) worst = lateral;
    }
  }
  return {
    overlapM: Math.max(0, Math.abs(worst) - track.barrierOffset),
    cornerLateralM: Math.abs(worst),
  };
}

/** Stable per-run offset from the fixed seed (FNV-1a over the run id). */
function jitter(seed: number, id: string): number {
  let hash = seed >>> 0;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return ((hash % 1000) / 1000 - 0.5) * 0.1; // ±5 cm
}

function digest(poses: number[]): string {
  let hash = 0x811c9dc5;
  for (const value of poses) {
    hash ^= value & 0xffffffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function runContactOnce(config: ContactRunConfig): Omit<ContactRunResult, 'replayDigest' | 'reproducible'> {
  const track = new Track(getTrack(config.trackId));
  const offset = jitter(config.seed, config.id);
  const a = new CarSim(getCar(config.pair[0]));
  const b = new CarSim(getCar(config.pair[1]));
  a.placeAt(track, 60, config.lateralA);
  b.placeAt(track, 60 + config.gapM + offset, config.lateralB);
  a.velocity.copy(forward(a)).multiplyScalar(config.speedA);
  b.velocity.copy(forward(b)).multiplyScalar(config.speedB);
  if (config.lateralPushA) a.velocity.addScaledVector(right(a), config.lateralPushA);
  if (config.id === 'wall-contact') b.velocity.set(0, 0, 0);

  let maxBodyOverlapM = 0;
  let maxDetectionDepthM = 0;
  let maxDetectedOverlapM = 0;
  let missedContactSteps = 0;
  let contactSteps = 0;
  let firstContactMs: number | null = null;
  let maxClosingSpeedMs = 0;
  let maxBarrierOverlapM = 0;
  let maxCornerLateralM = 0;
  let wallContact = false;
  let maxLateralM = 0;
  let contactDistanceM = 0;
  const poses: number[] = [];

  for (let step = 0; step < config.steps; step++) {
    const input = { throttle: config.id === 'wall-contact' ? 0.6 : 0, brake: 0, steer: 0, handbrake: false, boost: false };
    a.step(STEP, config.id === 'rear-end' ? { ...input, throttle: 1 } : input, track);
    if (config.id !== 'wall-contact') b.step(STEP, { ...input, throttle: 0 }, track);
    else b.step(STEP, ZERO_INPUT, track);

    // Measure the bodies before the solver moves them, then resolve.
    const bodyOverlap = bodyOverlapDepth(a, b);
    const found = detectContacts([a, b]);
    const detected = found.length
      ? Math.max(...found.map((contact) => contact.overlapM))
      : 0;
    if (bodyOverlap > 0.01 && detected === 0) missedContactSteps++;
    if (found.length) {
      contactSteps++;
      if (firstContactMs === null) firstContactMs = Math.round(step * STEP * 1000);
      maxClosingSpeedMs = Math.max(maxClosingSpeedMs, ...found.map((contact) => contact.closingSpeed));
    }
    if (bodyOverlap >= maxDetectionDepthM && bodyOverlap > 0) {
      maxDetectionDepthM = bodyOverlap;
      contactDistanceM = a.position.distanceTo(b.position);
    }
    maxDetectedOverlapM = Math.max(maxDetectedOverlapM, detected);
    const barrier = barrierOverlap(a, track);
    maxBarrierOverlapM = Math.max(maxBarrierOverlapM, barrier.overlapM);
    maxCornerLateralM = Math.max(maxCornerLateralM, barrier.cornerLateralM);
    if (barrier.cornerLateralM >= track.barrierOffset - 0.05) wallContact = true;
    if (a.projection) maxLateralM = Math.max(maxLateralM, Math.abs(a.projection.lateral));

    resolveCarContacts([a, b], a);

    // What is left after the solver: this is the body penetration the
    // player would see. The oriented solver must drive it to zero.
    maxBodyOverlapM = Math.max(maxBodyOverlapM, bodyOverlapDepth(a, b));

    poses.push(
      Math.round(a.position.x * 100), Math.round(a.position.z * 100), Math.round(a.yaw * 10000),
      Math.round(b.position.x * 100), Math.round(b.position.z * 100), Math.round(b.yaw * 10000),
    );
  }

  return {
    id: config.id,
    label: config.label,
    pair: config.pair,
    seed: config.seed,
    trackId: config.trackId,
    camera: config.camera,
    speedsMs: [config.speedA, config.speedB],
    jitterM: Math.round(offset * 1000) / 1000,
    steps: config.steps,
    maxBodyOverlapM: Math.round(maxBodyOverlapM * 100) / 100,
    maxDetectionDepthM: Math.round(maxDetectionDepthM * 100) / 100,
    maxDetectedOverlapM: Math.round(maxDetectedOverlapM * 100) / 100,
    missedContactSteps,
    contactSteps,
    firstContactMs,
    maxClosingSpeedMs: Math.round(maxClosingSpeedMs * 10) / 10,
    maxBarrierOverlapM: Math.round(maxBarrierOverlapM * 100) / 100,
    wallContact,
    maxCornerLateralM: Math.round(maxCornerLateralM * 100) / 100,
    maxLateralM: Math.round(maxLateralM * 100) / 100,
    contactDistanceM: Math.round(contactDistanceM * 100) / 100,
    damage: Math.round(a.damage * 1000) / 1000,
    passedThrough: maxBodyOverlapM > 0.2 || missedContactSteps > 0,
    digest: digest(poses),
  };
}

/** Run one staged contact, then replay it to prove the seed reproduces it. */
export function runContact(config: ContactRunConfig): ContactRunResult {
  const first = runContactOnce(config);
  const replay = runContactOnce(config);
  return { ...first, replayDigest: replay.digest, reproducible: first.digest === replay.digest };
}

function brakingDistance(trackId: string, carId: string, fromKmh: number): BrakingReference {
  const track = new Track(getTrack(trackId));
  const car = new CarSim(getCar(carId));
  car.placeAt(track, 40, 0);
  car.velocity.copy(forward(car)).multiplyScalar(fromKmh / 3.6);
  const start = car.projection?.along ?? 0;
  let steps = 0;
  let distance = 0;
  let peakDecel = 0;
  const input = { throttle: 0, brake: 1, steer: 0, handbrake: false, boost: false };
  // Telemetry is written by the step, so read the velocity for the stop test.
  while (Math.hypot(car.velocity.x, car.velocity.z) > 0.6 / 3.6 && steps < 60 / STEP) {
    const before = Math.hypot(car.velocity.x, car.velocity.z);
    car.step(STEP, input, track);
    const after = Math.hypot(car.velocity.x, car.velocity.z);
    peakDecel = Math.max(peakDecel, (before - after) / STEP);
    distance = ((car.projection?.along ?? start) - start + track.length) % track.length;
    steps++;
  }
  return {
    trackId,
    surface: track.spec.theme.wet ? 'wet' : 'dry',
    carId,
    fromKmh,
    distanceM: Math.round(distance * 10) / 10,
    timeMs: Math.round(steps * STEP * 1000),
    peakDecelMs2: Math.round(peakDecel * 10) / 10,
  };
}

/** Reference apex speed: the control pilot's slowest point in one corner. */
function apexSpeed(trackId: string, carId: string, cornerIndex: number): ApexReference {
  const track = new Track(getTrack(trackId));
  const audit = auditLap(trackId);
  const corner = audit.corners[cornerIndex];
  const car = new CarSim(getCar(carId));
  car.placeAt(track, 0, track.halfWidth * 0.42);
  const ai = new AIDriver(car, track, 'pro', deriveSeed(CONTACT_REPRO_SEED, 'ai'));
  let speedKmh = Infinity;
  let laps = 0;
  let steps = 0;
  const maxSteps = Math.round(180 / STEP);
  let previousAlong = car.projection?.along ?? 0;
  while (steps < maxSteps && laps < 1) {
    car.update(STEP, ai.think(STEP, [car]), track, true);
    const along = car.projection?.along ?? 0;
    // One lap counter: crossing the start line after having travelled far.
    if (previousAlong > track.length * 0.7 && along < track.length * 0.3) laps++;
    previousAlong = along;
    const window = 25;
    if (Math.abs(along - corner.apexM) <= window || Math.abs(along - corner.apexM) >= track.length - window) {
      speedKmh = Math.min(speedKmh, car.telemetry.speedKmh);
    }
    steps++;
  }
  return {
    trackId,
    carId,
    corner: corner.number,
    apexM: corner.apexM,
    apexSpeedKmh: Math.round((Number.isFinite(speedKmh) ? speedKmh : 0) * 10) / 10,
    auditApexSpeedKmh: corner.apexSpeedKmh,
    brakePointM: corner.brakePointM,
    auditBrakingDistanceM: corner.brakingDistanceM,
    lapsStepped: laps,
  };
}

export function runContactRepro(): ContactReproReport {
  const runs = CONTACT_RUNS.map(runContact);
  // Dry reference only: `CarSim` has no wet-surface term of its own (the
  // wet grip lives in the driving-assist layer, 31.03 covers it), so a
  // "wet" distance here would just repeat the dry one.
  const braking = [
    brakingDistance('costa-aurora', 'vipr', 100),
    brakingDistance('costa-aurora', 'vipr', 160),
  ];
  // Corner 2 of Costa Aurora is the tight lighthouse bend; it is the same
  // corner the track audit and the braking reference use.
  const apex = apexSpeed('costa-aurora', 'vipr', 1);

  const penetrationReproduced = runs.filter((run) => run.maxBodyOverlapM > 0.2).length >= 2;
  const wall = runs.find((run) => run.id === 'wall-contact')!;
  const wallHeld = wall.wallContact && wall.maxBarrierOverlapM === 0;
  const laneGap = adjacentLaneGap();

  // 31.02 acceptance: both fixed failures now fire the contact and leave
  // no body penetration, the wall still holds, and the next lane is clean.
  const side = runs.find((run) => run.id === 'side-touch')!;
  const rear = runs.find((run) => run.id === 'rear-end')!;
  const clean = (run: ContactRunResult): boolean =>
    run.missedContactSteps === 0 && run.contactSteps > 0 && run.maxBodyOverlapM <= 0.05;
  const fixed = clean(side) && clean(rear) && wallHeld && laneGap.contacts === 0;

  const allPassed =
    runs.length === 3 &&
    runs.every((run) => run.reproducible) &&
    fixed &&
    braking.every((b) => b.distanceM > 5) &&
    apex.apexSpeedKmh > 5;

  return {
    version: CONTACT_REPRO_VERSION,
    seed: CONTACT_REPRO_SEED,
    physicsVersion: PHYSICS_VERSION,
    runs,
    braking,
    apex,
    laneGap,
    penetrationReproduced,
    fixed,
    allPassed,
  };
}

/** Neighbouring-lane reference: 2.4 m between centres must stay clean. */
function adjacentLaneGap(): { centreGapM: number; contacts: number } {
  const track = new Track(getTrack('costa-aurora'));
  const a = new CarSim(getCar('vipr'));
  const b = new CarSim(getCar('kodiak'));
  a.placeAt(track, 60, -1.2);
  b.placeAt(track, 60, 1.2);
  a.velocity.copy(forward(a)).multiplyScalar(20);
  b.velocity.copy(forward(b)).multiplyScalar(20);
  let contacts = 0;
  for (let step = 0; step < 60; step++) {
    a.step(STEP, ZERO_INPUT, track);
    b.step(STEP, ZERO_INPUT, track);
    contacts += detectContacts([a, b]).length;
    resolveCarContacts([a, b], a);
  }
  return { centreGapM: 2.4, contacts };
}
