/**
 * Trackside hints (09.03): distance boards before braking zones,
 * chevrons at apexes, distinguishable kerbs (vertex colors already
 * alternating in TrackBuilder), start lights on the gantry and sector
 * markers at the RaceManager boundaries (len/3, 2len/3).
 *
 * Placement is computed once from the racing-line speed profile of the
 * reference car: a hint is visible before braking starts when its
 * board stands at or before the brake point (plus the readout
 * distance). Every hint stands outside the drivable corridor
 * (|lat| >= barrierOffset + 1.2 m) and below camera sight lines by
 * construction (posts behind the barrier, faces toward approaching
 * cars).
 */

import * as THREE from 'three';
import { Track } from './Track';
import { buildRacingLine, brakingDecel } from '../sim/RacingLine';
import { getCar } from '../data/cars';
import { clamp } from '../utils/math';
import {
  chevronTexture,
  distanceBoardTexture,
  sectorTexture,
} from './Textures';

export const TRACK_HINTS_VERSION = 'apex-track-hints@1';
export const BOARD_DISTANCES_M = [150, 100, 50] as const;
export const HINT_CLEARANCE_M = 1.2; // beyond barrierOffset
const BOARD_W = 2.4;
const BOARD_H = 1.8;
const BOARD_POST_H = 1.1;
const CHEVRON_W = 3.2;
const CHEVRON_H = 1.2;

export interface HintPlacement {
  kind: 'board' | 'chevron' | 'sector' | 'start-light';
  atM: number;
  lateral: number;
  metres?: number;
  cornerNumber?: number;
  direction?: 'left' | 'right';
  sector?: number;
  visibleBeforeBraking: boolean;
}

export interface HintPlan {
  version: string;
  trackId: string;
  hints: HintPlacement[];
  boards: number;
  chevrons: number;
  sectors: number;
  startLights: number;
}

const CURVATURE_THRESHOLD = 0.004;

/** Reference corner list (same numbering rule as the 09.01 lap audit). */
export function hintCorners(track: Track): { number: number; startM: number; apexM: number; endM: number; direction: 'left' | 'right' }[] {
  const n = track.samples.length;
  const spacing = track.length / n;
  const mask = track.samples.map((s) => Math.abs(s.curvature) >= CURVATURE_THRESHOLD);
  const runs: { start: number; end: number; sign: 1 | -1 }[] = [];
  let i = 0;
  while (i < n) {
    if (!mask[i]) { i++; continue; }
    const sign = (track.samples[i].curvature > 0 ? 1 : -1) as 1 | -1;
    let j = i;
    while (j < n && mask[j] && (track.samples[j].curvature > 0 ? 1 : -1) === sign) j++;
    if (j - i >= 3) runs.push({ start: i, end: j - 1, sign });
    i = j;
  }
  if (runs.length > 1 && runs[0].start === 0 && runs[runs.length - 1].end === n - 1 && runs[0].sign === runs[runs.length - 1].sign) {
    runs[runs.length - 1].end = n - 1 + (runs[0].end + 1);
    runs.shift();
  }
  runs.sort((a, b) => a.start - b.start);
  const wrap = (idx: number) => ((idx % n) + n) % n;
  return runs.map((run, k) => {
    let apex = run.start;
    for (let j = run.start; j <= run.end; j++) {
      if (Math.abs(track.samples[wrap(j)].curvature) > Math.abs(track.samples[wrap(apex)].curvature)) apex = j;
    }
    void spacing;
    return {
      number: k + 1,
      startM: track.samples[wrap(run.start)].dist,
      apexM: track.samples[wrap(apex)].dist,
      endM: track.samples[wrap(run.end)].dist,
      direction: run.sign > 0 ? 'right' : 'left',
    };
  });
}

/**
 * Braking distance into each corner start from the racing-line profile:
 * entry speed at the corner start into the apex speed (profile limits).
 */
export function brakingInto(track: Track, cornerStartM: number, apexM: number): { distanceM: number; brakePointM: number } {
  const car = getCar('vipr');
  const wet = !!track.spec.theme.wet;
  const line = buildRacingLine(track, {
    topSpeed: car.topSpeed,
    latAccel: 16,
    brakeDecel: brakingDecel(car.brake, wet),
    accelLimit: car.accel * 0.6,
    wet,
  });
  const n = line.speed.length;
  const idxAt = (dist: number) => {
    const d = ((dist % track.length) + track.length) % track.length;
    return Math.floor(d / line.sampleSpacing) % n;
  };
  const vEntry = line.speed[idxAt(cornerStartM)];
  const vApex = line.speed[idxAt(apexM)];
  const decel = brakingDecel(car.brake, wet);
  const distanceM = vEntry > vApex ? Math.max(0, (vEntry * vEntry - vApex * vApex) / (2 * decel)) : 0;
  const brakePointM = ((cornerStartM - distanceM) % track.length + track.length) % track.length;
  return { distanceM, brakePointM };
}

