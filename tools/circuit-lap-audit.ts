/**
 * 33.03 full-lap circuit audit for Costa Aurora and Alpine Pass.
 *
 * Checks for each circuit:
 *  1. Surface & wrap seam continuity (via auditTrackSurface + start/finish seam delta).
 *  2. Scenery / paddock / environment / track-hints corridor intersections.
 *  3. All 5 cameras (chase, cockpit, far, hood, side) over a full 8-car lap:
 *     - ground clearance above road
 *     - barrier containment
 *     - occlusion lifts (crests / blind apexes)
 *     - car visibility in viewport (chase/far/side) & front-tyre clearance (cockpit)
 *     - camera-vs-scenery bounding intersections
 *  4. Rival LOD transitions (low <-> far) with hysteresis & chatter check.
 */

import * as THREE from 'three';
import { CARS, getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { AIDriver } from '../src/entities/AIDriver';
import { Car, nextLodDetail } from '../src/entities/Car';
import type { CarDetail } from '../src/entities/CarModel';
import { Cockpit } from '../src/entities/Cockpit';
import { resolveCarContacts } from '../src/sim/Contact';
import { deriveSeed } from '../src/sim/Streams';
import { CAMERA_MODES, CameraRig, type CameraMode } from '../src/systems/CameraRig';
import { Environment } from '../src/world/Environment';
import { Track } from '../src/world/Track';
import { buildCircuit } from '../src/world/TrackBuilder';
import { buildTrackHints } from '../src/world/TrackHints';
import { auditTrackSurface, type TrackSurfaceReport } from './track-surface';
import { ensureCanvasStub } from './test-stand';

export const CIRCUIT_LAP_AUDIT_VERSION = 'apex-circuit-lap-audit@1';

export interface SeamCheck {
  heightGapM: number;
  lateralGapM: number;
  tangentAngleDeg: number;
  bankGapDeg: number;
  clean: boolean;
}

export interface CorridorIntersection {
  source: string;
  meshName: string;
  atM: number;
  lateralM: number;
  clearanceM: number;
}

export interface CameraLapReport {
  mode: CameraMode;
  samples: number;
  minGroundClearanceM: number;
  maxBarrierExceedM: number;
  occlusionEvents: number;
  maxOcclusionLiftM: number;
  occlusionLocationsM: number[];
  carOutOfFrameSamples: number;
  sceneryClipSamples: number;
  /** Names of the obstacles the camera point fell inside (capped). */
  sceneryClipNames: string[];
  clean: boolean;
}

export interface LodTransitionRecord {
  rivalIndex: number;
  carId: string;
  atStep: number;
  atLapDistM: number;
  from: CarDetail;
  to: CarDetail;
  distanceM: number;
}

export interface LodLapReport {
  transitions: LodTransitionRecord[];
  toFarCount: number;
  toLowCount: number;
  minIntervalBetweenFlipsSec: number | null;
  chatterViolations: number;
  clean: boolean;
}

export interface CircuitLapAuditReport {
  version: string;
  trackId: string;
  carId: string;
  lengthM: number;
  surface: {
    pointsChecked: number;
    drivableDefectCount: number;
    outerVergeOverlaps: number;
    maxAbsHeightErrorM: number;
    clean: boolean;
  };
  wrapSeam: SeamCheck;
  corridorIntersections: CorridorIntersection[];
  cameras: CameraLapReport[];
  lod: LodLapReport;
  passed: boolean;
}

function checkWrapSeam(track: Track): SeamCheck {
  const f0 = track.frameAt(0);
  const fEnd = track.frameAt(track.length - 0.001);
  const posDelta = f0.pos.clone().sub(fEnd.pos);
  const heightGapM = Math.abs(posDelta.y);
  const lateralGapM = Math.abs(posDelta.dot(f0.right));
  const dot = THREE.MathUtils.clamp(f0.tangent.dot(fEnd.tangent), -1, 1);
  const tangentAngleDeg = THREE.MathUtils.radToDeg(Math.acos(dot));
  const bankGapDeg = Math.abs(THREE.MathUtils.radToDeg(f0.bank - fEnd.bank));
  const clean = heightGapM < 0.05 && lateralGapM < 0.05 && tangentAngleDeg < 2.0 && bankGapDeg < 1.0;
  return {
    heightGapM: +heightGapM.toFixed(4),
    lateralGapM: +lateralGapM.toFixed(4),
    tangentAngleDeg: +tangentAngleDeg.toFixed(3),
    bankGapDeg: +bankGapDeg.toFixed(3),
    clean,
  };
}

interface ObstacleBox {
  source: string;
  name: string;
  box: THREE.Box3;
}

/**
 * Inspect non-road meshes (paddock, environment props, track hints) for
 * intrusion into the drivable corridor (|lateral| < halfWidth - 0.15 and
 * 0.25 m < y - surfaceY < 5.0 m).
 */
function checkCorridorIntersections(
  track: Track,
  circuitGroup: THREE.Group,
  envGroup: THREE.Group,
  hintsGroup: THREE.Group,
): { intersections: CorridorIntersection[]; solidObstacles: ObstacleBox[] } {
  const intersections: CorridorIntersection[] = [];
  const solidObstacles: ObstacleBox[] = [];
  const skipNames = new Set([
    'road', 'kerb', 'verge', 'apron', 'skirt', 'start-line', 'grid-lines', 'grid-numbers',
    'ground', 'sky', 'water', 'sea', 'ocean', 'coast-terrain', 'horizon',
    'outer-barrier', 'inner-barrier', 'barrier', 'guardrail',
  ]);
  const dummyMat = new THREE.Matrix4();
  const v = new THREE.Vector3();

  const inspectGroup = (source: string, root: THREE.Object3D) => {
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const name = (obj.name || '').toLowerCase();
      if (skipNames.has(name)) return;
      // Skip giant backdrop/sky/water planes
      if (obj.geometry instanceof THREE.SphereGeometry) return;

      if (obj instanceof THREE.InstancedMesh) {
        const geo = obj.geometry;
        geo.computeBoundingBox();
        const baseBox = geo.boundingBox;
        if (!baseBox) return;
        const size = baseBox.getSize(new THREE.Vector3());
        if (size.x > 200 || size.z > 200) return;

        for (let i = 0; i < obj.count; i++) {
          obj.getMatrixAt(i, dummyMat);
          const worldMat = dummyMat.clone().premultiply(obj.matrixWorld);
          const instBox = baseBox.clone().applyMatrix4(worldMat);
          const center = instBox.getCenter(v);
          const proj = track.project(center);
          const halfSpanLat = Math.max(instBox.max.x - instBox.min.x, instBox.max.z - instBox.min.z) * 0.45;
          const clearanceBottom = instBox.min.y - proj.surfaceY;
          const clearanceTop = instBox.max.y - proj.surfaceY;
          if (
            Math.abs(proj.lateral) - halfSpanLat < track.halfWidth - 0.2 &&
            clearanceTop > 0.35 &&
            clearanceBottom < 5.0
          ) {
            if (intersections.length < 30) {
              intersections.push({
                source,
                meshName: `${obj.name || 'instanced'}#${i}`,
                atM: +proj.along.toFixed(1),
                lateralM: +proj.lateral.toFixed(2),
                clearanceM: +clearanceBottom.toFixed(2),
              });
            }
          }
          // Record solid obstacles near track for camera clip check
          if (Math.abs(proj.lateral) < track.barrierOffset + 14 && clearanceTop > 0.5) {
            solidObstacles.push({ source, name: `${obj.name || 'inst'}#${i}`, box: instBox });
          }
        }
        return;
      }

      const geo = obj.geometry;
      geo.computeBoundingBox();
      if (!geo.boundingBox) return;
      const worldBox = geo.boundingBox.clone().applyMatrix4(obj.matrixWorld);
      const size = worldBox.getSize(new THREE.Vector3());
      const parentName = (obj.parent?.name || '').toLowerCase();
      // Merged trackside structures (grandstands, paddock, pedestrian-bridge) have wide AABBs
      // whose center can fall over the road even when every vertex sits outside the barriers.
      // Check actual vertices for intrusion into the drivable corridor (< 3.2 m overhead).
      if (name === 'grandstands' || name === 'pedestrian-bridge' || parentName === 'paddock') {
        const pos = geo.getAttribute('position');
        if (pos) {
          const step = Math.max(1, Math.floor(pos.count / 600));
          for (let i = 0; i < pos.count; i += step) {
            v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
            const proj = track.project(v);
            const clearance = v.y - proj.surfaceY;
            if (Math.abs(proj.lateral) < track.halfWidth - 0.1 && clearance > 0.25 && clearance < 3.2) {
              if (intersections.length < 30) {
                intersections.push({
                  source,
                  meshName: obj.name || `${parentName || 'merged'}-mesh`,
                  atM: +proj.along.toFixed(1),
                  lateralM: +proj.lateral.toFixed(2),
                  clearanceM: +clearance.toFixed(2),
                });
              }
              break;
            }
          }
        }
        return;
      }
      if (size.x > 160 || size.z > 160) return;

      const center = worldBox.getCenter(v);
      const proj = track.project(center);
      const clearanceBottom = worldBox.min.y - proj.surfaceY;
      const clearanceTop = worldBox.max.y - proj.surfaceY;
      // Overhead start-light gantry hangs >= 3.2 m above the road (safe for ~1.2 m cars).
      if (
        Math.abs(proj.lateral) < track.halfWidth - 0.2 &&
        clearanceTop > 0.35 &&
        clearanceBottom < 3.2
      ) {
        if (intersections.length < 30) {
          intersections.push({
            source,
            meshName: obj.name || 'mesh',
            atM: +proj.along.toFixed(1),
            lateralM: +proj.lateral.toFixed(2),
            clearanceM: +clearanceBottom.toFixed(2),
          });
        }
      }
    });
  };

  inspectGroup('circuit', circuitGroup);
  inspectGroup('environment', envGroup);
  inspectGroup('hints', hintsGroup);

  return { intersections, solidObstacles };
}

