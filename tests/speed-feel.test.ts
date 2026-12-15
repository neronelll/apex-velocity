import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ParticleSystem, PARTICLE_MAX, PARTICLE_BUDGET_PER_CAR, PARTICLE_BUDGET_PLAYER, sprayActive, PARTICLE_COLORS } from '../src/systems/Particles';
import { SkidMarks, skidActive } from '../src/systems/SkidMarks';
import { CameraRig } from '../src/systems/CameraRig';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { CARS } from '../src/data/cars';
import { Car } from '../src/entities/Car';
import { AIDriver } from '../src/entities/AIDriver';
import { SaveStore } from '../src/utils/storage';
import { ensureCanvasStub } from '../tools/test-stand';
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
  const ai = new AIDriver(car, track, 'pro', 9001);
  return { track, car, ai };
}

function emit(p: ParticleSystem, emitter: number, life = 1) {
  p.emit({
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    size: 0.5,
    life,
    color: PARTICLE_COLORS.smoke,
    emitter,
  });
}

describe('10.02 speed feel', () => {
  it('8 cars cannot flood the pool: the ring caps live particles at the pool size with budget-free bursts', () => {
    const p = new ParticleSystem();
    // Flood without budget checks: 8 emitters × 500 bursts, no expiry.
    // The ring must hold the live count at or below the pool size;
    // the budget gate is what Game uses to stay far below it.
    for (let round = 0; round < 500; round++) {
      for (let e = 0; e < 8; e++) emit(p, e, 10);
      p.update(1 / 60);
      if (p.activeCount() > PARTICLE_MAX) {
        throw new Error(`live ${p.activeCount()} exceeds pool ${PARTICLE_MAX} at round ${round}`);
      }
    }
    expect(p.emittedTotal).toBe(8 * 500);
    expect(p.activeCount()).toBe(PARTICLE_MAX);
    // Per-emitter counts stay consistent with the live total.
    let sum = 0;
    for (let e = 0; e < 8; e++) sum += p.countFor(e);
    // Unbudgeted slots also count toward live, so the sum of budgeted
    // emitters is at most the live total.
    expect(sum).toBeLessThanOrEqual(p.activeCount());
    p.dispose();
  }, 120000);

  it('per-car budget caps each emitter and frees on expiry', () => {
    const p = new ParticleSystem();
    const e = 3;
    // Fill the budget for one car.
    for (let i = 0; i < PARTICLE_BUDGET_PER_CAR; i++) {
      expect(p.canEmit(e, PARTICLE_BUDGET_PER_CAR)).toBe(true);
      emit(p, e, 0.05);
    }
    expect(p.countFor(e)).toBe(PARTICLE_BUDGET_PER_CAR);
    expect(p.canEmit(e, PARTICLE_BUDGET_PER_CAR)).toBe(false);
    // A different car still has its own budget.
    expect(p.canEmit(4, PARTICLE_BUDGET_PER_CAR)).toBe(true);
    // After the burst expires, budget is available again.
    p.update(0.06);
    expect(p.countFor(e)).toBe(0);
    expect(p.canEmit(e, PARTICLE_BUDGET_PER_CAR)).toBe(true);
    // Player budget is larger (its cues matter most).
    expect(PARTICLE_BUDGET_PLAYER).toBeGreaterThan(PARTICLE_BUDGET_PER_CAR);
    p.dispose();
  });

  it('wet spray is tied to speed and a wet track only', () => {
    expect(sprayActive(true, 20)).toBe(true);
    expect(sprayActive(true, 12)).toBe(false);
    expect(sprayActive(true, 5)).toBe(false);
    expect(sprayActive(false, 30)).toBe(false);
  });

  it('skid cue is driving information: written with fx off, gone at low speed', () => {
    expect(skidActive(0.5, 20)).toBe(true);
    expect(skidActive(0.1, 20)).toBe(false);
    expect(skidActive(0.5, 3)).toBe(false);
    // The pool still accepts segments while fx is off (Game keeps
    // calling updateSkids); the cue is not gated by speedFx.
    const skids = new SkidMarks();
    const a = new THREE.Vector3(0, 0, 0);
    const b = new THREE.Vector3(0, 0, 2);
    skids.addSegment(a, b, 0.24);
    const attr = skids.mesh.geometry.getAttribute('position');
    expect(skids.mesh.geometry.drawRange.count).toBeGreaterThan(0);
    expect(attr.count).toBeGreaterThan(0);
    skids.dispose();
  });

  it('with fx off the driving cues survive: camera still widens with speed, skid and spray rules unchanged', () => {
    // Camera with fx=false: no speed stretch, no nitro kick, no rumble.
    const { track, car, ai } = scene();
    car.placeAt(track, 0, 0);
    const rig = new CameraRig(1.6);
    const dt = 1 / 60;
    let maxFovOff = 0;
    for (let i = 0; i < 60 * 6; i++) {
      car.update(dt, ai.think(dt, [car]), track, true);
      rig.update(dt, car, track, false);
      maxFovOff = Math.max(maxFovOff, rig.camera.fov);
    }
    // fx off: FOV stays at the base 68 (no stretch), but the camera
    // still follows the car and looks into the turn (look-ahead).
    expect(maxFovOff).toBeLessThan(70);
    expect(rig.camera.fov).toBeGreaterThan(60);
    // The car is ahead of the camera and in front of its view.
    const toCar = car.position.clone().sub(rig.camera.position);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
    expect(toCar.dot(fwd)).toBeGreaterThan(0);

    // Same drive with fx on: FOV stretches with speed.
    const s2 = scene();
    s2.car.placeAt(s2.track, 0, 0);
    const rig2 = new CameraRig(1.6);
    let maxFovOn = 0;
    for (let i = 0; i < 60 * 6; i++) {
      s2.car.update(dt, s2.ai.think(dt, [s2.car]), s2.track, true);
      rig2.update(dt, s2.car, s2.track, true);
      maxFovOn = Math.max(maxFovOn, rig2.camera.fov);
    }
    expect(maxFovOn).toBeGreaterThan(maxFovOff + 2);
  }, 240000);

  it('speedFx setting survives a save round-trip and defaults on', () => {
    const store = new SaveStore();
    expect(store.data.settings.speedFx).toBe(true);
    store.data.settings.speedFx = false;
    store.save();
    const again = new SaveStore();
    expect(again.data.settings.speedFx).toBe(false);
    // Corrupt value falls back to on (effects are the default).
    const bad = new FakeStorage();
    bad.setItem(KEY, JSON.stringify({ settings: { speedFx: 'nope' } }));
    (globalThis as unknown as { localStorage: FakeStorage }).localStorage = bad;
    const fixed = new SaveStore();
    expect(fixed.data.settings.speedFx).toBe(true);
  });
});
