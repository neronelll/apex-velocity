/** Builds all static circuit geometry: road, kerbs, verge, ground, walls, line. */

import * as THREE from 'three';
import { Track } from './Track';
import type { TrackSample } from './Track';
import {
  asphaltTexture,
  checkerTexture,
  concreteTexture,
  groundTexture,
  gantryTexture,
  markingsTexture,
} from './Textures';

interface RibbonOptions {
  inner: number;
  outer: number;
  /** Full lateral column list (overrides inner/outer strip when set). */
  columns?: number[];
  yInner?: number;
  yOuter?: number;
  followBank?: boolean;
  vScale?: number;
  uScale?: number;
  step?: number;
  color?: (i: number) => THREE.Color | null;
  /** Custom height: (lateral, bank) -> y offset from centre height. */
  customY?: (lateral: number, bank: number) => number;
}

interface RibbonResult {
  geometry: THREE.BufferGeometry;
}

const tmpColor = new THREE.Color();

/** World point on the mesh at [distance along, lateral offset]. Uses the
 * SAME frameAt/sectionHeight as the car physics, so on slopes, crests
 * and at the kerb/verge seams the visible surface and the car agree. */
function sectionPoint(track: Track, dist: number, lateral: number, yOff = 0): THREE.Vector3 {
  const fr = track.frameAt(dist);
  const p = fr.pos.clone().addScaledVector(fr.right, lateral);
  p.y += track.sectionHeight(lateral, fr.bank) + yOff;
  return p;
}

/** Compute a world position at a lateral offset from a sample (walls). */
function edgePoint(sample: TrackSample, lateral: number, yOffset: number, followBank: boolean): THREE.Vector3 {
  const p = sample.pos.clone().addScaledVector(sample.right, lateral);
  p.y += (followBank ? Math.tan(sample.bank) * lateral : 0) + yOffset;
  return p;
}

