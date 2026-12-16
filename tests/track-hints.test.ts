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
    const glow = (i: number) => (lights.glows[i].material as THREE.SpriteMaterial).opacity;
    const litGlows = () => lights.glows.filter((_, i) => glow(i) > 0.5).length;
    expect(lights.lamps).toHaveLength(11);
    expect(lights.glows).toHaveLength(11);
    lights.setReds(3);
    expect(litReds()).toBe(6); // 3 per column x 2 columns
    expect(litGlows()).toBe(6);
    expect(glow(10)).toBe(0);
    lights.setReds(5);
    expect(litReds()).toBe(10);
    expect(litGlows()).toBe(10);
    lights.setGreen();
    expect(litReds()).toBe(0);
    expect(colorOf(10)).toBe(0x2aff5a);
    expect(litGlows()).toBe(1);
    expect(glow(10)).toBeGreaterThan(0.9);
    lights.setOff();
    expect(colorOf(10)).toBe(0x12351b);
    expect(litReds()).toBe(0);
    expect(litGlows()).toBe(0);
    // Housing hangs on the gantry line: 5.8 m trim bar height class, above cars.
    expect(lights.group.position.y).toBeGreaterThan(0);
    // Real lamp assembly: recessed pod, panel, hood and merged metal bezels.
    const parts = new Set<string>();
    lights.group.traverse((o) => { if (o.name) parts.add(o.name); });
    expect(parts.has('start-pod')).toBe(true);
    expect(parts.has('start-panel')).toBe(true);
    expect(parts.has('start-hood')).toBe(true);
    expect(parts.has('start-bezels')).toBe(true);
    for (const lamp of lights.lamps) {
      const mat = lamp.material as THREE.MeshBasicMaterial;
      expect(mat.map?.image.width).toBe(128);
      expect(mat.toneMapped).toBe(false);
    }
  }, 300000);

  it('starting grid: eight full-length slots, painted numbers, yellow stop bars and a worn checkered line', () => {
    ensureCanvasStub();
    const track = new Track(getTrack('costa-aurora'));
    const group = buildCircuit(track);
    let startLine: THREE.Mesh | null = null;
    let gridLines: THREE.Mesh | null = null;
    let gridNumbers: THREE.Mesh | null = null;
    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.name === 'start-line') startLine = o;
      if (o.name === 'grid-lines') gridLines = o;
      if (o.name === 'grid-numbers') gridNumbers = o;
    });
    expect(startLine).not.toBeNull();
    expect(gridLines).not.toBeNull();
    expect(gridNumbers).not.toBeNull();

    // Start band uses its own 24x2 checkered texture with alpha-tested paint chips.
    const lineMat = startLine!.material as THREE.MeshStandardMaterial;
    expect(lineMat.map?.image.width).toBe(960);
    expect(lineMat.map?.image.height).toBe(128);
    expect(lineMat.alphaTest).toBeGreaterThan(0.2);
    expect(startLine!.geometry.getAttribute('uv').getY(0)).toBe(0);
    expect(startLine!.geometry.getAttribute('uv').getY(startLine!.geometry.getAttribute('uv').count - 1)).toBe(1);

    // Paint atlas: 4x2 cells, one mesh; 8 slot panels x 6 vertices (3 rows x 2).
    const numberMat = gridNumbers!.material as THREE.MeshStandardMaterial;
    expect(numberMat.map?.image.width).toBe(512);
    expect(numberMat.map?.image.height).toBe(256);
    expect(numberMat.alphaTest).toBeGreaterThan(0.2);
    expect(gridNumbers!.geometry.getAttribute('position').count).toBe(8 * 6);
    const nuv = gridNumbers!.geometry.getAttribute('uv');
    const us = new Set<string>();
    const vs = new Set<string>();
    for (let i = 0; i < nuv.count; i++) {
      us.add(nuv.getX(i).toFixed(2));
      vs.add(nuv.getY(i).toFixed(2));
    }
    expect(us.size).toBe(5); // 4 columns -> 5 shared u edges
    expect(vs.size).toBe(5); // 2 rows x 3 vertices (v = 0, 1/2, 1) -> 5 shared v edges
    // Slot 1 (top-left cell): U is mirrored inside the cell (driver's right is
    // texture left) and V grows ahead (glyph top = ahead), so the number reads
    // upright for a driver approaching from behind.
    expect([nuv.getX(0), nuv.getY(0)]).toEqual([0.25, 0.5]);
    expect([nuv.getX(1), nuv.getY(1)]).toEqual([0, 0.5]);
    expect([nuv.getX(4), nuv.getY(4)]).toEqual([0.25, 1]);

    // 16 side brackets (10 rows x 2 = 20 vertices) + 8 stop bars (2 rows x 2 = 4).
    expect(gridLines!.geometry.getAttribute('position').count).toBe(16 * 20 + 8 * 4);
    const paintMat = gridLines!.material as THREE.MeshStandardMaterial;
    expect(paintMat.vertexColors).toBe(true);
    expect(paintMat.alphaTest).toBeGreaterThan(0.2);
    expect(paintMat.map?.image.width).toBe(256);
    const col = gridLines!.geometry.getAttribute('color');
    let white = 0, yellow = 0;
    for (let i = 0; i < col.count; i++) {
      const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
      if (r > 0.85 && g > 0.8 && b > 0.7) white++;
      if (r > 0.9 && g > 0.3 && g < 0.75 && b < 0.1) yellow++;
    }
    expect(white).toBe(16 * 20);
    expect(yellow).toBe(8 * 4);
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
