/** Builds all static circuit geometry: road, kerbs, verge, ground, walls, line. */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyRoadWear } from './RoadWear';
import { Track } from './Track';
import type { TrackSample } from './Track';
import {
  asphaltTexture,
  concreteTexture,
  groundTexture,
  gantryTexture,
  rubberTexture,
  roadRoughnessTexture,
  asphaltNormalTexture,
  asphaltOcclusionTexture,
  concreteNormalTexture,
  groundNormalTexture,
  kerbTexture,
  railTexture,
  startLineTexture,
  gridPaintTexture,
  gridNumbersTexture,
} from './Textures';
import { placeRealModel, realModel, realTextureSet, type RealPlacement } from './RealAssets';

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
  /** Clamp columns beyond the verge edge on the inside of tight curves so wide aprons never fold past the centre of curvature. */
  clampInnerRadius?: boolean;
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
    clampInnerRadius = false,
  } = opts;
  const vergeOuter = track.halfWidth + Track.KERB_W + Track.VERGE_W;
  const effectiveLat = (lat: number, curvature: number): number => {
    if (!clampInnerRadius || Math.abs(lat) <= vergeOuter) return lat;
    if (lat * curvature <= 0) return lat;
    const radius = 1 / Math.max(1e-4, Math.abs(curvature));
    const maxLat = Math.max(vergeOuter, radius * 0.92);
    return Math.sign(lat) * Math.min(Math.abs(lat), maxLat);
  };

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
      const curv = samples[fr.index].curvature;
      let first: THREE.Vector3 | null = null;
      for (let c = 0; c < perRow; c++) {
        const lat = effectiveLat(cols[c], curv);
        const pt = fr.pos.clone().addScaledVector(fr.right, lat);
        pt.y += yAt(lat, bank);
        if (c === 0) {
          first = pt;
          if (prevA) vAccum += prevA.distanceTo(first);
        }
        positions.push(pt.x, pt.y, pt.z);
        uvs.push((c / (perRow - 1)) * uScale, vAccum / vScale);
        if (hasColor) {
          tmpColor.copy(color!(Math.round(dists[r] / 1.6)) ?? new THREE.Color(1, 1, 1));
          colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        }
      }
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

  const openCircuit = !['city', 'harbor'].includes(track.spec.theme.decor);
  const mat = new THREE.MeshStandardMaterial({
    map: openCircuit ? railTexture() : concreteTexture(color, 17),
    normalMap: openCircuit ? null : (realTextureSet('concrete')?.normalMap ?? concreteNormalTexture()),
    normalScale: new THREE.Vector2(1.05, 1.05),
    color: openCircuit ? 0xf6f7f8 : new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35),
    roughness: openCircuit ? .43 : .9,
    metalness: openCircuit ? .48 : .05,
    side: THREE.DoubleSide,
  });
  const wall = new THREE.Mesh(geo, mat);
  wall.name = openCircuit ? 'guardrail' : 'barrier';
  wall.receiveShadow = true;
  wall.castShadow = true;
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
  // True 3D material set: scanned asphalt (albedo + normal + ARM) once the
  // real asset preload has finished. The canvas asphalt stays as fallback.
  const realAsphalt = realTextureSet('asphalt');
  // 09.05: a second, rotated tiling of the same asphalt breaks the visible
  // repeat grid in the main (chase) camera. lightMap samples uv1 (uv2 in
  // newer three) at a different scale/offset/rotation and multiplies the map.
  const roadTex2 = realAsphalt ? null : roadTex.clone();
  if (roadTex2) {
    roadTex2.channel = 1;
    roadTex2.repeat.set(0.37, 0.37);
    roadTex2.center.set(0.5, 0.5);
    roadTex2.rotation = 0.83;
    roadTex2.offset.set(0.31, 0.57);
    roadTex2.needsUpdate = true;
  }
  // Racetrack asphalt PBR set: albedo, normal, roughness (G) and AO (R).
  // All four use UV channel 0, so stones, cracks and their occlusion line up.
  const roadMat = new THREE.MeshStandardMaterial({
    map: realAsphalt ? realAsphalt.map : roadTex,
    aoMap: realAsphalt ? realAsphalt.arm : asphaltOcclusionTexture(),
    aoMapIntensity: realAsphalt ? (theme.wet ? 0.72 : 1.0) : (theme.wet ? 0.42 : 0.88),
    normalMap: realAsphalt ? realAsphalt.normalMap : asphaltNormalTexture(),
    normalScale: new THREE.Vector2().setScalar(theme.wet ? .65 : (realAsphalt ? .9 : .18)),
    roughnessMap: realAsphalt ? realAsphalt.arm : roadRoughnessTexture(),
    roughness: theme.wet ? 0.46 : (realAsphalt ? 1.0 : 0.94),
    metalness: theme.wet ? 0.3 : 0.04,
    envMapIntensity: theme.wet ? 1.9 : 0.78,
    color: theme.wet ? 0xc9d5e5 : (realAsphalt ? 0xe2ded8 : 0xfff9f0),
    lightMap: roadTex2,
    lightMapIntensity: realAsphalt ? 0 : (theme.wet ? 0.55 : 0.38),
    side: THREE.DoubleSide,
  });
  applyRoadWear(track, road.geometry, roadMat, rubberTexture());
  // uv1 = rotated/scaled road UVs for the fallback lightMap channel.
  if (roadTex2) {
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

  // Real kerb blocks replace the painted kerb ribbons once the preload ran.
  const realCurb = realModel('curb');
  if (realCurb) {
    const kerbGroup = new THREE.Group();
    kerbGroup.name = 'kerb';
    const placements: RealPlacement[] = [];
    const t = new THREE.Vector3();
    const sideDir = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const yAxis = new THREE.Vector3();
    const basis = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const segment = 2.0;
    const lift = 0.005;
    for (const side of [-1, 1]) {
      const count = Math.max(1, Math.floor(track.length / segment));
      const step = track.length / count;
      for (let i = 0; i < count; i++) {
        const along = (i + 0.5) * step;
        const fr = track.frameAt(along);
        t.copy(fr.tangent).normalize();
        sideDir.crossVectors(t, up);
        if (sideDir.lengthSq() < 1e-6) sideDir.copy(fr.right);
        sideDir.normalize();
        yAxis.crossVectors(sideDir, t).normalize();
        basis.makeBasis(t, yAxis, sideDir);
        quat.setFromRotationMatrix(basis);
        const lateral = side * (track.halfWidth + Track.KERB_W * 0.5);
        const p = track.positionAt(along, lateral);
        p.y += lift;
        placements.push({
          position: p,
          quaternion: quat.clone(),
          scale: new THREE.Vector3((step / segment) * 1.01, 1, Track.KERB_W / Math.max(realCurb.size.z, 0.1)),
        });
      }
    }
    placeRealModel(kerbGroup, 'curb', placements, { name: 'real-kerbs', castShadow: false, receiveShadow: true });
    group.add(kerbGroup);
  }

  // Racing circuits have continuous edge lines, no traffic centreline.
  // Use a single texture to keep the red/white boundary sharp over crests.
  for (const side of [-1, 1]) {
    if (realCurb) break;
    const kerb = buildRibbon(track, {
      inner: side * track.halfWidth,
      outer: side * (track.halfWidth + Track.KERB_W),
      yInner: 0,
      yOuter: 0,
      followBank: true,
      vScale: 4.8,
      color: i => new THREE.Color().setScalar(0.90 + 0.08 * Math.sin(i * 0.71)),
      step: 1,
    });
    // Make the wall-side shoulder continuous even where the pit apron
    // borders the painted racing kerb. Reuse the ribbon for both finishes.
    const color = kerb.geometry.getAttribute('color');
    const kerbUv = kerb.geometry.getAttribute('uv');
    const last = kerbUv.count - 1;
    const repeat = Math.round(kerbUv.getY(last)) / kerbUv.getY(last);
    for (let k = 0; k <= last; k++) {
      const along = Math.floor(k / 2) * track.length / (last >> 1);
      const d = along > track.length / 2 ? along - track.length : along;
      const pit = side < 0 && d > -68 && d < (theme.decor === 'coast' ? 106 : 47);
      color.setZ(k, pit ? 0 : color.getZ(k));
      kerbUv.setY(k, kerbUv.getY(k) * repeat);
    }
    const kerbMat = new THREE.MeshStandardMaterial({
      map: kerbTexture(theme.kerbA, theme.kerbB),
      vertexColors: true,
      roughness: 0.72,
      envMapIntensity: 0.7,
      side: THREE.DoubleSide,
    });
    kerbMat.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        float paint = diffuseColor.g;
        float pitBorder = 1. - smoothstep(.08, .68, vColor.b);
        float seam = abs(fract(vMapUv.y * 16.) - .5);
        float stripe = smoothstep(.06, .12, vMapUv.x) * (1. - smoothstep(.84, .89, vMapUv.x));
        vec3 pitPaint = mix(vec3(.74), vec3(.022, .22, .49), stripe);
        diffuseColor.rgb = mix(diffuseColor.rgb, pitPaint * (.78 + .22 * paint), pitBorder);
        diffuseColor.rgb *= vColor.r * (1. - .27 * smoothstep(.39, .5, seam));
        diffuseColor.rgb *= 1. - .55 * smoothstep(.63, 1., vMapUv.x);
      `);
    };
    const kerbMesh = new THREE.Mesh(kerb.geometry, kerbMat);
    kerbMesh.receiveShadow = true;
    kerbMesh.name = 'kerb';
    group.add(kerbMesh);
  }

  // ---------- verge / run-off ----------
  // True 3D ground: scanned grass on coast/forest/city, scanned cliff rock on
  // canyon/salt/harbor. Tinted to the circuit's ground palette.
  const realGroundKey = (['canyon', 'salt', 'harbor'].includes(theme.decor) ? 'rock' : 'grass') as 'rock' | 'grass';
  const realGround = realTextureSet(realGroundKey);
  const realGroundColor = realGround
    ? (realGroundKey === 'grass'
      ? (theme.wet ? 0xa8b09c : 0xffffff)
      : new THREE.Color(theme.ground).lerp(new THREE.Color(0xffffff), 0.35))
    : 0xefefef;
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
    const vergeMat = realGround
      ? new THREE.MeshStandardMaterial({
        map: realGround.map,
        normalMap: realGround.normalMap,
        normalScale: new THREE.Vector2(0.9, 0.9),
        roughnessMap: realGround.arm,
        aoMap: realGround.arm,
        aoMapIntensity: 0.85,
        color: realGroundColor,
        roughness: 1,
        side: THREE.DoubleSide,
      })
      : new THREE.MeshStandardMaterial({
        map: vergeTex,
        normalMap: groundNormalTexture(),
        normalScale: new THREE.Vector2(0.95, 0.95),
        color: 0xefefef,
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
  const apronExtent = theme.decor === 'coast' ? 23 : 30;
  // Only the two exposed shoulder slopes need intermediate vertices.
  // Leave one submerged span below the road and resolve every seam exactly.
  const edge = track.halfWidth + Track.KERB_W + Track.VERGE_W;
  const shoulder = [track.halfWidth, track.halfWidth + Track.KERB_W, edge,
    (edge + apronExtent) / 2, apronExtent];
  const apronCols = [...shoulder.map(x => -x).reverse(), ...shoulder];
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
    clampInnerRadius: true,
  });
  const groundMat = realGround
    ? new THREE.MeshStandardMaterial({
      map: realGround.map,
      normalMap: realGround.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: realGround.arm,
      aoMap: realGround.arm,
      aoMapIntensity: 0.85,
      color: realGroundColor,
      roughness: 1,
      side: THREE.DoubleSide,
    })
    : new THREE.MeshStandardMaterial({
      map: groundTex,
      normalMap: groundNormalTexture(),
      normalScale: new THREE.Vector2(0.9, 0.9),
      color: 0xffffff,
      roughness: 1,
      side: THREE.DoubleSide,
    });
  const apronMesh = new THREE.Mesh(apron.geometry, groundMat);
  apronMesh.receiveShadow = true;
  apronMesh.name = 'apron';
  group.add(apronMesh);

  {
    // Drop skirts from the elevated apron to seal the hillside beneath the road.
    for (const side of [-1,1]) {
      const wall = buildRibbon(track, {
        inner: side * apronExtent, outer: side * (apronExtent + 6),
        customY: (lat, bank) => apronY(side * apronExtent, bank) - 25 * (Math.abs(lat) - apronExtent) / 6,
        clampInnerRadius: true,
      });
      const skirtMesh = new THREE.Mesh(wall.geometry, new THREE.MeshLambertMaterial({
        color: theme.decor === 'coast' ? 0x9a815f : theme.ground, side: THREE.DoubleSide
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
    map: concreteTexture(0xf6f5ee, 33),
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
  // Checkered start band: crisp two-row paint with chipped, worn edges.
  const lineMat = new THREE.MeshStandardMaterial({
    map: startLineTexture(), roughness: 0.58, alphaTest: 0.35, envMapIntensity: 0.65,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const start = surfaceMarker(track, 0, 0, track.spec.width, 1.3);
  const startMesh = new THREE.Mesh(start, lineMat);
  startMesh.receiveShadow = true;
  startMesh.name = 'start-line';
  group.add(startMesh);

  // F1-style grid slots: long white side brackets open at the rear, a yellow
  // stop bar at the front, and the slot number painted one step ahead.
  const gridMat = new THREE.MeshStandardMaterial({
    map: gridPaintTexture(), vertexColors: true, roughness: 0.84, alphaTest: 0.35,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const brackets: THREE.BufferGeometry[] = [];
  const stopBars: THREE.BufferGeometry[] = [];
  const numbers: THREE.BufferGeometry[] = [];
  const SLOT_HALF_W = 1.36;
  const SLOT_LENGTH = 4.6;
  for (let slot = 0; slot < 8; slot++) {
    const distance = -12 - Math.floor(slot / 2) * 8;
    const lateral = (slot % 2 === 0 ? -1 : 1) * track.halfWidth * 0.42;
    for (const side of [-1, 1]) {
      brackets.push(surfaceMarker(track, distance, lateral + side * SLOT_HALF_W, 0.12, SLOT_LENGTH));
    }
    stopBars.push(surfaceMarker(track, distance + 2.3, lateral, SLOT_HALF_W * 2 + 0.12, 0.14));
    const number = surfaceMarker(track, distance + 3.02, lateral, 0.62, 0.68);
    // 4x2 atlas: slot 1..4 on the top row, 5..8 on the bottom row.
    // U is reversed inside each cell: positive lateral (texture right) is on
    // the driver's left, so without this the painted number reads mirrored
    // from the cockpit. V grows ahead, which keeps the glyph top forward.
    const nuv = number.getAttribute('uv');
    const col = slot % 4, row = Math.floor(slot / 4);
    for (let i = 0; i < nuv.count; i++) {
      nuv.setXY(i, (col + (1 - nuv.getX(i))) / 4, (1 - (row + 1) / 2) + nuv.getY(i) / 2);
    }
    numbers.push(number);
  }
  // White brackets and yellow stop bars share one worn-paint pass.
  for (const [parts, tint] of [[brackets, 0xf3f1e7], [stopBars, 0xffb526]] as const) {
    const color = new THREE.Color(tint);
    for (const part of parts) {
      const count = part.getAttribute('position').count;
      const paint = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      for (let i = 0; i < count; i++) paint.setXYZ(i, color.r, color.g, color.b);
      part.setAttribute('color', paint);
    }
  }
  const gridPaint = new THREE.Mesh(mergeGeometries([...brackets, ...stopBars]), gridMat);
  gridPaint.receiveShadow = true;
  gridPaint.name = 'grid-lines';
  group.add(gridPaint);

  const numberMat = new THREE.MeshStandardMaterial({
    map: gridNumbersTexture(), roughness: 0.8, alphaTest: 0.3,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const gridNumbers = new THREE.Mesh(mergeGeometries(numbers), numberMat);
  gridNumbers.receiveShadow = true;
  gridNumbers.name = 'grid-numbers';
  group.add(gridNumbers);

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
  markers.count = 0;
  for (let i = 0; i < count; i++) {
    const distance = (i + 0.5) * track.length / count;
    if (distance < 145 || distance > track.length - 80) continue;
    const frame = track.frameAt(distance);
    for (const side of [-1, 1]) {
      transform.position.copy(sectionPoint(track, distance, side * (track.barrierOffset - 0.09), 0.57));
      transform.rotation.set(-Math.asin(frame.tangent.y), Math.atan2(frame.tangent.x, frame.tangent.z), 0, 'YXZ');
      transform.updateMatrix();
      markers.setMatrixAt(markers.count++, transform.matrix);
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
    new THREE.PlaneGeometry(width + .84, 1.96),
    new THREE.MeshBasicMaterial({ map: gantryTexture(track.spec.name, theme.accentLight), toneMapped: false }),
  );
  sign.position.set(0, 6.83, -0.61);
  sign.rotation.y = Math.PI;
  group.add(sign);

  return group;
}
