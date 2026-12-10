/** Chase / hood / far camera with speed FOV, shake and smoothing. */

import * as THREE from 'three';
import type { Car } from '../entities/Car';
import type { Track } from '../world/Track';
import { clamp, damp } from '../utils/math';

export type CameraMode = 'chase' | 'far' | 'hood' | 'side';

export const CAMERA_MODES: CameraMode[] = ['chase', 'far', 'hood', 'side'];

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  private shake = 0;
  private lookTarget = new THREE.Vector3();
  private smoothedSteer = 0;
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private baseFov = 68;
  private fovKick = 0;
  private orbit = 0;
  private initialized = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.5, 2200);
    this.camera.position.set(0, 8, -16);
  }

  cycle(): CameraMode {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
    this.initialized = false;
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.initialized = false;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  update(dt: number, car: Car, track: Track, fx = true): void {
    const speedRatio = clamp(car.telemetry.speedKmh / 320, 0, 1);
    // Look-ahead: steer input + upcoming curvature point the camera into the turn.
    this.smoothedSteer = damp(this.smoothedSteer, clamp(car.telemetry.steer ?? 0, -1, 1), 8, dt);
    const curveBias = clamp((car.telemetry.curvatureAhead ?? 0) * 90, -1, 1);
    const lookBias = clamp(this.smoothedSteer * 0.7 + curveBias * 0.5, -1.2, 1.2);
    const forward = car.forward();
    this.orbit += dt * 0.12;

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;
    let followLambda = 7;
    let lookAhead = 8;

    switch (this.mode) {
      case 'hood': {
        desiredPos = car.position.clone().addScaledVector(forward, 0.55).add(new THREE.Vector3(0, 1.02, 0));
        desiredLook = car.position.clone().addScaledVector(forward, 24).add(new THREE.Vector3(0, 1.05, 0));
        followLambda = 26;
        lookAhead = 24;
        break;
      }
      case 'far': {
        desiredPos = car.position
          .clone()
          .addScaledVector(forward, -12.5)
          .add(new THREE.Vector3(0, 5.6, 0));
        desiredLook = car.position.clone().addScaledVector(forward, lookAhead).add(new THREE.Vector3(0, 1.4, 0));
        followLambda = 5;
        break;
      }
      case 'side': {
        const right = car.right();
        const angle = this.orbit;
        const radius = 11 + speedRatio * 3;
        desiredPos = car.position
          .clone()
          .addScaledVector(forward, Math.cos(angle) * radius)
          .addScaledVector(right, Math.sin(angle) * radius)
          .add(new THREE.Vector3(0, 3.2, 0));
        desiredLook = car.position.clone().add(new THREE.Vector3(0, 1, 0));
        followLambda = 4;
        break;
      }
      default: {
        const rightV = car.right();
        desiredPos = car.position
          .clone()
          .addScaledVector(forward, -7.4 - speedRatio * 1.6)
          .addScaledVector(rightV, -lookBias * 1.1)
          .add(new THREE.Vector3(0, 2.7 + speedRatio * 0.35, 0));
        desiredLook = car.position
          .clone()
          .addScaledVector(forward, 7 + speedRatio * 6)
          .addScaledVector(rightV, lookBias * 3.2)
          .add(new THREE.Vector3(0, 1.2, 0));
        followLambda = 9;
        break;
      }
    }

    // Keep the camera above the road surface.
    const proj = track.project(desiredPos, car.sampleIndex);
    const minY = proj.surfaceY + (this.mode === 'hood' ? 0.55 : 1.1);
    if (desiredPos.y < minY) desiredPos.y = minY;

    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(desiredLook);
      this.initialized = true;
    }

    this.currentPos.x = damp(this.currentPos.x, desiredPos.x, followLambda, dt);
    this.currentPos.y = damp(this.currentPos.y, desiredPos.y, followLambda * 0.85, dt);
    this.currentPos.z = damp(this.currentPos.z, desiredPos.z, followLambda, dt);

    this.lookTarget.copy(desiredLook);
    this.currentLook.x = damp(this.currentLook.x, this.lookTarget.x, 9, dt);
    this.currentLook.y = damp(this.currentLook.y, this.lookTarget.y, 9, dt);
    this.currentLook.z = damp(this.currentLook.z, this.lookTarget.z, 9, dt);

    // Shake from impacts and from raw speed.
    this.shake = Math.max(0, this.shake - dt * 1.9);
    const rumble = fx ? speedRatio * 0.035 + this.shake * 0.5 : 0;
    const t = performance.now() * 0.001;
    const sx = Math.sin(t * 41.3) * rumble * 0.6;
    const sy = Math.cos(t * 37.7) * rumble * 0.5;

    this.camera.position.copy(this.currentPos).add(new THREE.Vector3(sx, sy, 0));
    this.camera.lookAt(this.currentLook);

    // FOV kick only while nitro is on (plus the steady speed stretch).
    const nitroOn = fx && car.telemetry.boostActive;
    this.fovKick = damp(this.fovKick, nitroOn ? 1 : 0, nitroOn ? 6 : 3, dt);
    const targetFov = this.baseFov + (fx ? speedRatio * 10 : 0) + this.fovKick * 9 + (this.mode === 'hood' ? 5 : 0);
    this.camera.fov = damp(this.camera.fov, targetFov, 4, dt);
    this.camera.updateProjectionMatrix();
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Place the camera for a slow orbit around a parked car (menu use). */
  orbitCar(car: Car, dt: number, radius = 9, height = 3): void {
    this.orbit += dt * 0.35;
    const pos = car.position
      .clone()
      .add(new THREE.Vector3(Math.cos(this.orbit) * radius, height, Math.sin(this.orbit) * radius));
    this.camera.position.lerp(pos, clamp(dt * 4, 0, 1));
    this.camera.lookAt(car.position.clone().add(new THREE.Vector3(0, 0.7, 0)));
    this.camera.fov = damp(this.camera.fov, 42, 3, dt);
    this.camera.updateProjectionMatrix();
  }
}
