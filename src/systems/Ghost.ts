/** Ghost car: records the player's best lap and replays it as a translucent car. */

import * as THREE from 'three';
import type { CarSpec } from '../types';
import { Car } from '../entities/Car';
import { GHOST_STEP, type GhostData } from '../utils/storage';

/** Records a lap at a fixed sample rate. */
export class GhostRecorder {
  private samples: number[] = [];
  private timer = 0;

  start(): void {
    this.samples = [];
    this.timer = 0;
  }

  /** Call every frame while a lap is running. */
  update(dt: number, x: number, y: number, z: number, yaw: number): void {
    this.timer += dt;
    if (this.timer < GHOST_STEP) return;
    this.timer -= GHOST_STEP;
    this.samples.push(
      Math.round(x * 10) / 10,
      Math.round(y * 10) / 10,
      Math.round(z * 10) / 10,
      Math.round(yaw * 100) / 100,
    );
  }

  /** Snapshot of the recorded lap, or null when nothing useful was recorded. */
  finish(lapTime: number, carId: string): GhostData | null {
    if (this.samples.length < 4 * 8) return null;
    return { lapTime: Math.round(lapTime), carId, samples: this.samples.slice() };
  }

  get sampleCount(): number {
    return this.samples.length / 4;
  }
}

/** Plays back a recorded lap. */
export class GhostCar {
  readonly car: Car;
  private samples: number[];
  private time = 0;
  private duration = 0;
  private visible = false;
  private material: THREE.MeshBasicMaterial;

  constructor(spec: CarSpec, data: GhostData | null) {
    const ghostSpec: CarSpec = { ...spec, bodyColor: 0x66f0ff };
    this.car = new Car(ghostSpec, 'low');
    this.samples = data ? data.samples : [];
    this.duration = data ? data.lapTime / 1000 : 0;

    this.material = new THREE.MeshBasicMaterial({
      color: 0x66f0ff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.car.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material) => material.dispose());
        mesh.material = this.material;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });
    this.car.group.visible = false;
  }

  get hasData(): boolean {
    return this.samples.length >= 32;
  }

  get active(): boolean {
    return this.visible;
  }

  reset(): void {
    this.time = 0;
    this.visible = this.hasData;
    this.car.group.visible = this.visible;
    this.apply();
  }

  /** Advance the replay until the next lap starts. */
  update(dt: number): void {
    if (!this.visible) return;
    this.time += dt;
    if (this.time > this.duration) {
      this.visible = false;
      this.car.group.visible = false;
      return;
    }
    this.apply();
  }

  private apply(): void {
    const s = this.samples;
    if (s.length < 8) return;
    const count = s.length / 4;
    const f = Math.min(count - 1, Math.max(0, this.time / GHOST_STEP - 1));
    const i0 = Math.min(count - 1, Math.max(0, Math.floor(f)));
    const i1 = Math.min(i0 + 1, count - 1);
    const t = f - Math.floor(f);

    const a = i0 * 4;
    const b = i1 * 4;
    const x = s[a] + (s[b] - s[a]) * t;
    const y = s[a + 1] + (s[b + 1] - s[a + 1]) * t;
    const z = s[a + 2] + (s[b + 2] - s[a + 2]) * t;

    // Interpolate yaw through the short arc.
    let yawA = s[a + 3];
    let yawB = s[b + 3];
    let d = yawB - yawA;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const yaw = yawA + d * t;

    this.car.group.position.set(x, y, z);
    this.car.group.rotation.set(0, yaw, 0);
  }

  dispose(): void {
    this.car.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    this.material.dispose();
  }
}
