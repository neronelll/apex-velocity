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
import { buildBodyKit } from './CarBodyKit';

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
    wheel: makeWheelGeometry(wr, wheelSegments, 1, 0.26),
    sidewall: makeWheelGeometry(wr, wheelSegments, 0.985, 0.272),
    rim: makeWheelGeometry(wr, rimSegments, 0.70, 0.28),
    disc: makeWheelGeometry(wr, discSegments, 0.50, 0.05),
    lip: new THREE.TorusGeometry(wr * 0.70, 0.018, 6, lipSegments),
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
        map: carbonTex, color: 0xaeb2b9, roughness: 0.52, metalness: 0.15,
        clearcoat: 0.3, clearcoatRoughness: 0.32, envMapIntensity: 0.65,
      })
    : new THREE.MeshStandardMaterial({ map: carbonTex, color: 0xaeb2b9, roughness: 0.5, metalness: 0.18, envMapIntensity: 0.8 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.08, metalness: 1, envMapIntensity: hi ? 1.6 : 1 });
  const glassMat: THREE.Material = hi
    ? new THREE.MeshPhysicalMaterial({
        color: 0x0d1a28, roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.015,
        transparent: true, opacity: 0.82, envMapIntensity: 2.1,
      })
    : new THREE.MeshStandardMaterial({ color: 0x0d1a28, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.78, envMapIntensity: 1.6 });
  const tireTex = tyreTexture();
  const tireMat = new THREE.MeshStandardMaterial({ map: tireTex, color: 0x70767d, roughness: 0.9, metalness: 0 });
  const rubber = new THREE.MeshStandardMaterial({color: 0x181a1d, roughness: .9});
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x2f343c,
    roughness: 0.26,
    metalness: 1,
    envMapIntensity: 1.5,
  });
  const steelRim = new THREE.MeshStandardMaterial({ color: 0xb9c2cb, metalness: 0.95, roughness: 0.22, envMapIntensity: 1.5 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x5c656f, roughness: 0.36, metalness: 0.95, envMapIntensity: 0.9 });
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
  let bodyHull: ReturnType<typeof import('./CarHull').hullMetrics> | null = null;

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
    const kitMats = { bodyMat, darkMat, carbonMat, chromeMat, glassMat };
    const kit = buildBodyKit(group, detail, spec, hi, kitMats, nameNode, headLights, brakeLights);
    bodyHull = kit.hull;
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

  const wheelXPos = bodyHull ? bodyHull.wheelX : W * 0.99;
  const wheelPositions: [number, number, number, boolean][] = [
    [-wheelXPos, wr, L * 0.66, true],
    [wheelXPos, wr, L * 0.66, true],
    [-wheelXPos, wr, -L * 0.68, false],
    [wheelXPos, wr, -L * 0.68, false],
  ];

  // Twin-spoke layout: 5 wide spokes, each split into two thin arms.
  const spokeGeo = new THREE.BoxGeometry(.022, wr * .52, .022);
  const hubGeo = new THREE.CylinderGeometry(wr * 0.145, wr * 0.145, 0.036, 14);
  hubGeo.rotateZ(Math.PI / 2);
  const discGeo = geometryCache.disc;
  const lugGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.018, 6);
  lugGeo.rotateZ(Math.PI / 2);

  const wheelNames = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'] as const;
  let wheelOrdinal = 0;
  for (const [x, y, z, isFront] of wheelPositions) {
    const pivot = new THREE.Object3D();
    pivot.name = wheelNames[wheelOrdinal++] ?? `wheel-${wheelOrdinal}`;
    pivot.position.set(x, y, z);
    const spin = new THREE.Object3D();
    spin.position.x = bodyHull ? 0 : -Math.sign(x) * (isOpenWheel(spec) ? .135 : .065);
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
      // Build low-detail star explicitly (rotating each arm radially).
      const lowSpokes: THREE.BufferGeometry[] = [];
      for (let n = 0; n < 5; n++) {
        const a = n * Math.PI * .2;
        lowSpokes.push(transformed(
          new THREE.BoxGeometry(.016, wr * .54, .024),
          Math.sign(x) * .146, Math.cos(a) * wr * .4, Math.sin(a) * wr * .4,
          a, 0, 0,
        ));
      }
      spin.add(new THREE.Mesh(mergeStatic(lowSpokes), steelRim));
    } else {
      const sidewall = new THREE.Mesh(sidewallGeo, rubber);
      spin.add(sidewall);
      // Valve stem on the outer face.
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.055, 6), chromeMat);
      valve.rotation.z = Math.PI / 2;
      valve.position.set(Math.sign(x) * 0.139, wr * 0.5, 0);
      spin.add(valve);
      // Brake disc sits just outside the dark barrel face. The calliper
      // follows the steering upright but never spins with the rim.
      const outer = Math.sign(x);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.scale.x = .1;
      disc.position.x = outer * .143;
      spin.add(disc);
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(.045, wr * .28, .065), caliperMat);
      caliper.position.set(spin.position.x + outer * .13, wr * .04, -wr * .3);
      pivot.add(caliper);
      // Rim barrel + 5 twin spokes + hub + lugs (outer face, proud of the tyre).
      const rim = new THREE.Mesh(rimGeo, rimMat);
      spin.add(rim);
      // Polished lip ring on the outer rim edge.
      const lipGeo = geometryCache.lip;
      const lip = new THREE.Mesh(lipGeo, steelRim);
      lip.rotation.y = Math.PI / 2;
      lip.position.x = outer * 0.145;
      spin.add(lip);
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        for (const tilt of [-0.15, 0.15]) {
          const spoke = new THREE.Mesh(spokeGeo, steelRim);
          spoke.position.set(outer * 0.15, Math.cos(a + tilt * 0.35) * wr * 0.39, Math.sin(a + tilt * 0.35) * wr * 0.39);
          spoke.rotation.x = a + tilt * 1.5;
          spin.add(spoke);
        }
      }
      const hub = new THREE.Mesh(hubGeo, steelRim);
      hub.position.x = outer * 0.153;
      spin.add(hub);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(wr * 0.07, wr * 0.07, 0.02, 12), rimMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.x = outer * 0.166;
      spin.add(cap);
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        const lug = new THREE.Mesh(lugGeo, discMat);
        lug.position.set(outer * 0.17, Math.cos(a) * wr * 0.1, Math.sin(a) * wr * 0.1);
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
