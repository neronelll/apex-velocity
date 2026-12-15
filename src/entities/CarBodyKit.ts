import * as THREE from 'three';
import type { CarSpec } from '../types';
import { plateTexture, radiatorTexture, liveryTexture, carbonTexture } from '../world/Textures';
import {
  buildCanopyGeometry, buildHullGeometry, buildRoofGeometry, canopyBaseZ, canopyMetrics,
  canopyPoint, hullMetrics, hullSideSurfaceX, hullTopSurfaceY,
  type CanopyMetrics, type HullMetrics,
} from './CarHull';
import type { CarDetail } from './CarModel';

export interface BodyKitMats {
  bodyMat: THREE.Material;
  darkMat: THREE.Material;
  carbonMat: THREE.Material;
  chromeMat: THREE.Material;
  glassMat: THREE.Material;
}

export interface BodyKitResult {
  hull: HullMetrics;
  canopy: CanopyMetrics;
}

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

function roundedBox(
  w: number, h: number, d: number, radius: number,
  pinchTopX = 1, pinchTopZ = 1, shiftTopZ = 0, bulge = 0,
  segments: [number, number, number] = [8, 5, 10],
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, segments[0], segments[1], segments[2]);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const innerX = Math.max(0.001, hx - radius);
  const innerY = Math.max(0.001, hy - radius);
  const innerZ = Math.max(0.001, hz - radius);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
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
    if (v.y > hy - radius * 1.2) {
      const k = THREE.MathUtils.clamp((v.y - (hy - radius * 1.2)) / Math.max(0.001, radius * 1.2), 0, 1);
      v.x *= THREE.MathUtils.lerp(1, pinchTopX, k);
      v.z *= THREE.MathUtils.lerp(1, pinchTopZ, k);
      v.z += shiftTopZ * k;
    }
    if (bulge > 0) {
      const sideK = Math.pow(Math.abs(v.x) / Math.max(0.001, hx), 6);
      const midK = 1 - Math.pow(Math.abs(v.y) / Math.max(0.001, hy), 2);
      const frontK = 1 - Math.pow(Math.abs(v.z) / Math.max(0.001, hz), 4);
      v.x += Math.sign(v.x) * bulge * sideK * Math.max(0, midK) * Math.max(0, frontK);
    }
    pos.setXYZ(i, v.x, v.y + hy, v.z);
  }
  geo.translate(0, -hy, 0);
  geo.computeVertexNormals();
  smoothWeldNormals(geo);
  return geo;
}

function plateNumberFor(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 9000) + 1000;
}

function beamBetween(
  mat: THREE.Material, from: THREE.Vector3, to: THREE.Vector3,
  width: number, depth: number, radius: number,
): THREE.Mesh {
  const vec = to.clone().sub(from);
  const post = new THREE.Mesh(roundedBox(width, vec.length(), depth, radius, 0.85, 1, 0, 0, [4, 4, 4]), mat);
  post.position.copy(from).lerp(to, 0.5);
  post.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec.normalize());
  return post;
}

