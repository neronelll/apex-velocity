import { sandstoneGeometry, sandstoneMaterial } from './Rock';
import { buildPaddock, buildWoodland } from './Paddock';
import { Trackside, clearOfRoad } from './Trackside';
import { buildCoast } from './Coast';
import { buildRealScenery } from './RealScenery';
import { buildRealBillboard, buildRealBuildings, buildRealStreetSigns, realTownReady } from './RealStructures';
import { realModel, realModelsReady } from './RealAssets';
/** Sky, lights and roadside scenery for a themed circuit. */

import * as THREE from 'three';
import type { Track } from './Track';
import {
  billboardTexture,
  canopyTexture,
  concreteTexture,
  neonSignTexture,
  windowsTexture,
} from './Textures';
import { Rng } from '../utils/math';
import { buildSky, Rain } from './Atmosphere';

/**
 * Headlight rig for night circuits (33.04). Mounted on the player car so the
 * cone follows the nose; the wet asphalt picks it up through its low
 * roughness. Kept cheap: one spot light per night race.
 */
export function buildHeadlight(): THREE.SpotLight {
  const light = new THREE.SpotLight(0xd6e6ff, 110, 80, 0.6, 0.6, 1.2);
  light.position.set(0, 1.2, 2.6);
  light.target.position.set(0, -1.6, 20);
  return light;
}

export class Environment {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly ambient: THREE.AmbientLight;
  private atmosphere = new THREE.Group();
  private readonly sunOffset: THREE.Vector3;
  private readonly trackside: Trackside;
  private readonly tide = {value:0};
  private readonly rain: Rain | null;
  private sunTarget = new THREE.Object3D();

  constructor(track: Track, scene: THREE.Scene) {
    const theme = track.spec.theme;
    const rng = new Rng(track.spec.name.length * 4231 + 7);
    const elevation = THREE.MathUtils.degToRad(theme.sunElevation);
    const azimuth = THREE.MathUtils.degToRad(theme.sunAzimuth);
    this.sunOffset = new THREE.Vector3(
      Math.cos(elevation) * Math.sin(azimuth),
      Math.sin(elevation),
      Math.cos(elevation) * Math.cos(azimuth),
    ).multiplyScalar(118);

    scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity * 0.86 * (theme.wet ? 1.3 : 1));
    // A real HDRI in scene.background replaces the drawn sky dome and stars.
    const hdriSky = !!scene.background;
    if (!hdriSky) this.atmosphere.add(buildSky(theme, this.sunOffset));
    this.group.add(this.atmosphere);
    this.rain = theme.wet ? new Rain() : null;
    if (this.rain) this.group.add(this.rain.lines);

    // ---------- stars ----------
    if (theme.night && !theme.wet && !hdriSky) {
      const starCount = 900;
      const positions = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const v = new THREE.Vector3(rng.range(-1, 1), rng.range(0.08, 1), rng.range(-1, 1)).normalize();
        v.multiplyScalar(1500);
        positions[i * 3] = v.x;
        positions[i * 3 + 1] = v.y;
        positions[i * 3 + 2] = v.z;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const starMat = new THREE.PointsMaterial({
        color: 0xdfe9ff,
        size: 1.6,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.64,
        fog: false,
        depthWrite: false,
      });
      const stars = new THREE.Points(starGeo, starMat);
      this.atmosphere.add(stars);
    }

    // ---------- lights ----------
    this.hemi = new THREE.HemisphereLight(theme.night ? 0x7d8cff : 0xcfe6ff, theme.ground, theme.night ? 1.3 : .86);
    this.group.add(this.hemi);

    this.ambient = new THREE.AmbientLight(theme.night ? 0xaab6d8 : 0xffffff, theme.night ? 0.55 : 0.22);
    this.group.add(this.ambient);

