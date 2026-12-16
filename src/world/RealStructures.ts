/**
 * Real 3D buildings, roadside signs and billboards. Replaces the procedural
 * city/harbor blocks, neon sign planes and billboard posts when the CC0 glTF
 * preload has finished. Node tests and failed loads keep the old builders.
 */
import * as THREE from 'three';
import type { Track } from './Track';
import type { TrackTheme } from '../types';
import { Rng } from '../utils/math';
import { clearOfRoad, tracksideGroundY } from './Trackside';
import { billboardTexture } from './Textures';
import {
  placeRealModel,
  realModel,
  type RealModelKey,
  type RealPlacement,
} from './RealAssets';

const CITY_KEYS: RealModelKey[] = ['skyscraper', 'officeTower', 'highRise', 'artDeco', 'apartment', 'apartment'];
const HARBOR_KEYS: RealModelKey[] = ['warehouse', 'warehouse', 'cityBlock', 'apartment', 'officeTower'];

const HEIGHT_RANGE: Partial<Record<RealModelKey, [number, number]>> = {
  skyscraper: [36, 86],
  officeTower: [28, 68],
  highRise: [22, 54],
  artDeco: [40, 90],
  apartment: [16, 30],
  cityBlock: [14, 26],
  warehouse: [9, 16],
};

export function realTownReady(): boolean {
  return !!(realModel('officeTower') || realModel('skyscraper') || realModel('warehouse'));
}

function pickKey(keys: RealModelKey[], rng: Rng): RealModelKey | null {
  for (let i = 0; i < keys.length; i++) {
    const key = keys[Math.floor(rng.range(0, keys.length)) % keys.length];
    if (realModel(key)) return key;
  }
  return null;
}

/** Place full glTF buildings along the circuit. City gets towers, harbor gets warehouses. */
export function buildRealBuildings(track: Track, rng: Rng): THREE.Group {
  const group = new THREE.Group();
  group.name = 'real-buildings';
  const decor = track.spec.theme.decor;
  const city = decor === 'city';
  const keys = city ? CITY_KEYS : HARBOR_KEYS;
  const target = city ? 78 : 38;
  const spots: { pos: THREE.Vector3; w: number; d: number; yaw: number; key: RealModelKey; h: number }[] = [];
  const lists = new Map<RealModelKey, RealPlacement[]>();

  for (let i = 0; i < 900 && spots.length < target; i++) {
    const key = pickKey(keys, rng);
    if (!key) break;
    const proto = realModel(key)!;
    const along = rng.range(0, track.length);
    const side = rng.chance(0.5) ? -1 : 1;
    const lateral = side * (track.halfWidth + (city ? rng.range(23, 72) : rng.range(42, 112)));
    const pos = track.positionAt(along, lateral);
    const width = city ? rng.range(17, 29) : rng.range(14, 22);
    const radius = width * 0.62;
    if (!clearOfRoad(track, pos, radius + (city ? 9 : 26))) continue;
    if (spots.some((b) => (b.pos.x - pos.x) ** 2 + (b.pos.z - pos.z) ** 2 < (radius + b.w * 0.55) ** 2)) continue;
    const range = HEIGHT_RANGE[key] ?? [18, 40];
    const height = rng.range(range[0], range[1]);
    const horizontal = width / Math.max(proto.size.x, proto.size.z, 0.1);
    const yScale = height / Math.max(proto.size.y, 0.1);
    const heading = track.yawAt(track.frameAt(along).index);
    const yaw = heading + (rng.chance(0.5) ? 0 : Math.PI / 2) + rng.range(-0.12, 0.12);
    const y = tracksideGroundY(track, along, lateral) - 0.55;
    const place = new THREE.Vector3(pos.x, y, pos.z);
    const placement: RealPlacement = {
      position: place,
      rotationY: yaw,
      scale: new THREE.Vector3(horizontal, yScale, horizontal),
    };
    const list = lists.get(key) ?? [];
    list.push(placement);
    lists.set(key, list);
    spots.push({ pos: place, w: width, d: width, yaw, key, h: height });
  }

  for (const [key, list] of lists) {
    placeRealModel(group, key, list, { name: `real-${key}`, castShadow: true, receiveShadow: true });
  }
  return group;
}

