/**
 * Car acceptance kit (08.06): the same measurements repeated at two
 * visual profiles. Profile A is the full player build (high detail,
 * garage paint). Profile B is the rival build (low detail, rival paint);
 * far is measured for the lap/contact physics as a third column.
 *
 * "Frames" are measured orthographic snapshots (bounding boxes and named
 * nodes from six garage directions) — headless rendering is unavailable
 * (01.05), so no pixels are claimed. Physics runs on CarSim through the
 * shared Driving layer; visual detail/paint never enter CarSim, and this
 * kit proves the numbers are bit-identical across profiles.
 *
 * Run: npx vite-node tools/car-acceptance-cli.ts > docs/qa/08.06/acceptance.json
 */

import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { buildCarExport, validateCarExport } from '../src/data/car-export';
import { createCarModel, type CarDetail } from '../src/entities/CarModel';
import { CarSim } from '../src/sim/CarSim';
import { resolveCarContacts } from '../src/sim/Contact';
import { Track } from '../src/world/Track';
import { Driving } from '../src/core/Driving';
import { defaultSettings } from '../src/utils/storage';
import { ensureCanvasStub } from './test-stand';
import type { CarInput, CarSpec } from '../src/types';

export const ACCEPTANCE_VERSION = 'apex-car-acceptance@1';

export interface VisualProfile {
  id: string;
  detail: CarDetail;
  bodyColor: number;
  accentColor: number;
}

export const ACCEPTANCE_PROFILES: VisualProfile[] = [
  { id: 'player-high', detail: 'high', bodyColor: 0xc6ff2e, accentColor: 0x11151b },
  { id: 'rival-low', detail: 'low', bodyColor: 0xff5533, accentColor: 0x222831 },
  { id: 'rival-far', detail: 'far', bodyColor: 0x3366ff, accentColor: 0x222831 },
];

export interface FrameMeasure {
  direction: string;
  widthM: number;
  heightM: number;
  depthM: number;
}

export interface PhysicsMeasure {
  accel0to100Ms: number;
  accel0to100M: number;
  brake100to0M: number;
  brake100to0Ms: number;
  lapMs: number;
  lapFinished: boolean;
  contactSpeedLossMs: number;
  contactSeparation: number;
  checksum: string;
}

const DT = 1 / 60;
const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

function applyProfile(spec: CarSpec, profile: VisualProfile): CarSpec {
  return { ...spec, bodyColor: profile.bodyColor, accentColor: profile.accentColor };
}

function framedDirections(group: THREE.Group): FrameMeasure[] {
  const base = new THREE.Box3().setFromObject(group);
  const size = base.getSize(new THREE.Vector3());
  const dirs: [string, number][] = [
    ['front', 0], ['front-right', Math.PI / 4], ['right', Math.PI / 2],
    ['rear', Math.PI], ['rear-left', Math.PI * 1.25], ['left', Math.PI * 1.5],
  ];
  return dirs.map(([direction, yaw]) => {
    group.rotation.set(0, yaw, 0);
    group.updateMatrixWorld(true);
    const s = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
    return { direction, widthM: round4(s.x), heightM: round4(s.y), depthM: round4(s.z) };
  }).map((f) => { void size; return f; });
}

