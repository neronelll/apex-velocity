/**
 * Battle framing stand (34.01): measures how the road centre and the car
 * sit in the frame for every driving view, in landscape and portrait,
 * across the four battle situations — dense start, overtake, climb and
 * drift. Headless: the camera and track are real, no pixels are claimed.
 *
 * The climb is driven by the pro AI on a straight uphill section, the
 * overtake keeps a rival line beside the player, and the drift kicks the
 * chassis off the velocity heading on a straight. Reads: camera-rig seat
 * offsets (VIEW_SEATS), the real track frame and projection matrix.
 */

import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Car } from '../src/entities/Car';
import { AIDriver } from '../src/entities/AIDriver';
import { CameraRig, CAMERA_MODES, type CameraMode } from '../src/systems/CameraRig';
import { Track } from '../src/world/Track';
import { ensureCanvasStub } from './test-stand';
import type { CarInput } from '../src/types';

export const FRAMING_STAND_VERSION = 'apex-framing-stand@1';
const STEP = 1 / 60;

export type Scenario = 'start' | 'overtake' | 'climb' | 'drift';
export type Orientation = 'landscape' | 'portrait';

export const SCENARIOS: Scenario[] = ['start', 'overtake', 'climb', 'drift'];
export const ORIENTATIONS: Orientation[] = ['landscape', 'portrait'];
export const ORIENTATION_ASPECT: Record<Orientation, number> = {
  landscape: 844 / 390,
  portrait: 390 / 844,
};
export const FRAMING_TRACKS = ['costa-aurora', 'alpine-pass'] as const;

export interface FrameMeasure {
  trackId: string;
  mode: CameraMode;
  orientation: Orientation;
  scenario: Scenario;
  /** Player car centre lands inside the frame (chase/far/side only). */
  carInFrame: boolean;
  carNdc: { x: number; y: number };
  /** Mean |ndc.x| of the road centre 12..48 m ahead (0 = dead centre). */
  centreErrorNdc: number;
  /** Share of road-centre samples 10..70 m ahead inside the frame. */
  roadVisiblePct: number;
  /** Camera roll away from world up, degrees. */
  horizonRollDeg: number;
  /** Camera forward vs chassis forward (1 = straight down the road). */
  headingDot: number;
  fovDeg: number;
}

const IDLE: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

/** Steepest 20-sample rise on a straight section (a climb, not a hairpin). */
export function climbStart(track: Track): number {
  const n = track.samples.length;
  let best = 0;
  let bestGain = -Infinity;
  for (let i = 0; i < n; i++) {
    // A climb section, not a hairpin: keep the next 40 samples straight.
    let straight = true;
    for (let k = 0; k < 40; k++) {
      if (Math.abs(track.samples[(i + k) % n].curvature) > 0.008) { straight = false; break; }
    }
    if (!straight) continue;
    const rise = track.samples[(i + 20) % n].pos.y - track.samples[i].pos.y;
    if (rise > bestGain) {
      bestGain = rise;
      best = i;
    }
  }
  return best;
}

/** Longest low-curvature run, start index. */
export function straightStart(track: Track): number {
  const n = track.samples.length;
  let best = 0;
  let bestLen = -1;
  let runStart = -1;
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(track.samples[i].curvature) < 0.006) {
      if (run === 0) runStart = i;
      run++;
      if (run > bestLen) {
        bestLen = run;
        best = runStart;
      }
    } else {
      run = 0;
    }
  }
  return best;
}

function wrapAlong(track: Track, value: number): number {
  return ((value % track.length) + track.length) % track.length;
}

/** Put the car in the situation the view must handle. */
function stageScenario(track: Track, car: Car, scenario: Scenario): number {
  switch (scenario) {
    case 'start':
      car.placeAt(track, 2, 3.2);
      return 60;
    case 'overtake':
      car.placeAt(track, 55, -2.9);
      car.velocity.copy(car.forward()).multiplyScalar(26);
      return 90;
    case 'climb': {
      const index = climbStart(track);
      car.placeAt(track, wrapAlong(track, track.samples[index].dist - 30), 0);
      car.velocity.copy(car.forward()).multiplyScalar(21);
      return 120;
    }
    default: {
      const index = straightStart(track);
      // Leave room to the outside: the slide pushes the car wide.
      car.placeAt(track, wrapAlong(track, track.samples[index].dist + 20), -2.5);
      car.velocity.copy(car.forward()).multiplyScalar(26);
      // Measure mid-slide: 8 frames after the kick, while the slip is real.
      return 118;
    }
  }
}

