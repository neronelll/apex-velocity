/**
 * Track surface audit (09.02): the visible ribbons and the physics
 * cross-section must be one surface. Downward height queries are made
 * against the REAL triangles of road/kerb/verge/apron (spatial hash),
 * at centre, edges and seams; the topmost triangle at each drivable
 * point must match frameAt+sectionHeight. Apron triangles floating
 * above the drivable surface, holes, and wheel-contact residuals are
 * reported as defects.
 *
 * Run: npx vite-node tools/track-surface-cli.ts > docs/qa/09.02/surface.json
 */

import * as THREE from 'three';
import { TRACKS, getTrack } from '../src/data/tracks';
import { CARS, getCar } from '../src/data/cars';
import { Track } from '../src/world/Track';
import { buildCircuit } from '../src/world/TrackBuilder';
import { Car } from '../src/entities/Car';
import { ensureCanvasStub } from './test-stand';
import type { CarInput } from '../src/types';

export const TRACK_SURFACE_VERSION = 'apex-track-surface@1';
const SURFACE_NAMES = new Set(['road', 'kerb', 'verge', 'apron', 'skirt']);
export const SURFACE_STEP_M = 1.5; // <= 2 m per criterion
const TOL = 0.09; // mesh chord vs analytic section, metres

interface Tri { name: string; ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number }

export interface SurfaceDefect {
  kind: 'overlap' | 'gap' | 'no-surface' | 'mismatch';
  trackId: string;
  atM: number;
  lateral: number;
  expectedY: number;
  actualY: number | null;
  topMesh: string | null;
  detail: string;
}

export interface TrackSurfaceReport {
  version: string;
  trackId: string;
  lengthM: number;
  pointsChecked: number;
  defects: SurfaceDefect[];
  maxAbsHeightErrorM: number;
  overlapByMesh: Record<string, number>;
}

export interface WheelContactReport {
  samples: number;
  maxAbsResidualM: number;
  worst: { atM: number; lateral: number; wheel: string; residualM: number } | null;
}

export class MeshHeightIndex {
  private cells = new Map<string, Tri[]>();
  private readonly cell = 5;
  constructor(meshes: THREE.Mesh[]) {
    for (const mesh of meshes) {
      const geo = mesh.geometry;
      const pos = geo.getAttribute('position');
      const idx = geo.getIndex();
      const tris: Tri[] = [];
      const push = (a: number, b: number, c: number) => {
        tris.push({
          name: mesh.name,
          ax: pos.getX(a), ay: pos.getY(a), az: pos.getZ(a),
          bx: pos.getX(b), by: pos.getY(b), bz: pos.getZ(b),
          cx: pos.getX(c), cy: pos.getY(c), cz: pos.getZ(c),
        });
      };
      if (idx) {
        const ia = idx.array;
        for (let i = 0; i + 2 < ia.length; i += 3) push(ia[i], ia[i + 1], ia[i + 2]);
      } else {
        for (let i = 0; i + 2 < pos.count; i += 3) push(i, i + 1, i + 2);
      }
      for (const t of tris) {
        const minX = Math.floor(Math.min(t.ax, t.bx, t.cx) / this.cell);
        const maxX = Math.floor(Math.max(t.ax, t.bx, t.cx) / this.cell);
        const minZ = Math.floor(Math.min(t.az, t.bz, t.cz) / this.cell);
        const maxZ = Math.floor(Math.max(t.az, t.bz, t.cz) / this.cell);
        for (let gx = minX; gx <= maxX; gx++) {
          for (let gz = minZ; gz <= maxZ; gz++) {
            const key = `${gx},${gz}`;
            const arr = this.cells.get(key);
            if (arr) arr.push(t); else this.cells.set(key, [t]);
          }
        }
      }
    }
  }