    this.sun = new THREE.DirectionalLight(theme.night ? 0xbcd0ff : 0xfff1d8, theme.night ? 1.7 : 4.1);
    this.sun.castShadow = true;
    // Medium starts with a 92 m span at ~9 cm per texel. Game applies
    // the selected preset after construction and on every track change.
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 260;
    const size = 46;
    this.sun.shadow.camera.left = -size;
    this.sun.shadow.camera.right = size;
    this.sun.shadow.camera.top = size;
    this.sun.shadow.camera.bottom = -size;
    this.sun.shadow.bias = -0.00005;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 5;
    this.sunTarget.position.set(0, 0, 0);
    this.group.add(this.sun);
    this.group.add(this.sunTarget);
    this.sun.target = this.sunTarget;

    this.sun.position.copy(this.sunOffset);
    if (!theme.night) {
      const warmth = THREE.MathUtils.clamp((32 - theme.sunElevation) / 18, 0, 1);
      this.sun.color.lerp(new THREE.Color(0xffc48a), warmth);
      this.hemi.color.setHex(0xbcdcff);
    }
    if (theme.wet) this.sun.intensity *= 0.64;

    if (!theme.night) {
      // Bright tracks get a soft fill from the opposite side.
      const fill = new THREE.DirectionalLight(0xcbdfff, 0.48);
      fill.position.set(-80, 60, -90);
      this.group.add(fill);
    }

