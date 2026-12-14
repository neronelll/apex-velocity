import { beforeAll, expect, it } from 'vitest';
import * as T from 'three';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { buildCircuit } from '../src/world/TrackBuilder';
import { Trackside } from '../src/world/Trackside';
import { MeshHeightIndex, surfaceMeshes } from '../tools/track-surface';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

/** The wind moves only the tops of these cards. Their bases must sit in the
 * ground that the player sees, or the lean exposes a floating skirt. The
 * ground here is read from the real road/verge/apron triangles. */
it('plants every verge bush and tuft below the visible ground on the coast', () => {
  const track = new Track(getTrack('costa-aurora'));
  const index = new MeshHeightIndex(surfaceMeshes(buildCircuit(track)));
  const props = new Trackside(track);
  const m = new T.Matrix4(), p = new T.Vector3(), s = new T.Vector3(), q = new T.Quaternion();
  const baseIsBottom: Record<string, boolean> = { 'verge-shrubs': true, 'verge-grass': false };
  for (const name of Object.keys(baseIsBottom)) {
    const mesh = props.root.getObjectByName(name) as T.InstancedMesh;
    expect(mesh, name).toBeDefined();
    let worst = -Infinity;
    let gaps = 0;
    const corner = new T.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      const baseY = baseIsBottom[name] ? -s.y / 2 : 0;
      // A level card over sloping ground lifts at one corner first.
      for (const x of [-s.x / 2, 0, s.x / 2]) {
        corner.set(x, baseY, 0).applyQuaternion(q).add(p);
        const surface = index.heightAt(corner.x, corner.z);
        if (!surface) continue;
        const excess = corner.y - surface.y;
        worst = Math.max(worst, excess);
        if (excess > -0.02) gaps++;
      }
    }
    expect(gaps, `${name} corners above ground`).toBe(0);
    expect(worst, `${name} worst corner`).toBeLessThanOrEqual(-0.02);
  }
});

it('keeps every bush and tuft inside the wedge the road leaves free', () => {
  const track = new Track(getTrack('costa-aurora'));
  const props = new Trackside(track);
  const m = new T.Matrix4(), p = new T.Vector3(), s = new T.Vector3(), q = new T.Quaternion();
  for (const name of ['verge-shrubs', 'verge-grass']) {
    const mesh = props.root.getObjectByName(name) as T.InstancedMesh;
    for (let i = 0; i < mesh.count; i += 7) {
      mesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      const proj = track.project(p);
      expect(Math.abs(proj.lateral), `${name} ${i}`).toBeGreaterThan(track.barrierOffset);
    }
  }
});
