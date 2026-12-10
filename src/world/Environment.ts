/** Sky, lights and roadside scenery for a themed circuit. */

import * as THREE from 'three';
import type { Track } from './Track';
import { billboardTexture, skyTexture, windowsTexture } from './Textures';
import { Rng } from '../utils/math';

export class Environment {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly ambient: THREE.AmbientLight;
  private sky: THREE.Mesh;
  private sunTarget = new THREE.Object3D();
  private clockTime = 0;

  constructor(track: Track, scene: THREE.Scene) {
    const theme = track.spec.theme;
    const rng = new Rng(track.spec.name.length * 4231 + 7);

    scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity);

    // ---------- sky dome ----------
    const skyGeo = new THREE.SphereGeometry(1800, 24, 16);
    const skyMat = new THREE.MeshBasicMaterial({
      map: skyTexture(theme.sky, theme.skyLow),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.renderOrder = -10;
    this.group.add(this.sky);

    // ---------- stars ----------
    if (theme.night) {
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
        size: 3.2,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.85,
        fog: false,
        depthWrite: false,
      });
      const stars = new THREE.Points(starGeo, starMat);
      this.group.add(stars);
    }

    // ---------- lights ----------
    this.hemi = new THREE.HemisphereLight(theme.night ? 0x7d8cff : 0xcfe6ff, theme.ground, theme.night ? 1.15 : 0.9);
    this.group.add(this.hemi);

    this.ambient = new THREE.AmbientLight(theme.night ? 0xaab6d8 : 0xffffff, theme.night ? 0.5 : 0.35);
    this.group.add(this.ambient);

    this.sun = new THREE.DirectionalLight(theme.night ? 0xbcd0ff : 0xfff3e0, theme.night ? 1.35 : 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    const size = 46;
    this.sun.shadow.camera.left = -size;
    this.sun.shadow.camera.right = size;
    this.sun.shadow.camera.top = size;
    this.sun.shadow.camera.bottom = -size;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    this.sunTarget.position.set(0, 0, 0);
    this.group.add(this.sun);
    this.group.add(this.sunTarget);
    this.sun.target = this.sunTarget;

    const elev = (theme.sunElevation * Math.PI) / 180;
    const azim = (theme.sunAzimuth * Math.PI) / 180;
    this.sun.position.set(
      Math.cos(elev) * Math.sin(azim) * 120,
      Math.sin(elev) * 120 + 6,
      Math.cos(elev) * Math.cos(azim) * 120,
    );

    if (!theme.night) {
      // Bright tracks get a soft fill from the opposite side.
      const fill = new THREE.DirectionalLight(0xbfd8ff, 0.45);
      fill.position.set(-80, 60, -90);
      this.group.add(fill);
    }

    this.buildScenery(track, rng);
  }

  /** Keep the shadow camera and the sky centred on the action. */
  update(focus: THREE.Vector3, camera: THREE.Camera, dt: number): void {
    this.clockTime += dt;
    this.sun.position.set(
      focus.x + this.sun.position.x * 0.12 + 30,
      focus.y + 90,
      focus.z + 60,
    );
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    this.sky.position.set(camera.position.x, 0, camera.position.z);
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
    if (decor === 'forest' || decor === 'harbor') {
      const trunkGeo = new THREE.CylinderGeometry(0.32, 0.45, 3.2, 5);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
      const leafGeo = new THREE.ConeGeometry(2.4, 6, 7);
      const leafMat = new THREE.MeshStandardMaterial({
        color: decor === 'forest' ? 0x2c5f36 : 0x3d6b46,
        roughness: 0.95,
        flatShading: true,
      });
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, 260);
      const leaves = new THREE.InstancedMesh(leafGeo, leafMat, 260);
      const matrix = new THREE.Matrix4();
      const quat = new THREE.Quaternion();
      const euler = new THREE.Euler();
      let idx = 0;
      for (let i = 0; i < 340 && idx < 260; i++) {
        const along = rng.range(0, track.length);
        const side = rng.chance(0.5) ? -1 : 1;
        const lateral = side * (track.halfWidth + rng.range(10, 70));
        const pos = track.positionAt(along, lateral);
        const s = rng.range(0.7, 1.7);
        euler.set(0, rng.range(0, Math.PI * 2), 0);
        quat.setFromEuler(euler);
        matrix.compose(pos.clone().add(new THREE.Vector3(0, 1.6 * s, 0)), quat, new THREE.Vector3(s, s, s));
        trunks.setMatrixAt(idx, matrix);
        matrix.compose(pos.clone().add(new THREE.Vector3(0, 5.4 * s, 0)), quat, new THREE.Vector3(s, s, s));
        leaves.setMatrixAt(idx, matrix);
        idx++;
      }
      trunks.count = idx;
      leaves.count = idx;
      trunks.frustumCulled = false;
      leaves.frustumCulled = false;
      this.group.add(trunks, leaves);
    }

