import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { createCarModel } from '../src/entities/CarModel';
import { Car, nextLodDetail } from '../src/entities/Car';
import { ensureCanvasStub } from '../tools/test-stand';
import { measureModelPassport } from '../tools/lod-passport';

function box(specId: string, detail: 'high' | 'low' | 'far') {
  ensureCanvasStub();
  const spec = CARS.find((c) => c.id === specId)!;
  const model = createCarModel(spec, { detail });
  const size = new THREE.Box3().setFromObject(model.group).getSize(new THREE.Vector3());
  return { model, size };
}

function geometries(root: THREE.Object3D): Set<THREE.BufferGeometry> {
  const out = new Set<THREE.BufferGeometry>();
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) out.add(m.geometry as THREE.BufferGeometry); });
  return out;
}

describe('08.05 lightweight variants', () => {
  it('far silhouette keeps the export footprint (within 6% per axis) and all named nodes', () => {
    for (const spec of CARS) {
      const hi = box(spec.id, 'high');
      const far = box(spec.id, 'far');
      for (const axis of ['x', 'y', 'z'] as const) {
        const ratio = far.size[axis] / hi.size[axis];
        expect(ratio, `${spec.id}.${axis}`).toBeGreaterThanOrEqual(0.94);
        expect(ratio, `${spec.id}.${axis}`).toBeLessThanOrEqual(1.06);
      }
      expect(far.model.nodes.size).toBe(hi.model.nodes.size);
      for (const name of hi.model.nodes.keys()) expect(far.model.nodes.has(name), `${spec.id}:${name}`).toBe(true);
      expect(far.model.brakeLights.map((b) => (b.material as THREE.MeshBasicMaterial).color.getHex()))
        .toEqual([0x8a0d1c, 0x8a0d1c, 0x8a0d1c]);
    }
  });

  it('far is a merged silhouette: far fewer meshes and triangles than low', () => {
    const passport = measureModelPassport();
    for (const car of passport.cars) {
      expect(car.lods.far.triangles, car.carId).toBeLessThan(car.lods.low.triangles);
      expect(car.lods.far.meshes, car.carId).toBeLessThan(car.lods.low.meshes);
      expect(car.lods.low.triangles, car.carId).toBeLessThan(car.lods.high.triangles);
    }
    expect(passport.cars).toHaveLength(CARS.length);
    expect(passport.sevenRivalGrid.allFarTriangles).toBeLessThan(passport.sevenRivalGrid.allLowTriangles);
    expect(passport.sevenRivalGrid.allLowTriangles).toBeGreaterThan(0);
  });

  it('shared shape geometries are reused while paint stays per-car', () => {
    ensureCanvasStub();
    const spec = CARS[0];
    const a = createCarModel(spec, { detail: 'far' });
    const b = createCarModel({ ...spec, bodyColor: 0xff0000 }, { detail: 'far' });
    const ga = geometries(a.group);
    const gb = geometries(b.group);
    const shared = [...ga].filter((g) => gb.has(g));
    expect(shared.length).toBeGreaterThanOrEqual(2); // cached wheel/rim set
    for (const g of shared) expect(g.userData.sharedGeometry).toBe(true);
    const bodyA = a.nodes.get('body') as THREE.Mesh;
    const bodyB = b.nodes.get('body') as THREE.Mesh;
    expect((bodyA.material as THREE.MeshStandardMaterial).color.getHex()).toBe(spec.bodyColor);
    expect((bodyB.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0xff0000);
    expect(bodyA.geometry).not.toBe(bodyB.geometry); // merged silhouette is per-shape build
  });

  it('hysteresis: distance hovering at thresholds does not toggle far/low', () => {
    expect(nextLodDetail('low', 129)).toBe('low');
    expect(nextLodDetail('low', 130)).toBe('far');
    expect(nextLodDetail('far', 129)).toBe('far');
    expect(nextLodDetail('far', 106)).toBe('far');
    expect(nextLodDetail('far', 104)).toBe('low');
    expect(nextLodDetail('far', 55)).toBe('low');
    // oscillation inside the 105..130 band is stable in both directions
    let cur: 'low' | 'far' = 'low';
    const seq: string[] = [];
    for (const d of [120, 131, 115, 140, 110, 104, 128, 90]) { cur = nextLodDetail(cur, d); seq.push(`${d}:${cur}`); }
    expect(seq).toEqual(['120:low', '131:far', '115:far', '140:far', '110:far', '104:low', '128:low', '90:low']);
  });

  it('Car.setDetail swaps the group in its parent, keeps sim state, and is a no-op for flat/same', () => {
    ensureCanvasStub();
    const spec = CARS.find((c) => c.id === 'vipr')!;
    const car = new Car(spec, 'low');
    const scene = new THREE.Scene();
    scene.add(car.group);
    const posBefore = car.position.clone();
    const yawBefore = car.yaw;
    const groupBefore = car.group;
    expect(car.setDetail('low')).toBe(false);
    expect(car.setDetail('flat')).toBe(false);
    expect(car.setDetail('far')).toBe(true);
    expect(car.group).not.toBe(groupBefore);
    expect(scene.children).toContain(car.group);
    expect(scene.children).not.toContain(groupBefore);
    expect(car.position.distanceTo(posBefore)).toBeLessThan(1e-9);
    expect(car.yaw).toBe(yawBefore);
    expect(car.lodDetail).toBe('far');
    expect(car.model.brakeLights).toHaveLength(3);
    expect(car.setDetail('low')).toBe(true);
    expect(car.lodDetail).toBe('low');
  });
});