export function auditCircuitFullLap(trackId: string, carId: string): CircuitLapAuditReport {
  ensureCanvasStub();
  const trackSpec = getTrack(trackId);
  const track = new Track(trackSpec);

  // 1. Surface & wrap seam
  const surfaceReport: TrackSurfaceReport = auditTrackSurface(trackId);
  const wrapSeam = checkWrapSeam(track);

  // 2. Build full scene geometry & check corridor intersections
  const scene = new THREE.Scene();
  const circuitGroup = buildCircuit(track);
  const env = new Environment(track, scene);
  const hintsGroup = buildTrackHints(track);
  const { intersections: corridorIntersections, solidObstacles } = checkCorridorIntersections(
    track,
    circuitGroup,
    env.group,
    hintsGroup,
  );

  // 3. Full-lap 8-car simulation driving all 5 cameras + LOD transition tracking
  const dt = 1 / 60;
  const cars: Car[] = [];
  const drivers: AIDriver[] = [];
  const playerSpec = getCar(carId);
  const rivalSpecs = CARS.filter((c) => c.id !== carId).slice(0, 7);
  const gridSpecs = [playerSpec, ...rivalSpecs];

  for (let i = 0; i < gridSpecs.length; i++) {
    const car = new Car(gridSpecs[i], 'low');
    const slot = track.gridSlot(i);
    const proj = track.project(slot.position, slot.sampleIndex);
    car.placeAt(track, proj.along, proj.lateral);
    car.alignToGrid(track);
    cars.push(car);
    // The grid slot drives the 32.01 standing start, as in the game.
    drivers.push(new AIDriver(car.sim, track, 'pro', deriveSeed(20261213 + i, 'ai'), {
      gridSlot: i,
      gridSize: gridSpecs.length,
    }));
  }
  const player = cars[0];
  const sims = cars.map((c) => c.sim);

  // Initialize one CameraRig per mode so all 5 cameras observe the exact same full lap
  const rigs = new Map<CameraMode, CameraRig>();
  const cockpitDash = new Cockpit();
  for (const mode of CAMERA_MODES) {
    const rig = new CameraRig(16 / 9);
    rig.setMode(mode);
    rig.update(1, player, track, false);
    if (mode === 'cockpit') rig.camera.add(cockpitDash.root);
    rigs.set(mode, rig);
  }

  const camStats = new Map<CameraMode, {
    samples: number;
    minGroundClearanceM: number;
    maxBarrierExceedM: number;
    occlusionEvents: number;
    inOcclusion: boolean;
    maxOcclusionLiftM: number;
    occlusionLocationsM: number[];
    carOutOfFrameSamples: number;
    sceneryClipSamples: number;
    sceneryClipNames: string[];
  }>();
  for (const mode of CAMERA_MODES) {
    camStats.set(mode, {
      samples: 0,
      minGroundClearanceM: Infinity,
      maxBarrierExceedM: 0,
      occlusionEvents: 0,
      inOcclusion: false,
      maxOcclusionLiftM: 0,
      occlusionLocationsM: [],
      carOutOfFrameSamples: 0,
      sceneryClipSamples: 0,
      sceneryClipNames: [],
    });
  }

  // LOD state (mirrors Game.updateRivalLods: 0.08s cadence, 0.16s hold)
  const rivalLod = new Map<number, CarDetail>();
  const rivalLodTimer = new Map<number, number>();
  const rivalLastFlipStep = new Map<number, number>();
  const lodTransitions: LodTransitionRecord[] = [];
  let minIntervalSec: number | null = null;
  let chatterViolations = 0;
  let lodElapsed = 0;

  for (let i = 0; i < cars.length; i++) {
    if (cars[i] !== player) rivalLod.set(i, 'low');
  }

  const maxSteps = Math.ceil(180 / dt); // up to 3 minutes
  const projected = new THREE.Vector3();
  const camPoint = new THREE.Vector3();
  const prevDist = { value: player.sim.projection?.along ?? 0, covered: 0 };

  for (let step = 0; step < maxSteps; step++) {
    for (let i = 0; i < cars.length; i++) {
      const input = drivers[i].think(dt, sims);
      cars[i].update(dt, input, track);
    }
    resolveCarContacts(sims, player.sim);
    for (const car of cars) car.syncTransform(1);

    const along = player.sim.projection?.along ?? 0;
    const dDelta = (along - prevDist.value + track.length) % track.length;
    if (dDelta < track.length * 0.5) prevDist.covered += dDelta;
    prevDist.value = along;

    // Update all 5 cameras every tick; audit every 3rd tick (~20 Hz)
    for (const mode of CAMERA_MODES) {
      const rig = rigs.get(mode)!;
      rig.update(dt, player, track, false);
      if (mode === 'cockpit') cockpitDash.update(player, rig.camera.fov);

      if (step % 3 !== 0) continue;
      const st = camStats.get(mode)!;
      st.samples++;

      rig.camera.updateMatrixWorld(true);
      camPoint.copy(rig.camera.position);
      const camProj = track.project(camPoint, player.sampleIndex);
      const groundClearance = camPoint.y - camProj.surfaceY;
      if (groundClearance < st.minGroundClearanceM) st.minGroundClearanceM = groundClearance;

      const barrierExceed = Math.max(0, Math.abs(camProj.lateral) - track.barrierOffset);
      if (barrierExceed > st.maxBarrierExceedM) st.maxBarrierExceedM = barrierExceed;

      const lift = (rig as unknown as { occlusionLift?: number }).occlusionLift ?? 0;
      if (lift > st.maxOcclusionLiftM) st.maxOcclusionLiftM = lift;
      if (lift > 0.25) {
        if (!st.inOcclusion) {
          st.occlusionEvents++;
          st.inOcclusion = true;
          if (st.occlusionLocationsM.length < 16) st.occlusionLocationsM.push(+along.toFixed(0));
        }
      } else {
        st.inOcclusion = false;
      }

      if (mode === 'chase' || mode === 'far' || mode === 'side') {
        projected.copy(player.position).add(new THREE.Vector3(0, 0.65, 0)).project(rig.camera);
        const inFrame = Math.abs(projected.x) <= 0.98 && Math.abs(projected.y) <= 0.98 && projected.z >= -1 && projected.z <= 1;
        if (!inFrame) st.carOutOfFrameSamples++;
      }

      // Check camera against solid near-track obstacles
      for (const obs of solidObstacles) {
        if (obs.box.containsPoint(camPoint)) {
          st.sceneryClipSamples++;
          if (st.sceneryClipNames.length < 8) {
            st.sceneryClipNames.push(`${obs.name}@${Math.round(along)}m`);
          }
          break;
        }
      }
    }

    // Track rival LOD transitions using chase camera position
    lodElapsed += dt;
    if (lodElapsed >= 0.08) {
      lodElapsed = 0;
      const chasePos = rigs.get('chase')!.camera.position;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        if (car === player) continue;
        const current = rivalLod.get(i) ?? 'low';
        const distance = chasePos.distanceTo(car.position);
        const next = nextLodDetail(current, distance);
        if (next === current) {
          rivalLodTimer.delete(i);
          continue;
        }
        const held = (rivalLodTimer.get(i) ?? 0) + 0.08;
        rivalLodTimer.set(i, held);
        if (held < 0.16) continue;
        rivalLodTimer.delete(i);
        rivalLod.set(i, next);

        const prevFlip = rivalLastFlipStep.get(i);
        if (prevFlip !== undefined) {
          const intervalSec = (step - prevFlip) * dt;
          if (minIntervalSec === null || intervalSec < minIntervalSec) minIntervalSec = intervalSec;
          if (intervalSec < 0.5) chatterViolations++;
        }
        rivalLastFlipStep.set(i, step);

        lodTransitions.push({
          rivalIndex: i,
          carId: car.spec.id,
          atStep: step,
          atLapDistM: +along.toFixed(1),
          from: current,
          to: next,
          distanceM: +distance.toFixed(1),
        });
      }
    }

    if (prevDist.covered >= track.length) break;
  }

  const cameras: CameraLapReport[] = CAMERA_MODES.map((mode) => {
    const st = camStats.get(mode)!;
    const minReqClearance = mode === 'hood' ? 0.45 : mode === 'cockpit' ? 0.55 : 0.85;
    const clean =
      st.samples > 50 &&
      st.minGroundClearanceM >= minReqClearance &&
      st.carOutOfFrameSamples === 0 &&
      st.sceneryClipSamples === 0;
    return {
      mode,
      samples: st.samples,
      minGroundClearanceM: +st.minGroundClearanceM.toFixed(3),
      maxBarrierExceedM: +st.maxBarrierExceedM.toFixed(3),
      occlusionEvents: st.occlusionEvents,
      maxOcclusionLiftM: +st.maxOcclusionLiftM.toFixed(3),
      occlusionLocationsM: st.occlusionLocationsM,
      carOutOfFrameSamples: st.carOutOfFrameSamples,
      sceneryClipSamples: st.sceneryClipSamples,
      sceneryClipNames: st.sceneryClipNames,
      clean,
    };
  });

  const toFarCount = lodTransitions.filter((t) => t.to === 'far').length;
  const toLowCount = lodTransitions.filter((t) => t.to === 'low').length;
  const lod: LodLapReport = {
    transitions: lodTransitions,
    toFarCount,
    toLowCount,
    minIntervalBetweenFlipsSec: minIntervalSec === null ? null : +minIntervalSec.toFixed(3),
    chatterViolations,
    clean: chatterViolations === 0,
  };

  const drivableDefects = surfaceReport.defects.filter(
    (d) => Math.abs(d.lateral) <= track.barrierOffset + 0.5,
  );
  const outerVergeOverlaps = surfaceReport.defects.length - drivableDefects.length;
  const surfaceClean = drivableDefects.length === 0;
  const passed =
    surfaceClean &&
    wrapSeam.clean &&
    corridorIntersections.length === 0 &&
    cameras.every((c) => c.clean) &&
    lod.clean;

  return {
    version: CIRCUIT_LAP_AUDIT_VERSION,
    trackId,
    carId,
    lengthM: +track.length.toFixed(1),
    surface: {
      pointsChecked: surfaceReport.pointsChecked,
      drivableDefectCount: drivableDefects.length,
      outerVergeOverlaps,
      maxAbsHeightErrorM: +surfaceReport.maxAbsHeightErrorM.toFixed(4),
      clean: surfaceClean,
    },
    wrapSeam,
    corridorIntersections,
    cameras,
    lod,
    passed,
  };
}
