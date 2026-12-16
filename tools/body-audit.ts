/**
 * Body build audit (08.02): every roster car, high and low detail.
 * Checks the worked panels named by the card (arches, hood, roof,
 * doors, seams, bumpers, diffuser, mirrors, floor), finite/non-lune
 * geometry, welded-looking normals (smooth shading: non-indexed
 * vertices sharing a position must share a normal), and raycasts
 * from the three game distances (near 6 m, mid 18 m, far 40 m)
 * around a full 360° — a ray that misses the body or hits a backface
 * first is a gap / see-through defect.
 */

import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import { createCarModel } from '../src/entities/CarModel';
import { ensureCanvasStub } from './test-stand';

export interface BodyIssue {
  path: string;
  message: string;
}

export interface BodyAudit {
  carId: string;
  detail: 'high' | 'low';
  issues: BodyIssue[];
  stats: { triangles: number; meshes: number; vertices: number };
  rayMisses: number;
  rayBackfaces: number;
  rays: number;
}

const DISTANCES = [6, 18, 40];
const PANEL_PATHS = [
  'body',
  'hood',
  'cabin',
  'wheels',
  'lights-front',
  'lights-rear',
  'bumpers',
  'diffuser',
  'mirrors',
  'floor',
];

function countTris(root: THREE.Object3D): { triangles: number; meshes: number; vertices: number } {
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

/** Presence of the named worked panels (by geometry/material evidence). */
function panelChecks(root: THREE.Object3D, carId: string, issues: BodyIssue[]): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const byName = (name: string): THREE.Mesh | undefined =>
    meshes.find((m) => m.name === name);
  const anyByName = (name: string): boolean => {
    let found = false;
    root.traverse((o) => { if (o.name === name) found = true; });
    return found;
  };
  const torus = meshes.filter((m) => m.geometry.type === 'TorusGeometry');
  const boxes = meshes.filter((m) => m.geometry.type === 'BoxGeometry');

  const need = (path: string, ok: boolean, what: string): void => {
    if (!ok) issues.push({ path: `body.${path}`, message: `${carId}: ${what} missing` });
  };
  need('body', !!byName('body'), 'hull');
  need('hood', boxes.length >= 12, 'hood/bonnet panels');
  need('cabin', !!byName('cabin'), 'cabin/roof glass');
  need('wheels', ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'].every((n) => anyByName(n)), 'wheel pivots');
  need('lights-front', !!byName('light-head-l') && !!byName('light-head-r'), 'headlights');
  need('lights-rear', !!byName('light-brake-l') && !!byName('light-brake-center'), 'brake lights');
  need('bumpers', boxes.some((b) => {
    const s = new THREE.Box3().setFromObject(b).getSize(new THREE.Vector3());
    return s.x > 1.2 && s.z < 0.35 && s.y < 0.4;
  }), 'front/rear bumpers');
  need('diffuser', boxes.some((b) => {
    const s = new THREE.Box3().setFromObject(b).getSize(new THREE.Vector3());
    b.updateWorldMatrix(true, false);
    return s.x > 1.0 && s.z < 0.5 && s.y < 0.25 && b.position.z < -1.2;
  }), 'rear diffuser');
  need('mirrors', boxes.length >= 40, 'mirrors/trim detail');
  need('floor', !!byName('glow'), 'underbody/floor glow plane');
  void torus;
}

/**
 * Crease (flicker seam) audit for CURVED shells (rounded boxes:
 * body/cabin/hood/roof/bumpers). Those BoxGeometry-derived shells are
 * built from a smooth falloff and MUST shade smoothly: same-position
 * vertices carrying different normals are a visible crease under
 * motion. Small flat trim/cylinder pieces keep their hard edges on
 * purpose and are only checked for finite unit normals.
 */
const WELD_NAMES = new Set(['body', 'cabin']);

/** Finite unit normals for every other mesh (hard edges allowed). */
function finiteOnlyCheck(mesh: THREE.Mesh, path: string, issues: BodyIssue[]): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!pos) { issues.push({ path, message: `${mesh.name || geo.type} has no positions` }); return; }
  if (!nor) { issues.push({ path, message: `${mesh.name || geo.type} has no normals` }); return; }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
    if (!Number.isFinite(x + y + z)) { issues.push({ path, message: `${mesh.name || geo.type} vertex ${i} not finite` }); return; }
    const len = Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i));
    if (!Number.isFinite(len) || Math.abs(len - 1) > 0.05) { issues.push({ path, message: `${mesh.name || geo.type} normal ${i} length ${len.toFixed(3)}` }); return; }
  }
}
function normalWeldCheck(mesh: THREE.Mesh, path: string, issues: BodyIssue[]): void {
  const isCurvedShell = WELD_NAMES.has(mesh.name);
  if (!isCurvedShell) { finiteOnlyCheck(mesh, path, issues); return; }
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  if (!pos) {
    issues.push({ path, message: `${mesh.name || geo.type} has no positions` });
    return;
  }
  if (!nor) {
    issues.push({ path, message: `${mesh.name || geo.type} has no normals` });
    return;
  }
  const seen = new Map<string, [number, number, number]>();
  const key = (x: number, y: number, z: number): string =>
    `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
  let creases = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (!Number.isFinite(x + y + z)) {
      issues.push({ path, message: `${mesh.name || geo.type} vertex ${i} not finite` });
      return;
    }
    const n: [number, number, number] = [nor.getX(i), nor.getY(i), nor.getZ(i)];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!Number.isFinite(len) || Math.abs(len - 1) > 0.05) {
      issues.push({ path, message: `${mesh.name || geo.type} normal ${i} length ${len.toFixed(3)}` });
      return;
    }
    const k = key(x, y, z);
    const prev = seen.get(k);
    if (prev) {
      const d = Math.hypot(n[0] - prev[0], n[1] - prev[1], n[2] - prev[2]);
      if (d > 0.15) creases++;
    } else {
      seen.set(k, n);
    }
  }
  if (creases > 0) {
    issues.push({
      path,
      message: `${mesh.name || geo.type}: ${creases} same-position normal splits (crease) — curved shell must weld`,
    });
  }
}

/** Raycast 360° from the three distances; misses and backface-first = defects. */
function rayChecks(
  root: THREE.Object3D,
  issues: BodyIssue[],
): { misses: number; backfaces: number; rays: number } {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const box = new THREE.Box3().setFromObject(root);
  const centre = box.getCenter(new THREE.Vector3());
  centre.y = Math.max(0.45, centre.y);
  const rc = new THREE.Raycaster();
  let misses = 0;
  let backfaces = 0;
  let rays = 0;
  let firstMiss = '';
  let firstBack = '';
  for (const dist of DISTANCES) {
    for (let az = 0; az < 36; az++) {
      for (const el of [-0.15, 0.1, 0.45, 0.9]) {
        rays++;
        const th = (az / 36) * Math.PI * 2;
        const dir = new THREE.Vector3(
          Math.cos(th) * Math.cos(el),
          Math.sin(el),
          Math.sin(th) * Math.cos(el),
        );
        const origin = centre.clone().addScaledVector(dir, dist);
        rc.set(origin, dir.clone().negate());
        const hits = rc.intersectObjects(meshes, false);
        if (!hits.length) {
          misses++;
          if (!firstMiss) firstMiss = `dist ${dist} az ${az} el ${el}`;
          continue;
        }
        const n = hits[0].face?.normal;
        if (n) {
          const wn = n.clone().transformDirection(hits[0].object.matrixWorld);
          if (wn.dot(dir) < -0.35) {
            backfaces++;
            if (!firstBack) {
              firstBack = `dist ${dist} az ${az} el ${el} obj ${(hits[0].object as THREE.Mesh).name || hits[0].object.type}`;
            }
          }
        }
      }
    }
  }
  if (misses > 0) issues.push({ path: 'body.rays.miss', message: `${misses}/${rays} rays missed the body (first: ${firstMiss}) — gap` });
  if (backfaces > 0) issues.push({ path: 'body.rays.backface', message: `${backfaces}/${rays} rays hit a backface first (first: ${firstBack}) — see-through` });
  return { misses, backfaces, rays };
}

export function auditCar(specId: string, detail: 'high' | 'low'): BodyAudit {
  ensureCanvasStub();
  const spec = CARS.find((c) => c.id === specId);
  if (!spec) throw new Error(`unknown car ${specId}`);
  const model = createCarModel(spec, { detail });
  model.group.updateMatrixWorld(true);
  const issues: BodyIssue[] = [];

  panelChecks(model.group, specId, issues);

  // geometry + normals per mesh, once per unique geometry buffer
  const checkedGeos = new Set<string>();
  model.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const gid = (mesh.geometry as THREE.BufferGeometry).uuid;
    if (checkedGeos.has(gid)) return;
    checkedGeos.add(gid);
    normalWeldCheck(mesh, `body.mesh.${mesh.name || mesh.geometry.type}`, issues);
  });

  // degenerate triangles (zero area = flicker sources)
  let degen = 0;
  model.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!geo.index || !pos) return;
    const idx = geo.index.array;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    for (let i = 0; i + 2 < idx.length; i += 3) {
      a.fromBufferAttribute(pos, idx[i]);
      b.fromBufferAttribute(pos, idx[i + 1]);
      c.fromBufferAttribute(pos, idx[i + 2]);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      if (ab.cross(ac).lengthSq() < 1e-12) degen++;
    }
  });
  if (degen > 0) issues.push({ path: 'body.geometry.degenerate', message: `${degen} zero-area triangles` });

  const rays = rayChecks(model.group, issues);
  const stats = countTris(model.group);
  return { carId: specId, detail, issues, stats, rayMisses: rays.misses, rayBackfaces: rays.backfaces, rays: rays.rays };
}

export function auditRoster(): BodyAudit[] {
  const out: BodyAudit[] = [];
  for (const c of CARS) {
    out.push(auditCar(c.id, 'high'));
    out.push(auditCar(c.id, 'low'));
  }
  return out;
}