/** Real banner poles and advertising columns along the city sidewalks. */
export function buildRealStreetSigns(track: Track, rng: Rng, theme: TrackTheme): THREE.Group {
  const group = new THREE.Group();
  group.name = 'real-street-signs';
  const hasPole = !!realModel('bannerPole');
  const hasColumn = !!realModel('adColumn');
  if (!hasPole && !hasColumn) return group;
  const count = Math.max(12, Math.floor(track.length / 38));
  const poles: RealPlacement[] = [];
  const columns: RealPlacement[] = [];
  for (let i = 0; i < count; i++) {
    const along = (i + 0.35) * (track.length / count);
    const side = i % 2 === 0 ? -1 : 1;
    const lateral = side * (track.halfWidth + 13.4 + rng.range(0, 1.8));
    const pos = track.positionAt(along, lateral);
    if (!clearOfRoad(track, pos, 2.2)) continue;
    const yaw = track.yawAt(track.frameAt(along).index) + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
    const place: RealPlacement = {
      position: new THREE.Vector3(pos.x, tracksideGroundY(track, along, lateral) - 0.12, pos.z),
      rotationY: yaw + rng.range(-0.25, 0.25),
      scale: rng.range(1.1, 1.5),
    };
    if (i % 4 === 2 && hasColumn) columns.push({ ...place, scale: rng.range(1.0, 1.35) });
    else if (hasPole) poles.push(place);
  }
  placeRealModel(group, 'bannerPole', poles, { name: 'real-banner-poles', castShadow: true });
  placeRealModel(group, 'adColumn', columns, { name: 'real-ad-columns', castShadow: true });
  // Let the printed banner / poster faces pick up a little light at night.
  group.traverse((obj) => {
    const mesh = obj as THREE.InstancedMesh;
    if (!(mesh instanceof THREE.InstancedMesh)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const m = mat as THREE.MeshStandardMaterial;
      if (m && m.isMeshStandardMaterial && m.map && !/metal|body|pole/i.test(m.name)) {
        m.emissive = new THREE.Color(0xffffff);
        m.emissiveMap = m.map;
        m.emissiveIntensity = theme.night ? 1.15 : 0.12;
        m.needsUpdate = true;
      }
    }
  });
  return group;
}

/**
 * Roadside billboard built from the real highway billboard asset with the
 * circuit's ad artwork on both faces. Returns null before the preload.
 */
export function buildRealBillboard(
  theme: TrackTheme,
  pos: THREE.Vector3,
  yaw: number,
  accent: number,
  seed: number,
): THREE.Group | null {
  const proto = realModel('highwayBillboard');
  if (!proto) return null;
  const group = new THREE.Group();
  group.name = 'real-billboard';
  group.position.copy(pos);
  group.rotation.y = yaw + Math.PI / 2;
  const scale = 11 / Math.max(proto.size.x, 0.1);
  placeRealModel(group, 'highwayBillboard', [{
    position: new THREE.Vector3(0, 0, 0),
    rotationY: 0,
    scale,
  }], { name: 'billboard-frame', castShadow: true, receiveShadow: true });

  const tex = billboardTexture(theme.decor === 'city' ? 0x161a2a : 0x2b3440, accent, seed);
  const material = new THREE.MeshBasicMaterial({
    map: tex,
    side: THREE.DoubleSide,
    color: theme.night ? new THREE.Color(1.45, 1.45, 1.45) : new THREE.Color(1, 1, 1),
  });
  const faceZ = proto.size.z * scale * 0.5 + 0.06;
  for (const side of [1, -1]) {
    const board = new THREE.Mesh(new THREE.PlaneGeometry(11, 5.5), material);
    board.position.set(0, 6.4, side * faceZ);
    board.rotation.y = side > 0 ? 0 : Math.PI;
    group.add(board);
  }
  return group;
}
