/**
 * Real 3D greenery and rocks: glTF prototypes (CC0) placed as InstancedMesh
 * groups instead of the old crossed-card trees, palm fronds and faceted
 * rock placeholders. Only runs when the real asset preload has finished;
 * the procedural builders stay for Node tests and failed asset loads.
 */
import * as THREE from 'three';
import type { Track } from './Track';
import { Rng } from '../utils/math';
import { clearOfRoad, tracksideGroundY, tracksidePlantGroundY } from './Trackside';
import { placeRealModel, realModel, type RealPlacement, type RealModelKey } from './RealAssets';

function heightScale(key: RealModelKey, targetHeight: number): number {
  const proto = realModel(key);
  if (!proto) return 1;
  return targetHeight / Math.max(proto.size.y, 0.001);
}

function widthScale(key: RealModelKey, targetWidth: number): number {
  const proto = realModel(key);
  if (!proto) return 1;
  return targetWidth / Math.max(proto.size.x, proto.size.z, 0.001);
}

/** Keep the pit straight and the pit lane side readable. */
function canPlace(along: number, side: number, track: Track, decor: string): boolean {
  if (along < 72 || along > track.length - 48) return false;
  if ((decor === 'coast' || decor === 'forest' || decor === 'canyon') && side < 0) {
    // The paddock sits on the right-hand (-lateral) side of the start straight.
    if (along < 175) return false;
  }
  return true;
}

function makePlacement(
  track: Track,
  along: number,
  lateral: number,
  yaw: number,
  scale: number,
  sink = 0.12,
  radius = 1.2,
): { position: THREE.Vector3; yaw: number; scale: number } | null {
  const p = track.positionAt(along, lateral);
  if (!clearOfRoad(track, p, radius)) return null;
  const y = tracksidePlantGroundY(track, along, lateral, radius);
  return { position: new THREE.Vector3(p.x, y - sink, p.z), yaw, scale };
}

function placeTrees(track: Track, rng: Rng): { pine: RealPlacement[]; spruce: RealPlacement[] } {
  const pine: RealPlacement[] = [];
  const spruce: RealPlacement[] = [];
  const target = 30;
  for (let guard = 0; pine.length + spruce.length < target && guard < 300; guard++) {
    const along = rng.range(0, track.length);
    const side = rng.chance(0.5) ? -1 : 1;
    if (!canPlace(along, side, track, 'forest')) continue;
    const lateral = side * (track.barrierOffset + rng.range(6, 34));
    const height = rng.range(14, 23);
    const key: RealModelKey = rng.chance(0.52) ? 'pine' : 'spruce';
    const spot = makePlacement(track, along, lateral, rng.range(0, Math.PI * 2), heightScale(key, height), 0.18, 1.8);
    if (!spot) continue;
    const tint = rng.range(0.9, 1.06);
    const placement: RealPlacement = {
      position: spot.position,
      rotationY: spot.yaw,
      scale: spot.scale,
      tint: Math.round(Math.min(1, tint) * 255) << 16 | Math.round(Math.min(1, tint) * 255) << 8 | Math.round(Math.min(1, tint) * 255),
      tintAmount: 0.35,
    };
    if (key === 'pine') pine.push(placement); else spruce.push(placement);
  }
  return { pine, spruce };
}

function placePalms(track: Track, rng: Rng): { palm: RealPlacement[]; datepalm: RealPlacement[] } {
  const palm: RealPlacement[] = [];
  const datepalm: RealPlacement[] = [];
  for (let guard = 0; palm.length + datepalm.length < 20 && guard < 240; guard++) {
    const along = rng.range(0, track.length);
    const side = rng.chance(0.62) ? 1 : -1;
    if (!canPlace(along, side, track, 'coast')) continue;
    const lateral = side * (track.barrierOffset + rng.range(5.5, 15));
    const key: RealModelKey = rng.chance(0.7) ? 'palm' : 'datepalm';
    const height = key === 'palm' ? rng.range(7.5, 11.5) : rng.range(9, 13);
    const spot = makePlacement(track, along, lateral, rng.range(0, Math.PI * 2), heightScale(key, height), 0.2, 1.6);
    if (!spot) continue;
    (key === 'palm' ? palm : datepalm).push({ position: spot.position, rotationY: spot.yaw, scale: spot.scale });
  }
  return { palm, datepalm };
}

function placeBushes(track: Track, rng: Rng, decor: string): RealPlacement[] {
  const out: RealPlacement[] = [];
  const target = decor === 'coast' ? 44 : 50;
  for (let guard = 0; out.length < target && guard < 260; guard++) {
    const along = rng.range(0, track.length);
    const side = rng.chance(0.5) ? -1 : 1;
    if (!canPlace(along, side, track, decor)) continue;
    const lateral = side * (track.barrierOffset + rng.range(2.6, 9));
    const width = rng.range(1.6, 3.4);
    const spot = makePlacement(track, along, lateral, rng.range(0, Math.PI * 2), widthScale('bush', width), 0.08, width * 0.45);
    if (!spot) continue;
    out.push({ position: spot.position, rotationY: spot.yaw, scale: spot.scale, tint: rng.pick([0xffffff, 0xf2f7e4, 0xe6efdc]), tintAmount: 0.5 });
  }
  return out;
}

