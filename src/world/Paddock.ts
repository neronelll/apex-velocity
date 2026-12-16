import * as THREE from 'three';
import type { Track } from './Track';
import { pitFrontTexture, meshFenceTexture, sponsorTexture, pineTexture, spectatorsTexture, gantryTexture } from './Textures';
import { Rng } from '../utils/math';
import { hintCorners } from './TrackHints';
import { placeRealModel, realModel, type RealModelKey, type RealPlacement } from './RealAssets';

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

  const brace = (from: THREE.Vector3, to: THREE.Vector3, width: number, color: number) => {
    const axis = to.clone().sub(from);
    pen.position.lerpVectors(from,to,.5);
    pen.scale.set(width,axis.length(),width);
    pen.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
    pen.updateMatrix();
    blocks.push(pen.matrix.clone());
    colors.push(new THREE.Color(color));
  };
  const raised = (at: number, side: number, height: number) => {
    const v = track.positionAt(at,side);
    v.y += height;
    return v;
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
      uv.push(v, 0, v, screen ? .79 : 1);
      const stride = screen ? 3 : 2;
      if (screen) {
        const cap = raised(at, side * (wall - .265), 4.27);
        positions.push(cap.x, cap.y, cap.z);
        uv.push(v, 1);
      }
      if (!i) continue;
      for (let row = 0; row < stride - 1; row++) {
        const j = i * stride + row;
        indices.push(j - stride, j - stride + 1, j, j - stride + 1, j + 1, j);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const material = new THREE.MeshLambertMaterial({
      map: screen ? meshFenceTexture() : sponsorTexture(), side: THREE.DoubleSide,
      transparent: screen, depthWrite: !screen, opacity: screen ? 0.6 : 1,
      emissive: screen ? 0x000000 : night ? 0x33262b : 0x100605,
    });
    const panel = new THREE.Mesh(geo, material);
    panel.receiveShadow = !screen;
    result.add(panel);
    if (!screen) return;
    for (let d = 0; d <= length; d += 5) {
      const at = start + d;
      block(at, side * (wall + .12), 2.26, .081, 2.92, .081, 0x3b4149);
      const peak = raised(at, side * (wall - .265), 4.27);
      brace(raised(at, side * (wall + .12), 3.65), peak, .078, 0x3b4149);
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
  const faces: number[] = [], coords: number[] = [], triangles: number[] = [];
  const face = (along: number, offset: number, bottom: number, top: number, width: number, bay: number, upper: boolean) => {
    const at = faces.length/3, fr = track.frameAt(along);
    const base = track.positionAt(along,x).addScaledVector(fr.right,offset);
    for(const dir of [1,-1]) {
      const pt = base.clone().addScaledVector(fr.tangent,width*.5*dir);
      faces.push(pt.x,base.y+bottom,pt.z,pt.x,base.y+top,pt.z);
      const u = ((bay%4)+(dir===1 ? .005 : .995)) / 4;
      coords.push(u,upper ? .504 : .004,u,upper ? .996 : .496);
    }
    triangles.push(at,at+2,at+1,at+1,at+2,at+3);
  };
  const bays = decor === 'coast' ? 23 : 12;
  for (let i = 0; i < bays; i++) {
    const along = i * 6 - 33;
    const p = track.positionAt(along, x);
    if (track.samples.some(s => s.pos.distanceToSquared(p) < (wall + 4.5) ** 2)) continue;
    block(along, x, 1.13, 7.3, 5.2, 6.15, 0xa39e92);
    // Recesses between projecting piers, pit equipment and the lane edge.
    block(along + 2.92, x + 4, 1.82, .78, 3.86, .38, 0xbeb9ad);
    block(along + 2.62, x + 4.22, .82, .24, 1.45, .19, 0xb7281b);
    block(along + 2.62, x + 4.22, 1.61, .26, .17, .18, 0x222731);
    block(along, x + 5.18, -.07, 2.83, .2, 6.05, 0x848582);
    block(along, x + 5.96, .04, .62, .018, 6.05, 0x237eb6);
    block(along, x + 5.59, .045, .115, .022, 6.05, 0xe9e9eb);
    if (i % 3 !== 1) {
      block(along - 1.98, x + 4.18, .51, .62, .96, 1.14, 0x282e33);
      for (let shelf=0; shelf<4; shelf++) block(along-1.98,x+4.5,.32+shelf*.17,.05,.024,1.04,0xa59f99);
    }
    block(along, x + 3.7, 1.64, .18, 3.25, 5.56, 0x25313c);
    face(along,3.825,.02,3.28,5.6,i,false);
    face(along,4.19,4.23,6.91,6.03,i,true);
    block(along, x + 4.65, 4.54, .08, .08, 6.18, 0x243241);
    block(along, x + 4.65, 5.14, .075, .075, 6.18, 0xb7c5c6);
    for (const z of [-2.95,0]) block(along+z,x+4.65,4.7,.065,.98,.065,0x35404b);
    block(along,x+4.03,3.48,.81,.13,6.08,0x222d38);
    block(along,x+4.28,3.39,.18,.045,4.4,0xfff0cc);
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

  if (triangles.length) {
    const skin = new THREE.BufferGeometry();
    skin.setAttribute('position',new THREE.Float32BufferAttribute(faces,3));
    skin.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
    skin.setIndex(triangles);
    skin.computeVertexNormals();
    const map = pitFrontTexture();
    const windows = new THREE.Mesh(skin,new THREE.MeshStandardMaterial({
      map, metalness:.37, roughness:.25, envMapIntensity:.91,
      emissiveMap:map, emissive:0xffffff, emissiveIntensity:night ? .9 : .2,
    }));
    windows.name='pit-glazing';
    windows.receiveShadow=true;
    result.add(windows);
  }

  // Cantilevered gallery opposite the pits. An inclined crowd strip shares
  // one mesh across all modules, with the truss, risers and rails in the steel batch.
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const rng = new Rng(6127);
  const crowdKeys: RealModelKey[] = ['spectatorA', 'spectatorB', 'spectatorC', 'spectatorD', 'spectatorE', 'spectatorF', 'spectatorG', 'spectatorH'];
  const crowdAvailable = crowdKeys.filter((k) => !!realModel(k));
  const crowdLists = new Map<RealModelKey, RealPlacement[]>();
  const baysStart = decor === 'coast' ? -24 : -18;
  for (const start of [baysStart, track.length * .46, track.length * .76]) {
    const sections = start < 0 ? (decor === 'coast' ? 12 : 7) : 5;
    for (let i = 0; i < sections; i++) {
      const along = start + i * 6;
      if (!clear(along, wall + 8.5, 6.7)) continue;
      // Each row has its own vertical silhouette, all rows share a draw.
      for (let row = 0; row < 11; row++) {
        const at = positions.length / 3;
        const atlas = (i * 3 + row * 5) % 8;
        const h = 2.4 + row * .398;
        for (const d of [-3, 3]) {
          const p = track.positionAt(along + d, wall + 5.48 + row * .575);
          positions.push(p.x, p.y + h, p.z, p.x, p.y + h + 1.295, p.z);
          const u = (i + (d > 0 ? 1 : 0)) * .5;
          uv.push(u,(atlas+.009)/8,u,(atlas+.99)/8);
        }
        indices.push(at, at+1, at+2, at+1, at+3, at+2);
        if (crowdAvailable.length) {
          // Real spectators replace the painted crowd strip: three per bay row.
          for (const d of [-1.75, 0, 1.75]) {
            const pickIdx = (i * 29 + row * 11 + Math.round(d * 4) + 53) % crowdAvailable.length;
            const key = crowdAvailable[pickIdx];
            const proto = realModel(key)!;
            const seatAlong = along + d + rng.range(-0.32, 0.32);
            const seatLateral = wall + 5.67 + row * 0.575;
            const seat = track.positionAt(seatAlong, seatLateral);
            const seatFrame = track.frameAt(seatAlong);
            const yaw = Math.atan2(-seatFrame.right.x, -seatFrame.right.z);
            const s = rng.range(1.58, 1.84) / Math.max(proto.size.y, 0.2);
            const list = crowdLists.get(key) ?? [];
            list.push({
              position: new THREE.Vector3(seat.x, seat.y + h + 0.02, seat.z),
              rotationY: yaw + rng.range(-0.28, 0.28),
              scale: new THREE.Vector3(s, s, s),
            });
            crowdLists.set(key, list);
          }
        }
      }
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
      // Open lattice cantilevers, guard rails and stair aisles.
      const rib = along-2.9;
      block(rib,wall+8.35,8.35,9.65,.095,.095,0x485867);
      for (let k=0;k<6;k++) {
        const a = wall+3.58+1.58*k;
        brace(raised(rib,a,k%2 ? 8.35 : 9.1),raised(rib,a+1.58,k%2 ? 9.1 : 8.35),.087,0x78838a);
      }
      for (const depth of [4.1, 6.15, 8.15, 10.1]) {
        block(along, wall+depth, 9.245, .115, .17, 6.04, 0x475562);
      }
      block(along,wall+4.98,2.95,.05,.05,6.2,0xa6b2b8);
      for(const z of [-2.75,0]) block(along+z,wall+4.98,2.94,.054,.89,.054,0x434a56);
      if (i % 3 === 0) {
        const stepAt = along - 2.45;
        for(let j=0;j<12;j++) {
          const y=2.57+j*.394;
          block(stepAt,wall+5.25+j*.58,y, .6,.18,.91,0x999e9e);
        }
        block(along, wall + 6.2, 11.45, .05, 4, .05, 0x33404b);
        block(along + .83, wall + 6.2, 12.77, .05, 1.24, 1.66, rng.pick([0xca1e22, 0x23425c, 0xf3ebd7]));
      }
    }
  }
  if (crowdLists.size) {
    const crowd = new THREE.Group();
    crowd.name = 'real-crowd';
    for (const [key, list] of crowdLists) {
      placeRealModel(crowd, key, list, { name: `real-crowd-${key}`, castShadow: false, receiveShadow: true });
    }
    result.add(crowd);
  }
  if (indices.length && !crowdAvailable.length) {
    const seats = new THREE.BufferGeometry();
    seats.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    seats.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    seats.setIndex(indices);
    const gallery = new THREE.Mesh(seats, new THREE.MeshBasicMaterial({
      map: spectatorsTexture(), side: THREE.DoubleSide, alphaTest: .39, color: night ? 0x91a2d4 : 0xffffff,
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

  // Remoulded tyre packs sit on the outside of fast exits, beyond the
  // collision rail. Each stack is one lathed mesh; all stacks share a draw.
  const packs: THREE.Vector3[] = [];
  const paint: number[] = [];
  let previous = 0;
  for (const turn of hintCorners(track)) {
    if (turn.apexM < 158 || turn.apexM > track.length - 110 || turn.apexM - previous < 92) continue;
    if (Math.abs(track.samples[track.frameAt(turn.apexM).index].curvature) < .009) continue;
    previous = turn.apexM;
    const offset = (wall + .76) * (turn.direction === 'right' ? -1 : 1);
    for (let i = 0; i < 16; i++) {
      const along = turn.apexM + 5.2 + i * .704;
      if (!clear(along, offset, .38)) continue;
      packs.push(raised(along, offset, -.065));
      paint.push(i % 8 < 4 ? 0x242326 : 0xb22d29);
    }
    if (packs.length >= 80) break;
  }
  if (packs.length) {
    const profile: THREE.Vector2[] = [];
    for (let j = 0; j < 6; j++) {
      const y = j * .262;
      for (const [r, h] of [[.28, 0], [.345, .037], [.345, .222], [.28, .256]]) {
        profile.push(new THREE.Vector2(r, y + h));
      }
    }
    profile.push(new THREE.Vector2(.18, 1.57), new THREE.Vector2(.18, 1.30), new THREE.Vector2(0, 1.30));
    const stacks = new THREE.InstancedMesh(new THREE.LatheGeometry(profile, 12),
      new THREE.MeshLambertMaterial(), packs.length);
    stacks.name = 'tyre-stacks';
    stacks.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    packs.forEach((point, i) => {
      stacks.setMatrixAt(i, matrix.makeTranslation(point.x, point.y, point.z));
      stacks.setColorAt(i, new THREE.Color(paint[i]));
    });
    result.add(stacks);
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
  const foliage = new THREE.PlaneGeometry(1, 1, 2, 2);
  // Bend the centre column and shade the lower crown at the forest floor.
  const positions = foliage.getAttribute('position');
  const tones: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i);
    const depth = Math.max(0, 1 - 2 * Math.abs(x) - Math.abs(y));
    positions.setZ(i, .18 * depth);
    const light = (y + .5) * (.86 - .1 * x + .16 * depth);
    tones.push(.17 + .83 * light, .25 + .75 * light, .28 + .72 * light);
  }
  foliage.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3));
  const trees = new THREE.InstancedMesh(foliage,
    new THREE.MeshBasicMaterial({ map: pineTexture(), vertexColors: true, alphaTest: .46, side: THREE.DoubleSide, toneMapped: false }), 2400);
  const pen = new THREE.Object3D();
  const tint = new THREE.Color();
  const mist = new THREE.Color(0xacc7dd);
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
    tint.setHSL(rng.range(.15,.43), rng.range(.09,.29), rng.range(.53,.94));
    tint.lerp(mist, .32 * distance / 90);
    for (let k = 0; k < 2; k++) {
      pen.rotation.y += Math.PI * .5;
      pen.updateMatrix();
      trees.setMatrixAt(n, pen.matrix);
      trees.setColorAt(n++, tint);
    }
  }
  trees.name = 'alpine-spruce';
  trees.castShadow = true;
  trees.count = n;
  return trees;
}