    this.trackside = new Trackside(track);
    this.group.add(buildPaddock(track), this.trackside.root);
    if (theme.decor === 'coast') this.group.add(buildCoast(track, canopyTexture(), this.tide));
    else this.buildScenery(track, rng);
    // Real glTF trees, palms, bushes, grass tufts, rocks and cliffs replace
    // the old cards and faceted placeholders whenever the asset preload ran.
    if (realModelsReady()) this.group.add(buildRealScenery(track));
  }

  /** Keep the shadow camera and the sky centred on the action. */
  update(focus: THREE.Vector3, camera: THREE.Camera, dt: number, effects: boolean): void {
    this.sun.position.copy(focus).add(this.sunOffset);
    this.sunTarget.position.copy(focus);
    this.sunTarget.updateMatrixWorld();
    this.atmosphere.position.copy(camera.position);
    this.rain?.update(camera, dt, effects);
    this.trackside.update(dt,effects);
    if (effects) this.tide.value += Math.min(dt,.1);
  }

  private scatter(
    mesh: THREE.InstancedMesh,
    track: Track,
    rng: Rng,
    count: number,
    place: (pos: THREE.Vector3, scale: number) => { scale: THREE.Vector3; rotY: number; tilt: number } | null,
  ): void {
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < count * 12) {
      guard++;
      const along = rng.range(0, track.length);
      const side = rng.chance(0.5) ? -1 : 1;
      const lateral = side * (track.halfWidth + rng.range(9, 62));
      const base = track.positionAt(along, lateral);
      const res = place(base, rng.range(0.7, 1.5));
      if (!res) continue;
      const extent = Math.max(res.scale.x,res.scale.z);
      if (!clearOfRoad(track,base,extent * (mesh.name === 'sandstone' ? 2 : 1))) continue;
      euler.set(0, res.rotY, res.tilt);
      quat.setFromEuler(euler);
      matrix.compose(base, quat, res.scale);
      mesh.setMatrixAt(placed, matrix);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
  }

  private buildScenery(track: Track, rng: Rng): void {
    const theme = track.spec.theme;
    const decor = theme.decor;

    // ---------- trees ----------
    const base = new THREE.Mesh(new THREE.PlaneGeometry(2300, 2300), new THREE.MeshLambertMaterial({ color: theme.ground }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = Math.min(...track.samples.map(s => s.pos.y)) - 3;
    this.group.add(base);
    if (decor === 'forest' && !(realModel('pine') || realModel('spruce'))) this.group.add(buildWoodland(track));
    // ---------- rocks ----------
    if ((decor === 'canyon' || decor === 'forest' || decor === 'salt') && !realModel('rock')) {
      const rockGeo = new THREE.DodecahedronGeometry(1, 0);
      const rockMat = new THREE.MeshStandardMaterial({
        color: decor === 'canyon' ? 0x9c5a38 : decor === 'salt' ? 0xe9e4d6 : 0x6d6a63,
        roughness: 1,
        flatShading: true,
      });
      const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 220);
      this.scatter(rocks, track, rng, 220, (pos, scale) => {
        const sx = scale * rng.range(1, 2.6);
        const sy = scale * rng.range(0.4, 1.5);
        return {
          scale: new THREE.Vector3(sx, sy, sx),
          rotY: rng.range(0, 6.28),
          tilt: 0,
        };
      });
      rocks.position.y = 0;
      this.group.add(rocks);
    }

    // ---------- canyon walls ----------
    if (decor === 'canyon' && !realModel('cliff')) {
      const walls = new THREE.InstancedMesh(sandstoneGeometry(), sandstoneMaterial(), 90);
      walls.name='sandstone';
      walls.castShadow=walls.receiveShadow=true;
      this.scatter(walls, track, rng, 90, (_pos, scale) => {
        const s = scale * rng.range(7, 22);
        return { scale: new THREE.Vector3(s, rng.range(1.4,6.5), s*rng.range(.57,1.3)), rotY: rng.range(0, 6.28), tilt: 0 };
      });
      this.group.add(walls);
    }

    // ---------- city blocks (3 facade variants + roof details) ----------
    // Real glTF buildings take over once the preload finished.
    if ((decor === 'city' || decor === 'harbor') && !realTownReady()) {
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      const variants: { mat: THREE.MeshStandardMaterial; roof: THREE.MeshStandardMaterial }[] = [];
      const facadeDefs: [number, number][] = decor === 'city'
        ? [[0x141b2c, 0xffe6a8], [0x1c2438, 0xffd9a0], [0x101624, 0xcfe6ff]]
        : [[0x39434d, 0x8fb4c8], [0x323b44, 0xa8c8dc], [0x414a52, 0xffe0b8]];
      facadeDefs.forEach(([fc, lit], vi) => {
        const face = windowsTexture(fc, lit, 11 + vi * 37,vi,theme.night);
        face.repeat.set(1,1);
        variants.push({
          mat: new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: face,
            roughness: 0.42,
            metalness: 0.08,
            emissive: new THREE.Color(0xffffff),
            emissiveMap: face,
            emissiveIntensity: decor === 'city' ? 1.12 : 0.14,
            envMapIntensity: decor === 'city' ? 0.55 : 0.8,
          }),
          roof: new THREE.MeshStandardMaterial({
            map: concreteTexture(0x565b62, 5 + vi),
            color: 0x9aa0a8,
            roughness: 0.95,
          }),
        });
      });
      const spots: { pos: THREE.Vector3; w: number; h: number; d: number; yaw: number; v: number }[] = [];
      for (let i = 0; i < 520 && spots.length < 230; i++) {
        const along = rng.range(0, track.length);
        const side = rng.chance(0.5) ? -1 : 1;
        const lateral =
          side * (track.halfWidth + (decor === 'city' ? rng.range(18, 68) : rng.range(42, 120)));
        const pos = track.positionAt(along, lateral);
        const w=rng.range(10,21), d=rng.range(10,21);
        const radius=Math.hypot(w,d)*.5;
        if(!clearOfRoad(track,pos,radius+(decor==='harbor'?28:9))) continue;
        if(spots.some(b=>(b.pos.x-pos.x)**2+(b.pos.z-pos.z)**2 < (radius+Math.hypot(b.w,b.d)*.5)**2)) continue;
        const h = decor === 'city' ? rng.range(16, 52) : rng.chance(.16) ? rng.range(32, 64) : rng.range(9, 25);
        spots.push({
          pos, h,
          w, d,
          yaw: decor === 'harbor' ? Math.PI / 12 : Math.round(track.yawAt(track.frameAt(along).index)*6/Math.PI)*Math.PI/6,
          v: Math.floor(rng.range(0, 3)),
        });
      }
      const matrix = new THREE.Matrix4();
      const quat = new THREE.Quaternion();
      const euler = new THREE.Euler();
      const col = new THREE.Color();
      const roofBoxes: THREE.InstancedMesh[] = [];
      variants.forEach((variant, vi) => {
        const list = spots.filter((s) => s.v === vi);
        const inst = new THREE.InstancedMesh(bGeo, variant.mat, Math.max(1, list.length));
        // Keep floor height consistent across short warehouses and towers.
        variant.mat.onBeforeCompile=shader=>{
          shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
            float floors=max(2.,floor(length(instanceMatrix[1].xyz)/3.1+.5));
            vMapUv.y=1.-(1.-vMapUv.y)*floors/18.;
            vEmissiveMapUv=vMapUv;
          `);
        };
        const roofs = new THREE.InstancedMesh(bGeo, variant.roof, Math.max(1, list.length));
        list.forEach((s, i) => {
          euler.set(0, s.yaw, 0);
          quat.setFromEuler(euler);
          matrix.compose(s.pos.clone().add(new THREE.Vector3(0, s.h / 2 - 2.4, 0)), quat, new THREE.Vector3(s.w, s.h + 4.8, s.d));
          inst.setMatrixAt(i, matrix);
          col.setHSL(0.6, rng.range(0.02, 0.1), rng.range(0.82, 1.08));
          inst.setColorAt(i, col);
          // Thin concrete roof slab on top.
          matrix.compose(
            s.pos.clone().add(new THREE.Vector3(0, s.h - 0.2, 0)), quat,
            new THREE.Vector3(s.w + 0.5, 0.45, s.d + 0.5),
          );
          roofs.setMatrixAt(i, matrix);
        });
        inst.count = list.length;
        roofs.count = list.length;
        inst.frustumCulled = false;
        roofs.frustumCulled = false;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        this.group.add(inst, roofs);
        roofBoxes.push(roofs);
        // Roof props: water tank / antenna / AC boxes on some buildings.
        const propCount = Math.floor(list.length * 0.55);
        if (propCount > 0 && decor === 'city') {
          const tankGeo = new THREE.CylinderGeometry(1.6, 1.8, 3, 10);
          const tankMat = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.9 });
          const tanks = new THREE.InstancedMesh(tankGeo, tankMat, propCount);
          const antGeo = new THREE.CylinderGeometry(0.06, 0.1, 7, 5);
          const antMat = new THREE.MeshStandardMaterial({ color: 0x2c3138, roughness: 0.6, metalness: 0.6 });
          const antennas = new THREE.InstancedMesh(antGeo, antMat, propCount);
          const acGeo = new THREE.BoxGeometry(2.4, 1.2, 1.6);
          const acMat = new THREE.MeshStandardMaterial({ map: concreteTexture(0x7d838c, 9), color: 0xb9bfc7, roughness: 0.8 });
          const acs = new THREE.InstancedMesh(acGeo, acMat, propCount);
          const beaconGeo = new THREE.SphereGeometry(0.28, 8, 6);
          const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2e4d });
          const beacons = new THREE.InstancedMesh(beaconGeo, beaconMat, propCount);
          let pi = 0;
          list.forEach((s) => {
            if (s.h < 26 || rng.chance(0.42)) return;
            if (pi >= propCount) return;
            const top = s.pos.clone();
            top.y += s.h - 0.2;
            const at = (dx: number, dz: number) => {
              const v = new THREE.Vector3(dx, 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw);
              return top.clone().add(v);
            };
            const c = new THREE.Quaternion().setFromEuler(euler.set(0, s.yaw, 0));
            const m = new THREE.Matrix4();
            // Water tank.
            const p1 = at(s.w * 0.18, s.d * 0.12);
            p1.y += 2.4;
            m.compose(p1, c, new THREE.Vector3(1, 1, 1));
            tanks.setMatrixAt(pi, m);
            // Antenna + beacon.
            const p2 = at(-s.w * 0.28, -s.d * 0.22);
            p2.y += 3.5;
            m.compose(p2, c, new THREE.Vector3(1, 1, 1));
            antennas.setMatrixAt(pi, m);
            p2.y += 3.6;
            m.compose(p2, c, new THREE.Vector3(1, 1, 1));
            beacons.setMatrixAt(pi, m);
            // Rooftop AC / plant box.
            const p3 = at(-s.w * 0.05, s.d * 0.3);
            p3.y += 0.8;
            m.compose(p3, c, new THREE.Vector3(1, 1, 1));
            acs.setMatrixAt(pi, m);
            pi++;
          });
          tanks.count = antennas.count = acs.count = beacons.count = pi;
          tanks.frustumCulled = antennas.frustumCulled = acs.frustumCulled = beacons.frustumCulled = false;
          this.group.add(tanks, antennas, acs, beacons);
        }
      });

      // Neon signage, skyline crowns and street-level light bars (city).
      if (decor === 'city') {
        const neonColors = [0xff2e63, 0x00f0ff, 0xffb02e, 0xc6ff2e, 0x9d6bff];
        const near = spots.filter(s => s.h >= 15 && Math.abs(track.project(s.pos).lateral) < 62);
        // 1) Large vertical blade signs on street-facing walls. Material color
        //    above 1.0 pushes the tube strokes into HDR so the bloom pyramid
        //    makes them glow (black backing stays black).
        const signMat = (color: number, seed: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({
          map: neonSignTexture(color, seed), color: new THREE.Color(2.35, 2.35, 2.35),
        });
        const signGeo = new THREE.PlaneGeometry(4.2, 12.5);
        neonColors.forEach((color, k) => {
          const list = near.filter((_, i) => i % 5 === k);
          if (!list.length) return;
          const sign = new THREE.InstancedMesh(signGeo, signMat(color, k * 31 + 7), list.length);
          const panel = new THREE.Object3D();
          list.forEach((s, i) => {
            const road = track.samples[track.project(s.pos).index].pos;
            const angle = Math.atan2(road.x - s.pos.x, road.z - s.pos.z) - s.yaw;
            const side = Math.round(angle / (Math.PI / 2));
            panel.position.copy(s.pos);
            panel.position.y += Math.max(6.3, Math.min(7.4 + (i % 4) * 1.7, s.h - 6.6));
            panel.rotation.y = s.yaw + side * Math.PI / 2;
            panel.scale.set(1, 1, 1);
            panel.translateZ((side % 2 ? s.w : s.d) * 0.5 + 0.22);
            panel.translateX((i % 2 ? 1 : -1) * (2.6 + (i % 3) * 0.9));
            panel.updateMatrix();
            sign.setMatrixAt(i, panel.matrix);
          });
          sign.frustumCulled = false;
          this.group.add(sign);
        });
        // 2) Horizontal canopy signs on the lower storeys add wide colour bars.
        neonColors.forEach((color, k) => {
          const list = near.filter((_, i) => i % 5 === (k + 2) % 5);
          if (!list.length) return;
          const canopy = new THREE.InstancedMesh(
            new THREE.PlaneGeometry(9.0, 2.0),
            new THREE.MeshBasicMaterial({
              map: neonSignTexture(color, k * 17 + 23), color: new THREE.Color(2.1, 2.1, 2.1),
            }),
            list.length,
          );
          // Rotate the vertical blade map 90 degrees via instance scale + base matrix.
          const panel = new THREE.Object3D();
          list.forEach((s, i) => {
            const road = track.samples[track.project(s.pos).index].pos;
            const angle = Math.atan2(road.x - s.pos.x, road.z - s.pos.z) - s.yaw;
            const side = Math.round(angle / (Math.PI / 2));
            panel.position.copy(s.pos);
            panel.position.y += 4.6 + (i % 2) * 1.5;
            panel.rotation.set(0, s.yaw + side * Math.PI / 2, Math.PI / 2);
            panel.scale.set(0.26, 1.35, 1);
            panel.translateZ((side % 2 ? s.w : s.d) * 0.5 + 0.26);
            panel.updateMatrix();
            canopy.setMatrixAt(i, panel.matrix);
          });
          canopy.frustumCulled = false;
          this.group.add(canopy);
        });
        // 3) Stepped rooftop crown bands: neon outline on tall skyline blocks.
        const crownColors = [0xff2e63, 0x00f0ff, 0xffb02e, 0x9d6bff];
        const crownGeo = new THREE.BoxGeometry(1, 1, 1);
        const tall = near.filter(s => s.h >= 24);
        crownColors.forEach((color, k) => {
          const list = tall.filter((_, i) => i % 4 === k);
          if (!list.length) return;
          const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
          mat.color.multiplyScalar(2.1);
          const crowns = new THREE.InstancedMesh(crownGeo, mat, list.length);
          const o = new THREE.Object3D();
          list.forEach((s, i) => {
            o.position.copy(s.pos);
            o.position.y += s.h - 0.15;
            o.rotation.set(0, s.yaw, 0);
            o.scale.set(s.w + 1.0, 0.42, s.d + 1.0);
            o.updateMatrix();
            crowns.setMatrixAt(i, o.matrix);
          });
          crowns.frustumCulled = false;
          this.group.add(crowns);
        });
        // 4) Street-level neon shop bars along both sidewalks. These sit low
        //    enough to streak across the wet road in the chase camera.
        const barPalette = [0xff2e63, 0x00f0ff, 0xffb02e, 0x9d6bff, 0xc6ff2e];
        const barCount = Math.max(12, Math.floor(track.length / 13));
        const barGeo = new THREE.BoxGeometry(1, 1, 1);
        const byColor: THREE.Matrix4[][] = [[], [], [], [], []];
        const barObj = new THREE.Object3D();
        for (let i = 0; i < barCount; i++) {
          const along = (i + 0.35) * (track.length / barCount);
          const side = i % 2 === 0 ? -1 : 1;
          const pos = track.positionAt(along, side * (track.halfWidth + 15.4));
          const yaw = track.yawAt(track.frameAt(along).index);
          barObj.position.copy(pos);
          barObj.position.y += 2.7 + (i % 4) * 0.85;
          barObj.rotation.set(0, yaw, 0);
          barObj.scale.set(0.24, 0.5 + (i % 3) * 0.16, 3.4 + (i % 5) * 1.15);
          barObj.updateMatrix();
          byColor[i % 5].push(barObj.matrix.clone());
        }
        byColor.forEach((list, k) => {
          if (!list.length) return;
          const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(barPalette[k]) });
          mat.color.multiplyScalar(2.3);
          const bars = new THREE.InstancedMesh(barGeo, mat, list.length);
          list.forEach((m, i) => bars.setMatrixAt(i, m));
          bars.frustumCulled = false;
          this.group.add(bars);
        });
      }
    }

    // ---------- real buildings and street signs ----------
    if ((decor === 'city' || decor === 'harbor') && realTownReady()) {
      this.group.add(buildRealBuildings(track, rng));
      if (decor === 'city') this.group.add(buildRealStreetSigns(track, rng, theme));
    }

    // ---------- barriers / cones near the road ----------
    const coneGeo = new THREE.ConeGeometry(0.35, 1.1, 6);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.8 });
    const cones = new THREE.InstancedMesh(coneGeo, coneMat, 120);
    const cMatrix = new THREE.Matrix4();
    const cQuat = new THREE.Quaternion();
    let cIdx = 0;
    for (let i = 0; i < 120; i++) {
      const along = rng.range(0, track.length);
      const side = rng.chance(0.5) ? -1 : 1;
      const lateral = side * (track.halfWidth + rng.range(2.9, 5.5));
      const pos = track.positionAt(along, lateral);
      cMatrix.compose(pos.clone().add(new THREE.Vector3(0, 0.55, 0)), cQuat, new THREE.Vector3(1, 1, 1));
      cones.setMatrixAt(cIdx++, cMatrix);
    }
    cones.count = cIdx;
    cones.frustumCulled = false;
    this.group.add(cones);

    // ---------- billboards ----------
    const billGround = new THREE.PlaneGeometry(11, 5.5);
    const postGeo = new THREE.BoxGeometry(0.28, 3.6, 0.28);
    const postMatShared = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.8 });
    const spacing = track.length / track.sampleCount;

    for (let i = 0; i < 8; i++) {
      const along = (i / 8) * track.length + rng.range(-20, 20);
      if (along < 65 || along > track.length - 40) continue;
      const side = rng.chance(0.5) ? -1 : 1;
      const lateral = side * (track.halfWidth + rng.range(9, 16));
      const pos = track.positionAt(along, lateral);
      if (!clearOfRoad(track,pos,5.9)) continue;
      const yaw = track.yawAt(track.wrapIndex(Math.round(along / spacing)));

      const accent = rng.pick([theme.accentLight, theme.kerbA, 0xc6ff2e, 0xff2e63]);
      const realBoard = buildRealBillboard(theme, pos, yaw, accent, i * 97 + 13);
      if (realBoard) {
        this.group.add(realBoard);
        continue;
      }
      const tex = billboardTexture(
        decor === 'city' ? 0x161a2a : 0x2b3440,
        accent,
        i * 97 + 13,
      );

      const billboard = new THREE.Group();
      billboard.position.copy(pos);
      billboard.rotation.y = yaw + Math.PI / 2;

      const board = new THREE.Mesh(
        billGround,
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, color: theme.night ? new THREE.Color(1.45, 1.45, 1.45) : new THREE.Color(1, 1, 1) }),
      );
      board.position.set(0, 6.4, 0);
      billboard.add(board);

      for (const dx of [-3.6, 3.6]) {
        const post = new THREE.Mesh(postGeo, postMatShared);
        post.position.set(dx, 1.8, -0.1);
        billboard.add(post);
      }
      this.group.add(billboard);
    }

    // ---------- street lights for night tracks (instanced: 2 draw calls) ----------
    if (theme.night) {
      const poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 8, 6);
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a3040, roughness: 0.6, metalness: 0.5 });
      const lampGeo = new THREE.BoxGeometry(1.4, 0.24, 0.6);
      const lampGlow = new THREE.Color(0xcfe8ff).multiplyScalar(2.2);
      const lampMat = new THREE.MeshBasicMaterial({ color: lampGlow });
      const count = Math.max(1, Math.floor(track.length / 26));
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, count);
      const lamps = new THREE.InstancedMesh(lampGeo, lampMat, count);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      for (let i = 0; i < count; i++) {
        const along = (i / count) * track.length;
        const side = i % 2 === 0 ? -1 : 1;
        const pos = track.positionAt(along, side * (track.halfWidth + 7));
        m.compose(pos.clone().add(new THREE.Vector3(0, 4, 0)), q, new THREE.Vector3(1, 1, 1));
        poles.setMatrixAt(i, m);
        m.compose(pos.clone().add(new THREE.Vector3(side * -0.7, 8, 0)), q, new THREE.Vector3(1, 1, 1));
        lamps.setMatrixAt(i, m);
      }
      poles.count = count;
      lamps.count = count;
      poles.frustumCulled = false;
      lamps.frustumCulled = false;
      this.group.add(poles, lamps);
    }

    // ---------- sidewalk strips along city roads ----------
    if (decor === 'city') {
      const walkTex = concreteTexture(0x6d727b, 41);
      walkTex.repeat.set(1, 1);
      const walkMat = new THREE.MeshStandardMaterial({
        map: walkTex,
        color: 0xb9bfc7,
        roughness: 0.95,
      });
      for (const side of [-1, 1]) {
        const inner = side * (track.halfWidth + 8.2);
        const outer = side * (track.halfWidth + 14.5);
        const geo = new THREE.BufferGeometry();
        const posArr: number[] = [];
        const uvArr: number[] = [];
        const idxArr: number[] = [];
        const n = track.samples.length;
        let acc = 0;
        for (let k = 0; k <= n; k += 5) {
          const i = k % n;
          const s = track.samples[i];
          if (k > 0) acc += track.samples[(k - 5) % n].pos.distanceTo(s.pos);
          const a = s.pos.clone().addScaledVector(s.right, inner); a.y = s.pos.y + 0.09;
          const b = s.pos.clone().addScaledVector(s.right, outer); b.y = s.pos.y + 0.02;
          posArr.push(a.x, a.y, a.z, b.x, b.y, b.z);
          uvArr.push(0, acc / 3, 2, acc / 3);
        }
        const rows = posArr.length / 6;
        for (let r = 0; r < rows - 1; r++) {
          const base = r * 2;
          idxArr.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        }
        geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
        geo.setIndex(idxArr);
        geo.computeVertexNormals();
        const walk = new THREE.Mesh(geo, walkMat);
        walk.receiveShadow = true;
        this.group.add(walk);
      }
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.fog = null;
    this.rain?.dispose();
    this.sun.shadow.dispose();
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    scene.remove(this.group);
  }
}