function checksumOf(car: CarSim): string {
  const p = car.position;
  const v = car.velocity;
  const raw = `${p.x.toFixed(4)}|${p.y.toFixed(4)}|${p.z.toFixed(4)}|${v.x.toFixed(4)}|${v.y.toFixed(4)}|${v.z.toFixed(4)}|${car.yaw.toFixed(4)}|${car.telemetry.speedKmh.toFixed(3)}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function alongDelta(track: Track, prev: number, now: number): number {
  let d = now - prev;
  if (d > track.length / 2) d -= track.length;
  if (d < -track.length / 2) d += track.length;
  return d;
}

export function measurePhysics(spec: CarSpec, trackId = 'costa-aurora'): PhysicsMeasure {
  const track = new Track(getTrack(trackId));

  // 0-100 km/h
  const accelCar = new CarSim(spec);
  accelCar.placeAt(track, 0, 0);
  accelCar.boost = 0;
  let prev = accelCar.projection!.along;
  let dist = 0;
  let accelMs = 30000;
  let accelM = 0;
  for (let i = 0; i < 60 * 30; i++) {
    accelCar.step(DT, { ...IDLE, throttle: 1 }, track);
    dist += alongDelta(track, prev, accelCar.projection!.along);
    prev = accelCar.projection!.along;
    if (accelCar.telemetry.speedKmh >= 100) { accelMs = Math.round((i + 1) * DT * 1000); accelM = round2(dist); break; }
  }

  // Braking 100->0
  const brakeCar = new CarSim(spec);
  brakeCar.placeAt(track, 20, 0);
  brakeCar.velocity.copy(brakeCar.forward()).multiplyScalar(100 / 3.6);
  brakeCar.boost = 0;
  prev = brakeCar.projection!.along;
  dist = 0;
  let brakeM = 0;
  let brakeMs = 15000;
  for (let i = 1; i < 60 * 15; i++) {
    brakeCar.step(DT, { ...IDLE, brake: 1 }, track);
    dist += alongDelta(track, prev, brakeCar.projection!.along);
    prev = brakeCar.projection!.along;
    if (brakeCar.telemetry.speedKmh < 1) { brakeM = round2(dist); brakeMs = Math.round(i * DT * 1000); break; }
  }

  // One full lap under full assist (same scenario as physics passport)
  const lapCar = new CarSim(spec);
  lapCar.placeAt(track, 0, 0);
  const driving = new Driving();
  const settings = { ...defaultSettings(), autoGas: true, steeringAssist: true, brakeAssist: 'high' as const };
  prev = lapCar.projection!.along;
  let travelled = 0;
  let lapMs = 180000;
  let finished = false;
  for (let i = 0; i < 60 * 180; i++) {
    const input = driving.sample({ ...IDLE, throttle: 1 }, lapCar, track, settings, DT);
    lapCar.step(DT, input, track);
    travelled += alongDelta(track, prev, lapCar.projection!.along);
    prev = lapCar.projection!.along;
    if (travelled >= track.length) { lapMs = Math.round((i + 1) * DT * 1000); finished = true; break; }
  }

  // Standardised collision: vipr (player spec mass) rear-ends kodiak mass twin at fixed speeds.
  const a = new CarSim(spec);
  const b = new CarSim(getCar('kodiak'));
  a.placeAt(track, 60, 0);
  b.placeAt(track, 61.8, 0);
  a.velocity.copy(a.forward()).multiplyScalar(24);
  b.velocity.copy(b.forward()).multiplyScalar(18);
  const speedBefore = a.velocity.length() + b.velocity.length();
  resolveCarContacts([a, b], a);
  const speedAfter = a.velocity.length() + b.velocity.length();
  const separation = a.position.distanceTo(b.position);

  return {
    accel0to100Ms: accelMs,
    accel0to100M: accelM,
    brake100to0M: brakeM,
    brake100to0Ms: brakeMs,
    lapMs,
    lapFinished: finished,
    contactSpeedLossMs: round4(speedBefore - speedAfter),
    contactSeparation: round4(separation),
    checksum: checksumOf(a),
  };
}

export interface AcceptanceProfileResult {
  profile: string;
  detail: CarDetail;
  bodyColor: number;
  frames: FrameMeasure[];
  namedNodes: string[];
  exportIssues: number;
  physics: PhysicsMeasure;
}

export interface CarAcceptance {
  version: string;
  carId: string;
  trackId: string;
  profiles: AcceptanceProfileResult[];
  physicsIdentical: boolean;
  framesNote: string;
}

export function measureCarAcceptance(carId = 'vipr', trackId = 'costa-aurora'): CarAcceptance {
  ensureCanvasStub();
  const base = getCar(carId);
  const profiles: AcceptanceProfileResult[] = ACCEPTANCE_PROFILES.map((profile) => {
    const spec = applyProfile(base, profile);
    const model = createCarModel(spec, { detail: profile.detail });
    const frames = framedDirections(model.group);
    model.group.rotation.set(0, 0, 0);
    return {
      profile: profile.id,
      detail: profile.detail,
      bodyColor: profile.bodyColor,
      frames,
      namedNodes: [...model.nodes.keys()].sort(),
      exportIssues: validateCarExport(buildCarExport(spec)).length,
      physics: measurePhysics(spec, trackId),
    };
  });
  const first = JSON.stringify(profiles[0].physics);
  const physicsIdentical = profiles.every((p) => JSON.stringify(p.physics) === first);
  return {
    version: ACCEPTANCE_VERSION,
    carId,
    trackId,
    profiles,
    physicsIdentical,
    framesNote: 'Orthographic bounding-box frames from six yaw directions (headless; no pixels claimed, see 01.05).',
  };
}