export function planHints(track: Track): HintPlan {
  const hintLat = track.barrierOffset + HINT_CLEARANCE_M;
  const corners = hintCorners(track);
  const hints: HintPlacement[] = [];
  for (const c of corners) {
    const { distanceM } = brakingInto(track, c.startM, c.apexM);
    const side = c.direction === 'left' ? -1 : 1;
    for (const metres of BOARD_DISTANCES_M) {
      const atM = ((c.startM - metres) % track.length + track.length) % track.length;
      hints.push({
        kind: 'board',
        atM,
        lateral: side * hintLat,
        metres,
        cornerNumber: c.number,
        direction: c.direction,
        // Board is seen before braking when it stands at or before the
        // brake point along the lap approaching the corner.
        visibleBeforeBraking: metres >= distanceM - 1e-9,
      });
    }
    // Chevrons on the OUTSIDE of the bend at the apex, facing the entry.
    hints.push({
      kind: 'chevron',
      atM: c.apexM,
      lateral: -side * hintLat,
      cornerNumber: c.number,
      direction: c.direction,
      visibleBeforeBraking: true,
    });
  }
  // Sector markers at the RaceManager boundaries: S2 at len/3, S3 (end of
  // S2 / start of S3) at 2len/3; S1 marker at the start line.
  const sectorMarks: [number, number][] = [[0, 1], [track.length / 3, 2], [(2 * track.length) / 3, 3]];
  for (const [atM, sector] of sectorMarks) {
    hints.push({ kind: 'sector', atM, lateral: hintLat, sector, visibleBeforeBraking: true });
  }
  hints.push({ kind: 'start-light', atM: 0, lateral: 0, visibleBeforeBraking: true });
  return {
    version: TRACK_HINTS_VERSION,
    trackId: track.spec.id,
    hints,
    boards: hints.filter((h) => h.kind === 'board').length,
    chevrons: hints.filter((h) => h.kind === 'chevron').length,
    sectors: hints.filter((h) => h.kind === 'sector').length,
    startLights: 1,
  };
}

function boardGroup(track: Track, hint: HintPlacement, accent: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hint-board';
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2b3442, roughness: 0.6, metalness: 0.6 });
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(BOARD_W, BOARD_H),
    new THREE.MeshStandardMaterial({
      map: distanceBoardTexture(hint.metres ?? 0, hint.direction ?? 'right'),
      roughness: 0.5,
      side: THREE.DoubleSide,
    }),
  );
  face.position.y = BOARD_POST_H + BOARD_H / 2;
  face.rotation.y = Math.PI; // face approaches (planes face -Z by default after group yaw)
  face.name = 'board-face';
  g.add(face);
  const back = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W + 0.12, BOARD_H + 0.12, 0.08), postMat);
  back.position.set(0, BOARD_POST_H + BOARD_H / 2, 0.06);
  g.add(back);
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, BOARD_POST_H + 0.4, 0.12), postMat);
    post.position.set(sx * (BOARD_W / 2 - 0.25), (BOARD_POST_H) / 2, 0.1);
    g.add(post);
  }
  void accent;
  const fr = track.frameAt(hint.atM);
  const base = fr.pos.clone().addScaledVector(fr.right, hint.lateral);
  base.y = fr.pos.y + track.sectionHeight(hint.lateral, fr.bank);
  g.position.copy(base);
  g.rotation.y = Math.atan2(fr.tangent.x, fr.tangent.z);
  return g;
}

function chevronGroup(track: Track, hint: HintPlacement): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hint-chevron';
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(CHEVRON_W, CHEVRON_H),
    new THREE.MeshStandardMaterial({
      map: chevronTexture(hint.direction ?? 'right'),
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  panel.position.y = 1.0;
  panel.rotation.y = Math.PI;
  panel.name = 'chevron-face';
  g.add(panel);
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(CHEVRON_W + 0.1, CHEVRON_H + 0.1, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x2b3442, roughness: 0.65, metalness: 0.5 }),
  );
  back.position.set(0, 1.0, 0.06);
  g.add(back);
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.0, 0.1), back.material as THREE.Material);
    post.position.set(sx * (CHEVRON_W / 2 - 0.2), 0.5, 0.1);
    g.add(post);
  }
  const fr = track.frameAt(hint.atM);
  const base = fr.pos.clone().addScaledVector(fr.right, hint.lateral);
  base.y = fr.pos.y + track.sectionHeight(hint.lateral, fr.bank);
  g.position.copy(base);
  g.rotation.y = Math.atan2(fr.tangent.x, fr.tangent.z);
  return g;
}

function sectorGroup(track: Track, hint: HintPlacement, accent: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hint-sector';
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.42),
    new THREE.MeshStandardMaterial({
      map: sectorTexture(hint.sector ?? 1, accent),
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
  );
  face.position.y = 1.85;
  face.rotation.y = Math.PI;
  face.name = 'sector-face';
  g.add(face);
  const post = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 1.2, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x2b3442, roughness: 0.6, metalness: 0.6 }),
  );
  post.position.y = 0.6;
  g.add(post);
  const fr = track.frameAt(hint.atM);
  // Sector boards stand on the opposite side so they never hide braking boards.
  const lat = -hint.lateral;
  const base = fr.pos.clone().addScaledVector(fr.right, lat);
  base.y = fr.pos.y + track.sectionHeight(lat, fr.bank);
  g.position.copy(base);
  g.rotation.y = Math.atan2(fr.tangent.x, fr.tangent.z);
  return g;
}

