import * as THREE from 'three';
import type { Track } from './Track';
import { meshFenceTexture, sponsorTexture, pineTexture, spectatorsTexture, gantryTexture } from './Textures';
import { Rng } from '../utils/math';

/** Build in the local road frame. Long walls are ribbons, short structural
 * pieces use a single instance buffer, independent of circuit length. */
export function buildPaddock(track: Track): THREE.Group {
  const result = new THREE.Group();
  result.name = 'paddock';
  const { decor, night } = track.spec.theme;
  const blocks: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const pen = new THREE.Object3D();
  const wall = track.barrierOffset;
  const block = (along: number, x: number, y: number, w: number, h: number, d: number, color: number) => {
    const fr = track.frameAt(along);
    pen.position.copy(track.positionAt(along, x));
    pen.position.y += y;
    pen.rotation.set(0, Math.atan2(fr.tangent.x, fr.tangent.z), 0);
    pen.scale.set(w, h, d);
    pen.updateMatrix();
    blocks.push(pen.matrix.clone());
    colors.push(new THREE.Color(color));
  };

  // Keep the entire footprint clear of the driving surface at switchbacks.
  function clear(along: number, x: number, radius: number): boolean {
    const p = track.positionAt(along, x);
    return track.samples.every(s => (s.pos.x - p.x) ** 2 + (s.pos.z - p.z) ** 2 > (wall + radius) ** 2);
  }

  function strip(side: number, start: number, length: number, screen: boolean): void {
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    const count = Math.ceil(length / 1.5);
    const repeats = Math.max(1, Math.round(length / (screen ? 5 : 20)));
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const at = start + length * u;
      const p = track.positionAt(at, side * (wall + (screen ? 0.12 : -0.07)));
      const v = (side === 1 ? u : 1 - u) * repeats;
      positions.push(p.x, p.y + (screen ? 1 : 0.012), p.z, p.x, p.y + (screen ? 3.65 : 1.045), p.z);
      uv.push(v, 0, v, 1);
      const j = i * 2;
      if (i) indices.push(j - 2, j - 1, j, j - 1, j + 1, j);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const material = new THREE.MeshLambertMaterial({
      map: screen ? meshFenceTexture() : sponsorTexture(), side: THREE.DoubleSide,
      transparent: screen, depthWrite: !screen, opacity: screen ? 0.82 : 1,
      emissive: screen ? 0x000000 : night ? 0x33262b : 0x100605,
    });
    const panel = new THREE.Mesh(geo, material);
    panel.receiveShadow = !screen;
    result.add(panel);
    if (!screen) return;
    for (let d = 0; d <= length; d += 5) {
      block(start + d, side * (wall + .12), 2.26, .084, 2.92, .084, 0x3b4149);
    }
  }

  for (const side of [-1, 1]) {
    const run = side === 1 && decor === 'coast' ? 166 : 225;
    strip(side, -80, run, true);
    strip(side, -71, run - 20, false);
    for (let sector = 1; sector <= 3; sector++) {
      const at = sector * track.length / 4;
      if (side === (sector % 2 ? -1 : 1)) {
        strip(side, at, 85, true);
        strip(side, at + 5, 65, false);
      }
    }
  }

  // Glass hospitality floor, steel shelves and a row of individual garage bays.
  // Local -X is on the right when viewed from behind the car (+Z forward).
  const x = -wall - 6.8;
  const bays = decor === 'coast' ? 23 : 12;
  for (let i = 0; i < bays; i++) {
    const along = i * 6 - 33;
    const p = track.positionAt(along, x);
    if (track.samples.some(s => s.pos.distanceToSquared(p) < (wall + 4.5) ** 2)) continue;
    block(along, x, 1.13, 7.3, 5.2, 6.15, 0xa39e92);
    block(along, x + 3.7, 1.64, .18, 3.25, 5.56, 0x25313c);
    block(along, x + 3.84, 3.2, .14, .28, 5.7, i % 4 < 2 ? 0xbc1a21 : 0xdfe4e6);
    block(along, x, 4.02, 9.5, .47, 6.23, 0xd3d1c7);
    block(along, x, 5.56, 8.32, 2.7, 6.05, i % 3 ? 0x385566 : 0x496773);
    block(along, x, 7.17, 10.1, .41, 6.28, 0xe9e6d9);
    block(along, x + 5, 6.95, .18, .24, 6.23, 0x232c35);
    for (let j = -2; j <= 2; j += 2) block(along + j, x + 4.24, 5.56, .13, 2.7, .085, 0x172b32);
    if (i % 2 === 0) {
      block(along, x + 4.5, 8.95, .055, 4.5, .055, 0x303436);
      block(along + .71, x + 4.5, 10.54, .045, 1.11, 1.44, i % 4 ? 0xd62622 : 0x162938);
    }
  }

  // Cantilevered gallery opposite the pits. An inclined crowd strip shares
  // one mesh across all modules, with the truss, risers and rails in the steel batch.
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const rng = new Rng(6127);
  const baysStart = decor === 'coast' ? -24 : -18;
  for (const start of [baysStart, track.length * .46, track.length * .76]) {
    const sections = start < 0 ? (decor === 'coast' ? 12 : 7) : 5;
    for (let i = 0; i < sections; i++) {
      const along = start + i * 6;
      if (!clear(along, wall + 8.5, 6.7)) continue;
      const at = positions.length / 3;
      for (const d of [-3, 3]) {
        const rise = track.positionAt(along + d, wall + 5);
        const back = track.positionAt(along + d, wall + 12);
        positions.push(rise.x, rise.y + 2.45, rise.z, back.x, rise.y + 7.18, back.z);
        const u = (i + (d > 0 ? 1 : 0)) / 3;
        uv.push(u,0,u,1);
      }
      indices.push(at, at+1, at+2, at+1, at+3, at+2);
      const colour = decor === 'coast' ? 0x25445c : track.spec.theme.grandstand;
      block(along, wall + 5.2, .95, .53, 3.25, 6.2, 0xaca694);
      block(along, wall + 5, 2.42, .24, .38, 6.2, 0x254764);
      block(along, wall + 5, 3.35, .065, .08, 6.15, 0x25292e);
      block(along, wall + 12, 4.26, .24, 10.1, 6.25, 0x29323d);
      block(along, wall + 8.3, 9.5, 9.8, .26, 6.5, 0xe9e5d8);
      block(along, wall + 3.45, 9.37, .22, .58, 6.3, colour);
      block(along, wall + 3.32, 9.57, .09, .11, 6.3, 0xfd4231);
      block(along - 2.9, wall + 8.35, 9.09, 9.65, .34, .18, 0x282f34);
      block(along - 2.9, wall + 5, 5.31, .155, 7.57, .155, 0x536375);
      if (i % 3 === 0) {
        block(along, wall + 6.2, 11.45, .05, 4, .05, 0x33404b);
        block(along + .83, wall + 6.2, 12.77, .05, 1.24, 1.66, rng.pick([0xca1e22, 0x23425c, 0xf3ebd7]));
      }
    }
  }
  if (indices.length) {
    const seats = new THREE.BufferGeometry();
    seats.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    seats.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    seats.setIndex(indices);
    const gallery = new THREE.Mesh(seats, new THREE.MeshBasicMaterial({
      map: spectatorsTexture(), side: THREE.DoubleSide, color: night ? 0x91a2d4 : 0xffffff,
    }));
    gallery.name = 'grandstands';
    result.add(gallery);
  }

  // Put the bridge on a straight, with supports outside both barriers.
  if (decor === 'coast' || decor === 'canyon' || decor === 'harbor') {
    const at = decor === 'coast' ? 134 : 80;
    const frame = track.frameAt(at);
    const span = 2 * wall + 4;
    for (const sign of [-1, 1]) {
      block(at, sign * (wall + 1.48), 3.65, 1.28, 9.8, 4.6, 0x827974);
      block(at, sign * (wall + 1.48), 6.67, 1.75, .8, 5.05, 0xc3b9a2);
    }
    block(at, 0, 7.14, span, 1.04, 4.76, 0x534e49);
    block(at, 0, 8.36, span, 1.87, 4.68, 0xd9d3ba);
    for (const z of [-2.32, 2.32]) {
      block(at + z, 0, 9.74, span, .087, .09, 0x25313c);
      for (let j = -10; j <= 10; j += 2) block(at + z, j, 9.49, .076, .53, .078, 0x394857);
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(span - .3, 2.48),
      new THREE.MeshBasicMaterial({ map: gantryTexture('APEX  RACING', 0xee3334) }));
    sign.position.copy(frame.pos).addScaledVector(frame.tangent, -2.41);
    sign.position.y = frame.pos.y + 8.01;
    sign.rotation.y = Math.atan2(frame.tangent.x, frame.tangent.z) + Math.PI;
    sign.name = 'pedestrian-bridge';
    result.add(sign);
  }

  const steel = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), blocks.length);
  blocks.forEach((m, i) => { steel.setMatrixAt(i, m); steel.setColorAt(i, colors[i]); });
  steel.castShadow = true;
  steel.receiveShadow = true;
  result.add(steel);
  return result;
}