    // ---------- rocks ----------
    if (decor === 'canyon' || decor === 'forest' || decor === 'salt') {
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
    if (decor === 'canyon') {
      const wallGeo = new THREE.CylinderGeometry(1, 1.9, 12, 6);
      const wallMat = new THREE.MeshStandardMaterial({ color: 0x7d4327, roughness: 1, flatShading: true });
      const walls = new THREE.InstancedMesh(wallGeo, wallMat, 150);
      this.scatter(walls, track, rng, 150, (_pos, scale) => {
        const s = scale * rng.range(1.6, 3.4);
        return { scale: new THREE.Vector3(s, s * rng.range(1, 2.4), s), rotY: rng.range(0, 6.28), tilt: 0 };
      });
      this.group.add(walls);
    }

    // ---------- city blocks ----------
    if (decor === 'city' || decor === 'harbor') {
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      const face = windowsTexture(
        decor === 'city' ? 0x121828 : 0x39434d,
        decor === 'city' ? 0xffe6a8 : 0x8fb4c8,
        11,
      );
      face.repeat.set(decor === 'city' ? 2 : 1, decor === 'city' ? 4 : 1);
      const bMat = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        map: face,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: face,
        emissiveIntensity: decor === 'city' ? 0.8 : 0.2,
      });
      const buildings = new THREE.InstancedMesh(bGeo, bMat, 150);
      const matrix = new THREE.Matrix4();
      const quat = new THREE.Quaternion();
      const euler = new THREE.Euler();
      let idx = 0;
      for (let i = 0; i < 260 && idx < 150; i++) {
        const along = rng.range(0, track.length);
        const side = rng.chance(0.5) ? -1 : 1;
        const lateral = side * (track.halfWidth + rng.range(42, 120));
        const pos = track.positionAt(along, lateral);
        const h = decor === 'city' ? rng.range(16, 50) : rng.range(5, 12);
        const w = rng.range(9, 22);
        const d = rng.range(9, 22);
        euler.set(0, rng.range(0, Math.PI * 2), 0);
        quat.setFromEuler(euler);
        matrix.compose(pos.clone().add(new THREE.Vector3(0, h / 2 - 0.4, 0)), quat, new THREE.Vector3(w, h, d));
        buildings.setMatrixAt(idx, matrix);
        idx++;
      }
      buildings.count = idx;
      buildings.frustumCulled = false;
      this.group.add(buildings);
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
    const billGround = new THREE.PlaneGeometry(9, 4.5);
    const postGeo = new THREE.BoxGeometry(0.28, 3.6, 0.28);
    const postMatShared = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.8 });
    const spacing = track.length / track.sampleCount;

    for (let i = 0; i < 8; i++) {
      const along = (i / 8) * track.length + rng.range(-20, 20);
      const side = rng.chance(0.5) ? -1 : 1;
      const lateral = side * (track.halfWidth + rng.range(9, 16));
      const pos = track.positionAt(along, lateral);
      const yaw = track.yawAt(Math.round(along / spacing));

      const tex = billboardTexture(
        decor === 'city' ? 0x161a2a : 0x2b3440,
        rng.pick([theme.accentLight, theme.kerbA, 0xc6ff2e, 0xff2e63]),
        i * 97 + 13,
      );

      const billboard = new THREE.Group();
      billboard.position.copy(pos);
      billboard.rotation.y = yaw + Math.PI / 2;

      const board = new THREE.Mesh(
        billGround,
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }),
      );
      board.position.set(0, 5.8, 0);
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
      const lampMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff });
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

    // ---------- grandstand near the start ----------
    const standMat = new THREE.MeshLambertMaterial({ color: 0x36404f });
    const stand = new THREE.Mesh(new THREE.BoxGeometry(38, 7.5, 9), standMat);
    const startPos = track.samples[0].pos;
    const right = track.samples[0].right;
    stand.position.copy(startPos).addScaledVector(right, -(track.halfWidth + 26)).add(new THREE.Vector3(0, 3.2, 0));
    stand.rotation.y = Math.atan2(track.samples[0].tangent.x, track.samples[0].tangent.z);
    stand.castShadow = true;
    this.group.add(stand);

    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1b2129, roughness: 0.6, metalness: 0.4 });
    const roof = new THREE.Mesh(new THREE.BoxGeometry(40, 0.5, 11), roofMat);
    roof.position.copy(stand.position).add(new THREE.Vector3(0, 4.2, 0));
    roof.rotation.y = stand.rotation.y;
    this.group.add(roof);

    // Crowd: coloured dots on the stand face.
    const crowdGeo = new THREE.BoxGeometry(0.5, 0.8, 0.4);
    const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: false });
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, 200);
    const cm = new THREE.Matrix4();
    const cq = new THREE.Quaternion();
    const color = new THREE.Color();
    let ci = 0;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 40; col++) {
        if (rng.chance(0.15)) continue;
        // Seats climb the front face of the stand, from the base to the roof.
        const local = new THREE.Vector3(-18 + col * 0.95, -1.4 + row * 1.2, 4.2);
        local.applyAxisAngle(new THREE.Vector3(0, 1, 0), stand.rotation.y);
        const p = stand.position.clone().add(local);
        cm.compose(p, cq, new THREE.Vector3(1, 1, 1));
        crowd.setMatrixAt(ci, cm);
        color.setHex(rng.pick([0xff2e63, 0xc6ff2e, 0x00f0ff, 0xffffff, 0xffb02e, 0x9d6bff]));
        crowd.setColorAt(ci, color);
        ci++;
      }
    }
    crowd.count = ci;
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    crowd.frustumCulled = false;
    this.group.add(crowd);
  }

  dispose(scene: THREE.Scene): void {
    scene.fog = null;
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    scene.remove(this.group);
  }
}