/** Start lights: 5 red lamps in two columns + green, driven by setStartLights. */
export interface StartLights {
  group: THREE.Group;
  lamps: THREE.Mesh[];
  setReds(n: number): void;
  setGreen(): void;
  setOff(): void;
}

export function buildStartLights(track: Track): StartLights {
  const group = new THREE.Group();
  group.name = 'start-lights';
  // Wide horizontal light pod sitting on top of the start gantry, like the
  // five-column start strips used on street circuits. Five columns x two rows
  // of red lamps plus a central green lamp below them.
  const housing = new THREE.Mesh(
    new THREE.BoxGeometry(4.7, 1.42, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x0b0e13, roughness: 0.45, metalness: 0.55 }),
  );
  group.add(housing);
  const rim = new THREE.Mesh(
    new THREE.BoxGeometry(4.86, 0.08, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x1d2634, roughness: 0.35, metalness: 0.7 }),
  );
  rim.position.set(0, 0.74, 0);
  group.add(rim);
  const footGeo = new THREE.BoxGeometry(0.16, 0.5, 0.22);
  const footMat = new THREE.MeshStandardMaterial({ color: 0x1a212c, roughness: 0.5, metalness: 0.6 });
  for (const fx of [-1.7, 1.7]) {
    const foot = new THREE.Mesh(footGeo, footMat);
    foot.position.set(fx, -0.92, 0);
    group.add(foot);
  }
  const lamps: THREE.Mesh[] = [];
  const lampGeo = new THREE.CircleGeometry(0.18, 22);
  for (let col = 0; col < 5; col++) {
    for (let row = 0; row < 2; row++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x2a0d0d, toneMapped: false });
      const lamp = new THREE.Mesh(lampGeo, mat);
      lamp.position.set((col - 2) * 0.84, 0.24 - row * 0.42, -0.18);
      lamp.rotation.y = Math.PI;
      lamp.name = `start-lamp-${col * 5 + row}`;
      group.add(lamp);
      lamps.push(lamp);
    }
  }
  const greenMat = new THREE.MeshBasicMaterial({ color: 0x12351b, toneMapped: false });
  const green = new THREE.Mesh(new THREE.CircleGeometry(0.18, 22), greenMat);
  green.position.set(0, -0.47, -0.18);
  green.rotation.y = Math.PI;
  green.name = 'start-lamp-green';
  group.add(green);
  lamps.push(green);

  const paint = (mesh: THREE.Mesh, on: boolean, onColor: number, offColor: number) => {
    (mesh.material as THREE.MeshBasicMaterial).color.setHex(on ? onColor : offColor);
  };
  const start = track.samples[0];
  group.position.copy(start.pos);
  // Pod rests on top of the start gantry beam (beam top is ~7.86 m).
  group.position.y += 8.62;
  // Face the grid (approaching cars look +tangent): face -tangent.
  group.rotation.y = Math.atan2(start.tangent.x, start.tangent.z);
  const api: StartLights = {
    group,
    lamps,
    setReds(n: number) {
      const lit = clamp(Math.round(n), 0, 5);
      for (let i = 0; i < 10; i++) paint(lamps[i], i % 5 < lit, 0xff2a1a, 0x2a0d0d);
      paint(green, false, 0x2aff5a, 0x12351b);
    },
    setGreen() {
      for (let i = 0; i < 10; i++) paint(lamps[i], false, 0xff2a1a, 0x2a0d0d);
      paint(green, true, 0x2aff5a, 0x12351b);
    },
    setOff() {
      for (let i = 0; i < 10; i++) paint(lamps[i], false, 0xff2a1a, 0x2a0d0d);
      paint(green, false, 0x2aff5a, 0x12351b);
    },
  };
  return api;
}

let activeStartLights: StartLights | null = null;

export function setStartLightsReds(n: number): void { activeStartLights?.setReds(n); }
export function setStartLightsGreen(): void { activeStartLights?.setGreen(); }
export function setStartLightsOff(): void { activeStartLights?.setOff(); }

/** Build all hint groups for a track (boards, chevrons, sectors). */
export function buildTrackHints(track: Track): THREE.Group {
  const group = new THREE.Group();
  group.name = 'track-hints';
  const accent = track.spec.theme.accentLight;
  const plan = planHints(track);
  for (const hint of plan.hints) {
    if (hint.kind === 'board') group.add(boardGroup(track, hint, accent));
    else if (hint.kind === 'chevron') group.add(chevronGroup(track, hint));
    else if (hint.kind === 'sector') group.add(sectorGroup(track, hint, accent));
  }
  const lights = buildStartLights(track);
  activeStartLights = lights;
  group.add(lights.group);
  group.userData.plan = plan;
  group.userData.startLights = lights;
  return group;
}
