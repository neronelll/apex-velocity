/**
 * Model-cost passport (08.05): live triangle/mesh/vertex/material counts
 * for every roster car at high/low/far. Grid cost uses the realistic
 * seven-rival worst case: rivals start 'low' and only drop to 'far'
 * beyond 130 m (hysteresis in Car.nextLodDetail), so low is the grid
 * budget and far is the distant silhouette.
 *
 * Run: npx vite-node tools/lod-passport-cli.ts > docs/qa/08.05/model-passport.json
 */

import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import { createCarModel, type CarDetail } from '../src/entities/CarModel';
import { ensureCanvasStub } from './test-stand';
import type { CarSpec } from '../src/types';

export const MODEL_PASSPORT_VERSION = 'apex-model-passport@1';
export const LOD_LEVELS: CarDetail[] = ['high', 'low', 'far'];

export interface LodCost {
  triangles: number;
  meshes: number;
  vertices: number;
  materials: number;
  geometries: number;
}

export interface CarLodEntry {
  carId: string;
  lods: Record<CarDetail, LodCost>;
}

export interface ModelPassport {
  version: string;
  generatedBy: string;
  cars: CarLodEntry[];
  sevenRivalGrid: {
    allLowTriangles: number;
    allLowMeshes: number;
    allFarTriangles: number;
    allFarMeshes: number;
    playerHighTriangles: number;
    note: string;
  };
}

export function measureLod(root: THREE.Object3D): LodCost {
  let triangles = 0;
  let meshes = 0;
  let vertices = 0;
  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes += 1;
    const geo = mesh.geometry as THREE.BufferGeometry;
    geometries.add(geo);
    const pos = geo.getAttribute('position');
    if (pos) vertices += pos.count;
    triangles += geo.index ? geo.index.count / 3 : (pos?.count ?? 0) / 3;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(mat);
  });
  return { triangles: Math.round(triangles), meshes, vertices, materials: materials.size, geometries: geometries.size };
}

export function buildLodEntry(spec: CarSpec): CarLodEntry {
  const lods = {} as Record<CarDetail, LodCost>;
  for (const level of LOD_LEVELS) {
    lods[level] = measureLod(createCarModel(spec, { detail: level }).group);
  }
  return { carId: spec.id, lods };
}

export function measureModelPassport(): ModelPassport {
  ensureCanvasStub();
  const cars = CARS.map(buildLodEntry);
  const sum = (level: CarDetail, key: 'triangles' | 'meshes') =>
    cars.filter((c) => c.carId !== 'vipr').slice(0, 7).reduce((acc, c) => acc + c.lods[level][key], 0);
  const vipr = cars.find((c) => c.carId === 'vipr');
  return {
    version: MODEL_PASSPORT_VERSION,
    generatedBy: 'npx vite-node tools/lod-passport-cli.ts',
    cars,
    sevenRivalGrid: {
      allLowTriangles: sum('low', 'triangles'),
      allLowMeshes: sum('low', 'meshes'),
      allFarTriangles: sum('far', 'triangles'),
      allFarMeshes: sum('far', 'meshes'),
      playerHighTriangles: vipr?.lods.high.triangles ?? 0,
      note: 'Seven rivals (all non-player roster cars) at low/far; player car stays high. Rivals switch low->far at >=130 m and back below 105 m.',
    },
  };
}
