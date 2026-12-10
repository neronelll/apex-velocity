/** Procedural low-poly car meshes, shared by the race and the garage preview. */

import * as THREE from 'three';
import type { CarSpec } from '../types';

/** Box with an optionally pinched top face, used for the cabin. */
function taperBox(w: number, h: number, d: number, topX: number, topZ: number, shiftZ: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const tx = hw * topX;
  const tz = hd * topZ;
  const verts = new Float32Array([
    // bottom
    -hw, 0, -hd,
    hw, 0, -hd,
    hw, 0, hd,
    -hw, 0, hd,
    // top
    -tx, h, -tz + shiftZ,
    tx, h, -tz + shiftZ,
    tx, h, tz + shiftZ,
    -tx, h, tz + shiftZ,
  ]);
  const idx = [
    0, 1, 2, 0, 2, 3, // bottom
    4, 6, 5, 4, 7, 6, // top
    0, 4, 5, 0, 5, 1, // back
    1, 5, 6, 1, 6, 2, // right
    2, 6, 7, 2, 7, 3, // front
    3, 7, 4, 3, 4, 0, // left
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

export interface CarModel {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheels: THREE.Object3D[];
  brakeLights: THREE.Mesh[];
  headLights: THREE.Mesh[];
  glow: THREE.Mesh;
}

export function createCarModel(spec: CarSpec, opts: { detail?: 'high' | 'low' } = {}): CarModel {
  const detail = opts.detail ?? 'high';
  const shape = spec.shape;
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: spec.bodyColor,
    roughness: 0.34,
    metalness: 0.55,
    flatShading: false,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.7, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0a1018,
    roughness: 0.08,
    metalness: 0.9,
    transparent: true,
    opacity: 0.86,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.95 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xb9c2cc,
    roughness: 0.3,
    metalness: 0.95,
    emissive: new THREE.Color(spec.bodyColor).multiplyScalar(0.08),
  });

  const L = shape.length;
  const W = shape.width;
  const H = shape.height;
  const wr = shape.wheelRadius;
  const chassisH = H * 0.9;
  const baseY = wr * 0.35;

  // ---- chassis ----
  const body = new THREE.Mesh(taperBox(W * 2, chassisH, L * 2, 0.9, 0.97, 0), bodyMat);
  body.position.y = baseY;
  body.castShadow = detail === 'high';
  group.add(body);

  // ---- hood wedge over the front half ----
  const hood = new THREE.Mesh(taperBox(W * 1.82, H * 0.34, L * 0.86, 0.82, 0.66, 0.05), bodyMat);
  hood.position.set(0, baseY + chassisH * 0.9, L * 0.48);
  hood.castShadow = detail === 'high';
  group.add(hood);

  // ---- cabin ----
  const cabinHeight = shape.cabinHeight * 0.92;
  const cabinLength = L * 2 * shape.cabinLength;
  const cabin = new THREE.Mesh(
    taperBox(W * 1.66, cabinHeight, cabinLength, 0.7, 0.56, shape.blockiness > 0.5 ? 0 : -L * 0.06),
    glassMat,
  );
  cabin.position.set(0, baseY + chassisH * 0.94, shape.cabinOffset * L);
  cabin.castShadow = detail === 'high';
  group.add(cabin);

  // ---- roof panel ----
  const roof = new THREE.Mesh(taperBox(W * 1.18, 0.045, cabinLength * 0.58, 0.94, 0.86, 0), bodyMat);
  roof.position.set(0, baseY + chassisH * 0.94 + cabinHeight, shape.cabinOffset * L - L * 0.03);
  group.add(roof);

  // ---- side skirts ----
  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, L * 1.35), darkMat);
    skirt.position.set(side * W * 1.0, baseY + 0.05, 0);
    group.add(skirt);
  }

  // ---- splitter and diffuser ----
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(W * 1.92, 0.06, 0.34), darkMat);
  splitter.position.set(0, baseY - 0.01, L * 0.96);
  group.add(splitter);

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(W * 1.76, 0.13, 0.3), darkMat);
  diffuser.position.set(0, baseY + 0.04, -L * 0.94);
  group.add(diffuser);

  // ---- spoiler ----
  if (shape.hasSpoiler) {
    const bladeY = baseY + chassisH + shape.spoilerHeight * 0.9;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(W * 1.72, 0.055, 0.36), darkMat);
    blade.position.set(0, bladeY, -L * 0.93);
    blade.rotation.x = -0.1;
    blade.castShadow = detail === 'high';
    group.add(blade);
    for (const side of [-1, 1]) {
      const support = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, Math.max(0.06, shape.spoilerHeight * 0.9), 0.14),
        darkMat,
      );
      support.position.set(side * W * 0.6, baseY + chassisH + shape.spoilerHeight * 0.45, -L * 0.93);
      group.add(support);
    }
  }

  // ---- lights ----
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
  const headLights: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.38, 0.1, 0.07), headMat);
    hl.position.set(side * W * 0.52, baseY + chassisH * 0.58, L * 0.99);
    group.add(hl);
    headLights.push(hl);
  }

  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x8a0d1c });
  const brakeLights: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const bl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.42, 0.09, 0.06), brakeMat.clone());
    bl.position.set(side * W * 0.48, baseY + chassisH * 0.62, -L * 1.0);
    group.add(bl);
    brakeLights.push(bl);
  }

  // ---- wheels ----
  const wheels: THREE.Object3D[] = [];
  const frontWheels: THREE.Object3D[] = [];
  const wheelGeo = new THREE.CylinderGeometry(wr, wr, 0.3, detail === 'high' ? 14 : 8);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wr * 0.58, wr * 0.58, 0.32, detail === 'high' ? 10 : 6);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelPositions: [number, number, number, boolean][] = [
    [-W * 0.99, wr, L * 0.66, true],
    [W * 0.99, wr, L * 0.66, true],
    [-W * 0.99, wr, -L * 0.68, false],
    [W * 0.99, wr, -L * 0.68, false],
  ];

  for (const [x, y, z, isFront] of wheelPositions) {
    const pivot = new THREE.Object3D();
    pivot.position.set(x, y, z);
    const spin = new THREE.Object3D();
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.castShadow = detail === 'high';
    const rim = new THREE.Mesh(rimGeo, rimMat);
    spin.add(tire, rim);
    pivot.add(spin);
    group.add(pivot);
    wheels.push(spin);
    if (isFront) frontWheels.push(pivot);
  }

  // ---- underglow ----
  const glowGeo = new THREE.PlaneGeometry(W * 1.9, L * 1.7);
  const glowMat = new THREE.MeshBasicMaterial({
    color: spec.bodyColor,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glow = new THREE.Mesh(glowGeo, glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.03;
  group.add(glow);

  group.traverse((obj) => {
    obj.frustumCulled = true;
  });

  return { group, wheels, frontWheels, brakeLights, headLights, glow };
}