function inputFor(scenario: Scenario, step: number): CarInput {
  switch (scenario) {
    case 'start':
      return IDLE;
    case 'overtake':
      return { ...IDLE, throttle: 0.95, steer: 0.06 };
    case 'climb':
      return { ...IDLE, throttle: 0.85 };
    default:
      // Build speed, then slide: yaw is kicked off the velocity heading.
      return step > 110
        ? { ...IDLE, throttle: 0.55, steer: 0.3 }
        : { ...IDLE, throttle: 0.85 };
  }
}

function projectNdc(camera: THREE.PerspectiveCamera, point: THREE.Vector3): { x: number; y: number; z: number } {
  const p = point.clone().project(camera);
  return { x: p.x, y: p.y, z: p.z };
}

function inFrame(ndc: { x: number; y: number; z: number }): boolean {
  return Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z <= 1;
}

export function measureFrame(
  trackId: string,
  mode: CameraMode,
  orientation: Orientation,
  scenario: Scenario,
): FrameMeasure {
  ensureCanvasStub();
  const track = new Track(getTrack(trackId));
  const car = new Car(CARS[0], 'flat');
  const steps = stageScenario(track, car, scenario);
  const rig = new CameraRig(ORIENTATION_ASPECT[orientation]);
  rig.setMode(mode);
  rig.camera.aspect = ORIENTATION_ASPECT[orientation];
  rig.camera.updateProjectionMatrix();
  const ai = scenario === 'start' ? null : new AIDriver(car, track, 'pro', 3401);

  for (let i = 0; i < steps; i++) {
    if (scenario === 'drift' && i === 110) car.yaw += 0.45;
    const input = scenario === 'drift' ? inputFor(scenario, i) : ai ? ai.think(STEP, [car]) : inputFor(scenario, i);
    car.update(STEP, input, track, true);
    rig.update(STEP, car, track, false);
  }
  rig.camera.updateMatrixWorld(true);

  const chassisFwd = car.forward();
  const carNdc = projectNdc(rig.camera, car.position.clone().add(new THREE.Vector3(0, 0.6, 0)));
  const along = track.project(car.position, car.sampleIndex).along;

  const centre: { x: number; y: number; z: number }[] = [];
  for (let d = 10; d <= 70; d += 5) {
    centre.push(projectNdc(rig.camera, track.positionAt(along + d, 0)));
  }
  const near = centre.filter((_, i) => i * 5 + 10 >= 12 && i * 5 + 10 <= 48);
  const centreErrorNdc = near.reduce((sum, p) => sum + Math.abs(p.x), 0) / Math.max(1, near.length);
  const roadVisiblePct = Math.round((centre.filter(inFrame).length / centre.length) * 100);

  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.camera.quaternion);
  const horizonRollDeg = Math.round((Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI * 10) / 10;
  const view = new THREE.Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
  const headingDot = Math.round(view.dot(chassisFwd) * 1000) / 1000;

  return {
    trackId,
    mode,
    orientation,
    scenario,
    carInFrame: inFrame(carNdc),
    carNdc: { x: Math.round(carNdc.x * 100) / 100, y: Math.round(carNdc.y * 100) / 100 },
    centreErrorNdc: Math.round(centreErrorNdc * 1000) / 1000,
    roadVisiblePct,
    horizonRollDeg,
    headingDot,
    fovDeg: Math.round(rig.camera.fov * 10) / 10,
  };
}

export function runFramingStand(): FrameMeasure[] {
  const out: FrameMeasure[] = [];
  for (const trackId of FRAMING_TRACKS) {
    for (const mode of CAMERA_MODES) {
      for (const orientation of ORIENTATIONS) {
        for (const scenario of SCENARIOS) {
          out.push(measureFrame(trackId, mode, orientation, scenario));
        }
      }
    }
  }
  return out;
}