function buildRibbon(track: Track, opts: RibbonOptions): RibbonResult {
  const {
    inner,
    outer,
    columns,
    yInner = 0,
    yOuter = 0,
    followBank = true,
    vScale = 6,
    uScale = 1,
    step = 1,
    color,
    customY,
  } = opts;

  const samples = track.samples;
  const n = samples.length;
  const smooth = track.curve && step <= 2;
  const cols = columns && columns.length >= 2 ? columns.slice() : [inner, outer];
  const perRow = cols.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const hasColor = !!color;

  let vAccum = 0;
  const rows: number[] = [];

  const yAt = (lat: number, bank: number): number => {
    if (customY) return customY(lat, bank);
    const y = track.sectionHeight(lat, bank);
    return y + (lat <= cols[0] ? yInner : lat >= cols[perRow - 1] ? yOuter : 0);
  };

  if (smooth) {
    const dists: number[] = [];
    for (let k = 0; k < n * 2; k++) dists.push((k * track.length) / (n * 2));
    dists.push(track.length);
    let prevA: THREE.Vector3 | null = null;
    for (let r = 0; r < dists.length; r++) {
      const fr = track.frameAt(dists[r]);
      const bank = followBank ? fr.bank : 0;
      let first: THREE.Vector3 | null = null;
      for (let c = 0; c < perRow; c++) {
        const lat = cols[c];
        const pt = fr.pos.clone().addScaledVector(fr.right, lat);
        pt.y += yAt(lat, bank);
        if (c === 0) first = pt;
        positions.push(pt.x, pt.y, pt.z);
        uvs.push((c / (perRow - 1)) * uScale, vAccum / vScale);
        if (hasColor) {
          tmpColor.copy(color!(Math.round(dists[r] / 1.6)) ?? new THREE.Color(1, 1, 1));
          colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        }
      }
      if (prevA && first) vAccum += prevA.distanceTo(first);
      prevA = first;
      rows.push(r);
    }
  } else {
    for (let k = 0; k <= n; k += step) {
      const i = k % n;
      const smp = samples[i];
      let first: THREE.Vector3 | null = null;
      for (let c = 0; c < perRow; c++) {
        const lat = cols[c];
        const pt = edgePoint(smp, lat, 0, followBank);
        if (customY) {
          pt.y = smp.pos.y + customY(lat, followBank ? smp.bank : 0);
        } else {
          pt.y += yAt(lat, followBank ? smp.bank : 0);
        }
        if (c === 0) first = pt;
        positions.push(pt.x, pt.y, pt.z);
        uvs.push((c / (perRow - 1)) * uScale, vAccum / vScale);
        if (hasColor) {
          tmpColor.copy(color!(i) ?? new THREE.Color(1, 1, 1));
          colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        }
      }
      if (k > 0) {
        const prev = samples[(k - step) % n];
        vAccum += prev.pos.distanceTo(smp.pos);
      }
      void first;
      rows.push(k);
    }
  }

  const rowCount = rows.length;
  for (let r = 0; r < rowCount - 1; r++) {
    const base = r * perRow;
    const next = (r + 1) * perRow;
    for (let c = 0; c < perRow - 1; c++) {
      if (cols[c] < cols[c + 1]) indices.push(base + c, next + c, base + c + 1, base + c + 1, next + c, next + c + 1);
      else indices.push(base + c, base + c + 1, next + c, base + c + 1, next + c + 1, next + c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (hasColor) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo };
}

/** Vertical barrier along the track with a top cap. */
function buildWall(track: Track, lateral: number, height: number, color: number): THREE.Group {
  const group = new THREE.Group();
  const samples = track.samples;
  const n = samples.length;

  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  let vAccum = 0;

  // Wall bottom sits ON the kerb/verge surface (sectionHeight), sunk
  // 0.15 m so slopes and crests never open a gap under the wall.
  for (let k = 0; k <= n; k += 1) {
    const i = k % n;
    const s = samples[i];
    if (k > 0) vAccum += samples[(k - 1) % n].pos.distanceTo(s.pos);
    const bottom = edgePoint(s, lateral, -0.15, true);
    bottom.y = s.pos.y + track.sectionHeight(lateral, s.bank) - 0.15;
    const top = bottom.clone();
    top.y += height + 0.15;
    positions.push(bottom.x, bottom.y, bottom.z, top.x, top.y, top.z);
    uvs.push(0, vAccum / 4, 1, vAccum / 4);
    if (k >= n) break;
  }

  const count = positions.length / 6;
  for (let r = 0; r < count - 1; r++) {
    const base = r * 2;
    indices.push(base, base + 1, base + 2);
    indices.push(base + 1, base + 3, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    map: concreteTexture(color, 17),
    color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35),
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const wall = new THREE.Mesh(geo, mat);
  wall.receiveShadow = true;
  group.add(wall);

  // Top rail gives the barrier some thickness.
  const cap = buildRibbon(track, {
    inner: lateral - 0.12,
    outer: lateral + 0.12,
    customY: (_offset, bank) => track.sectionHeight(lateral, bank) + height,
    followBank: true,
    vScale: 4,
    step: 2,
  });
  const capMat = new THREE.MeshStandardMaterial({ map: concreteTexture(0xd8dde4, 31), color: 0xffffff, roughness: 0.45, metalness: 0.5, envMapIntensity: 0.8 });
  const capMesh = new THREE.Mesh(cap.geometry, capMat);
  group.add(capMesh);

  return group;
}

export function buildCircuit(track: Track): THREE.Group {
  const group = new THREE.Group();
  const theme = track.spec.theme;

  // ---------- road ----------
  const road = buildRibbon(track, {
    inner: -track.halfWidth,
    outer: track.halfWidth,
    yInner: 0,
    yOuter: 0,
    vScale: 16,
    step: 1,
  });
  const roadTex = asphaltTexture(theme.road);
  // 09.05: a second, rotated tiling of the same asphalt breaks the visible
  // repeat grid in the main (chase) camera. lightMap samples uv1 (uv2 in
  // newer three) at a different scale/offset/rotation and multiplies the map.
  const roadTex2 = roadTex.clone();
  roadTex2.repeat.set(0.37, 0.37);
  roadTex2.center.set(0.5, 0.5);
  roadTex2.rotation = 0.83;
  roadTex2.offset.set(0.31, 0.57);
  roadTex2.needsUpdate = true;
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    bumpMap: roadTex,
    bumpScale: theme.wet ? 0.065 : 0.12,
    roughness: theme.wet ? 0.32 : 0.84,
    metalness: theme.wet ? 0.28 : 0.03,
    envMapIntensity: theme.wet ? 1.25 : 0.62,
    color: theme.wet ? 0xffffff : 0xd8d8d8,
    lightMap: roadTex2,
    lightMapIntensity: theme.wet ? 0.55 : 0.38,
    side: THREE.DoubleSide,
  });
  // uv1 = rotated/scaled road UVs for the lightMap channel.
  {
    const uvA = road.geometry.getAttribute('uv');
    const uv2 = new Float32Array(uvA.count * 2);
    for (let i = 0; i < uvA.count; i++) {
      uv2[i * 2] = uvA.getX(i) * 2.7 + 0.31;
      uv2[i * 2 + 1] = uvA.getY(i) * 2.7 - uvA.getX(i) * 1.1 + 0.57;
    }
    road.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv2, 2));
  }
  const roadMesh = new THREE.Mesh(road.geometry, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'road';
  group.add(roadMesh);

  // ---------- road markings overlay (centre dashes + edge lines) ----------
  const markings = buildRibbon(track, {
    inner: -track.halfWidth + 0.35,
    outer: track.halfWidth - 0.35,
    yInner: 0.045,
    yOuter: 0.045,
    vScale: 16,
    step: 1,
  });
  const markingsTex = markingsTexture('#f2f4f6', theme.kerbA === 0xffffff ? '#e8b23a' : '#f2f4f6');
  const markingsMat = new THREE.MeshStandardMaterial({
    map: markingsTex,
    transparent: true,
    opacity: 0.92,
    roughness: 0.55,
    metalness: 0,
    depthWrite: false,
  });
  markingsMat.polygonOffset = true;
  markingsMat.polygonOffsetFactor = -2;
  const markingsMesh = new THREE.Mesh(markings.geometry, markingsMat);
  markingsMesh.renderOrder = 1;
  group.add(markingsMesh);

  // ---------- kerbs ----------
  const kerbColor = (i: number): THREE.Color => {
    const block = Math.floor(i / 2) % 2 === 0;
    return new THREE.Color(block ? theme.kerbA : theme.kerbB);
  };
  for (const side of [-1, 1]) {
    const kerb = buildRibbon(track, {
      inner: side * track.halfWidth,
      outer: side * (track.halfWidth + Track.KERB_W),
      yInner: 0,
      yOuter: 0,
      followBank: true,
      vScale: 3,
      step: 1,
      color: kerbColor,
    });
    const kerbMat = new THREE.MeshStandardMaterial({
      map: concreteTexture(theme.kerbA, 23),
      color: 0xcfcfcf,
      vertexColors: true,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    const kerbMesh = new THREE.Mesh(kerb.geometry, kerbMat);
    kerbMesh.receiveShadow = true;
    kerbMesh.name = 'kerb';
    group.add(kerbMesh);
  }

  // ---------- verge / run-off ----------
  const vergeTex = groundTexture(theme.groundAlt, theme.ground);
  vergeTex.repeat.set(1, 1);
  for (const side of [-1, 1]) {
    const verge = buildRibbon(track, {
      inner: side * (track.halfWidth + Track.KERB_W),
      outer: side * (track.halfWidth + Track.KERB_W + Track.VERGE_W),
      yInner: 0,
      yOuter: 0,
      followBank: true,
      vScale: 10,
      uScale: 1,
      step: 1,
    });
    const vergeMat = new THREE.MeshStandardMaterial({
      map: vergeTex,
      color: new THREE.Color(theme.groundAlt).multiplyScalar(0.78),
      roughness: 1,
      side: THREE.DoubleSide,
    });
    const vergeMesh = new THREE.Mesh(verge.geometry, vergeMat);
    vergeMesh.receiveShadow = true;
    vergeMesh.name = 'verge';
    group.add(vergeMesh);
  }

  // ---------- wide ground apron (follows the section profile) ----------
  // The apron now uses the SAME frameAt + sectionHeight as the road:
  // inside the road width it stays 0.62 m below the asphalt (hidden),
  // outside the road it rises to meet the kerb/verge. On slopes and
  // crests it can no longer poke through and cover the track, and it
  // no longer leaves a bare gap between road edge and ground.
  const groundTex = groundTexture(theme.ground, theme.groundAlt);
  const apronY = (lat: number, bank: number): number => {
    const abs = Math.abs(lat);
    const prismEdge = track.halfWidth + Track.KERB_W + Track.VERGE_W;
    if (abs <= track.halfWidth) {
      // Under the road: always below the asphalt, never visible.
      return track.sectionHeight(lat, bank) - 0.62;
    }
    if (abs <= prismEdge) {
      // Under kerb/verge: just below the section, meeting the verge
      // outer edge flush so no seam floats or sinks at the prism edge.
      const t = (abs - track.halfWidth) / Math.max(0.001, prismEdge - track.halfWidth);
      return track.sectionHeight(lat, bank) - (0.62 + (0.02 - 0.62) * t);
    }
    // Outside the prism: blend to the flat ground level.
    const edge = track.halfWidth + Track.KERB_W + Track.VERGE_W;
    const t = Math.min(1, (abs - edge) / 40);
    const under = track.sectionHeight(edge * Math.sign(lat), bank) - 0.02;
    return under + (-0.62 - under) * t;
  };
  const apronExtent = theme.decor === 'coast' ? 23 : 110;
  const apronCols: number[] = [];
  {
    const edge = track.halfWidth + Track.KERB_W + Track.VERGE_W;
    const steps = 24;
    for (let i = 0; i <= steps; i++) apronCols.push(-apronExtent + (2 * apronExtent * i) / steps);
    // Force exact section-profile breakpoints so chords hug the prism.
    for (const bp of [-edge, -track.halfWidth - Track.KERB_W, -track.halfWidth, track.halfWidth, track.halfWidth + Track.KERB_W, edge]) {
      if (Math.abs(bp) < apronExtent) apronCols.push(bp);
    }
    apronCols.sort((a, b) => a - b);
  }
  const apron = buildRibbon(track, {
    inner: -apronExtent,
    outer: apronExtent,
    columns: apronCols,
    yInner: 0,
    yOuter: 0,
    followBank: true,
    vScale: 26,
    uScale: 4,
    step: 1,
    customY: apronY,
  });
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTex,
    color: new THREE.Color(theme.ground).multiplyScalar(0.82),
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const apronMesh = new THREE.Mesh(apron.geometry, groundMat);
  apronMesh.receiveShadow = true;
  apronMesh.name = 'apron';
  group.add(apronMesh);

  if (theme.decor === 'coast') {
    // Drop skirts from the elevated apron to seal the hillside beneath the road.
    for (const side of [-1,1]) {
      const wall = buildRibbon(track, {
        inner: side*23, outer: side*23.4, yInner: 0, yOuter: -13, customY: apronY
      });
      const skirtMesh = new THREE.Mesh(wall.geometry, new THREE.MeshLambertMaterial({
        color:0x9a815f,side:THREE.DoubleSide
      }));
      skirtMesh.name = 'skirt';
      group.add(skirtMesh);
    }
  }

  // ---------- barriers ----------
  for (const side of [-1, 1]) {
    group.add(buildWall(track, side * track.barrierOffset, 1.05, theme.rail));
  }
  // Edge lines and reflectors read clearly through the next bend.
  const guardMat = new THREE.MeshStandardMaterial({
    color: theme.night ? theme.accentLight : 0xe9e9da,
    emissive: theme.accentLight,
    emissiveIntensity: theme.night ? 0.55 : 0.04,
    roughness: 0.48,
  });
  for (const side of [-1, 1]) {
    const guard = buildRibbon(track, {
      inner: side * (track.halfWidth - 0.15),
      outer: side * (track.halfWidth - 0.03),
      yInner: 0.016,
      yOuter: 0.016,
    });
    const guardMesh = new THREE.Mesh(guard.geometry, guardMat);
    guardMesh.receiveShadow = true;
    group.add(guardMesh);
  }
  group.add(buildReflectors(track));

  // Paint markers follow the slope and banking across each grid slot.
  const lineMat = new THREE.MeshStandardMaterial({
    map: checkerTexture(), roughness: 0.68, polygonOffset: true, polygonOffsetFactor: -1,
  });
  const start = surfaceMarker(track, 0, 0, track.spec.width, 2.4);
  const uv = start.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * Math.round(track.spec.width / 2));
  group.add(new THREE.Mesh(start, lineMat));

  const gridMat = new THREE.MeshBasicMaterial({
    color: 0xf2f9ff, transparent: true, opacity: 0.60, depthWrite: false,
  });
  for (let slot = 0; slot < 8; slot++) {
    const distance = -12 - Math.floor(slot / 2) * 8;
    const lateral = (slot % 2 === 0 ? -1 : 1) * track.halfWidth * 0.42;
    for (const side of [-1, 1]) {
      group.add(new THREE.Mesh(surfaceMarker(track, distance, lateral + side * 1.35, 0.12, 4.7), gridMat));
    }
    group.add(new THREE.Mesh(surfaceMarker(track, distance + 2.3, lateral, 2.8, 0.12), gridMat));
  }

  return group;
}

function surfaceMarker(track: Track, distance: number, lateral: number, width: number, length: number): THREE.BufferGeometry {
  const segments = Math.max(1, Math.ceil(length / 0.55));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const along = distance + (t - 0.5) * length;
    for (const side of [-1, 1]) {
      const point = sectionPoint(track, along, lateral + side * width / 2, 0.028);
      positions.push(point.x, point.y, point.z);
      uvs.push(side === -1 ? 0 : 1, t);
    }
    const row = i * 2;
    if (i < segments) indices.push(row, row + 2, row + 1, row + 1, row + 2, row + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildReflectors(track: Track): THREE.InstancedMesh {
  const theme = track.spec.theme;
  const count = Math.ceil(track.length / 11);
  const markers = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.13, 0.21, 0.85),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: theme.accentLight,
      emissiveIntensity: theme.night ? 1.85 : 0.11,
      roughness: 0.36,
    }),
    count * 2,
  );
  const transform = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const distance = (i + 0.5) * track.length / count;
    const frame = track.frameAt(distance);
    for (const side of [-1, 1]) {
      transform.position.copy(sectionPoint(track, distance, side * (track.barrierOffset - 0.09), 0.57));
      transform.rotation.set(-Math.asin(frame.tangent.y), Math.atan2(frame.tangent.x, frame.tangent.z), 0, 'YXZ');
      transform.updateMatrix();
      markers.setMatrixAt(i * 2 + Number(side === 1), transform.matrix);
    }
  }
  return markers;
}

