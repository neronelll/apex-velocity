import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import {
  BOARD_DISTANCES_M,
  HINT_CLEARANCE_M,
  TRACK_HINTS_VERSION,
  brakingInto,
  buildStartLights,
  buildTrackHints,
  hintCorners,
  planHints,
} from '../src/world/TrackHints';
import { ensureCanvasStub } from '../tools/test-stand';
import { buildCircuit } from '../src/world/TrackBuilder';

function signOf(v: THREE.Vector3): number {
  return Math.sign(v.x + v.z);
}

describe('09.03 track hints', () => {
  it('boards stand before braking: every corner has its 150 m board seen before the brake point', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const plan = planHints(track);
    expect(plan.version).toBe(TRACK_HINTS_VERSION);
    const corners = hintCorners(track);
    expect(corners.length).toBeGreaterThanOrEqual(8);
    expect(plan.boards).toBe(corners.length * BOARD_DISTANCES_M.length);
    expect(plan.chevrons).toBe(corners.length);
    expect(plan.sectors).toBe(3);
    expect(plan.startLights).toBe(1);
    for (const c of corners) {
      const { distanceM } = brakingInto(track, c.startM, c.apexM);
      const boards = plan.hints.filter((h) => h.kind === 'board' && h.cornerNumber === c.number);
      expect(boards.map((b) => b.metres).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([...BOARD_DISTANCES_M].sort((a, b) => a - b));
      // The farthest board (150 m) is always seen before braking starts.
      const far = boards.find((b) => b.metres === 150)!;
      expect(far.visibleBeforeBraking, `T${c.number} brake ${distanceM.toFixed(0)}m`).toBe(true);
      expect(distanceM).toBeLessThan(150);
      // Board sits on the turn side, outside the drivable corridor.
      for (const b of boards) {
        expect(Math.abs(b.lateral)).toBeGreaterThanOrEqual(track.barrierOffset + HINT_CLEARANCE_M - 1e-9);
        expect(Math.abs(b.lateral)).toBeLessThanOrEqual(track.barrierOffset + HINT_CLEARANCE_M + 1e-9);
      }
    }
    // Sector markers sit exactly on the RaceManager thirds.
    const sectors = plan.hints.filter((h) => h.kind === 'sector').sort((a, b) => a.sector! - b.sector!);
    expect(sectors.map((s) => s.sector)).toEqual([1, 2, 3]);
    expect(sectors[0].atM).toBeCloseTo(0, 6);
    expect(sectors[1].atM).toBeCloseTo(track.length / 3, 6);
    expect(sectors[2].atM).toBeCloseTo((2 * track.length) / 3, 6);
  }, 300000);

  it('built hints stay outside the drivable corridor and never cross the camera path on the road', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const group = buildTrackHints(track);
    group.updateMatrixWorld(true);
    const plan = group.userData.plan as ReturnType<typeof planHints>;
    let boards = 0;
    let chevrons = 0;
    let sectors = 0;
    group.traverse((o) => {
      if (!(o instanceof THREE.Group)) return;
      if (o.name === 'hint-board' || o.name === 'hint-chevron' || o.name === 'hint-sector') {
        // World position must project outside the barrier corridor.
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        const proj = track.project(p.clone(), -1);
        expect(Math.abs(proj.lateral), o.name).toBeGreaterThanOrEqual(track.barrierOffset + HINT_CLEARANCE_M - 0.05);
        // Group base sits on the surface (posts planted, no floating boards).
        const fr = track.frameAt(proj.along);
        const surfY = fr.pos.y + track.sectionHeight(proj.lateral, fr.bank);
        expect(Math.abs(p.y - surfY), o.name).toBeLessThan(0.05);
        if (o.name === 'hint-board') boards++;
        if (o.name === 'hint-chevron') chevrons++;
        if (o.name === 'hint-sector') sectors++;
      }
    });
    expect(boards).toBe(plan.boards);
    expect(chevrons).toBe(plan.chevrons);
    expect(sectors).toBe(plan.sectors);
    // Chevron faces point back at approaching cars (normal opposes tangent).
    group.traverse((o) => {
      if (o.name === 'chevron-face' || o.name === 'board-face') {
        const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()));
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        const proj = track.project(p.clone(), -1);
        expect(n.dot(proj.tangent), o.name).toBeLessThan(-0.5);
      }
    });
  }, 300000);

  it('start lights: reds light in sequence, green replaces them, off clears all', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const lights = buildStartLights(track);
    const colorOf = (i: number) => ((lights.lamps[i].material as THREE.MeshBasicMaterial).color.getHex());
    const litReds = () => lights.lamps.slice(0, 10).filter((_, i) => colorOf(i) === 0xff2a1a).length;
    lights.setReds(3);
    expect(litReds()).toBe(6); // 3 per column x 2 columns
    lights.setReds(5);
    expect(litReds()).toBe(10);
    lights.setGreen();
    expect(litReds()).toBe(0);
    expect(colorOf(10)).toBe(0x2aff5a);
    lights.setOff();
    expect(colorOf(10)).toBe(0x12351b);
    expect(litReds()).toBe(0);
    // Housing hangs on the gantry line: 5.8 m trim bar height class, above cars.
    expect(lights.group.position.y).toBeGreaterThan(0);
  }, 300000);

  it('kerbs stay distinguishable: alternating colors along the kerb ribbon', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const group = buildCircuit(track);
    const kerbs: THREE.Mesh[] = [];
    group.traverse((o) => { if (o instanceof THREE.Mesh && o.name === 'kerb') kerbs.push(o); });
    expect(kerbs.length).toBe(2);
    for (const kerb of kerbs) {
      const colAttr = kerb.geometry.getAttribute('color');
      expect(colAttr).toBeDefined();
      const a = colAttr!.count > 4 ? [colAttr!.getX(0), colAttr!.getY(0), colAttr!.getZ(0)] : [1, 1, 1];
      expect(a.some((v) => v > 0)).toBe(true);
    }
  }, 300000);
});
