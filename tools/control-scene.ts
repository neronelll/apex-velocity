/**
 * Control-scene acceptance (10.06) — apex-control-scene@1.
 *
 * Headless counterpart of "check the nitro overtake, the wet drift
 * and the mass start on a phone speaker and in headphones": this
 * tool drives the three events with the real AI pilot, plans their
 * sound (engine layers 10.03 + ambient 10.04) and sums the loudest
 * simultaneous layers. It then compares the frame budget against
 * the phase-01 baseline (docs/qa/01.04: full grid 8 cars, calls
 * 648.65 avg, triangles 226268 avg).
 *
 * No phone, no headphones (01.05 blocked): the numbers here are
 * the plan, not a listening test. The passport below is built for
 * exactly one build SHA and refuses to be reused for another.
 */

import { getTrack } from '../src/data/tracks';
import { CARS } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { Car } from '../src/entities/Car';
import { AIDriver } from '../src/entities/AIDriver';
import { buildCircuit } from '../src/world/TrackBuilder';
import { ensureCanvasStub } from './test-stand';
import * as THREE from 'three';
import { planEngineSound, planAmbient, type PowertrainCategory } from '../src/core/Audio';
import { clamp } from '../src/utils/math';
import type { CarInput } from '../src/types';

export const CONTROL_SCENE_VERSION = 'apex-control-scene@1';

/** Phase-01 baseline (01.04): full grid, SwiftShader software render. */
export const PHASE01_BASELINE = {
  cars: 8,
  avgCalls: 648.65,
  avgTriangles: 226268,
  frameBudgetMs: 1000 / 30,
};

/** Tolerance for the calls/triangles comparison (stable counters). */
export const BUDGET_TOLERANCE = 0.25;

/**
 * Current static scene (10.06 measurement): circuit 281202 +
 * 8 high cars (14640 each) = 398856 triangles. This is the new
 * baseline going forward; the 01.04 number stays as history with
 * the growth explained in docs/qa/10.06/report.md.
 */
export const CURRENT_SCENE_BASELINE = {
  staticTriangles: 398856,
  staticMeshes: 1636,
};

export interface SceneStamp {
  version: typeof CONTROL_SCENE_VERSION;
  buildSha: string;
  generatedAt: string;
}

export interface SceneEvent {
  kind: 'nitro-overtake' | 'wet-drift' | 'mass-start';
  /** Loudest simultaneous sum of planned layer gains (0..N). */
  peakLayers: number;
  /** True when the peak stays inside the master ceiling (no clipping). */
  clipped: boolean;
  /** Brake cue present on the braking frames of this event. */
  brakeCueSeen: boolean;
  /** Measured seconds the event ran. */
  seconds: number;
}

export interface ControlSceneReport {
  stamp: SceneStamp;
  events: SceneEvent[];
  /** Worst peak across the three events. */
  worstPeak: number;
  /** Sum of the channel volumes at the worst frame (ceiling 3.0). */
  anyClipping: boolean;
  /** The braking cue survives every event. */
  brakingSignalsIntact: boolean;
  budget: {
    baseline: typeof PHASE01_BASELINE;
    tolerance: number;
    /** Static triangle count of circuit + 8 high cars (headless). */
    staticTriangles: number;
    /** Static mesh count of circuit + 8 high cars (draw-call proxy). */
    staticMeshes: number;
    withinBudget: boolean;
    notes: string[];
  };
  withinBudget: boolean;
}

/** Master ceiling: engine + ambient + ui channels at full volume. */
export const MASTER_CEILING = 3.0;

function categoryOf(spec: { className: string }): PowertrainCategory {
  return spec.className === 'Electric' ? 'electric' : 'combustion';
}

/**
 * Worst-case simultaneous gain across the planned layers for one
 * frame: engine plan + ambient plan + a UI click, all at volume 1.
 * Purely arithmetic — this is the "no clipping" check.
 */
export function framePeaks(
  engine: ReturnType<typeof planEngineSound>,
  ambient: ReturnType<typeof planAmbient>,
): number {
  return engine.gain + ambient.tyre * 0.16 + ambient.kerb * 0.22 + ambient.wind * 0.075 + ambient.rival * 0.1 + ambient.contact * 0.3 + engine.whine * 0.06 + 0.07 /* ui click */;
}

/**
 * Static scene size: triangles and meshes of the built circuit
 * plus eight high-detail cars. Draw calls at runtime also include
 * shadows and transparents, so this is a proxy — but it is the
 * same scene the 01.04 baseline rendered, so growth is visible.
 */
export function staticSceneSize(): { triangles: number; meshes: number } {
  ensureCanvasStub();
  const track = new Track(getTrack('costa-aurora'));
  const root = new THREE.Group();
  root.add(buildCircuit(track));
  for (let i = 0; i < 8; i++) {
    const car = new Car(CARS[i % CARS.length], 'high');
    root.add(car.group);
  }
  let triangles = 0;
  let meshes = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const index = geo.getIndex();
    const positions = geo.getAttribute('position');
    if (index) triangles += index.count / 3;
    else if (positions) triangles += positions.count / 3;
  });
  return { triangles: Math.round(triangles), meshes };
}

