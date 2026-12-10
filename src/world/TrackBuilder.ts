/** Builds all static circuit geometry: road, kerbs, verge, ground, walls, line. */

import * as THREE from 'three';
import type { Track, TrackSample } from './Track';
import { asphaltTexture, checkerTexture, groundTexture } from './Textures';

interface RibbonOptions {
  inner: number;
  outer: number;
  yInner?: number;
  yOuter?: number;
  followBank?: boolean;
  vScale?: number;
  uScale?: number;
  step?: number;
  color?: (i: number) => THREE.Color | null;
}

interface RibbonResult {
  geometry: THREE.BufferGeometry;
}

const tmpColor = new THREE.Color();

/** Compute a world position at a lateral offset from a sample. */
function edgePoint(sample: TrackSample, lateral: number, yOffset: number, followBank: boolean): THREE.Vector3 {
  const p = sample.pos.clone().addScaledVector(sample.right, lateral);
  p.y += (followBank ? Math.tan(sample.bank) * lateral : 0) + yOffset;
  return p;
}

function buildRibbon(track: Track, opts: RibbonOptions): RibbonResult {
  const {
    inner,
    outer,
    yInner = 0,
    yOuter = 0,
    followBank = true,
    vScale = 6,
    uScale = 1,
    step = 1,
    color,
  } = opts;

  const samples = track.samples;
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const hasColor = !!color;

  let vAccum = 0;
  const rows: number[] = [];

  for (let k = 0; k <= n; k += step) {
    const i = k % n;
    const s = samples[i];
    if (k > 0) {
      const prev = samples[(k - step) % n];
      vAccum += prev.pos.distanceTo(s.pos);
    }
    const a = edgePoint(s, inner, yInner, followBank);
    const b = edgePoint(s, outer, yOuter, followBank);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    uvs.push(0, vAccum / vScale, uScale, vAccum / vScale);
    if (hasColor) {
      tmpColor.copy(color!(i) ?? new THREE.Color(1, 1, 1));
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
    }
    rows.push(k);
  }

  const rowCount = rows.length;
  for (let r = 0; r < rowCount - 1; r++) {
    const base = r * 2;
    indices.push(base, base + 2, base + 1);
    indices.push(base + 1, base + 2, base + 3);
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

  for (let k = 0; k <= n; k += 2) {
    const i = k % n;
    const s = samples[i];
    if (k > 0) vAccum += samples[(k - 2) % n].pos.distanceTo(s.pos);
    const bottom = edgePoint(s, lateral, 0, true);
    const top = bottom.clone();
    top.y += height;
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

  const mat = new THREE.MeshLambertMaterial({
    color,
    side: THREE.DoubleSide,
  });
  const wall = new THREE.Mesh(geo, mat);
  wall.receiveShadow = true;
  group.add(wall);

  // Top rail gives the barrier some thickness.
  const cap = buildRibbon(track, {
    inner: lateral - 0.12,
    outer: lateral + 0.12,
    yInner: height,
    yOuter: height,
    followBank: true,
    vScale: 4,
    step: 2,
  });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xd8dde4, roughness: 0.5, metalness: 0.4 });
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
    yInner: 0.02,
    yOuter: 0.02,
    vScale: 8,
    step: 1,
  });
  const roadTex = asphaltTexture(theme.road);
  const roadMat = new THREE.MeshLambertMaterial({
    map: roadTex,
    color: 0xffffff,
  });
  const roadMesh = new THREE.Mesh(road.geometry, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'road';
  group.add(roadMesh);

  // ---------- kerbs ----------
  const kerbColor = (i: number): THREE.Color => {
    const block = Math.floor(i / 2) % 2 === 0;
    return new THREE.Color(block ? theme.kerbA : theme.kerbB);
  };
  for (const side of [-1, 1]) {
    const kerb = buildRibbon(track, {
      inner: side * track.halfWidth,
      outer: side * (track.halfWidth + 1.2),
      yInner: 0.03,
      yOuter: 0.12,
      vScale: 3,
      step: 1,
      color: kerbColor,
    });
    const kerbMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
    });
    const kerbMesh = new THREE.Mesh(kerb.geometry, kerbMat);
    kerbMesh.receiveShadow = true;
    group.add(kerbMesh);
  }

  // ---------- verge / run-off ----------
  const vergeTex = groundTexture(theme.groundAlt, theme.ground);
  vergeTex.repeat.set(1, 1);
  for (const side of [-1, 1]) {
    const verge = buildRibbon(track, {
      inner: side * (track.halfWidth + 1.2),
      outer: side * (track.halfWidth + 8),
      yInner: 0.06,
      yOuter: -0.02,
      vScale: 10,
      uScale: 1,
      step: 2,
    });
    const vergeMat = new THREE.MeshLambertMaterial({
      map: vergeTex,
      color: new THREE.Color(theme.groundAlt),
    });
    const vergeMesh = new THREE.Mesh(verge.geometry, vergeMat);
    vergeMesh.receiveShadow = true;
    group.add(vergeMesh);
  }

  // ---------- wide ground plane ribbon ----------
  const groundTex = groundTexture(theme.ground, theme.groundAlt);
  const ground = buildRibbon(track, {
    inner: -110,
    outer: 110,
    yInner: -0.35,
    yOuter: -0.35,
    followBank: false,
    vScale: 26,
    uScale: 4,
    step: 6,
  });
  const groundMat = new THREE.MeshLambertMaterial({
    map: groundTex,
    color: new THREE.Color(theme.ground),
  });
  const groundMesh = new THREE.Mesh(ground.geometry, groundMat);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  // ---------- barriers ----------
  for (const side of [-1, 1]) {
    group.add(buildWall(track, side * track.barrierOffset, 1.05, theme.rail));
  }

  // ---------- start / finish line ----------
  const startSample = track.samples[0];
  const lineGeo = new THREE.PlaneGeometry(track.spec.width, 3.2);
  const lineTex = checkerTexture();
  lineTex.repeat.set(track.spec.width / 2.2, 1);
  const lineMat = new THREE.MeshLambertMaterial({ map: lineTex });
  const lineMesh = new THREE.Mesh(lineGeo, lineMat);
  lineMesh.rotation.x = -Math.PI / 2;
  lineMesh.position.copy(startSample.pos).add(new THREE.Vector3(0, 0.05, 0));
  lineMesh.rotation.z = Math.atan2(startSample.tangent.x, startSample.tangent.z);
  group.add(lineMesh);

  // ---------- grid boxes ----------
  const gridMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 });
  for (let slot = 0; slot < 8; slot++) {
    const g = track.gridSlot(slot);
    const box = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.4), gridMat);
    box.rotation.x = -Math.PI / 2;
    box.rotation.z = g.yaw;
    box.position.copy(g.position).add(new THREE.Vector3(0, 0.04, 0));
    group.add(box);
  }

  return group;
}

/** A simple arch over the start line, built once per track. */
export function buildStartArch(track: Track): THREE.Group {
  const g = new THREE.Group();
  const s = track.samples[0];
  const yaw = Math.atan2(s.tangent.x, s.tangent.z);
  g.position.copy(s.pos);
  g.rotation.y = yaw;

  const width = track.spec.width + 4;
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.6, metalness: 0.6 });
  const beamMat = new THREE.MeshStandardMaterial({
    color: 0x11151b,
    roughness: 0.5,
    metalness: 0.4,
    emissive: new THREE.Color(track.spec.theme.accentLight),
    emissiveIntensity: 0.35,
  });

  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6, 0.5), postMat);
    post.position.set((side * width) / 2, 3, 0);
    post.castShadow = true;
    g.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(width, 1.1, 0.6), beamMat);
  beam.position.set(0, 6.2, 0);
  beam.castShadow = true;
  g.add(beam);

  return g;
}
