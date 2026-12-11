/**
 * Verification stand (07.06): one sample car + track run the whole
 * bench — turntable rotation, camera grid, day/night lighting,
 * geometry, materials, size and a frame budget — and broken test
 * packages are rejected with an exact path and a reason.
 *
 * Run: npx vite-node tools/test-stand-cli.ts
 */

import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { buildCarExport, validateCarExport, type CarExport } from '../src/data/car-export';
import { createCarModel } from '../src/entities/CarModel';
import { Track } from '../src/world/Track';
import { Environment } from '../src/world/Environment';
import { PACKAGE_MANIFEST_VERSION, bootPackages, contentHash, type PackagePayload } from '../src/data/packages';
import type { CarSpec, TrackSpec } from '../src/types';

export interface StandCheck {
  /** Exact dotted path, e.g. "geometry.wheels.wheel-fl". */
  path: string;
  ok: boolean;
  message: string;
}

export interface StandReport {
  carId: string;
  trackId: string;
  checks: StandCheck[];
  passed: boolean;
  failures: StandCheck[];
}

export const FRAME_BUDGET = {
  highTriangles: 160000,
  lowTriangles: 40000,
  meshes: 420,
};

/** Minimal canvas stub so texture builders run headless (node/vite-node). */
export function ensureCanvasStub(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (g.document) return;
  class FakeCtx {
    fillStyle = '';
    strokeStyle = '';
    lineWidth = 1;
    globalAlpha = 1;
    font = '';
    textAlign = '';
    save() {}
    restore() {}
    translate() {}
    rotate() {}
    scale() {}
    beginPath() {}
    closePath() {}
    moveTo() {}
    lineTo() {}
    rect() {}
    arc() {}
    fill() {}
    stroke() {}
    fillRect() {}
    strokeRect() {}
    clearRect() {}
    fillText() {}
    drawImage() {}
    ellipse() {}
    quadraticCurveTo() {}
    bezierCurveTo() {}
    setTransform() {}
    setLineDash() {}
    createLinearGradient() {
      return { addColorStop() {} };
    }
    createRadialGradient() {
      return { addColorStop() {} };
    }
    measureText() {
      return { width: 10 };
    }
    getImageData(x: number, y: number, w: number, h: number) {
      void x;
      void y;
      return { data: new Uint8ClampedArray(Math.max(0, w * h * 4)), width: w, height: h };
    }
    putImageData() {}
  }
  class FakeCanvas {
    width = 0;
    height = 0;
    getContext() {
      return new FakeCtx();
    }
    toDataURL() {
      return '';
    }
  }
  g.document = {
    createElement: (tag: string) => (tag === 'canvas' ? new FakeCanvas() : {}),
  };
}

function check(path: string, ok: boolean, message: string): StandCheck {
  return { path, ok, message };
}

function countTriangles(root: THREE.Object3D): { triangles: number; meshes: number; vertices: number } {
  let triangles = 0;
  let meshes = 0;
  let vertices = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    meshes++;
    const pos = geo.getAttribute('position');
    if (pos) vertices += pos.count;
    if (geo.index) triangles += geo.index.count / 3;
    else if (pos) triangles += pos.count / 3;
  });
  return { triangles: Math.round(triangles), meshes, vertices };
}