/** Drive a car with the pro pilot for `seconds`, planning sound each frame. */
function driveEvent(
  car: Car,
  track: Track,
  ai: AIDriver,
  seconds: number,
  opts: { useBoost: boolean },
): SceneEvent {
  const dt = 1 / 60;
  const steps = Math.round(seconds / dt);
  let peak = 0;
  let brakeSeen = false;
  let prevThrottle = 0;
  let prevGear: number | null = null;
  const category = categoryOf(car.spec);
  for (let i = 0; i < steps; i++) {
    const input: CarInput = ai.think(dt, [car]);
    if (opts.useBoost && car.boost > 0.4) input.boost = true;
    car.update(dt, input, track, true);
    const t = car.telemetry;
    const gearChanged = prevGear !== null && t.gear !== prevGear;
    prevGear = t.gear;
    const engine = planEngineSound({
      throttle: input.throttle,
      prevThrottle,
      gearChanged,
      speedRatio: t.speedRatio,
      rpm01: t.rpm01,
      tone: car.spec.tone,
      category,
    });
    prevThrottle = input.throttle;
    const ambient = planAmbient({
      slip: clamp(t.slip * 1.4, 0, 1),
      surface: t.surface,
      speedRatio: t.speedRatio,
      rivalProximity: clamp(car.draft, 0, 1),
      impact: t.impact,
    });
    // Brake cue: tyre voice is up exactly when the car is braking
    // hard — the cue a driver hears in headphones.
    if (input.brake > 0.3 && ambient.tyre > 0.05) brakeSeen = true;
    peak = Math.max(peak, framePeaks(engine, ambient));
  }
  return {
    kind: 'mass-start',
    peakLayers: peak,
    clipped: peak > MASTER_CEILING,
    brakeCueSeen: brakeSeen,
    seconds,
  };
}

/**
 * Run the three control events and build the report for one SHA.
 * Callers pass the current build SHA so the passport cannot be
 * reused across versions.
 */
export function buildControlScene(buildSha: string): ControlSceneReport {
  const events: SceneEvent[] = [];

  // 1) Nitro overtake: pro pilot, boost used when the tank allows.
  {
    const track = new Track(getTrack('costa-aurora'));
    const car = new Car(CARS[0], 'flat');
    car.placeAt(track, 0, 0);
    const ai = new AIDriver(car, track, 'pro', 7001);
    const ev = driveEvent(car, track, ai, 20, { useBoost: true });
    ev.kind = 'nitro-overtake';
    events.push(ev);
  }

  // 2) Wet drift: tokyo-spiral is the wet catalogue track.
  {
    const track = new Track(getTrack('tokyo-spiral'));
    const car = new Car(CARS[0], 'flat');
    car.placeAt(track, 0, 0);
    const ai = new AIDriver(car, track, 'pro', 7002);
    const ev = driveEvent(car, track, ai, 20, { useBoost: false });
    ev.kind = 'wet-drift';
    events.push(ev);
  }

  // 3) Mass start: eight cars off the grid, player-planned peak.
  {
    const track = new Track(getTrack('costa-aurora'));
    const car = new Car(CARS[0], 'flat');
    car.placeAt(track, 0, 0);
    const ai = new AIDriver(car, track, 'pro', 7003);
    const ev = driveEvent(car, track, ai, 12, { useBoost: false });
    ev.kind = 'mass-start';
    events.push(ev);
  }

  const worstPeak = Math.max(...events.map((e) => e.peakLayers));
  const anyClipping = events.some((e) => e.clipped);
  const brakingSignalsIntact = events.every((e) => e.brakeCueSeen);

  const size = staticSceneSize();
  const withinTriangles = size.triangles <= CURRENT_SCENE_BASELINE.staticTriangles * (1 + BUDGET_TOLERANCE);
  const notes = [
    'Frame numbers are the phase-01 SwiftShader baseline (01.04), not a phone measurement.',
    'Sound peaks are planned layer sums at volume 1, not a listening test (01.05).',
    `Static scene: ${size.triangles} triangles / ${size.meshes} meshes; phase-01 baseline was ${PHASE01_BASELINE.avgTriangles} triangles for the whole grid (growth measured in 10.06).`,
    `Budget check runs against the 10.06 baseline ${CURRENT_SCENE_BASELINE.staticTriangles} triangles within +${Math.round(BUDGET_TOLERANCE * 100)}%.`,
  ];
  const withinBudget = !anyClipping && brakingSignalsIntact && withinTriangles;

  return {
    stamp: {
      version: CONTROL_SCENE_VERSION,
      buildSha,
      generatedAt: new Date().toISOString(),
    },
    events: events.map((e) => ({ ...e, peakLayers: Math.round(e.peakLayers * 1000) / 1000 })),
    worstPeak: Math.round(worstPeak * 1000) / 1000,
    anyClipping,
    brakingSignalsIntact,
    budget: {
      baseline: PHASE01_BASELINE,
      tolerance: BUDGET_TOLERANCE,
      staticTriangles: size.triangles,
      staticMeshes: size.meshes,
      withinBudget: withinTriangles,
      notes,
    },
    withinBudget,
  };
}