  /** Highest triangle surface at (x,z); null when no triangle covers the point. */
  heightAt(x: number, z: number): { y: number; name: string } | null {
    const arr = this.cells.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!arr) return null;
    let best: { y: number; name: string } | null = null;
    for (const t of arr) {
      const den = (t.bz - t.cz) * (t.ax - t.cx) + (t.cx - t.bx) * (t.az - t.cz);
      if (Math.abs(den) < 1e-12) continue; // vertical/degenerate in plan
      const w1 = ((t.bz - t.cz) * (x - t.cx) + (t.cx - t.bx) * (z - t.cz)) / den;
      const w2 = ((t.cz - t.az) * (x - t.cx) + (t.ax - t.cx) * (z - t.cz)) / den;
      const w3 = 1 - w1 - w2;
      if (w1 < -1e-4 || w2 < -1e-4 || w3 < -1e-4) continue;
      const y = w1 * t.ay + w2 * t.by + w3 * t.cy;
      if (!best || y > best.y) best = { y, name: t.name };
    }
    return best;
  }
}

export function surfaceMeshes(group: THREE.Group): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && SURFACE_NAMES.has(o.name)) {
      // Bake world transform (circuit group sits at origin, but be safe).
      const copy = o.clone();
      copy.geometry = o.geometry.clone();
      copy.updateMatrixWorld(true);
      copy.geometry.applyMatrix4(o.matrixWorld);
      out.push(copy);
    }
  });
  return out;
}

export function expectedSurfaceY(track: Track, dist: number, lateral: number): number {
  const fr = track.frameAt(dist);
  return fr.pos.y + track.sectionHeight(lateral, fr.bank);
}

export function auditTrackSurface(trackId: string): TrackSurfaceReport & { index: MeshHeightIndex; track: Track } {
  ensureCanvasStub();
  const track = new Track(getTrack(trackId));
  const group = buildCircuit(track);
  const index = new MeshHeightIndex(surfaceMeshes(group));
  const hw = track.halfWidth;
  const kerbOuter = hw + Track.KERB_W;
  const vergeOuter = kerbOuter + Track.VERGE_W;
  const laterals = [-track.barrierOffset, -kerbOuter, -hw, -hw / 2, 0, hw / 2, hw, kerbOuter, track.barrierOffset, -vergeOuter, vergeOuter];
  const defects: SurfaceDefect[] = [];
  const overlapByMesh: Record<string, number> = {};
  let maxErr = 0;
  let checked = 0;
  const rows = Math.ceil(track.length / SURFACE_STEP_M);
  for (let r = 0; r < rows; r++) {
    const dist = (r * SURFACE_STEP_M) % track.length;
    const fr = track.frameAt(dist);
    for (const lat of laterals) {
      checked++;
      const expected = expectedSurfaceY(track, dist, lat);
      const px = fr.pos.x + fr.right.x * lat;
      const pz = fr.pos.z + fr.right.z * lat;
      const hit = index.heightAt(px, pz);
      if (!hit) {
        defects.push({ kind: 'no-surface', trackId, atM: Math.round(dist * 10) / 10, lateral: lat, expectedY: round2(expected), actualY: null, topMesh: null, detail: 'no mesh triangle covers point' });
        continue;
      }
      const err = hit.y - expected;
      maxErr = Math.max(maxErr, Math.abs(err));
      const absLat = Math.abs(lat);
      const isPrismEdge = absLat >= vergeOuter - 0.01;
      if (err > TOL) {
        overlapByMesh[hit.name] = (overlapByMesh[hit.name] ?? 0) + 1;
        if (defects.length < 4000) defects.push({ kind: 'overlap', trackId, atM: Math.round(dist * 10) / 10, lateral: lat, expectedY: round2(expected), actualY: round2(hit.y), topMesh: hit.name, detail: `${hit.name} is ${round2(err)} m above the drivable surface` });
      } else if (err < -TOL) {
        // The apron is intentionally sunk 0.62 m under the prism; at the
        // outer verge edge it is the only surface past the verge ribbon,
        // so it must meet the section there instead (checked below).
        if (hit.name === 'apron' && isPrismEdge) {
          if (defects.length < 4000) defects.push({ kind: 'mismatch', trackId, atM: Math.round(dist * 10) / 10, lateral: lat, expectedY: round2(expected), actualY: round2(hit.y), topMesh: hit.name, detail: `apron meets verge 0.62 m below section at prism edge` });
        } else if (hit.name !== 'apron') {
          if (defects.length < 4000) defects.push({ kind: lat === 0 || Math.abs(absLat - hw) < 0.01 ? 'gap' : 'mismatch', trackId, atM: Math.round(dist * 10) / 10, lateral: lat, expectedY: round2(expected), actualY: round2(hit.y), topMesh: hit.name, detail: `${hit.name} top is ${round2(-err)} m below the drivable surface` });
        }
      }
    }
  }
  return {
    version: TRACK_SURFACE_VERSION, trackId, lengthM: Math.round(track.length * 10) / 10,
    pointsChecked: checked, defects, maxAbsHeightErrorM: round2(maxErr), overlapByMesh, index, track,
  };
}