export function buildWoodland(track: Track): THREE.InstancedMesh {
  const rng = new Rng(2062);
  const trees = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: pineTexture(), alphaTest: .39, side: THREE.DoubleSide, toneMapped: false }), 2400);
  const pen = new THREE.Object3D();
  const tint = new THREE.Color();
  let n = 0;
  for (let i = 0; i < 1200; i++) {
    const along = rng.range(0, track.length);
    const sign = rng.chance(.5) ? 1 : -1;
    const distance = track.barrierOffset + rng.range(7, 76);
    const p = track.positionAt(along, sign * distance);
    const nearest = track.project(p, -1);
    if (Math.abs(nearest.lateral) < track.barrierOffset + 6) continue;
    if (sign < 0 && distance < 28 && (along < 50 || along > track.length - 40)) continue;
    const height = rng.range(9, 23);
    pen.position.set(p.x, nearest.surfaceY + height * .5 - 1.6, p.z);
    pen.scale.set(height * rng.range(.33, .53), height, 1);
    pen.rotation.y = rng.range(0, Math.PI);
    tint.setHSL(rng.range(.19,.28), rng.range(.1,.34), rng.range(.41,.9));
    for (let k = 0; k < 2; k++) {
      pen.rotation.y += Math.PI * .5;
      pen.updateMatrix();
      trees.setMatrixAt(n, pen.matrix);
      trees.setColorAt(n++, tint);
    }
  }
  trees.count = n;
  return trees;
}