function placeGrass(track: Track, rng: Rng, decor: string): RealPlacement[] {
  const out: RealPlacement[] = [];
  const target = decor === 'coast' ? 80 : 110;
  for (let guard = 0; out.length < target && guard < 420; guard++) {
    const along = rng.range(0, track.length);
    const side = rng.chance(0.5) ? -1 : 1;
    if (!canPlace(along, side, track, decor)) continue;
    const lateral = side * (track.barrierOffset + rng.range(1.1, 4.2));
    const height = rng.range(0.55, 1.05);
    const spot = makePlacement(track, along, lateral, rng.range(0, Math.PI * 2), heightScale('grass', height), 0.03, 0.35);
    if (!spot) continue;
    out.push({ position: spot.position, rotationY: spot.yaw, scale: spot.scale });
  }
  return out;
}

function placeRocks(track: Track, rng: Rng, decor: string): { rock: RealPlacement[]; cliff: RealPlacement[] } {
  const rock: RealPlacement[] = [];
  const cliff: RealPlacement[] = [];
  const rockTarget = decor === 'salt' ? 16 : decor === 'canyon' ? 40 : 30;
  for (let guard = 0; rock.length < rockTarget && guard < 300; guard++) {
    const along = rng.range(0, track.length);
    const side = rng.chance(0.5) ? -1 : 1;
    const lateral = side * (track.barrierOffset + rng.range(9, 40));
    const width = decor === 'canyon' ? rng.range(1.8, 5.2) : rng.range(1.2, 4.2);
    const p = track.positionAt(along, lateral);
    if (!clearOfRoad(track, p, width * 0.7)) continue;
    const y = tracksideGroundY(track, along, lateral) - width * 0.18;
    rock.push({ position: new THREE.Vector3(p.x, y, p.z), rotationY: rng.range(0, Math.PI * 2), scale: widthScale('rock', width) });
  }
  if (decor === 'canyon') {
    for (let guard = 0; cliff.length < 16 && guard < 200; guard++) {
      const along = rng.range(0, track.length);
      const side = rng.chance(0.5) ? -1 : 1;
      const lateral = side * (track.barrierOffset + rng.range(18, 48));
      const height = rng.range(14, 28);
      const spot = makePlacement(track, along, lateral, rng.range(0, Math.PI * 2), heightScale('cliff', height), 1.2, 6);
      if (!spot) continue;
      cliff.push({ position: spot.position, rotationY: spot.yaw, scale: spot.scale, tint: 0xe0b08a, tintAmount: 0.55 });
    }
  }
  return { rock, cliff };
}

/**
 * Add the real 3D nature layer and return its group. Mesh names are stable
 * (`real-pines`, `real-spruces`, `real-palms`, `real-datepalms`, `real-bushes`,
 * `real-grass`, `real-rocks`, `real-cliffs`) so tests and captures can find them.
 */
export function buildRealScenery(track: Track): THREE.Group {
  const group = new THREE.Group();
  group.name = 'real-scenery';
  const decor = track.spec.theme.decor;
  const rng = new Rng(track.sampleCount * 977 + 41);
  const green = decor === 'coast' || decor === 'forest' || decor === 'harbor';

  if (decor === 'coast' && (realModel('palm') || realModel('datepalm'))) {
    const { palm, datepalm } = placePalms(track, rng);
    placeRealModel(group, 'palm', palm, { name: 'real-palms', castShadow: true });
    placeRealModel(group, 'datepalm', datepalm, { name: 'real-datepalms', castShadow: true });
  }
  if (decor === 'forest' && (realModel('pine') || realModel('spruce'))) {
    const { pine, spruce } = placeTrees(track, rng);
    placeRealModel(group, 'pine', pine, { name: 'real-pines', castShadow: true });
    placeRealModel(group, 'spruce', spruce, { name: 'real-spruces', castShadow: true });
  }
  if (green && realModel('bush')) {
    placeRealModel(group, 'bush', placeBushes(track, rng, decor), { name: 'real-bushes', castShadow: true });
  }
  if (green && realModel('grass')) {
    placeRealModel(group, 'grass', placeGrass(track, rng, decor), { name: 'real-grass', castShadow: false });
  }
  if ((decor === 'canyon' || decor === 'forest' || decor === 'salt') && (realModel('rock') || realModel('cliff'))) {
    const { rock, cliff } = placeRocks(track, rng, decor);
    placeRealModel(group, 'rock', rock, { name: 'real-rocks', castShadow: true });
    placeRealModel(group, 'cliff', cliff, { name: 'real-cliffs', castShadow: true });
  }
  return group;
}