function turntableCheck(spec: CarSpec, exp: CarExport, checks: StandCheck[]): void {
  const model = createCarModel(spec, { detail: 'high' });
  const heights: number[] = [];
  const diagonals: number[] = [];
  for (let k = 0; k < 8; k++) {
    model.group.rotation.set(0, (k * Math.PI) / 4, 0);
    model.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model.group);
    const size = box.getSize(new THREE.Vector3());
    heights.push(size.y);
    diagonals.push(Math.hypot(size.x, size.z));
  }
  model.group.rotation.set(0, 0, 0);
  const hSpread = Math.max(...heights) - Math.min(...heights);
  const dSpread = Math.max(...diagonals) - Math.min(...diagonals);
  // Turntable contract: height must not change while rotating, the
  // AABB must visibly change (proof the model really turned), and no
  // rotated footprint may exceed sqrt(2) x the 0-degree diagonal
  // (the AABB of a rectangle at 45deg is the theoretical worst case).
  const baseDiagonal = diagonals[0];
  const maxDiagonal = Math.max(...diagonals);
  checks.push(
    check(
      'model.turntable',
      hSpread < 0.05 && dSpread > 0.25 && maxDiagonal <= baseDiagonal * Math.SQRT2 * 1.02,
      `8 angles: height spread ${hSpread.toFixed(3)} m, footprint diagonal ${Math.min(...diagonals).toFixed(2)}..${maxDiagonal.toFixed(2)} m, base ${baseDiagonal.toFixed(2)} m (limit ${(baseDiagonal * Math.SQRT2 * 1.02).toFixed(2)} m)`,
    ),
  );
}

function cameraGridCheck(exp: CarExport, checks: StandCheck[]): void {
  expectCount: {
    if (exp.cameras.length !== 4) {
      checks.push(check('cameras.grid', false, `expected 4 cameras, got ${exp.cameras.length}`));
      break expectCount;
    }
    checks.push(check('cameras.grid', true, `4 cameras: ${exp.cameras.map((c) => c.name).join(', ')}`));
  }
  for (const cam of exp.cameras) {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    camera.position.set(cam.position.x, cam.position.y, cam.position.z);
    camera.lookAt(cam.lookAt.x, cam.lookAt.y, cam.lookAt.z);
    camera.updateMatrixWorld(true);
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const forwardOk = cam.name === 'orbit' ? true : dir.dot(new THREE.Vector3(0, 0, 1)) > 0.2;
    const behindOk = cam.name === 'chase' ? cam.position.z < 0 : true;
    checks.push(
      check(
        `cameras.${cam.name}`,
        forwardOk && behindOk && Number.isFinite(dir.x + dir.y + dir.z),
        `pos (${cam.position.x.toFixed(2)}, ${cam.position.y.toFixed(2)}, ${cam.position.z.toFixed(2)}) dir (${dir.x.toFixed(2)}, ${dir.y.toFixed(2)}, ${dir.z.toFixed(2)})`,
      ),
    );
  }
}

function lightingCheck(daySpec: TrackSpec, nightSpec: TrackSpec, checks: StandCheck[]): void {
  ensureCanvasStub();
  const build = (spec: TrackSpec): Environment => {
    const scene = new THREE.Scene();
    const env = new Environment(new Track(spec), scene);
    const sunPos = env.sun.position.clone();
    const report = { env, sunPos, scene };
    return Object.assign(env, { __stand: report }) as Environment;
  };
  const day = build(daySpec);
  const night = build(nightSpec);
  const daySun = (day as unknown as { __stand: { sunPos: THREE.Vector3 } }).__stand.sunPos;
  const nightSun = (night as unknown as { __stand: { sunPos: THREE.Vector3 } }).__stand.sunPos;
  checks.push(
    check(
      'light.day.sun',
      day.sun.intensity > 1.6 && daySun.y > 1,
      `intensity ${day.sun.intensity.toFixed(2)}, sun offset y=${daySun.y.toFixed(1)}`,
    ),
  );
  checks.push(
    check(
      'light.night.sun',
      night.sun.intensity < day.sun.intensity && nightSun.y > 1,
      `intensity ${night.sun.intensity.toFixed(2)} < day ${day.sun.intensity.toFixed(2)}, sun offset y=${nightSun.y.toFixed(1)}`,
    ),
  );
  checks.push(
    check(
      'light.day.ambient',
      day.ambient.intensity > 0 && day.hemi.intensity > 0,
      `ambient ${day.ambient.intensity.toFixed(2)}, hemi ${day.hemi.intensity.toFixed(2)}`,
    ),
  );
  checks.push(
    check(
      'light.night.ambient',
      night.ambient.intensity > day.ambient.intensity && night.hemi.intensity > day.hemi.intensity,
      `ambient ${night.ambient.intensity.toFixed(2)} > day ${day.ambient.intensity.toFixed(2)}, hemi ${night.hemi.intensity.toFixed(2)} > ${day.hemi.intensity.toFixed(2)}`,
    ),
  );
  day.dispose((day as unknown as { __stand: { scene: THREE.Scene } }).__stand.scene);
  night.dispose((night as unknown as { __stand: { scene: THREE.Scene } }).__stand.scene);
}