/** Start/finish gantry and backlit track sign. */
export function buildStartArch(track: Track): THREE.Group {
  const group = new THREE.Group();
  const start = track.samples[0];
  const theme = track.spec.theme;
  group.position.copy(start.pos);
  group.rotation.y = Math.atan2(start.tangent.x, start.tangent.z);

  const width = track.spec.width + 5.2;
  const metal = new THREE.MeshStandardMaterial({ color: 0x263344, roughness: 0.52, metalness: 0.72 });
  const trim = new THREE.MeshStandardMaterial({
    color: theme.accentLight, emissive: theme.accentLight, emissiveIntensity: theme.night ? 1.65 : 0.32,
  });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = material === metal;
    group.add(mesh);
  };

  for (const side of [-1, 1]) {
    const x = side * width / 2;
    box(0.96, 7.3, 1.04, x, 3.25, 0, metal);
    box(1.7, 0.85, 1.75, x, 0.35, 0, metal);
    box(0.11, 5.35, 0.09, x - side * 0.28, 3.16, -0.55, trim);
  }
  box(width + 1, 2.12, 1.2, 0, 6.8, 0, metal);
  box(width + 0.8, 0.075, 1.27, 0, 5.8, 0, trim);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(12, width - 2), 1.75),
    new THREE.MeshBasicMaterial({ map: gantryTexture(track.spec.name, theme.accentLight), toneMapped: false }),
  );
  sign.position.set(0, 6.83, -0.61);
  sign.rotation.y = Math.PI;
  group.add(sign);

  return group;
}