export function buildBodyKit(
  group: THREE.Group,
  detail: CarDetail,
  spec: CarSpec,
  hi: boolean,
  mats: BodyKitMats,
  nameNode: (name: string, obj: THREE.Object3D) => THREE.Object3D,
  headLights: THREE.Mesh[],
  brakeLights: THREE.Mesh[],
): BodyKitResult {
  const { bodyMat, darkMat, carbonMat, glassMat } = mats;
  const shape = spec.shape;
  const wedge = shape.blockiness;
  const L = shape.length;
  const W = shape.width;
  const H = shape.height;
  const wr = shape.wheelRadius;
  const hull = hullMetrics({ L, W, H, wr, wedge });
  const canopy = canopyMetrics(hull, {
    L, W,
    cabinLength: shape.cabinLength,
    cabinHeight: shape.cabinHeight,
    cabinOffset: shape.cabinOffset,
    blockiness: shape.blockiness,
  });
  const { beltY, baseY, zF, zR, xCut } = hull;
  const chassisH = H * 0.9;
  const shellSegments: [number, number, number] = detail === 'high' ? [12, 6, 14] : [8, 4, 8];

  // ---- lofted body hull with carved wheel arches ----
  const bodyGeo = buildHullGeometry(
    hull, wedge,
    detail === 'high' ? 52 : 26,
    detail === 'high' ? 18 : 9,
  );
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  nameNode('body', body);
  body.castShadow = detail === 'high';
  body.receiveShadow = true;
  group.add(body);

  // ---- glass greenhouse + painted roof shell ----
  const canopyGeo = buildCanopyGeometry(
    canopy,
    detail === 'high' ? 18 : 9,
    detail === 'high' ? 26 : 12,
  );
  const cabin = new THREE.Mesh(canopyGeo, glassMat);
  nameNode('cabin', cabin);
  cabin.castShadow = detail === 'high';
  group.add(cabin);

  const roofGeo = buildRoofGeometry(canopy, detail === 'high' ? 12 : 6, detail === 'high' ? 15 : 7);
  const roof = new THREE.Mesh(roofGeo, bodyMat);
  roof.castShadow = detail === 'high';
  group.add(roof);

  // ---- pillars hugging the canopy edges ----
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0a0f16, roughness: 0.2, metalness: 0.45 });
  const pillarOff = 0.006;
  for (const side of [-1, 1]) {
    const foot = canopyPoint(canopy, 0.9, side > 0 ? -0.3 : Math.PI + 0.3);
    const head = canopyPoint(canopy, canopy.roofFront + 0.01, side > 0 ? 0.62 : Math.PI - 0.62);
    foot.x *= 1.004; foot.y += pillarOff * 0.4;
    head.x *= 1.004; head.y += pillarOff;
    const aPillar = beamBetween(pillarMat, foot, head, 0.044, 0.05, 0.018);
    aPillar.castShadow = detail === 'high';
    group.add(aPillar);

    const cHead = canopyPoint(canopy, canopy.roofRear - 0.01, side > 0 ? 0.56 : Math.PI - 0.56);
    const cFoot = canopyPoint(canopy, -0.92, side > 0 ? 0.32 : Math.PI - 0.32);
    cHead.x *= 1.008; cHead.y += pillarOff;
    cFoot.x *= 1.008; cFoot.y += pillarOff * 0.5;
    const cPillar = beamBetween(pillarMat, cHead, cFoot, 0.075, 0.06, 0.024);
    cPillar.castShadow = detail === 'high';
    group.add(cPillar);
  }

  // ---- interior visible through the tinted canopy ----
  if (detail === 'high') {
    const cabinH = canopy.yPeak - canopy.yBase;
    for (const sign of [-1, 1]) {
      const cushion = new THREE.Mesh(roundedBox(W * 0.36, 0.09, canopy.halfLen * 0.34, 0.04, 0.9, 1, 0, 0, [5, 4, 5]), darkMat);
      cushion.position.set(sign * W * 0.32, canopy.yBase + 0.06, canopy.zC - canopy.halfLen * 0.08);
      const rest = new THREE.Mesh(roundedBox(W * 0.32, cabinH * 0.56, 0.13, 0.05, 0.86, 1, 0, 0.004, [5, 5, 4]), darkMat);
      rest.position.set(sign * W * 0.32, canopy.yBase + 0.08 + cabinH * 0.24, canopy.zC - canopy.halfLen * 0.3);
      rest.rotation.x = -0.2;
      const headrest = new THREE.Mesh(roundedBox(W * 0.17, 0.11, 0.11, 0.04, 0.86, 1, 0, 0, [4, 4, 4]), darkMat);
      headrest.position.set(sign * W * 0.32, canopy.yBase + 0.11 + cabinH * 0.5, canopy.zC - canopy.halfLen * 0.36);
      headrest.rotation.x = -0.2;
      group.add(cushion, rest, headrest);
    }
    const dash = new THREE.Mesh(roundedBox(W * 1.28, 0.09, 0.26, 0.04, 0.9, 1, 0, 0.01, [6, 4, 5]), darkMat);
    const zDash = canopyBaseZ(canopy, 0.66);
    dash.position.set(0, canopy.yBase + 0.065, zDash);
    group.add(dash);
    const binnacle = new THREE.Mesh(roundedBox(W * 0.42, 0.075, 0.16, 0.03, 0.86, 1, 0, 0, [5, 4, 4]), darkMat);
    binnacle.position.set(-W * 0.28, canopy.yBase + 0.13, zDash - 0.06);
    group.add(binnacle);
  }

  // ---- chassis floor + wheel-well backing so arches never read as see-through ----
  const floorBox = new THREE.Mesh(new THREE.BoxGeometry(xCut * 1.92, 0.12, L * 0.96), darkMat);
  floorBox.position.set(0, baseY + 0.015, 0);
  group.add(floorBox);

  // ---- hood vents ----
  for (const side of [-1, 1]) {
    const zVent = L * 0.68;
    const xVent = side * W * 0.28;
    const yVent = hullTopSurfaceY(hull, wedge, zVent, xVent) + 0.004;
    const vent = new THREE.Mesh(roundedBox(W * 0.2, 0.016, L * 0.24, 0.008, 0.9, 0.9, 0, 0, [4, 2, 4]), darkMat);
    vent.position.set(xVent, yVent, zVent);
    vent.rotation.x = -0.05;
    group.add(vent);
    for (let k = 0; k < 3; k++) {
      const louver = new THREE.Mesh(new THREE.BoxGeometry(W * 0.17, 0.008, 0.02), carbonMat);
      louver.position.set(xVent, yVent + 0.012, zVent - L * 0.075 + k * L * 0.075);
      louver.rotation.x = -0.05;
      group.add(louver);
    }
  }

  // ---- side skirts ----
  for (const side of [-1, 1]) {
    const skirtY = baseY + 0.055;
    const skirtX = hullSideSurfaceX(hull, wedge, 0, skirtY) - 0.012;
    const skirt = new THREE.Mesh(roundedBox(0.075, 0.095, L * 0.82, 0.025, 0.9, 0.96, 0, 0, [5, 3, 8]), darkMat);
    skirt.position.set(side * skirtX, skirtY, 0);
    group.add(skirt);
    // Small carbon canard ahead of the rear wheel.
    const canard = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.06, L * 0.14), carbonMat);
    canard.position.set(side * (hullSideSurfaceX(hull, wedge, -L * 0.43, baseY + 0.13) + 0.008), baseY + 0.14, -L * 0.43);
    group.add(canard);
  }

  // ---- livery decals on both doors + hood stripe (VIPR high detail only) ----
  if (detail === 'high' && spec.id === 'vipr') {
    const raceNum = ((plateNumberFor(spec.id) % 89) + 3);
    const livTex = liveryTexture(spec.bodyColor, spec.accentColor, raceNum, spec.id.length);
    const livMat = new THREE.MeshPhysicalMaterial({
      map: livTex, roughness: 0.2, metalness: 0.05,
      clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.55,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    for (const side of [-1, 1]) {
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(L * 0.74, chassisH * 0.56), livMat);
      const zDec = -L * 0.02;
      const yDec = baseY + chassisH * 0.6;
      const xDec = hullSideSurfaceX(hull, wedge, zDec, yDec) + 0.012;
      decal.position.set(side * xDec, yDec, zDec);
      decal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(decal);
    }
    const hoodDecal = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.72, L * 0.42), livMat);
    const zHd = L * 0.48;
    hoodDecal.position.set(0, hullTopSurfaceY(hull, wedge, zHd, 0) + 0.012, zHd);
    hoodDecal.rotation.x = -Math.PI / 2;
    group.add(hoodDecal);
  }

  // ---- mirrors mounted at the A-pillar base ----
  const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9fb6c9, roughness: 0.03, metalness: 0.9, envMapIntensity: 2.2,
  });
  const zMirror = canopyBaseZ(canopy, 0.72) - 0.12;
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(roundedBox(0.17, 0.088, 0.13, 0.038, 0.86, 0.82, 0, 0, [5, 3, 5]), bodyMat);
    mirror.position.set(side * W * 1.055, beltY + 0.025, zMirror);
    mirror.castShadow = detail === 'high';
    group.add(mirror);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.072, 0.014), mirrorGlassMat);
    glass.position.set(side * W * 1.055, beltY + 0.03, zMirror - 0.066);
    group.add(glass);
    const arm = new THREE.Mesh(roundedBox(0.16, 0.026, 0.045, 0.012, 1, 1, 0, 0, [3, 2, 3]), darkMat);
    arm.position.set(side * W * 0.965, beltY + 0.004, zMirror + 0.018);
    arm.rotation.z = side * -0.14;
    group.add(arm);
  }

  // ---- door handles + beltline trim + fuel cap ----
  const doorY = baseY + chassisH * 0.62;
  for (const side of [-1, 1]) {
    const zHandle = -L * 0.12;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.04, 0.2), mats.chromeMat);
    handle.position.set(side * (hullSideSurfaceX(hull, wedge, zHandle, doorY) + 0.006), doorY, zHandle);
    group.add(handle);
    const trimY = baseY + chassisH * 0.47;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.026, L * 0.66), mats.chromeMat);
    trim.position.set(side * (hullSideSurfaceX(hull, wedge, 0, trimY) + 0.004), trimY, -L * 0.04);
    group.add(trim);
    if (side > 0) {
      const zCap = -L * 0.5;
      const yCap = baseY + chassisH * 0.72;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.018, 14), mats.chromeMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(hullSideSurfaceX(hull, wedge, zCap, yCap) + 0.004, yCap, zCap);
      group.add(cap);
    }
  }

  // ---- bumpers / valances ----
  const valanceMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.75, metalness: 0.2 });

  // ---- wheel arch lips: dark inner liners tucked just inside the fender ----
  for (const [side, az] of [[-1, zF], [1, zF], [-1, zR], [1, zR]] as const) {
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(hull.archR - 0.004, hi ? 0.022 : 0.018, hi ? 8 : 4, hi ? 24 : 12, Math.PI),
      valanceMat,
    );
    arch.position.set(side * (hull.xCut + 0.03), wr, az);
    arch.rotation.y = Math.PI / 2;
    group.add(arch);
  }
  const bumperFront = new THREE.Mesh(
    roundedBox(W * 1.42, 0.105, 0.15, 0.045, 0.9, 1, 0, 0.01, shellSegments),
    bodyMat,
  );
  bumperFront.position.set(0, baseY + 0.052, L * 0.985);
  bumperFront.castShadow = detail === 'high';
  group.add(bumperFront);
  const valanceFront = new THREE.Mesh(new THREE.BoxGeometry(W * 1.56, 0.075, 0.08), valanceMat);
  valanceFront.position.set(0, baseY + 0.005, L * 0.985);
  group.add(valanceFront);
  const valanceRear = new THREE.Mesh(new THREE.BoxGeometry(W * 1.56, 0.105, 0.07), valanceMat);
  valanceRear.position.set(0, baseY + 0.075, -L + 0.012);
  group.add(valanceRear);

  // ---- front fascia: grille, intakes, splitter ----
  const radMat = new THREE.MeshStandardMaterial({
    map: radiatorTexture(), color: 0xb9c0c8, roughness: 0.8, metalness: 0.29, envMapIntensity: 0.4,
  });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x11151b, roughness: 0.35, metalness: 0.6 });
  const zNose = L;
  const intakeY = baseY + 0.185;
  const grille = new THREE.Mesh(roundedBox(W * 1.02, 0.145, 0.055, 0.024, 0.94, 1, 0, 0, [8, 4, 4]), radMat);
  grille.position.set(0, intakeY, zNose - 0.008);
  group.add(grille);
  const grilleFrame = new THREE.Mesh(roundedBox(W * 1.12, 0.18, 0.04, 0.03, 0.92, 1, 0, 0, [8, 3, 3]), valanceMat);
  grilleFrame.position.set(0, intakeY, zNose - 0.03);
  group.add(grilleFrame);
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(W * 0.94, 0.012, 0.014), valanceMat);
    slat.position.set(0, intakeY - 0.036 + i * 0.036, zNose + 0.024);
    group.add(slat);
  }
  for (const side of [-1, 1]) {
    const fogX = side * W * 0.6;
    const sideIntake = new THREE.Mesh(roundedBox(W * 0.24, 0.115, 0.045, 0.02, 0.9, 1, 0, 0, [5, 3, 3]), radMat);
    sideIntake.position.set(fogX, baseY + 0.19, zNose - 0.012);
    group.add(sideIntake);
    const sideFrame = new THREE.Mesh(new THREE.BoxGeometry(W * 0.28, 0.14, 0.028), valanceMat);
    sideFrame.position.set(fogX, baseY + 0.19, zNose - 0.03);
    group.add(sideFrame);
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(W * 0.21, 0.011, 0.012), valanceMat);
      blade.position.set(fogX, baseY + 0.19 - 0.024 + i * 0.048, zNose + 0.008);
      group.add(blade);
    }
  }

  const splitter = new THREE.Mesh(roundedBox(W * 1.88, 0.045, 0.3, 0.02, 0.94, 0.94, 0, 0, [8, 3, 5]), carbonMat);
  splitter.position.set(0, baseY - 0.028, L * 0.965);
  splitter.castShadow = detail === 'high';
  group.add(splitter);
  for (const side of [-1, 1]) {
    const fence = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.075, 0.26), carbonMat);
    fence.position.set(side * W * 0.925, baseY + 0.005, L * 0.955);
    group.add(fence);
  }

  // ---- headlights: dark housing, LED blade, DRL, projector lenses ----
  const drlMat = new THREE.MeshBasicMaterial({ color: 0xb9e8ff });
  const projectorMat = new THREE.MeshStandardMaterial({
    color: 0x9db6cc, metalness: 0.75, roughness: 0.12, envMapIntensity: 1.4,
  });
  const lampY = hull.noseTop - 0.115;
  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(
      roundedBox(W * 0.46, 0.102, 0.05, 0.024, 0.94, 1, 0, 0, [8, 4, 3]),
      housingMat,
    );
    housing.position.set(side * W * 0.5, lampY, zNose - 0.004);
    housing.rotation.y = side * 0.06;
    group.add(housing);
    const hl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.415, 0.019, 0.018), new THREE.MeshBasicMaterial({ color: 0xeaf4ff }));
    hl.position.set(side * W * 0.495, lampY + 0.027, zNose + 0.024);
    hl.rotation.y = side * 0.06;
    group.add(hl);
    headLights.push(hl);
    nameNode(side < 0 ? 'light-head-l' : 'light-head-r', hl);
    const drl = new THREE.Mesh(new THREE.BoxGeometry(W * 0.35, 0.011, 0.014), drlMat);
    drl.position.set(side * W * 0.48, lampY - 0.03, zNose + 0.025);
    drl.rotation.y = side * 0.06;
    group.add(drl);
    for (const u of [0.41, 0.53, 0.65]) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.018, 14), projectorMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(side * W * u, lampY - 0.001, zNose + 0.028 - Math.abs(u - 0.5) * 0.05);
      group.add(lens);
    }
    // Outer canard winglet, kept inside the nose width.
    const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.026, 0.13), carbonMat);
    winglet.position.set(side * W * 0.7, baseY + 0.11, L * 0.94);
    winglet.rotation.z = side * -0.16;
    group.add(winglet);
  }

  // ---- rear fascia: light bar, plate, diffuser, exhausts ----
  const lightY = beltY - 0.145;
  const bezel = new THREE.Mesh(roundedBox(W * 1.68, 0.078, 0.036, 0.02, 0.94, 1, 0, 0, [10, 3, 3]), valanceMat);
  bezel.position.set(0, lightY, -L + 0.002);
  group.add(bezel);
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -0.76 : 0.13;
    const x1 = side < 0 ? -0.13 : 0.76;
    const lamp = new THREE.Mesh(new THREE.BoxGeometry((x1 - x0) * W, 0.021, 0.022), new THREE.MeshBasicMaterial({ color: 0x8a0d1c, toneMapped: false }));
    lamp.position.set((x0 + x1) * 0.5 * W, lightY + 0.008, -L - 0.017);
    group.add(lamp);
    brakeLights.push(lamp);
    nameNode(side < 0 ? 'light-brake-l' : 'light-brake-r', lamp);
    if (detail === 'high') {
      for (let seg = 0; seg < 6; seg++) {
        const t = (seg + 0.5) / 6;
        const cell = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.028, 0.006), housingMat);
        cell.position.set((x0 + (x1 - x0) * t) * W, lightY + 0.008, -L - 0.03);
        group.add(cell);
      }
    }
    const reflector = new THREE.Mesh(new THREE.BoxGeometry(W * 0.17, 0.02, 0.016), new THREE.MeshBasicMaterial({ color: 0x880a0d }));
    reflector.position.set(side * W * 0.66, baseY + 0.155, -L - 0.004);
    group.add(reflector);
  }
  const centerLamp = new THREE.Mesh(new THREE.BoxGeometry(W * 0.245, 0.017, 0.022), new THREE.MeshBasicMaterial({ color: 0x8a0d1c, toneMapped: false }));
  centerLamp.position.set(0, lightY - 0.004, -L - 0.017);
  group.add(centerLamp);
  brakeLights.push(centerLamp);
  nameNode('light-brake-center', centerLamp);
  const lensStrip = new THREE.Mesh(new THREE.BoxGeometry(W * 1.5, 0.008, 0.014), mats.chromeMat);
  lensStrip.position.set(0, lightY - 0.032, -L - 0.015);
  group.add(lensStrip);

  const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(plateNumberFor(spec.id)), roughness: 0.36 });
  const plateRear = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.42, 0.1), plateMat);
  plateRear.position.set(0, baseY + 0.26, -L - 0.012);
  plateRear.rotation.y = Math.PI;
  group.add(plateRear);
  const surround = new THREE.Mesh(roundedBox(W * 0.5, 0.13, 0.035, 0.022, 1.02, 1, 0, 0, [6, 3, 3]), valanceMat);
  surround.position.set(0, plateRear.position.y, -L + 0.004);
  group.add(surround);

  const diffuser = new THREE.Mesh(roundedBox(W * 1.68, 0.105, 0.32, 0.045, 1.02, 0.98, 0, 0.004, [12, 4, 4]), carbonMat);
  diffuser.position.set(0, baseY - 0.04, -L + 0.19);
  group.add(diffuser);
  for (const fx of [-0.42, -0.14, 0.14, 0.42]) {
    const finD = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.085, 0.27), carbonMat);
    finD.position.set(fx * W, baseY + 0.002, -L + 0.125);
    finD.rotation.z = fx * 0.4;
    group.add(finD);
  }
  const boreMat = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.9 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xced0d5, roughness: 0.19, metalness: 0.88 });
  for (const ex of [-0.4, 0.4]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.054, 0.11, 20), steel);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex * W, baseY + 0.075, -L - 0.008);
    group.add(pipe);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.041, 0.012, 20), boreMat);
    bore.rotation.x = Math.PI / 2;
    bore.position.set(ex * W, baseY + 0.075, -L - 0.064);
    group.add(bore);
  }

  // ---- rear deck louvers / engine cover slats ----
  const louverY0 = hullTopSurfaceY(hull, wedge, -L * 0.78, 0);
  void louverY0;
  const louverCount = detail === 'high' ? 6 : 4;
  for (let i = 0; i < louverCount; i++) {
    const zLv = -L * 0.66 - i * L * 0.035;
    const yLv = hullTopSurfaceY(hull, wedge, zLv, 0) + 0.006;
    const louver = new THREE.Mesh(new THREE.BoxGeometry(W * (0.62 - i * 0.02), 0.01, L * 0.018), darkMat);
    louver.position.set(0, yLv, zLv);
    group.add(louver);
  }

  // ---- rear wing or integrated ducktail ----
  if (shape.hasSpoiler) {
    const bladeY = beltY + shape.spoilerHeight * 0.86;
    const blade = new THREE.Mesh(roundedBox(W * 1.62, 0.042, 0.3, 0.019, 0.96, 0.92, 0, 0, [10, 3, 6]), carbonMat);
    blade.position.set(0, bladeY, -L * 0.88);
    blade.rotation.x = -0.11;
    blade.castShadow = detail === 'high';
    group.add(blade);
    const gurney = new THREE.Mesh(new THREE.BoxGeometry(W * 1.6, 0.036, 0.018), carbonMat);
    gurney.position.set(0, bladeY + 0.028, -L * 0.88 - 0.155);
    gurney.rotation.x = -0.11;
    group.add(gurney);
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(roundedBox(0.026, 0.19, 0.34, 0.02, 0.9, 0.85, 0, 0, [4, 3, 4]), carbonMat);
      plate.position.set(side * W * 0.81, bladeY - 0.006, -L * 0.88);
      plate.rotation.x = -0.11;
      group.add(plate);
      const neck = new THREE.Mesh(roundedBox(0.055, Math.max(0.09, shape.spoilerHeight * 0.92), 0.11, 0.02, 0.8, 0.9, 0, 0, [4, 4, 4]), carbonMat);
      neck.position.set(side * W * 0.42, beltY + shape.spoilerHeight * 0.4, -L * 0.86);
      neck.rotation.x = 0.34;
      group.add(neck);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.028, 0.2), darkMat);
      foot.position.set(side * W * 0.42, hullTopSurfaceY(hull, wedge, -L * 0.86, side * W * 0.42) + 0.01, -L * 0.86);
      group.add(foot);
    }
  } else {
    const lip = new THREE.Mesh(roundedBox(W * 1.54, 0.024, 0.13, 0.01, 0.94, 0.9, 0, 0, [8, 2, 4]), bodyMat);
    lip.position.set(0, hull.tailTop + 0.004, -L * 0.985);
    lip.rotation.x = -0.08;
    group.add(lip);
  }

  return { hull, canopy };
}
