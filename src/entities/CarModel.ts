/**
 * Procedural car meshes, shared by the race and the garage preview.
 * Curved body: the chassis, hood and cabin are built from a rounded box
 * (BoxGeometry with many segments, vertices pulled in by a falloff), so
 * edges catch light instead of showing hard low-poly planes.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarSpec } from '../types';
import { buildCarExport, type CarExport } from '../data/car-export';
import { carbonTexture, liveryTexture, plateTexture, radiatorTexture, tyreTexture } from '../world/Textures';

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

/**
 * Rounded box: a segmented BoxGeometry whose vertices are pulled toward the
 * centre by a smooth falloff. Gives the body soft, car-like shoulders and a
 * curved roof instead of hard box edges. `pinch` narrows the top face.
 * Segment counts are modest (performance) — smoothness comes from the
 * falloff and normals, not from brute-force tessellation.
 */
function roundedBox(
  w: number, h: number, d: number,
  radius: number,
  pinchTopX = 1,
  pinchTopZ = 1,
  shiftTopZ = 0,
  bulge = 0,
  segments: [number, number, number] = [10, 6, 14],
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, segments[0], segments[1], segments[2]);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const innerX = Math.max(0.001, hx - radius);
  const innerY = Math.max(0.001, hy - radius);
  const innerZ = Math.max(0.001, hz - radius);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Clamp to the inner box, then push back out along the normal direction.
    const cx = Math.max(-innerX, Math.min(innerX, v.x));
    const cy = Math.max(-innerY, Math.min(innerY, v.y));
    const cz = Math.max(-innerZ, Math.min(innerZ, v.z));
    const dx = v.x - cx, dy = v.y - cy, dz = v.z - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) {
      const t = radius / len;
      v.set(cx + dx * t, cy + dy * t, cz + dz * t);
    } else {
      v.set(cx, cy, cz);
    }
    // Pinch the top face inward (cabin/hot hatch taper).
    if (v.y > hy - radius * 1.2) {
      const k = THREE.MathUtils.clamp((v.y - (hy - radius * 1.2)) / Math.max(0.001, radius * 1.2), 0, 1);
      v.x *= THREE.MathUtils.lerp(1, pinchTopX, k);
      v.z *= THREE.MathUtils.lerp(1, pinchTopZ, k);
      v.z += shiftTopZ * k;
    }
    // Mid-body bulge: sides bow out slightly, like pressed steel panels.
    if (bulge > 0) {
      const sideK = Math.pow(Math.abs(v.x) / Math.max(0.001, hx), 6);
      const midK = 1 - Math.pow(Math.abs(v.y) / Math.max(0.001, hy), 2);
      const frontK = 1 - Math.pow(Math.abs(v.z) / Math.max(0.001, hz), 4);
      v.x += Math.sign(v.x) * bulge * sideK * Math.max(0, midK) * Math.max(0, frontK);
    }
    pos.setXYZ(i, v.x, v.y + hy, v.z);
  }
  geo.computeVertexNormals();
  smoothWeldNormals(geo);
  return geo;
}

/**
 * Weld normals in a rounded box: BoxGeometry duplicates corner
 * vertices per face, so computeVertexNormals leaves a hard crease
 * along every rounded edge (08.02 flicker seam). Average the normals
 * of coincident vertices so the falloff shades smoothly.
 */
function smoothWeldNormals(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!pos || !nor) return;
  const sums = new Map<string, [number, number, number]>();
  const keys: string[] = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
    keys[i] = k;
    const cur = sums.get(k);
    const n: [number, number, number] = [nor.getX(i), nor.getY(i), nor.getZ(i)];
    if (cur) { cur[0] += n[0]; cur[1] += n[1]; cur[2] += n[2]; }
    else sums.set(k, n);
  }
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(keys[i])!;
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    nor.setXYZ(i, s[0] / len, s[1] / len, s[2] / len);
  }
}

/** Pick a stable plate number from the car id so every car keeps its plate. */
function plateNumberFor(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 9000) + 1000;
}

export interface CarModel {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheels: THREE.Object3D[];
  /** Pitman arms that carry the front wheels: rotation.y = steer angle. */
  frontPivots: THREE.Object3D[];
  /** All four wheel pivots (FL, FR, RL, RR) for suspension travel (08.04). */
  allPivots: THREE.Object3D[];
  brakeLights: THREE.Mesh[];
  headLights: THREE.Mesh[];
  glow: THREE.Mesh;
  /** Standard export this build implements (07.03): named nodes mirror it. */
  exportSpec: CarExport;
  /** Named nodes by export name (wheel-fl, light-brake, ...). */
  nodes: Map<string, THREE.Object3D>;
}


interface ShapeGeometryCache {
  wheel: THREE.BufferGeometry;
  sidewall: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  disc: THREE.BufferGeometry;
  lip: THREE.BufferGeometry;
}

const SHAPE_GEOMETRY_CACHE = new Map<string, ShapeGeometryCache>();

