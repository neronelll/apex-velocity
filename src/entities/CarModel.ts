/**
 * Procedural car meshes, shared by the race and the garage preview.
 * Curved body: the chassis, hood and cabin are built from a rounded box
 * (BoxGeometry with many segments, vertices pulled in by a falloff), so
 * edges catch light instead of showing hard low-poly planes.
 */

import * as THREE from 'three';
import { buildPrototype, isOpenWheel } from './Prototype';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarSpec } from '../types';
import { buildCarExport, type CarExport } from '../data/car-export';
import { carbonTexture, liveryTexture, plateTexture, radiatorTexture, tyreTexture } from '../world/Textures';

/** Sweep a narrow trim piece over the curved tail. All lenses share the
 * same crown so the running light remains continuous in a three-quarter view. */
function tailBand(halfWidth: number, x0: number, x1: number, height: number, depth: number): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry((x1 - x0) * halfWidth, height, 0.024, 24, 1, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + (x1 + x0) * 0.5 * halfWidth;
    const edge = x / halfWidth;
    pos.setXYZ(i, x, pos.getY(i) + 0.095 * edge ** 6, pos.getZ(i) + depth + 0.21 * edge ** 4);
  }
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
  const wheelSegments = far ? 6 : detail === 'high' ? 36 : 16;
  const rimSegments = far ? 6 : detail === 'high' ? 24 : 14;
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
        color: spec.bodyColor, roughness: 0.22, metalness: 0.05,
        clearcoat: 1, clearcoatRoughness: 0.025, envMapIntensity: 1.55, flatShading: false,
        specularIntensity: 1.0,
      })
    : new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.28, metalness: 0.12, envMapIntensity: 1.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.7, metalness: 0.35 });
  const carbonMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        map: carbonTex, color: 0xffffff, roughness: 0.26, metalness: 0.5,
        clearcoat: 0.9, clearcoatRoughness: 0.12, envMapIntensity: 1.25,
      })
    : new THREE.MeshStandardMaterial({ map: carbonTex, color: 0xffffff, roughness: 0.42, metalness: 0.35, envMapIntensity: 1.1 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.08, metalness: 1, envMapIntensity: hi ? 1.6 : 1 });
  const glassMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: 0x0d1a28, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.015,
        transparent: true, opacity: 0.74, envMapIntensity: 2.1,
      })
    : new THREE.MeshStandardMaterial({ color: 0x0d1a28, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.78, envMapIntensity: 1.6 });
  const tireTex = tyreTexture();
  const tireMat = new THREE.MeshStandardMaterial({ map: tireTex, color: 0xb7bdc3, roughness: 0.9, metalness: 0 });
  const rubber = new THREE.MeshStandardMaterial({color: 0x181a1d, roughness: .9});
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x7d8590,
    roughness: 0.08,
    metalness: 1,
    envMapIntensity: 1.8,

  });
  const steelRim = new THREE.MeshStandardMaterial({ color: 0xa2a9ad, metalness: .65, roughness: .29 });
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
  const belt = baseY + chassisH * 1.48;

  const wedge = shape.blockiness;
  const bodyRadius = THREE.MathUtils.lerp(0.2, 0.07, wedge);
  const cabinHeight = shape.cabinHeight * 0.92;
  const cabinLength = L * 2 * shape.cabinLength;

  const headLights: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];

  if (isOpenWheel(spec)) {
    buildPrototype(group, detail, { paint: bodyMat, glass: glassMat, carbon: carbonMat, rubber, metal: rimMat },
      nameNode, brakeLights, headLights);
  } else if (far) {
    // Far silhouette (08.05): fixed trim is baked into a few merged meshes,
    // one per material family. Paint and accent materials stay per-car;
    // tyre/main geometries come from the shape cache and are shared.
    const bodyGeo = mergeStatic([
      transformed(roundedBox(W * 2.12, belt - baseY, L * 2, bodyRadius, THREE.MathUtils.lerp(0.84, 0.94, wedge), 0.98, 0, 0.05, shellSegments), 0, baseY, 0),
      transformed(roundedBox(W * 1.82, H * 0.36, L * 0.86, 0.14, 0.78, 0.6, 0.06, 0.03, shellSegments), 0, baseY + chassisH * 0.9 + H * 0.18, L * 0.48),
      transformed(roundedBox(W * 1.22, 0.07, cabinLength * 0.62, 0.032, 0.92, 0.84, 0, 0.02, shellSegments), 0, belt + cabinHeight - 0.03, shape.cabinOffset * L - L * 0.03),
      transformed(new THREE.BoxGeometry(W * 0.34, 0.02, L * 1.78), 0, baseY + chassisH * 0.9 + H * 0.34 + 0.012, L * 0.05),
    ]);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.name = 'body';
    nameNode('body', body);
    group.add(body);

    const glassGeo = transformed(roundedBox(W * 1.66, cabinHeight, cabinLength, Math.min(0.22, cabinHeight * 0.55), shape.blockiness > 0.5 ? 0.8 : 0.64, shape.blockiness > 0.5 ? 0.76 : 0.5, shape.blockiness > 0.5 ? 0 : -L * 0.08, 0.02, shellSegments), 0, belt - 0.055, shape.cabinOffset * L);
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
    darkParts.push(transformed(roundedBox(W * 1.74, .11, .32, .049, 1.04, .98, 0, .004, [12,4,4]), 0, baseY + 0.04, -L * 0.94));
    darkParts.push(transformed(new THREE.BoxGeometry(W * 1.92, 0.06, 0.34), 0, baseY - 0.01, L * 0.96));
    const darkMesh = new THREE.Mesh(mergeStatic(darkParts), darkMat);
    group.add(darkMesh);

    const carbonParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      carbonParts.push(transformed(new THREE.BoxGeometry(0.2, 0.12, 0.09), side * W * 1.055, belt + 0.074, L * 0.32));
      carbonParts.push(transformed(new THREE.BoxGeometry(0.14, 0.03, 0.03), side * W * 0.96, belt + 0.05, L * 0.32));
    }
    if (shape.hasSpoiler) {
      const bladeY = baseY + chassisH * 1.48 + shape.spoilerHeight * 0.9;
      carbonParts.push(transformed(new THREE.BoxGeometry(W * 1.72, 0.055, 0.38), 0, bladeY, -L * 0.93, -0.1));
      carbonParts.push(transformed(new THREE.BoxGeometry(W * 1.72, 0.05, 0.02), 0, bladeY + 0.03, -L * 0.93 - 0.19, -0.1));
      for (const side of [-1, 1]) {
        carbonParts.push(transformed(new THREE.BoxGeometry(0.03, 0.24, 0.42), side * W * 0.86, bladeY - 0.02, -L * 0.93, -0.1));
        carbonParts.push(transformed(new THREE.BoxGeometry(0.05, Math.max(0.08, shape.spoilerHeight * 0.95), 0.1), side * W * 0.45, baseY + chassisH * 1.48 + shape.spoilerHeight * 0.42, -L * 0.9, 0.35));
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
  // roundedBox has its origin on the underside. Sculpt the crown and
  // shoulder over each axle, leaving a continuous rear deck below the glass.
  const bodyGeo = roundedBox(W * 2.12, belt - baseY, L * 2, bodyRadius,
    0.88 + 0.05 * wedge, 0.975, 0, 0.025, hi ? [32, 16, 36] : [16, 9, 22]);
  const vertices = bodyGeo.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    const u = x / W, v = z / L, t = y / (belt - baseY);
    const axle = v > 0 ? 0.66 : -0.68;
    const arc = Math.max(0, 1 - ((z - L * axle) / (wr * 1.17)) ** 2);
    const opening = arc > 0 ? Math.max(0, wr * (1 + Math.sqrt(arc)) - baseY) : 0;
    const cut = THREE.MathUtils.smoothstep(Math.abs(u), .67, .92) * opening;
    const flare = Math.exp(-(((Math.abs(v) - 0.67) / 0.215) ** 2));
    const tail = Math.max(0, -v) ** 5;
    const shoulder = 0.135 * flare * u ** 2 + 0.044 * (1 - u ** 2) - 0.19 * Math.max(v, 0) ** 4;
    // Return the lower sill under the car and inset the tailgate between the haunches.
    const tuck = tail * (0.21 * u ** 4 + 0.24 * (t - 0.53) ** 2
      + 0.07 * Math.exp(-(((t - .50) / .16) ** 2)) * (1 - Math.min(1, u ** 2))
      + .058 * (1 - t) ** 3);
    const width = 1 + (.063 * flare - .031) * u ** 4 - .11 * (1 - t) ** 3 * tail;
    vertices.setXYZ(i, x * width, y + t ** 2 * shoulder
      + (1 - t) * Math.min(cut, belt - baseY - 0.075), z + tuck);
  }
  bodyGeo.computeVertexNormals();
  smoothWeldNormals(bodyGeo);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = baseY;
  nameNode('body', body);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // ---- hood wedge over the front half ----
  const hood = new THREE.Mesh(
    roundedBox(W * 1.82, H * 0.36, L * 0.86, 0.14, 0.78, 0.6, 0.06, 0.03, shellSegments),
    bodyMat,
  );
  hood.position.set(0, belt - H * 0.36, L * 0.44);
  hood.rotation.x = 0.08;
  hood.castShadow = detail === 'high';
  group.add(hood);

  // ---- hood vents (dark slots) ----
  for (const side of [-1, 1]) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(W * 0.22, 0.018, L * 0.3), darkMat);
    vent.position.set(side * W * 0.34, baseY + chassisH * 0.9 + H * 0.34 + 0.006, L * 0.55);
    vent.rotation.x = -0.06;
    group.add(vent);
  }

  // Windshield, side glass and backlight share one curved canopy.
  const cabinBase = belt - 0.055;
  const roofY = cabinBase + cabinHeight;
  const roofZ = shape.cabinOffset * L - 0.025 * L;
  const canopy = roundedBox(W * 1.78, cabinHeight, cabinLength * 1.14,
    0.105, 0.93, 0.96, 0, 0.012, shellSegments);
  const glassPoints = canopy.getAttribute('position');
  const rake = wedge > 0.5 ? 0.23 : 0.52;
  for (let i = 0; i < glassPoints.count; i++) {
    const t = glassPoints.getY(i) / cabinHeight;
    glassPoints.setX(i, glassPoints.getX(i) * (1 - 0.19 * t));
    const crown = 1 - 0.21 * (glassPoints.getX(i) / W) ** 2;
    glassPoints.setZ(i, glassPoints.getZ(i) * (1 - rake * t) * crown);
  }
  canopy.computeVertexNormals();
  smoothWeldNormals(canopy);
  const cabin = new THREE.Mesh(canopy, glassMat);
  cabin.position.set(0, cabinBase, roofZ);
  nameNode('cabin', cabin);
  cabin.castShadow = true;
  group.add(cabin);
  if (hi) {
    // Seats and a dark parcel shelf give the tinted glass actual depth.
    group.add(new THREE.Mesh(roundedBox(W * 1.46, .06, cabinLength * .9, .026), darkMat)
      .translateY(cabinBase + .022).translateZ(roofZ));
    for (const sign of [-1, 1]) {
      const rest = new THREE.Mesh(roundedBox(.275, cabinHeight * .6, .18, .066, .9, 1, 0, .003, [6,5,4]), darkMat);
      rest.position.set(sign * W * .38, cabinBase + .08, roofZ - .05);
      rest.rotation.x = -.12;
      const back = new THREE.Mesh(roundedBox(.48, .19, .16, .052, .72, 1, 0, 0, [6,4,4]), darkMat);
      back.position.set(sign * W * .38, cabinBase, roofZ - .07);
      group.add(back);
      group.add(rest);
    }
  }
  const roof = new THREE.Mesh(roundedBox(W * 1.38, 0.084, cabinLength * (1.06 - rake),
    0.04, 0.93, 0.91, 0, 0.012, [10, 4, 8]), bodyMat);
  roof.position.set(0, roofY - 0.042, roofZ);
  group.add(roof);
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.24, metalness: 0.45 });
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.03, cabinHeight * 0.91, 0.095), pillarMat);
    pillar.position.set(side * W * 0.81, cabinBase + cabinHeight * 0.5, roofZ);
    pillar.rotation.z = side * 0.37;
    group.add(pillar);
    for (const end of [-1, 1]) {
      const foot = new THREE.Vector3(side * W * 0.77, cabinBase + 0.036, roofZ + end * cabinLength * 0.485);
      const top = new THREE.Vector3(side * W * 0.621, roofY, roofZ + end * cabinLength * (0.51 - rake * 0.5));
      const vector = top.clone().sub(foot);
      const post = new THREE.Mesh(roundedBox(end < 0 ? 0.162 : 0.089, vector.length(), 0.116,
        0.044, 0.77, 1, 0, 0, [4, 4, 4]), bodyMat);
      post.position.copy(foot);
      post.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector.normalize());
      group.add(post);
    }
  }
  const fin = new THREE.Mesh(roundedBox(0.043, 0.058, 0.16, 0.018, 0.54, 0.36, -0.035, 0, [3,3,4]), bodyMat);
  fin.position.set(0, roofY + 0.012, roofZ - cabinLength * 0.16);
  group.add(fin);

  // ---- side skirts ----
  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, L * 0.92), darkMat);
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
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(L * .84, chassisH * 0.78), livMat);
      decal.position.set(side * (W * 1.06 + .009), baseY + chassisH * 0.61, -L * 0.02);
      decal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(decal);
    }
    // Hood decal: centre stripe + number roundel.
    const hoodDecal = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.9, L * 0.7), livMat);
    hoodDecal.rotation.x = -Math.PI / 2 + 0.06;
    hoodDecal.position.set(0, baseY + chassisH * 0.9 + H * 0.37, L * 0.52);
    group.add(hoodDecal);
  }

  // ---- mirrors (carbon cap + glass face) ----
  const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9fb6c9, roughness: 0.03, metalness: 0.9, envMapIntensity: 2.2,
  });
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(roundedBox(0.22, 0.106, 0.14, 0.045, 0.87, 0.8, 0, 0, [4,3,4]), bodyMat);
    mirror.position.set(side * W * 1.055, belt + 0.022, L * 0.32);
    mirror.castShadow = detail === 'high';
    group.add(mirror);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.095, 0.015), mirrorGlassMat);
    glass.position.set(side * W * 1.055, belt + 0.074, L * 0.32 - 0.069);
    group.add(glass);
    const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.03), darkMat);
    mirrorArm.position.set(side * W * 0.96, belt + 0.05, L * 0.32);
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
  const archMat = bodyMat;
      for (const [x, , z] of [
    [-W * 0.99, wr, L * 0.66],
    [W * 0.99, wr, L * 0.66],
    [-W * 0.99, wr, -L * 0.68],
    [W * 0.99, wr, -L * 0.68],
  ] as const) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(wr * 1.063, 0.022, hi ? 6 : 3, 14, Math.PI), archMat);
    arch.position.set(x * 1.086, wr, z);
    arch.rotation.y = Math.PI / 2;
    arch.rotation.x = 0;
    group.add(arch);
  }

  // ---- bumpers (front/rear, body colour with a dark lower valance) ----
  const bumperMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: spec.bodyColor, roughness: 0.24, metalness: 0.3,
        clearcoat: 0.85, clearcoatRoughness: 0.12, envMapIntensity: 1.35,
      })
    : new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.34, metalness: 0.3, envMapIntensity: 1.25 });
  const valanceMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.75, metalness: 0.2 });
  const bumperFront = new THREE.Mesh(roundedBox(W * 1.98, 0.174, 0.16, 0.07, 0.9, 1, 0, 0, shellSegments), bumperMat);
  bumperFront.position.set(0, baseY + chassisH * 0.24, L * 0.98);
  bumperFront.castShadow = detail === 'high';
  group.add(bumperFront);
  const rearLip = new THREE.Mesh(tailBand(W, -0.85, 0.85, 0.019, 0.043), carbonMat);
  rearLip.position.set(0, belt, -L);
  group.add(rearLip);
  const lipCap = new THREE.Mesh(tailBand(W, -.85, .85, .031, .04), bodyMat);
  lipCap.position.set(0, belt + .018, -L);
  group.add(lipCap);
  const valanceFront = new THREE.Mesh(new THREE.BoxGeometry(W * 1.7, 0.1, 0.08), valanceMat);
  valanceFront.position.set(0, baseY + 0.02, L * 1.0);
  group.add(valanceFront);
  const valance = new THREE.Mesh(tailBand(W, -.895, .895, .121, .045), valanceMat);
  valance.position.set(0, baseY + .095, -L);
  group.add(valance);
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(plateNumberFor(spec.id)), roughness: .36 });
  const plateRear = new THREE.Mesh(new THREE.PlaneGeometry(W * .44, .105), plateMat);
  plateRear.position.set(0, baseY + chassisH * .7, -L + .022);
  plateRear.rotation.y = Math.PI;
  group.add(plateRear);
  const surround = new THREE.Mesh(roundedBox(W * .55, .136, .068, .025, 1.05), valanceMat);
  surround.position.set(0, plateRear.position.y - .068, -L + .058);
  group.add(surround);
  // Sweep the inlet and the lamp recesses around the same rounded nose.
  const fascia = (side: number, x0: number, x1: number, y: number, height: number,
    rise: number, offset: number, mat: THREE.Material): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(W * (x1 - x0), height, .028, 10, 1, 1);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      // Sample opposite ends of the strip on the left. X stays increasing
      // on both sides, so batching never inverts the triangle winding.
      const t = side * pos.getX(i) / (W * (x1 - x0)) + .5;
      const u = side * (x0 + (x1 - x0) * t);
      const h = pos.getY(i);
      pos.setXYZ(i, u * W, h * (1 - .25 * t) + rise * t ** 2,
        pos.getZ(i) - .071 * u ** 6 - h * .26);
    }
    geo.computeVertexNormals();
    const part = new THREE.Mesh(geo, mat);
    part.position.set(0, y, L + offset);
    group.add(part);
    return part;
  };
  const radMat = new THREE.MeshStandardMaterial({
    map: radiatorTexture(), roughness: .8, metalness: .29, envMapIntensity: .4,
  });
  const intakeY = baseY + .15;
  const grilleGeo = new THREE.BoxGeometry(W * 1.07, .225, .047);
  const corners = grilleGeo.getAttribute('position');
  for (let i = 0; i < corners.count; i++) {
    corners.setX(i, corners.getX(i) * (corners.getY(i) > 0 ? .8 : 1));
  }
  grilleGeo.computeVertexNormals();
  const grille = new THREE.Mesh(grilleGeo, radMat);
  grille.position.set(0, intakeY, L + .051);
  group.add(grille);
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(W * (1 - i * .055), .012, .018), valanceMat);
    slat.position.set(0, intakeY - .069 + i * .046, L + .079);
    group.add(slat);
  }
  for (const side of [-1, 1]) {
    fascia(side, .564, .93, intakeY, .226, .048, .094, radMat);
    for (let i = -1; i <= 1; i++) {
      fascia(side, .59, .89, intakeY + i * .054, .014, .042, .099, valanceMat);
    }
  }

  // ---- exhaust pipes (twin tips with dark inner bore) ----
  const boreMat = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.9 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xced0d5, roughness: 0.19, metalness: 0.88 });
  for (const ex of [-.68, .68]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.052, .058, .10, 24), steel);
    pipe.rotation.x = Math.PI / 2;
    pipe.scale.x = 1.38;
    pipe.position.set(ex * W, baseY + .094, -L + .049);
    group.add(pipe);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(.048, .048, .018, 24), boreMat);
    bore.rotation.x = Math.PI / 2;
    bore.scale.x = 1.38;
    bore.position.set(ex * W, baseY + .094, -L + .006);
    group.add(bore);
  }

  if (hi && (spec.id === 'vipr' || spec.id === 'meridian')) {
    // Recessed cooling slots below the lamps. All trims reuse the grille,
    // valance and metal batches, leaving the animated lenses independent.
    for (const sign of [-1, 1]) {
      const inner = sign < 0 ? -.845 : .43;
      const outer = sign < 0 ? -.43 : .845;
      const ventY = baseY + chassisH * .72;
      const inset = new THREE.Mesh(tailBand(W, inner, outer, .119, -.007), radMat);
      inset.position.set(0, ventY, -L);
      group.add(inset);
      for (const dy of [-.045, -.009, .027]) {
        const slat = new THREE.Mesh(tailBand(W, inner, outer, .013, -.023), valanceMat);
        slat.position.set(0, ventY + dy, -L);
        group.add(slat);
      }
    }
    const edge = new THREE.Mesh(tailBand(W, -.45, .45, .009, .004), steel);
    edge.position.set(0, baseY + .15, -L);
    group.add(edge);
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

  const diffuser = new THREE.Mesh(roundedBox(W * 1.74, .11, .32, .049, 1.04, .98, 0, .004, [12,4,4]), carbonMat);
  diffuser.position.set(0, baseY - .045, -L + .188);
  group.add(diffuser);
  // Diffuser fins.
  for (const fx of [-0.45, -0.15, 0.15, 0.45]) {
    const finD = new THREE.Mesh(new THREE.BoxGeometry(.015, .099, .28), carbonMat);
    finD.position.set(fx * W, baseY + .002, -L + .123);
    finD.rotation.z = fx * .45;
    group.add(finD);
  }

  // ---- spoiler (airfoil blade + swan-neck mounts + endplates) ----
  if (shape.hasSpoiler) {
    const bladeY = baseY + chassisH * 1.48 + shape.spoilerHeight * 0.9;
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
      mount.position.set(side * W * 0.45, baseY + chassisH * 1.48 + shape.spoilerHeight * 0.42, -L * 0.9);
      mount.rotation.x = 0.35;
      group.add(mount);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.2), darkMat);
      foot.position.set(side * W * 0.45, belt + 0.015, -L * 0.94);
      group.add(foot);
    }
  }

  // ---- lights: LED headlights with DRL strip + housing ----
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x11151b, roughness: 0.35, metalness: 0.6 });
  const drl = new THREE.MeshBasicMaterial({ color: 0xb9e8ff });
  const projector = new THREE.MeshStandardMaterial({ color: 0x97b8dd, metalness: .65, roughness: .15 });
  const lampY = belt - .296;
  for (const side of [-1, 1]) {
    fascia(side, .325, .925, lampY, .137, .074, .023, housingMat);
    const hl = fascia(side, .362, .895, lampY + .043, .016, .063, .026,
      new THREE.MeshBasicMaterial({ color: 0xeaf4ff }));
    headLights.push(hl);
    nameNode(side < 0 ? 'light-head-l' : 'light-head-r', hl);
    fascia(side, .442, .884, lampY - .041, .011, .073, .042, drl);
    for (const u of [.55, .674, .792]) {
      const t = (u - .325) / .6;
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(.033,.037,.016,12), projector);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(side * W * u, lampY + .074 * t ** 2, L + .041 - .071 * u ** 6);
      group.add(lens);
    }
  }

  const lightY = belt - .147;
  const bezel = new THREE.Mesh(tailBand(W, -.942, .942, .102, -.001), housingMat);
  bezel.position.set(0, lightY, -L);
  group.add(bezel);
  for (const side of [-1, 0, 1]) {
    const x0 = side < 0 ? -0.91 : side > 0 ? 0.42 : -0.415;
    const x1 = side < 0 ? -0.42 : side > 0 ? 0.91 : 0.415;
    const lamp = new THREE.Mesh(tailBand(W, x0, x1, side ? 0.043 : 0.015, -0.022),
      new THREE.MeshBasicMaterial({ color: 0x8a0d1c, toneMapped: false }));
    lamp.position.set(0, lightY + 0.012, -L);
    group.add(lamp);
    brakeLights.push(lamp);
    nameNode(side < 0 ? 'light-brake-l' : side > 0 ? 'light-brake-r' : 'light-brake-center', lamp);
    if (!side) continue;
    if (hi) {
      for (let segment = 0; segment < 8; segment++) {
        const a = x0 + .015 + segment * .057;
        const cell = new THREE.Mesh(new THREE.BoxGeometry(.009, .031, .005), housingMat);
        const mid = a + .02;
        cell.rotation.y = -Math.atan(.84 * mid ** 3 / W);
        cell.position.set(W * mid, lightY + .012 + .095 * mid ** 6, -L - .036 + .21 * mid ** 4);
        group.add(cell);
      }
    }
    const lens = new THREE.Mesh(tailBand(W, x0, x1, 0.011, -0.022), steel);
    lens.position.set(0, lightY - 0.028, -L);
    group.add(lens);
    const reflector = new THREE.Mesh(tailBand(W, side < 0 ? -.86 : .68, side < 0 ? -.68 : .86, .018, .008), new THREE.MeshBasicMaterial({ color: 0x880a0d }));
    reflector.position.set(0, baseY + .20, -L);
    group.add(reflector);
  }
  if (hi && !shape.hasSpoiler) {
    for (let slat = 0; slat < 6; slat++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(W * (0.96 - slat * 0.016), 0.013, 0.031), pillarMat);
      vent.position.set(0, belt + .048, -L + .225 + slat * .046);
      group.add(vent);
    }
  }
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
  const spokeGeo = new THREE.BoxGeometry(.027, wr * .56, .028);
  const hubGeo = new THREE.CylinderGeometry(wr * 0.17, wr * 0.17, 0.042, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const discGeo = geometryCache.disc;
  const lugGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.02, 6);
  lugGeo.rotateZ(Math.PI / 2);

  const wheelNames = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'] as const;
  let wheelOrdinal = 0;
  for (const [x, y, z, isFront] of wheelPositions) {
    const pivot = new THREE.Object3D();
    pivot.name = wheelNames[wheelOrdinal++] ?? `wheel-${wheelOrdinal}`;
    pivot.position.set(x, y, z);
    const spin = new THREE.Object3D();
    spin.position.x = -Math.sign(x) * (isOpenWheel(spec) ? .135 : .065);
    if (isOpenWheel(spec) && !far) {
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(wr * .877, .008, 4, wheelSegments),
        new THREE.MeshBasicMaterial({color: 0xffc326}));
      stripe.position.x = Math.sign(x) * .16;
      stripe.rotation.y = Math.PI / 2;
      spin.add(stripe);
    }
    const tire = new THREE.Mesh(wheelGeo, hi ? tireMat : rubber);
    tire.castShadow = detail === 'high';
    spin.add(tire);
    if (!hi) {
      spin.add(new THREE.Mesh(rimGeo, rimMat));
      // A single star insert on each visible face keeps rival wheels legible.
      const spokes: THREE.BufferGeometry[] = [];
      for (let n = 0; n < 5; n++) {
        const a = n * Math.PI * .2;
        spokes.push(transformed(new THREE.BoxGeometry(.012, wr * 1.12, .019),
          Math.sign(x) * .17, 0, 0, a));
      }
      spin.add(new THREE.Mesh(mergeStatic(spokes), steelRim));
    } else {
      const sidewall = new THREE.Mesh(sidewallGeo, rubber);
      spin.add(sidewall);
      // Valve stem on the outer face.
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.07, 6), chromeMat);
      valve.rotation.z = Math.PI / 2;
      valve.position.set(Math.sign(x) * 0.167, wr * 0.48, 0);
      spin.add(valve);
      // The disc sits outside the capped tyre. The calliper follows the
      // steering upright but never spins with the rim.
      const outer = Math.sign(x);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.scale.x = .08;
      disc.position.x = outer * .164;
      spin.add(disc);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(.012, wr * .34, .071), caliperMat);
      caliper.position.set(spin.position.x + outer * .17, wr * .055, -wr * .346);
      pivot.add(caliper);
      // Rim barrel + 5 twin spokes + hub + lugs (outer face).
      const rim = new THREE.Mesh(rimGeo, rimMat);
      spin.add(rim);
      // Polished lip ring on the outer rim edge.
      const lipGeo = geometryCache.lip;
      const lip = new THREE.Mesh(lipGeo, steelRim);
      lip.rotation.y = Math.PI / 2;
      lip.position.x = outer * 0.16;
      spin.add(lip);
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        for (const tilt of [-0.16, 0.16]) {
          const spoke = new THREE.Mesh(spokeGeo, steelRim);
          spoke.position.set(outer * 0.187, Math.cos(a) * wr * 0.3, Math.sin(a) * wr * 0.3);
          spoke.rotation.x = a + tilt;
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
    opacity: 0.035,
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

/** Merge rigid trim within a single local frame. Never batch named parts,
 * transparent glass, animated light sources, or shared wheel buffers. */
export function batchTrim(model: CarModel): void {
  for (const parent of [model.group, ...model.wheels]) {
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const obj of parent.children) {
      if (!(obj instanceof THREE.Mesh) || obj.name || obj.children.length ||
          obj.geometry.userData.sharedGeometry || Array.isArray(obj.material) ||
          obj.material.transparent || obj.castShadow || !obj.geometry.index) continue;
      const list = batches.get(obj.material) ?? [];
      list.push(obj);
      batches.set(obj.material, list);
    }
    for (const [material, list] of batches) {
      if (list.length < 2) continue;
      const geo = mergeStatic(list.map(mesh => {
        mesh.updateMatrix();
        return mesh.geometry.clone().applyMatrix4(mesh.matrix);
      }));
      parent.remove(...list);
      parent.add(new THREE.Mesh(geo, material));
    }
  }
}
