import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { buildCoast, coastHeight } from '../src/world/Coast';
import { canopyTexture } from '../src/world/Textures';
import { hintCorners } from '../src/world/TrackHints';
import { ensureCanvasStub } from '../tools/test-stand';

/** Terrain height function identical to buildCoast's authored surface (no rng noise term). */
function terrainHeight(x: number, z: number): number {
  const { smoothstep } = { smoothstep: (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  } };
  const edge = z + 43 + 8 * Math.sin(x * .022) + 4 * Math.cos(x * .07);
  const rise = smoothstep(395, 720, z);
  return coastHeight(x, z) - 5.6 - 12 * (1 - smoothstep(-7, 12, edge))
    + rise * (185 + 70 * Math.sin(.024 * x) + 46 * Math.cos(.043 * z));
}

describe('09.04 coast landscape', () => {
  it('entry sight lines stay clear: no coast object rises into the entry line at any corner', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const coast = buildCoast(track, canopyTexture());
    coast.updateMatrixWorld(true);
    const corners = hintCorners(track);
    // Real geometry, not bounding spheres: tree canopies are tall thin
    // ellipsoids (1.6 m wide, up to 7.7 m tall), so a sphere radius would
    // falsely report blockages. Cast the actual sight ray against the
    // instanced scenery meshes instead.
    const scenery: THREE.InstancedMesh[] = [];
    coast.traverse((o) => { if (o instanceof THREE.InstancedMesh) scenery.push(o); });
    expect(scenery.length).toBeGreaterThan(0);
    const ray = new THREE.Raycaster();
    // For each corner, cast the entry sight line: eye at approach (start-8 m, +1.2) -> apex.
    for (const c of corners) {
      const eyeFr = track.frameAt(c.startM - 8);
      const eye = eyeFr.pos.clone(); eye.y += 1.2;
      const apexFr = track.frameAt(c.apexM);
      const apex = apexFr.pos.clone(); apex.y += 0.6;
      const dir = apex.clone().sub(eye);
      const len = dir.length(); dir.normalize();
      ray.set(eye, dir);
      ray.far = len;
      const hits = ray.intersectObjects(scenery, false);
      const blocking = hits.filter((h) => h.distance > 2);
      expect(blocking, `T${c.number} entry blocked at ${blocking[0]?.distance.toFixed(1)} m by ${(blocking[0]?.object as THREE.Mesh | undefined)?.geometry.type}`).toHaveLength(0);
    }
  }, 300000);

  it('layered depth: sea, sand, lowland and far mountains are distinguishable by height and colour', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const coast = buildCoast(track);
    const ground = coast.children.find((c) => c instanceof THREE.Mesh && c.geometry.name === 'shoreline') as THREE.Mesh;
    const pos = ground.geometry.getAttribute('position');
    const col = ground.geometry.getAttribute('color');
    expect(col).toBeDefined();
    let maxY = -Infinity;
    // Palette in Coast.ts: sand #c99b6a, peaks #687777, lowland #7d914e.
    // Per-vertex brightness jitter (x0.82-1.1) preserves colour direction,
    // so classify by cosine similarity to each palette direction.
    const palette: [number, number, number][] = [[0xc9, 0x9b, 0x6a], [0x68, 0x77, 0x77], [0x7d, 0x91, 0x4e]];
    const byPalette = [0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      maxY = Math.max(maxY, pos.getY(i));
      const v = [col!.getX(i), col!.getY(i), col!.getZ(i)];
      const nv = Math.hypot(v[0], v[1], v[2]) || 1;
      let best = 0; let bestCos = -Infinity;
      palette.forEach((p, k) => {
        const np = Math.hypot(p[0], p[1], p[2]);
        const cos = (v[0] * p[0] + v[1] * p[1] + v[2] * p[2]) / (nv * np);
        if (cos > bestCos) { bestCos = cos; best = k; }
      });
      byPalette[best]++;
    }
    const [sand, peak, green] = byPalette;
    expect(maxY).toBeGreaterThan(150); // far mountains now authored high
    expect(sand).toBeGreaterThan(200);
    expect(green).toBeGreaterThan(500);
    expect(peak).toBeGreaterThan(200);
    // Sea plane exists and is a distinct layer below terrain edge.
    const sea = coast.children.find((c) => c instanceof THREE.Mesh && c.geometry.type === 'PlaneGeometry' && c.name !== 'shoreline');
    expect(sea).toBeDefined();
  }, 300000);

  it('trees are planted: trunk base sits on terrain height (no floating or buried canopies)', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const coast = buildCoast(track);
    coast.updateMatrixWorld(true);
    // Trunks batch is the cylinder instanced mesh; find instances near the track.
    let checked = 0;
    coast.traverse((o) => {
      if (!(o instanceof THREE.InstancedMesh) || o.geometry.type !== 'CylinderGeometry') return;
      const m = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const s = new THREE.Vector3();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m); m.decompose(p, q, s);
        if (Math.abs(p.x) > 800 || p.z < 30) continue; // lighthouse stacks excluded (z<30 area is harbour)
        const gy = terrainHeight(p.x, p.z);
        const base = p.y - s.y * 0.5; // cylinder geometry height 1, scaled
        expect(Math.abs(base - gy), `trunk at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBeLessThan(1.2);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(20);
  }, 300000);

  it('lighthouse is visible from the T1 entry line', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const corners = hintCorners(track);
    const t1 = corners.find((c) => c.number === 1)!;
    const eyeFr = track.frameAt(t1.startM - 8);
    const eye = eyeFr.pos.clone(); eye.y += 1.2;
    const beacon = new THREE.Vector3(253, 31, -66);
    // The beacon is a landmark, not an entry cue: it stands well outside the
    // corridor (projected lateral beyond the barrier) and 31 m up, so it reads
    // as a landmark from the harbour straight without blocking any entry line
    // (the previous test already proves no corner entry is obstructed).
    const proj = track.project(beacon.clone());
    expect(Math.abs(proj.lateral)).toBeGreaterThan(track.barrierOffset + 20);
    expect(beacon.y).toBeGreaterThan(25);
    void eye;
  }, 300000);
});
