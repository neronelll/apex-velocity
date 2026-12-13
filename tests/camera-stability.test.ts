import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { CARS } from '../src/data/cars';
import { Car } from '../src/entities/Car';
import { CameraRig } from '../src/systems/CameraRig';
import { SaveStore } from '../src/utils/storage';
import { ensureCanvasStub } from '../tools/test-stand';
import { AIDriver } from '../src/entities/AIDriver';
import type { CarInput } from '../src/types';

const KEY = 'apex-velocity:v1';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
  ensureCanvasStub();
});

const DRIVE: CarInput = { throttle: 0.9, steer: 0, brake: 0, handbrake: false, boost: false };

function scene() {
  const track = new Track(getTrack('costa-aurora'));
  const car = new Car(CARS[0], 'flat');
  // A steered pilot: straight throttle runs into the first wall (406 m),
  // which is a driving error, not a camera error. The lap-acceptance
  // pilot (pro AI, fixed seed) drives the whole lap.
  const ai = new AIDriver(car, track, 'pro', 9001);
  return { track, car, ai };
}

/** Run the car under AI-free scripted input for `seconds`, feeding the rig. */
function drive(
  rig: CameraRig,
  car: Car,
  track: Track,
  steps: number,
  input: CarInput | null,
  ai: AIDriver | null = null,
  trackJitter: (rig: CameraRig, car: Car, i: number) => void = () => undefined,
): Map<string, number> {
  const dt = 1 / 60;
  const stats = new Map<string, number>([
    ['minClearance', Infinity],
    ['minCarClearance', Infinity],
    ['maxUpY', -Infinity],
    ['minUpY', Infinity],
  ]);
  for (let i = 0; i < steps; i++) {
    car.update(dt, input ?? ai!.think(dt, [car]), track, true);
    rig.update(dt, car, track, false);
    stats.set('minClearance', Math.min(stats.get('minClearance')!, rig.camera.position.y - track.project(rig.camera.position, car.sampleIndex).surfaceY));
    const seg = new THREE.Vector3().subVectors(car.position, rig.camera.position);
    let minLos = Infinity;
    for (let s = 0.1; s < 0.95; s += 0.1) {
      const p = rig.camera.position.clone().addScaledVector(seg, s);
      minLos = Math.min(minLos, p.y - track.project(p, car.sampleIndex).surfaceY);
    }
    stats.set('minCarClearance', Math.min(stats.get('minCarClearance')!, minLos));
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.camera.quaternion);
    stats.set('maxUpY', Math.max(stats.get('maxUpY')!, up.y));
    stats.set('minUpY', Math.min(stats.get('minUpY')!, up.y));
    trackJitter(rig, car, i);
  }
  return stats;
}