function makeWheelGeometry(wr: number, segments: number, scale: number, height: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(wr * scale, wr * scale, height, segments);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

function getShapeGeometryCache(
  spec: CarSpec,
  wheelSegments: number,
  rimSegments: number,
  discSegments: number,
  lipSegments: number,
): ShapeGeometryCache {
  const shape = spec.shape;
  const key = [
    shape.length, shape.width, shape.height, shape.cabinLength, shape.cabinHeight,
    shape.cabinOffset, shape.wheelRadius, shape.hasSpoiler, shape.spoilerHeight,
    shape.blockiness, shape.wheelbase ?? '',
    wheelSegments, rimSegments, discSegments, lipSegments,
  ].join('|');
  const hit = SHAPE_GEOMETRY_CACHE.get(key);
  if (hit) return hit;
  const wr = shape.wheelRadius;
  const cache: ShapeGeometryCache = {
    wheel: makeWheelGeometry(wr, wheelSegments, 1, 0.3),
    sidewall: makeWheelGeometry(wr, wheelSegments, 0.99, 0.315),
    rim: makeWheelGeometry(wr, rimSegments, 0.58, 0.32),
    disc: makeWheelGeometry(wr, discSegments, 0.46, 0.07),
    lip: new THREE.TorusGeometry(wr * 0.58, 0.028, 6, lipSegments),
  };
  for (const geo of [cache.wheel, cache.sidewall, cache.rim, cache.disc, cache.lip]) {
    geo.userData.sharedGeometry = true;
  }
  SHAPE_GEOMETRY_CACHE.set(key, cache);
  return cache;
}


function transformed(geo: THREE.BufferGeometry, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const c = geo.clone();
  const e = new THREE.Euler(rx, ry, rz);
  const q = new THREE.Quaternion().setFromEuler(e);
  c.applyQuaternion(q);
  c.translate(px, py, pz);
  return c;
}

function mergeStatic(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('failed to merge far silhouette geometry');
  parts.forEach((g) => g.dispose());
  return merged;
}

export type CarDetail = 'high' | 'low' | 'far';

export function createCarModel(spec: CarSpec, opts: { detail?: CarDetail } = {}): CarModel {
  const detail = opts.detail ?? 'high';
  const shape = spec.shape;
  const group = new THREE.Group();
  // Standard export contract (07.03): every builder names its nodes after
  // it, so garage and track builds resolve wheels/lights/livery identically.
  const exportSpec = buildCarExport(spec);
  const nodes = new Map<string, THREE.Object3D>();
  const nameNode = (name: string, obj: THREE.Object3D): THREE.Object3D => {
    obj.name = name;
    nodes.set(name, obj);
    return obj;
  };

  const far = detail === 'far';
  const shellSegments: [number, number, number] = far ? [3, 2, 4] : [10, 6, 14];
  const wheelSegments = far ? 6 : detail === 'high' ? 36 : 8;
  const rimSegments = far ? 6 : detail === 'high' ? 24 : 6;
  const discSegments = far ? 6 : detail === 'high' ? 28 : 10;
  const lipSegments = far ? 6 : detail === 'high' ? 24 : 10;
  const geometryCache = getShapeGeometryCache(spec, wheelSegments, rimSegments, discSegments, lipSegments);
  const carbonTex = carbonTexture();
  carbonTex.repeat.set(3, 1);
  // Low detail (rivals, ghost): cheap standard materials, no clearcoat.
  // High detail (player): full physical paint/glass/carbon.
  const hi = detail === 'high';
  const bodyMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: spec.bodyColor, roughness: 0.1, metalness: 0.3,
        clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.3, flatShading: false,
      })
    : new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.35, metalness: 0.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.7, metalness: 0.35 });
  const carbonMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        map: carbonTex, color: 0xffffff, roughness: 0.3, metalness: 0.45,
        clearcoat: 0.8, clearcoatRoughness: 0.18, envMapIntensity: 1.1,
      })
    : new THREE.MeshStandardMaterial({ map: carbonTex, color: 0xffffff, roughness: 0.5, metalness: 0.3 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.08, metalness: 1, envMapIntensity: hi ? 1.6 : 1 });
  const glassMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: 0x0d1a28, roughness: 0.03, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.02,
        transparent: true, opacity: 0.9, envMapIntensity: 1.8,
      })
    : new THREE.MeshStandardMaterial({ color: 0x0d1a28, roughness: 0.15, metalness: 0.4, transparent: true, opacity: 0.92 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: spec.accentColor,
    roughness: 0.28,
    metalness: 0.5,
    envMapIntensity: 1.2,
    emissive: new THREE.Color(spec.accentColor).multiplyScalar(0.25),
  });
  const tireTex = tyreTexture();
  const tireMat = new THREE.MeshStandardMaterial({ map: tireTex, color: 0xffffff, roughness: 0.9, metalness: 0 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd7dee8,
    roughness: 0.12,
    metalness: 1,
    envMapIntensity: 1.5,
    emissive: new THREE.Color(spec.bodyColor).multiplyScalar(0.12),
  });
  const discMat = new THREE.MeshStandardMaterial({ color: 0xa7b0ba, roughness: 0.28, metalness: 1, envMapIntensity: 1.2 });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: spec.bodyColor, roughness: 0.35, metalness: 0.35,
    emissive: new THREE.Color(spec.bodyColor).multiplyScalar(0.4),
  });

  const L = shape.length;
  const W = shape.width;
  const H = shape.height;
  const wr = shape.wheelRadius;
  const chassisH = H * 0.9;
  const baseY = wr * 0.35;

  const wedge = shape.blockiness;
  const bodyRadius = THREE.MathUtils.lerp(0.2, 0.07, wedge);
  const cabinHeight = shape.cabinHeight * 0.92;
  const cabinLength = L * 2 * shape.cabinLength;

  const headLights: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];

  if (far) {
    // Far silhouette (08.05): fixed trim is baked into a few merged meshes,
    // one per material family. Paint and accent materials stay per-car;
    // tyre/main geometries come from the shape cache and are shared.
    const bodyGeo = mergeStatic([
      transformed(roundedBox(W * 2, chassisH, L * 2, bodyRadius, THREE.MathUtils.lerp(0.84, 0.94, wedge), 0.98, 0, 0.05, shellSegments), 0, baseY + chassisH / 2, 0),
      transformed(roundedBox(W * 1.82, H * 0.36, L * 0.86, 0.14, 0.78, 0.6, 0.06, 0.03, shellSegments), 0, baseY + chassisH * 0.9 + H * 0.18, L * 0.48),
      transformed(roundedBox(W * 1.22, 0.07, cabinLength * 0.62, 0.032, 0.92, 0.84, 0, 0.02, shellSegments), 0, baseY + chassisH * 0.94 + cabinHeight + 0.015, shape.cabinOffset * L - L * 0.03),
      transformed(new THREE.BoxGeometry(W * 0.34, 0.02, L * 1.78), 0, baseY + chassisH * 0.9 + H * 0.34 + 0.012, L * 0.05),
    ]);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.name = 'body';
    nameNode('body', body);
    group.add(body);

    const glassGeo = transformed(roundedBox(W * 1.66, cabinHeight, cabinLength, Math.min(0.22, cabinHeight * 0.55), shape.blockiness > 0.5 ? 0.8 : 0.64, shape.blockiness > 0.5 ? 0.76 : 0.5, shape.blockiness > 0.5 ? 0 : -L * 0.08, 0.02, shellSegments), 0, baseY + chassisH * 0.94 + cabinHeight / 2, shape.cabinOffset * L);
    const cabin = new THREE.Mesh(glassGeo, glassMat);
    cabin.name = 'cabin';
    nameNode('cabin', cabin);
    group.add(cabin);

    const darkParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      darkParts.push(transformed(new THREE.BoxGeometry(W * 0.22, 0.018, L * 0.3), side * W * 0.34, baseY + chassisH * 0.9 + H * 0.34 + 0.006, L * 0.55, -0.06));
      darkParts.push(transformed(new THREE.BoxGeometry(0.08, 0.12, L * 1.35), side * W * 1.0, baseY + 0.05, 0));
      darkParts.push(transformed(new THREE.BoxGeometry(0.02, 0.09, 0.3), side * W * 0.94, baseY + 0.03, L * 0.96));
      darkParts.push(transformed(new THREE.BoxGeometry(W * 0.9, 0.18, 0.04), 0, baseY + chassisH * 0.34, L * 1.0));
      darkParts.push(transformed(new THREE.BoxGeometry(W * 0.44, 0.16, 0.08), side * W * 0.52, baseY + chassisH * 0.58, L * 0.985));
      darkParts.push(transformed(new THREE.BoxGeometry(W * 0.46, 0.14, 0.06), side * W * 0.48, baseY + chassisH * 0.62, -L * 0.995));
    }
    darkParts.push(transformed(new THREE.BoxGeometry(W * 1.76, 0.13, 0.3), 0, baseY + 0.04, -L * 0.94));
    darkParts.push(transformed(new THREE.BoxGeometry(W * 1.92, 0.06, 0.34), 0, baseY - 0.01, L * 0.96));
    const darkMesh = new THREE.Mesh(mergeStatic(darkParts), darkMat);
    group.add(darkMesh);

    const carbonParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      carbonParts.push(transformed(new THREE.BoxGeometry(0.2, 0.12, 0.09), side * W * 0.98, baseY + chassisH * 0.98 + 0.12, L * 0.32));
      carbonParts.push(transformed(new THREE.BoxGeometry(0.14, 0.03, 0.03), side * W * 0.9, baseY + chassisH * 0.98 + 0.09, L * 0.32));
    }
    if (shape.hasSpoiler) {
      const bladeY = baseY + chassisH + shape.spoilerHeight * 0.9;
      carbonParts.push(transformed(new THREE.BoxGeometry(W * 1.72, 0.055, 0.38), 0, bladeY, -L * 0.93, -0.1));
      carbonParts.push(transformed(new THREE.BoxGeometry(W * 1.72, 0.05, 0.02), 0, bladeY + 0.03, -L * 0.93 - 0.19, -0.1));
      for (const side of [-1, 1]) {
        carbonParts.push(transformed(new THREE.BoxGeometry(0.03, 0.24, 0.42), side * W * 0.86, bladeY - 0.02, -L * 0.93, -0.1));
        carbonParts.push(transformed(new THREE.BoxGeometry(0.05, Math.max(0.08, shape.spoilerHeight * 0.95), 0.1), side * W * 0.45, baseY + chassisH + shape.spoilerHeight * 0.42, -L * 0.9, 0.35));
      }
    }
    const carbonMesh = new THREE.Mesh(mergeStatic(carbonParts), carbonMat);
    group.add(carbonMesh);

    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.36, 0.07, 0.05), new THREE.MeshBasicMaterial({ color: 0xeaf4ff }));
      hl.position.set(side * W * 0.52, baseY + chassisH * 0.6, L * 1.0);
      group.add(hl);
      headLights.push(hl);
      nameNode(side < 0 ? 'light-head-l' : 'light-head-r', hl);
      const bl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.4, 0.07, 0.05), new THREE.MeshBasicMaterial({ color: 0x8a0d1c }));
      bl.position.set(side * W * 0.48, baseY + chassisH * 0.62, -L * 1.01);
      group.add(bl);
      brakeLights.push(bl);
      nameNode(side < 0 ? 'light-brake-l' : 'light-brake-r', bl);
    }
    const thirdBrake = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 0.03, 0.04), new THREE.MeshBasicMaterial({ color: 0x8a0d1c }));
    thirdBrake.position.set(0, baseY + chassisH * 0.56, -L * 1.01);
    group.add(thirdBrake);
    brakeLights.push(thirdBrake);
    nameNode('light-brake-center', thirdBrake);
  } else {
  // ---- chassis (rounded, curved shoulders, bulged sides) ----
  const body = new THREE.Mesh(
    roundedBox(W * 2, chassisH, L * 2, bodyRadius, THREE.MathUtils.lerp(0.84, 0.94, wedge), 0.98, 0, 0.05, shellSegments),
    bodyMat,
  );
  body.position.y = baseY + chassisH / 2;
  nameNode('body', body);
  body.castShadow = detail === 'high';
  group.add(body);

  // ---- hood wedge over the front half ----
  const hood = new THREE.Mesh(
    roundedBox(W * 1.82, H * 0.36, L * 0.86, 0.14, 0.78, 0.6, 0.06, 0.03, shellSegments),
    bodyMat,
  );
  hood.position.set(0, baseY + chassisH * 0.9 + H * 0.18, L * 0.48);
  hood.castShadow = detail === 'high';
  group.add(hood);

  // ---- hood vents (dark slots) ----
  for (const side of [-1, 1]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(W * 0.22, 0.018, L * 0.3), darkMat);
    vent.position.set(side * W * 0.34, baseY + chassisH * 0.9 + H * 0.34 + 0.006, L * 0.55);
    vent.rotation.x = -0.06;
    group.add(vent);
  }

  // Cabin dimensions are needed by the pillar trim below.
  const cabin = new THREE.Mesh(
    roundedBox(
      W * 1.66, cabinHeight, cabinLength,
      Math.min(0.22, cabinHeight * 0.55),
      shape.blockiness > 0.5 ? 0.8 : 0.64,
      shape.blockiness > 0.5 ? 0.76 : 0.5,
      shape.blockiness > 0.5 ? 0 : -L * 0.08,
      0.02,
      shellSegments,
    ),
    glassMat,
  );
  cabin.position.set(0, baseY + chassisH * 0.94 + cabinHeight / 2, shape.cabinOffset * L);
  nameNode('cabin', cabin);
  cabin.castShadow = detail === 'high';
  group.add(cabin);

  // ---- roof panel (curved, with a vinyl centre stripe) ----
  const roof = new THREE.Mesh(
    roundedBox(W * 1.22, 0.07, cabinLength * 0.62, 0.032, 0.92, 0.84, 0, 0.02, shellSegments),
    bodyMat,
  );
  roof.position.set(0, baseY + chassisH * 0.94 + cabinHeight + 0.015, shape.cabinOffset * L - L * 0.03);
  group.add(roof);
  // Roof centre stripe continues the livery over the top.
  const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(W * 0.3, 0.012, cabinLength * 0.6), stripeMat);
  roofStripe.position.set(0, baseY + chassisH * 0.94 + cabinHeight + 0.055, shape.cabinOffset * L - L * 0.03);
  group.add(roofStripe);

  // ---- windshield + side window frames (glossy glass with trim) ----
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.35, metalness: 0.6, envMapIntensity: 1.2 });
  {
    const shieldGeo = new THREE.BoxGeometry(W * 1.24, cabinHeight * 1.02, 0.02);
    const shield = new THREE.Mesh(shieldGeo, glassMat);
    shield.position.set(0, baseY + chassisH * 0.94 + cabinHeight * 0.48, shape.cabinOffset * L + cabinLength * 0.46);
    shield.rotation.x = shape.blockiness > 0.5 ? -0.22 : -0.38;
    group.add(shield);
    const rearShield = new THREE.Mesh(shieldGeo, glassMat);
    rearShield.position.set(0, baseY + chassisH * 0.94 + cabinHeight * 0.48, shape.cabinOffset * L - cabinLength * 0.46);
    rearShield.rotation.x = shape.blockiness > 0.5 ? 0.22 : 0.34;
    group.add(rearShield);
    for (const side of [-1, 1]) {
      const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.015, cabinHeight * 0.66, cabinLength * 0.8), glassMat);
      sideGlass.position.set(side * W * 0.76, baseY + chassisH * 0.94 + cabinHeight * 0.55, shape.cabinOffset * L);
      group.add(sideGlass);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.02, cabinHeight * 0.7, cabinLength * 0.84), trimMat);
      frame.position.set(side * W * 0.755, baseY + chassisH * 0.94 + cabinHeight * 0.55, shape.cabinOffset * L);
      group.add(frame);
    }
  }

  // ---- B-pillar trim + antenna fin ----
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.4, metalness: 0.5 });
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.03, cabinHeight * 0.8, 0.12), pillarMat);
    pillar.position.set(side * W * 0.83, baseY + chassisH * 0.94 + cabinHeight * 0.5, shape.cabinOffset * L - L * 0.02);
    group.add(pillar);
  }
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 0.22), bodyMat);
  fin.position.set(0, baseY + chassisH * 0.94 + cabinHeight + 0.03, shape.cabinOffset * L - L * 0.28);
  group.add(fin);

  // ---- side skirts ----
  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, L * 1.35), darkMat);
    skirt.position.set(side * W * 1.0, baseY + 0.05, 0);
    group.add(skirt);
  }

  // ---- livery decals on both doors (sponsors, number, stripes) ----
  // Player car only: rivals/ghost skip decals (huge texture cost).
  if (detail === 'high' && spec.id === 'vipr') {
    const raceNum = ((plateNumberFor(spec.id) % 89) + 3);
    const livTex = liveryTexture(spec.bodyColor, spec.accentColor, raceNum, spec.id.length);
    const livMat = new THREE.MeshPhysicalMaterial({
      map: livTex, transparent: true, roughness: 0.25, metalness: 0.2,
      clearcoat: 0.8, clearcoatRoughness: 0.12, envMapIntensity: 1.1,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    for (const side of [-1, 1]) {
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.5, chassisH * 0.78), livMat);
      decal.position.set(side * W * 1.06, baseY + chassisH * 0.52, -L * 0.02);
      decal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(decal);
    }
    // Hood decal: centre stripe + number roundel.
    const hoodDecal = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.9, L * 0.7), livMat);
    hoodDecal.rotation.x = -Math.PI / 2 + 0.06;
    hoodDecal.position.set(0, baseY + chassisH * 0.9 + H * 0.37, L * 0.52);
    group.add(hoodDecal);
  }

  // ---- racing stripe over the top ----
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(W * 0.34, 0.02, L * 1.78), stripeMat);
  stripe.position.set(0, baseY + chassisH * 0.9 + H * 0.34 + 0.012, L * 0.05);
  group.add(stripe);

  // ---- mirrors (carbon cap + glass face) ----
  const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9fb6c9, roughness: 0.03, metalness: 0.9, envMapIntensity: 2.2,
  });
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.09), carbonMat);
    mirror.position.set(side * W * 0.98, baseY + chassisH * 0.98 + 0.12, L * 0.32);
    mirror.castShadow = detail === 'high';
    group.add(mirror);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.095, 0.015), mirrorGlassMat);
    glass.position.set(side * W * 0.98, baseY + chassisH * 0.98 + 0.12, L * 0.32 - 0.052);
    group.add(glass);
    const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.03), darkMat);
    mirrorArm.position.set(side * W * 0.9, baseY + chassisH * 0.98 + 0.09, L * 0.32);
    group.add(mirrorArm);
  }

  // ---- door handles ----
  for (const side of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.045, 0.22), chromeMat);
    handle.position.set(side * W * 1.005, baseY + chassisH * 0.62, -L * 0.08);
    group.add(handle);
  }

  // ---- side character line (thin chrome trim along both doors) ----
  for (const side of [-1, 1]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.035, L * 0.9), chromeMat);
    trim.position.set(side * W * 1.005, baseY + chassisH * 0.5, -L * 0.05);
    group.add(trim);
    // Fuel cap on the right rear fender.
    if (side > 0) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 12), chromeMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(W * 1.01, baseY + chassisH * 0.72, -L * 0.62);
      group.add(cap);
    }
  }

  // ---- wheel arch lips ----
  const archMat = carbonMat;
      for (const [x, , z] of [
    [-W * 0.99, wr, L * 0.66],
    [W * 0.99, wr, L * 0.66],
    [-W * 0.99, wr, -L * 0.68],
    [W * 0.99, wr, -L * 0.68],
  ] as const) {
    if (!hi) continue;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(wr * 1.08, 0.045, 6, 14, Math.PI), archMat);
    arch.position.set(x, wr, z);
    arch.rotation.y = Math.PI / 2;
    arch.rotation.x = 0;
    group.add(arch);
  }

  // ---- bumpers (front/rear, body colour with a dark lower valance) ----
  const bumperMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: spec.bodyColor, roughness: 0.22, metalness: 0.25,
        clearcoat: 0.7, clearcoatRoughness: 0.15, envMapIntensity: 1.1,
      })
    : new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.4, metalness: 0.25 });
  const valanceMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.75, metalness: 0.2 });
  const bumperFront = new THREE.Mesh(roundedBox(W * 1.98, 0.2, 0.16, 0.07, 0.9, 1, 0, 0, shellSegments), bumperMat);
  bumperFront.position.set(0, baseY + chassisH * 0.24, L * 0.98);
  bumperFront.castShadow = detail === 'high';
  group.add(bumperFront);
  const bumperRear = new THREE.Mesh(roundedBox(W * 1.98, 0.2, 0.16, 0.07, 0.9, 1, 0, 0, shellSegments), bumperMat);
  bumperRear.position.set(0, baseY + chassisH * 0.26, -L * 0.98);
  bumperRear.castShadow = detail === 'high';
  group.add(bumperRear);
  const valanceFront = new THREE.Mesh(new THREE.BoxGeometry(W * 1.7, 0.1, 0.08), valanceMat);
  valanceFront.position.set(0, baseY + 0.02, L * 1.0);
  group.add(valanceFront);
  const valanceRear = new THREE.Mesh(new THREE.BoxGeometry(W * 1.7, 0.1, 0.08), valanceMat);
  valanceRear.position.set(0, baseY + 0.02, -L * 1.0);
  group.add(valanceRear);
  // Parking sensors: tiny dark dots on both bumpers.
  const sensorMat = new THREE.MeshStandardMaterial({ color: 0x0d1013, roughness: 0.4, metalness: 0.3 });
  for (const sx of [-0.55, -0.2, 0.2, 0.55]) {
    const sf = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.015, 8), sensorMat);
    sf.rotation.x = Math.PI / 2;
    sf.position.set(sx * W, baseY + chassisH * 0.26, L * 1.06);
    group.add(sf);
    const sr = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.015, 8), sensorMat);
    sr.rotation.x = Math.PI / 2;
    sr.position.set(sx * W, baseY + chassisH * 0.28, -L * 1.06);
    group.add(sr);
  }

  // ---- licence plates (front/rear, numbered texture) ----
  const plateNum = plateNumberFor(spec.id);
  const plateTex = plateTexture(plateNum);
  const plateMat = new THREE.MeshStandardMaterial({
    map: plateTex, roughness: 0.35, metalness: 0.25, envMapIntensity: 0.9,
  });
  const plateBackMat = new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.8 });
  const plateGeos = (): THREE.MeshStandardMaterial[] => [plateMat, plateBackMat, plateBackMat, plateBackMat, plateBackMat, plateBackMat];
  const plateFront = new THREE.Mesh(new THREE.BoxGeometry(W * 0.56, 0.16, 0.02), plateGeos());
  plateFront.position.set(0, baseY + chassisH * 0.2, L * 1.055);
  group.add(plateFront);
  const plateRear = new THREE.Mesh(new THREE.BoxGeometry(W * 0.56, 0.16, 0.02), plateGeos());
  plateRear.position.set(0, baseY + chassisH * 0.28, -L * 1.055);
  plateRear.rotation.y = Math.PI;
  group.add(plateRear);
  // Fake rear plate on the bumper valance (second, smaller, tilted).
  const fakePlate = new THREE.Mesh(new THREE.BoxGeometry(W * 0.42, 0.11, 0.015), plateGeos());
  fakePlate.position.set(0, baseY + 0.03, -L * 1.06);
  fakePlate.rotation.x = 0.25;
  group.add(fakePlate);

  // ---- front grille + radiator core behind it ----
  const grille = new THREE.Mesh(new THREE.BoxGeometry(W * 0.9, 0.18, 0.04), darkMat);
  grille.position.set(0, baseY + chassisH * 0.34, L * 1.0);
  group.add(grille);
  // Radiator fin texture just behind the grille slats.
  const radMat = new THREE.MeshStandardMaterial({
    map: radiatorTexture(), roughness: 0.85, metalness: 0.35, envMapIntensity: 0.4,
  });
  const radiator = new THREE.Mesh(new THREE.BoxGeometry(W * 0.86, 0.2, 0.03), radMat);
  radiator.position.set(0, baseY + chassisH * 0.34, L * 0.985);
  group.add(radiator);
  for (let i = 0; i < 6; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(W * 0.9, 0.016, 0.02), chromeMat);
    slat.position.set(0, baseY + chassisH * 0.34 - 0.062 + i * 0.026, L * 1.025);
    group.add(slat);
  }
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 16), chromeMat);
  badge.rotation.x = Math.PI / 2;
  badge.position.set(0, baseY + chassisH * 0.38, L * 1.035);
  group.add(badge);
  // Lower intake under the grille.
  const intake = new THREE.Mesh(new THREE.BoxGeometry(W * 1.1, 0.1, 0.05), darkMat);
  intake.position.set(0, baseY + chassisH * 0.12, L * 0.99);
  group.add(intake);

  // ---- exhaust pipes (twin tips with dark inner bore) ----
  const boreMat = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.9 });
  for (const ex of [-0.16, 0.16]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.18, 14), chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex * W, baseY + 0.1, -L * 1.02);
    group.add(pipe);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.02, 12), boreMat);
    bore.rotation.x = Math.PI / 2;
    bore.position.set(ex * W, baseY + 0.1, -L * 1.11);
    group.add(bore);
  }

  // ---- splitter and diffuser ----
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(W * 1.92, 0.06, 0.34), carbonMat);
  splitter.position.set(0, baseY - 0.01, L * 0.96);
  group.add(splitter);
  // Splitter end fences.
  for (const side of [-1, 1]) {
    const fence = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.09, 0.3), carbonMat);
    fence.position.set(side * W * 0.94, baseY + 0.03, L * 0.96);
    group.add(fence);
  }

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(W * 1.76, 0.13, 0.3), carbonMat);
  diffuser.position.set(0, baseY + 0.04, -L * 0.94);
  group.add(diffuser);
  // Diffuser fins.
  for (const fx of [-0.45, -0.15, 0.15, 0.45]) {
    const finD = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.28), carbonMat);
    finD.position.set(fx * W, baseY + 0.05, -L * 0.96);
    group.add(finD);
  }

  // ---- spoiler (airfoil blade + swan-neck mounts + endplates) ----
  if (shape.hasSpoiler) {
    const bladeY = baseY + chassisH + shape.spoilerHeight * 0.9;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(W * 1.72, 0.055, 0.38), carbonMat);
    blade.position.set(0, bladeY, -L * 0.93);
    blade.rotation.x = -0.1;
    blade.castShadow = detail === 'high';
    group.add(blade);
    // Thin gurney flap on the trailing edge.
    const gurney = new THREE.Mesh(new THREE.BoxGeometry(W * 1.72, 0.05, 0.02), carbonMat);
    gurney.position.set(0, bladeY + 0.03, -L * 0.93 - 0.19);
    gurney.rotation.x = -0.1;
    group.add(gurney);
    // Endplates on the spoiler blade.
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.24, 0.42), carbonMat);
      plate.position.set(side * W * 0.86, bladeY - 0.02, -L * 0.93);
      plate.rotation.x = -0.1;
      group.add(plate);
    }
    // Swan-neck mounts: uprights leaning forward, bolted to the blade.
    for (const side of [-1, 1]) {
      const mount = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, Math.max(0.08, shape.spoilerHeight * 0.95), 0.1),
        darkMat,
      );
      mount.position.set(side * W * 0.45, baseY + chassisH + shape.spoilerHeight * 0.42, -L * 0.9);
      mount.rotation.x = 0.35;
      group.add(mount);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.2), darkMat);
      foot.position.set(side * W * 0.45, baseY + chassisH + 0.015, -L * 0.94);
      group.add(foot);
    }
  }

  // ---- lights: LED headlights with DRL strip + housing ----
  const headMat = new THREE.MeshBasicMaterial({ color: 0xeaf4ff });
  const drlMat = new THREE.MeshBasicMaterial({ color: 0x9fdcff });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x11151b, roughness: 0.35, metalness: 0.6 });
  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(W * 0.44, 0.16, 0.08), housingMat);
    housing.position.set(side * W * 0.52, baseY + chassisH * 0.58, L * 0.985);
    group.add(housing);
    const hl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.36, 0.07, 0.05), headMat.clone());
    hl.position.set(side * W * 0.52, baseY + chassisH * 0.6, L * 1.0);
    group.add(hl);
    headLights.push(hl);
    nameNode(side < 0 ? 'light-head-l' : 'light-head-r', hl);
    // Projector lenses inside the housing.
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xbfe3ff, roughness: 0.05, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04,
      envMapIntensity: 2,
    });
    for (const off of [-W * 0.1, 0, W * 0.1]) {
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), lensMat);
      lens.scale.set(1, 0.8, 0.6);
      lens.position.set(side * W * 0.52 + off, baseY + chassisH * 0.6, L * 1.02);
      group.add(lens);
    }
    // Indicator segment at the outer end.
    const indMat = new THREE.MeshBasicMaterial({ color: 0xffa02e });
    const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.04), indMat);
    indicator.position.set(side * W * 0.72, baseY + chassisH * 0.6, L * 1.0);
    group.add(indicator);
    const drl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.36, 0.025, 0.03), drlMat);
    drl.position.set(side * W * 0.52, baseY + chassisH * 0.53, L * 1.01);
    group.add(drl);
    // Fog lamp low in the bumper.
    const fog = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 10), lensMat);
    fog.rotation.x = Math.PI / 2;
    fog.position.set(side * W * 0.68, baseY + chassisH * 0.22, L * 0.995);
    group.add(fog);
  }

  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff1e3c });
  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(W * 0.46, 0.14, 0.06), housingMat);
    housing.position.set(side * W * 0.48, baseY + chassisH * 0.62, -L * 0.995);
    group.add(housing);
    const bl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.4, 0.07, 0.05), brakeMat.clone());
    bl.material.color.set(0x8a0d1c);
    bl.position.set(side * W * 0.48, baseY + chassisH * 0.62, -L * 1.01);
    group.add(bl);
    brakeLights.push(bl);
    nameNode(side < 0 ? 'light-brake-l' : 'light-brake-r', bl);
    // Reverse light segment (inner) + indicator (outer).
    const revMat = new THREE.MeshBasicMaterial({ color: 0xe8f2ff });
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.04), revMat);
    rev.position.set(side * W * 0.3, baseY + chassisH * 0.62, -L * 1.01);
    group.add(rev);
    const indMat2 = new THREE.MeshBasicMaterial({ color: 0xffa02e });
    const rearInd = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.04), indMat2);
    rearInd.position.set(side * W * 0.68, baseY + chassisH * 0.62, -L * 1.01);
    group.add(rearInd);
  }
  // Full-width third brake strip.
  const thirdBrake = new THREE.Mesh(new THREE.BoxGeometry(W * 0.7, 0.03, 0.04), brakeMat.clone());
  (thirdBrake.material as THREE.MeshBasicMaterial).color.set(0x8a0d1c);
  thirdBrake.position.set(0, baseY + chassisH * 0.56, -L * 1.01);
  group.add(thirdBrake);
  brakeLights.push(thirdBrake);
  nameNode('light-brake-center', thirdBrake);


  }

  // ---- wheels ----
  const wheels: THREE.Object3D[] = [];
  const frontWheels: THREE.Object3D[] = [];
  const frontPivots: THREE.Object3D[] = [];
  const allPivots: THREE.Object3D[] = [];
  // Tyre + separate sidewall discs so lettering/dots read on the faces.
  const wheelGeo = geometryCache.wheel;
  const sidewallGeo = geometryCache.sidewall;
  const rimGeo = geometryCache.rim;

  const wheelPositions: [number, number, number, boolean][] = [
    [-W * 0.99, wr, L * 0.66, true],
    [W * 0.99, wr, L * 0.66, true],
    [-W * 0.99, wr, -L * 0.68, false],
    [W * 0.99, wr, -L * 0.68, false],
  ];

  // Twin-spoke layout: 5 wide spokes, each split into two thin arms.
  const spokeGeo = new THREE.BoxGeometry(0.045, wr * 0.52, 0.13);
  const hubGeo = new THREE.CylinderGeometry(wr * 0.17, wr * 0.17, 0.36, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const discGeo = geometryCache.disc;
  const lugGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.38, 6);
  lugGeo.rotateZ(Math.PI / 2);

  const wheelNames = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'] as const;
  let wheelOrdinal = 0;
  for (const [x, y, z, isFront] of wheelPositions) {
    const pivot = new THREE.Object3D();
    pivot.name = wheelNames[wheelOrdinal++] ?? `wheel-${wheelOrdinal}`;
    pivot.position.set(x, y, z);
    const spin = new THREE.Object3D();
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.castShadow = detail === 'high';
    spin.add(tire);
    if (!hi) {
      spin.add(new THREE.Mesh(rimGeo, rimMat));
    } else {
      const sidewall = new THREE.Mesh(sidewallGeo, tireMat);
      spin.add(sidewall);
      // Valve stem on the outer face.
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.07, 6), chromeMat);
      valve.rotation.z = Math.PI / 2;
      valve.position.set((x < 0 ? 1 : -1) * 0.17, wr * 0.42, 0);
      spin.add(valve);
      // Brake disc (vented look: two stacked discs with a gap) + caliper.
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.x = -0.05;
      spin.add(disc);
      const disc2 = new THREE.Mesh(discGeo, discMat);
      disc2.position.x = 0.05;
      spin.add(disc2);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.2, wr * 0.42, 0.18), caliperMat);
      caliper.position.set(0, wr * 0.24, 0);
      spin.add(caliper);
      // Rim barrel + 5 twin spokes + hub + lugs (outer face).
      const rim = new THREE.Mesh(rimGeo, rimMat);
      spin.add(rim);
      const outer = x < 0 ? 1 : -1;
      // Polished lip ring on the outer rim edge.
      const lipGeo = geometryCache.lip;
      const lip = new THREE.Mesh(lipGeo, chromeMat);
      lip.rotation.y = Math.PI / 2;
      lip.position.x = outer * 0.16;
      spin.add(lip);
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        for (const tilt of [-0.16, 0.16]) {
          const spoke = new THREE.Mesh(spokeGeo, rimMat);
          spoke.position.set(outer * 0.17, Math.cos(a) * wr * 0.3, Math.sin(a) * wr * 0.3);
          spoke.rotation.x = -a + tilt;
          spin.add(spoke);
        }
      }
      const hub = new THREE.Mesh(hubGeo, rimMat);
      hub.position.x = outer * 0.17;
      spin.add(hub);
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        const lug = new THREE.Mesh(lugGeo, discMat);
        lug.position.set(outer * 0.19, Math.cos(a) * wr * 0.1, Math.sin(a) * wr * 0.1);
        spin.add(lug);
      }
    }
    pivot.add(spin);
    spin.name = `${pivot.name}-spin`;
    nodes.set(pivot.name, pivot);
    group.add(pivot);
    wheels.push(spin);
    allPivots.push(pivot);
    if (isFront) { frontWheels.push(pivot); frontPivots.push(pivot); }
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
  nameNode('glow', glow);
  group.add(glow);

  group.traverse((obj) => {
    obj.frustumCulled = true;
  });

  return { group, wheels, frontWheels, frontPivots, allPivots, brakeLights, headLights, glow, exportSpec, nodes };
}