function round2(v: number): number { return Math.round(v * 100) / 100; }

const ZERO: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false };
const WHEEL_NAMES = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'];

/** Wheels must sit on the visible mesh: sim travel vs real triangle height. */
export function auditWheelContact(track: Track, index: MeshHeightIndex): WheelContactReport {
  ensureCanvasStub();
  const spec = getCar('vipr');
  const car = new Car(spec, 'flat');
  const wb = spec.shape.wheelbase ?? spec.shape.length * 1.34;
  const halfTrack = 0.99 * spec.shape.width;
  const offsets: [number, number][] = [[wb / 2, -halfTrack], [wb / 2, halfTrack], [-wb / 2, -halfTrack], [-wb / 2, halfTrack]];
  let samples = 0;
  let maxAbs = 0;
  let worst: WheelContactReport['worst'] = null;
  const laterals = [-track.halfWidth * 0.6, 0, track.halfWidth * 0.6, track.halfWidth + 0.6];
  for (let k = 0; k < 40; k++) {
    const dist = ((k + 0.5) * track.length) / 40;
    for (const lat of laterals) {
      car.placeAt(track, dist, lat);
      for (let s = 0; s < 3; s++) car.sim.step(1 / 60, ZERO, track);
      const sim = car.sim;
      const fwd = sim.forward();
      const rgt = sim.right();
      for (let i = 0; i < 4; i++) {
        const [sl, sw] = offsets[i];
        const wx = sim.position.x + fwd.x * sl + rgt.x * sw;
        const wz = sim.position.z + fwd.z * sl + rgt.z * sw;
        const hit = index.heightAt(wx, wz);
        if (!hit) continue;
        const cornerY = sim.position.y + sl * Math.tan(sim.pitch) + sw * Math.tan(sim.roll);
        // Triangle height includes the physical surface (ROAD_Y etc.);
        // sim travel compares against surface+0.02 lift, same basis minus lift.
        const meshLift = hit.y + 0.02 - cornerY;
        const residual = sim.wheelTravel[i] - meshLift;
        samples++;
        if (Math.abs(residual) > maxAbs) {
          maxAbs = Math.abs(residual);
          worst = { atM: Math.round(dist), lateral: Math.round(lat * 10) / 10, wheel: WHEEL_NAMES[i], residualM: round2(residual) };
        }
      }
    }
  }
  return { samples, maxAbsResidualM: round2(maxAbs), worst };
}

export function auditAllSurfaces(trackIds: string[] = TRACKS.map((t) => t.id)): TrackSurfaceReport[] {
  return trackIds.map((id) => {
    const { index, track, ...report } = auditTrackSurface(id);
    void index; void track;
    return report;
  });
}

export function auditCostaWheels(): WheelContactReport {
  const { index, track } = auditTrackSurface('costa-aurora');
  return auditWheelContact(track, index);
}
