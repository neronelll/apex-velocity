/** Pooled tyre-mark quads that stick to the road for the rest of the race. */

import * as THREE from 'three';

const CAPACITY = 2200; // quads

/**
 * A skid cue is driving information (the slide line), not decoration
 * (10.02): it is written whenever the tyres slide, speedFx or not.
 */
export function skidActive(slip: number, speedMs: number): boolean {
  return slip > 0.24 && speedMs > 5;
}

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private positions: Float32Array;
  private cursor = 0;
  private written = 0;
  private geometry: THREE.BufferGeometry;
  private dirty = false;

  constructor() {
    this.positions = new Float32Array(CAPACITY * 4 * 3);

    this.geometry = new THREE.BufferGeometry();
    // Rewritten by flush() whenever a slide lays new segments: dynamic.
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));

    // One index pair per quad, built once.
    const indices = new Uint32Array(CAPACITY * 6);
    for (let q = 0; q < CAPACITY; q++) {
      const b = q * 4;
      const o = q * 6;
      indices[o] = b;
      indices[o + 1] = b + 1;
      indices[o + 2] = b + 2;
      indices[o + 3] = b;
      indices[o + 4] = b + 2;
      indices[o + 5] = b + 3;
    }
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.setDrawRange(0, 0);

    const material = new THREE.MeshBasicMaterial({
      color: 0x08080a,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Add a strip segment between two points on the road surface. */
  addSegment(from: THREE.Vector3, to: THREE.Vector3, width: number): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.04 || len > 8) return;

    const px = (dz / len) * width * 0.5;
    const pz = (-dx / len) * width * 0.5;
    const i = this.cursor * 12;

    this.positions[i] = from.x - px;
    this.positions[i + 1] = from.y;
    this.positions[i + 2] = from.z - pz;
    this.positions[i + 3] = from.x + px;
    this.positions[i + 4] = from.y;
    this.positions[i + 5] = from.z + pz;
    this.positions[i + 6] = to.x + px;
    this.positions[i + 7] = to.y;
    this.positions[i + 8] = to.z + pz;
    this.positions[i + 9] = to.x - px;
    this.positions[i + 10] = to.y;
    this.positions[i + 11] = to.z - pz;

    this.cursor = (this.cursor + 1) % CAPACITY;
    this.written = Math.min(CAPACITY, this.written + 1);
    this.geometry.setDrawRange(0, this.written * 6);
    this.dirty = true;
  }

  /** Upload once per frame (called by Game). */
  flush(): void { if (this.dirty) { this.geometry.attributes.position.needsUpdate = true; this.dirty = false; } }

  clear(): void {
    this.positions.fill(0);
    this.cursor = 0;
    this.written = 0;
    this.geometry.setDrawRange(0, 0);
    this.geometry.attributes.position.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