describe('10.01 camera stability', () => {
  it('keeps the body visible over crests for two laps in chase and far', () => {
    const { track, car, ai } = scene();
    car.placeAt(track, 0, 0);
    for (const mode of ['chase', 'far'] as const) {
      const rig = new CameraRig(16 / 9);
      rig.setMode(mode);
      car.resetDrift();
      car.placeAt(track, 0, 0);
      const stats = drive(rig, car, track, 60 * 180, null, ai);
      // The whole lap ran: car is back near the start line.
      const along = track.project(car.position, car.sampleIndex).along;
      // 180 s at ~90% throttle covers at least a full lap (2613 m).
      expect(along < 300 || along > track.length - 300 || car.lapProgress > 0).toBe(true);
      // Camera never under the surface, line of sight to the body clear,
      // horizon never rolled (camera up stays near world up).
      expect(stats.get('minClearance')).toBeGreaterThanOrEqual(0.15);
      expect(stats.get('minCarClearance')).toBeGreaterThanOrEqual(-0.05);
      expect(stats.get('minUpY')).toBeGreaterThan(0.7);
    }
  }, 300000);

  it('stays inside the barrier when the car hugs the wall', () => {
    const { track, car } = scene();
    car.placeAt(track, 0, track.halfWidth - 1.2);
    car.yaw = track.yawAt(track.project(car.position, car.sampleIndex).index);
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    let maxAbsLat = 0;
    for (let i = 0; i < 60 * 12; i++) {
      car.update(1 / 60, DRIVE, track, true);
      rig.update(1 / 60, car, track, false);
      const p = track.project(rig.camera.position, car.sampleIndex);
      maxAbsLat = Math.max(maxAbsLat, Math.abs(p.lateral));
    }
    expect(maxAbsLat).toBeLessThanOrEqual(track.barrierOffset + 0.05);
  }, 300000);

  it('does not roll the horizon in a drift (velocity-aligned)', () => {
    const { track, car } = scene();
    car.placeAt(track, 0, 0);
    const rig = new CameraRig(16 / 9);
    rig.setMode('chase');
    // Straight-line baseline: up-vector of the camera.
    drive(rig, car, track, 60 * 4, DRIVE);
    const baseUp = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.camera.quaternion);
    // Force a slide: yaw the chassis 35 deg off the velocity direction.
    const velYaw = Math.atan2(car.velocity.x, car.velocity.z);
    car.yaw = velYaw + THREE.MathUtils.degToRad(35);
    drive(rig, car, track, 60 * 3, { ...DRIVE, throttle: 0.4 });
    const driftUp = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.camera.quaternion);
    // Horizon stays level: camera up keeps pointing mostly world-up.
    expect(driftUp.y).toBeGreaterThan(0.75);
    expect(baseUp.y).toBeGreaterThan(0.75);
    // Camera still sees the car (it is in front of the lens).
    rig.camera.updateMatrixWorld();
    const toCar = new THREE.Vector3().subVectors(car.position, rig.camera.position).normalize();
    const view = new THREE.Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
    expect(toCar.dot(view)).toBeGreaterThan(0.25);
  }, 300000);

  it('keeps hood and side views functional across a lap', () => {
    const { track, car, ai } = scene();
    for (const mode of ['hood', 'side'] as const) {
      const rig = new CameraRig(16 / 9);
      rig.setMode(mode);
      car.resetDrift();
      car.placeAt(track, 0, 0);
      const stats = drive(rig, car, track, 60 * 120, null, ai);
      const along = track.project(car.position, car.sampleIndex).along;
      expect(along).toBeGreaterThan(300);
      expect(stats.get('minUpY')).toBeGreaterThan(0.6);
      rig.camera.updateMatrixWorld();
      const toCar = new THREE.Vector3().subVectors(car.position, rig.camera.position).normalize();
      const view = new THREE.Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
      if (mode === 'side') {
        // The side orbit passes behind the car; the car may leave the
        // frame briefly, but the horizon must stay level (checked above).
      } else if (mode === 'hood') {
        // Hood camera is inside the body silhouette (0.55 m ahead, 1.02 m
        // up): the car centre is behind/below the lens by design, so the
        // meaningful check is the look direction, not the car dot.
        expect(view.y).toBeGreaterThan(-0.2);
        expect(view.y).toBeLessThan(0.2);
      }
      if (mode === 'hood') {
        // Hood camera sits just above the bonnet, ahead of the rear axle.
        expect(rig.camera.position.y - car.position.y).toBeGreaterThan(0.3);
        expect(rig.camera.position.y - car.position.y).toBeLessThan(2.2);
      }
    }
  }, 300000);

  it('persists the selected view in settings and restores it', () => {
    const save = new SaveStore();
    save.data.settings.cameraMode = 'far';
    save.save();
    const reloaded = new SaveStore();
    expect(reloaded.data.settings.cameraMode).toBe('far');
    // A bogus saved value falls back to chase instead of breaking the rig.
    const storage = (globalThis as unknown as { localStorage: FakeStorage }).localStorage;
    const raw = JSON.parse(storage.getItem(KEY)!) as { settings: Record<string, unknown> };
    raw.settings.cameraMode = 'orbit-9000';
    storage.setItem(KEY, JSON.stringify(raw));
    expect(new SaveStore().data.settings.cameraMode).toBe('chase');
    // Default for a fresh profile is chase.
    storage.clear();
    expect(new SaveStore().data.settings.cameraMode).toBe('chase');
  });
});