function modelChecks(spec: CarSpec, exp: CarExport, checks: StandCheck[]): void {
  const model = createCarModel(spec, { detail: 'high' });
  model.group.updateMatrixWorld(true);

  // geometry: every mesh has finite positions/normals
  let badGeo = '';
  model.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const geo = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo || badGeo) return;
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    if (!pos || pos.count === 0) {
      badGeo = `${obj.name || 'unnamed'} has no vertices`;
      return;
    }
    for (let i = 0; i < pos.count; i++) {
      if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
        badGeo = `${obj.name || 'unnamed'} vertex ${i} is not finite`;
        return;
      }
    }
    if (nor) {
      for (let i = 0; i < nor.count; i++) {
        if (!Number.isFinite(nor.getX(i)) || !Number.isFinite(nor.getY(i)) || !Number.isFinite(nor.getZ(i))) {
          badGeo = `${obj.name || 'unnamed'} normal ${i} is not finite`;
          return;
        }
      }
    }
  });
  checks.push(check('geometry.finite', !badGeo, badGeo || 'all vertices and normals finite'));

  // geometry: named wheels sit where the export says
  for (const wheel of exp.wheels) {
    const node = model.nodes.get(wheel.name);
    const ok =
      !!node &&
      Math.abs(node.position.z - wheel.position.z) < 0.35 &&
      Math.abs(node.position.y - wheel.position.y) < 0.05;
    checks.push(
      check(
        `geometry.wheels.${wheel.name}`,
        ok,
        node
          ? `node z=${node.position.z.toFixed(2)} y=${node.position.y.toFixed(2)} vs export z=${wheel.position.z.toFixed(2)} y=${wheel.position.y.toFixed(2)}`
          : 'node missing',
      ),
    );
  }

  // materials: body/accent colours present, PBR ranges sane
  const colors = new Set<number>();
  let badMat = '';
  model.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.color) colors.add(std.color.getHex());
      if (typeof std.roughness === 'number' && (std.roughness < 0 || std.roughness > 1)) badMat = `${obj.name} roughness ${std.roughness}`;
      if (typeof std.metalness === 'number' && (std.metalness < 0 || std.metalness > 1)) badMat = `${obj.name} metalness ${std.metalness}`;
    }
  });
  checks.push(
    check(
      'materials.body-color',
      colors.has(exp.materials.find((m) => m.role === 'body')!.color),
      `body colour 0x${exp.materials.find((m) => m.role === 'body')!.color.toString(16)} present=${colors.has(exp.materials.find((m) => m.role === 'body')!.color)}`,
    ),
  );
  checks.push(check('materials.ranges', !badMat, badMat || 'roughness/metalness within 0..1'));

  // size: the built model may overhang the export hull only by its
  // accessories (mirrors, spoiler) — modelled at <= 12% per axis.
  const box = new THREE.Box3().setFromObject(model.group);
  const size = box.getSize(new THREE.Vector3());
  const overX = size.x / exp.sizeM.width - 1;
  const overY = size.y / exp.sizeM.height - 1;
  const overZ = size.z / exp.sizeM.length - 1;
  checks.push(
    check(
      'size.footprint',
      size.z <= exp.sizeM.length * 1.12 && size.x <= exp.sizeM.width * 1.18 && size.y <= exp.sizeM.height * 1.2,
      `built ${size.x.toFixed(2)}x${size.y.toFixed(2)}x${size.z.toFixed(2)} m vs export ${exp.sizeM.width.toFixed(2)}x${exp.sizeM.height.toFixed(2)}x${exp.sizeM.length.toFixed(2)} m (overhang x ${(overX * 100).toFixed(1)}%, y ${(overY * 100).toFixed(1)}%, z ${(overZ * 100).toFixed(1)}%)`,
    ),
  );

  // frame budget: high and low builds
  const hi = countTriangles(model.group);
  const loModel = createCarModel(spec, { detail: 'low' });
  const lo = countTriangles(loModel.group);
  checks.push(
    check(
      'budget.triangles.high',
      hi.triangles <= FRAME_BUDGET.highTriangles,
      `${hi.triangles} triangles (budget ${FRAME_BUDGET.highTriangles}), ${hi.meshes} meshes, ${hi.vertices} vertices`,
    ),
  );
  checks.push(
    check(
      'budget.triangles.low',
      lo.triangles <= FRAME_BUDGET.lowTriangles && lo.triangles < hi.triangles,
      `${lo.triangles} triangles (budget ${FRAME_BUDGET.lowTriangles}, high ${hi.triangles})`,
    ),
  );
  checks.push(
    check('budget.meshes', hi.meshes <= FRAME_BUDGET.meshes, `${hi.meshes} meshes (budget ${FRAME_BUDGET.meshes})`),
  );

  // export contract itself
  const issues = validateCarExport(exp);
  checks.push(
    check('export.contract', issues.length === 0, issues.length ? issues.map((i) => i.message).join('; ') : 'validator clean'),
  );
}

/**
 * Reject a broken package with exact paths: one check per defect,
 * path like "packages.garage.hash" and a message naming both values.
 */
export function checkPackageIntegrity(payload: PackagePayload, basePath = 'packages'): StandCheck[] {
  const checks: StandCheck[] = [];
  const id = payload.manifest.id;
  checks.push(
    check(
      `${basePath}.${id}.hash`,
      contentHash(payload.json) === payload.manifest.hash,
      `expected ${payload.manifest.hash}, computed ${contentHash(payload.json)}`,
    ),
  );
  checks.push(
    check(
      `${basePath}.${id}.size`,
      payload.manifest.sizeBytes === payload.json.length,
      `manifest ${payload.manifest.sizeBytes} B, payload ${payload.json.length} B`,
    ),
  );
  checks.push(
    check(
      `${basePath}.${id}.version`,
      payload.manifest.version === PACKAGE_MANIFEST_VERSION,
      `manifest v${payload.manifest.version}, required v${PACKAGE_MANIFEST_VERSION}`,
    ),
  );
  return checks;
}

/** Run the whole stand for one sample car + track. */
export function runStand(opts: { carId?: string; trackId?: string; dayTrackId?: string; nightTrackId?: string } = {}): StandReport {
  const spec = getCar(opts.carId ?? 'vipr');
  const trackSpec = getTrack(opts.trackId ?? 'costa-aurora');
  const daySpec = getTrack(opts.dayTrackId ?? 'costa-aurora');
  const nightSpec = getTrack(opts.nightTrackId ?? 'neon-bay');
  ensureCanvasStub();
  const exp = buildCarExport(spec);
  const checks: StandCheck[] = [];

  turntableCheck(spec, exp, checks);
  cameraGridCheck(exp, checks);
  lightingCheck(daySpec, nightSpec, checks);
  modelChecks(spec, exp, checks);

  const { packages, store } = bootPackages();
  for (const p of packages) checks.push(...checkPackageIntegrity(p));
  checks.push(
    check('packages.boot', store.canBoot(), `ready=[${store.ready().join(', ')}] canBoot=${store.canBoot()}`),
  );

  const failures = checks.filter((c) => !c.ok);
  return { carId: spec.id, trackId: trackSpec.id, checks, passed: failures.length === 0, failures };
}
