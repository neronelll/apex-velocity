/**
 * Content template (33.05): one contract for every car and every route,
 * built-in or imported. It fixes the seven things a new piece of content
 * must agree on, so adding content never needs a change in the core:
 *
 * - scale      — metres, full body size and route length/width bands;
 * - materials  — named roles with fixed roughness/metalness ranges;
 * - LOD        — three levels with a decreasing segment budget;
 * - collision  — collider box matches the footprint; grid/barrier clearances;
 * - versions   — export/route/catalogue versions are declared and match;
 * - licence    — provenance entries exist and nothing blocks release;
 * - import     — the data survives a JSON round trip and the validators
 *                (`validateCarExport`, `validateRouteData`, package hashes)
 *                accept it without touching the game code.
 *
 * `checkCar` and `checkRoute` are pure: they take a plain spec, so an
 * imported asset is checked exactly like a built-in one. `auditContentTemplate`
 * adds the live-roster checks (catalogue, packages, provenance).
 */

import type { CarSpec, TrackSpec } from '../types';
import { CARS } from './cars';
import { TRACKS, TRACK_CATALOGUE, isCatalogueTrack } from './tracks';
import { buildCarExport, validateCarExport, type CarExport } from './car-export';
import { buildRouteData, validateRouteData, type RouteData } from '../world/Route';
import { PROVENANCE, releaseBlockers, validateProvenance } from './provenance';
import { bootPackages } from './packages';

export const CONTENT_TEMPLATE_VERSION = 1;

export type TemplateArea = 'scale' | 'materials' | 'lod' | 'collision' | 'version' | 'licence' | 'import';
export type TemplateKind = 'car' | 'route' | 'catalogue';

export interface TemplateIssue {
  kind: TemplateKind;
  id: string;
  area: TemplateArea;
  message: string;
}

export interface TemplateReport {
  version: number;
  cars: number;
  routes: number;
  issues: TemplateIssue[];
}

/** Fixed size scale. Bands cover every live car with room for new ones. */
export const CAR_SCALE = {
  lengthM: [3.4, 5.2],
  widthM: [1.6, 2.3],
  heightM: [0.7, 1.5],
  wheelRadiusM: [0.28, 0.46],
  mass: [0.5, 2.0],
  /** m/s. */
  topSpeed: [40, 110],
  minWheelbaseM: 2.4,
} as const;

/** Fixed route scale. */
export const ROUTE_SCALE = {
  lengthM: [600, 4000],
  widthM: [10, 24],
  laps: [1, 5],
  controlPoints: [10, 40],
  minSamples: 96,
  maxFogDensity: 0.004,
} as const;

/** Three LOD levels, decreasing segment budget, shadows only on high. */
export const LOD_TEMPLATE = {
  levels: ['high', 'low', 'far'] as const,
  minHighSegments: 12,
  maxFarSegments: 8,
} as const;

/** Collider must match the footprint within this tolerance. */
export const COLLIDER_TOLERANCE_M = 0.02;

/** Named material roles every car must export. */
export const REQUIRED_MATERIAL_ROLES = [
  'body', 'accent', 'carbon', 'glass', 'trim', 'tyre', 'rim', 'light-head', 'light-brake', 'glow',
] as const;

/** Scenery families the world builder already knows. */
export const DECOR_FAMILIES = ['city', 'canyon', 'forest', 'harbor', 'salt', 'coast'] as const;

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

const inRange = (value: number, [min, max]: readonly [number, number]): boolean =>
  Number.isFinite(value) && value >= min && value <= max;

const isHexColor = (value: number): boolean =>
  Number.isInteger(value) && value >= 0 && value <= 0xffffff;

function issue(kind: TemplateKind, id: string, area: TemplateArea, message: string): TemplateIssue {
  return { kind, id, area, message };
}

/** Map a car-export issue code to the template area it belongs to. */
function carAreaFor(code: string): TemplateArea {
  switch (code) {
    case 'incompatible-version': return 'version';
    case 'unknown-material': return 'materials';
    case 'wheel-outside-body':
    case 'camera-inside-body': return 'collision';
    case 'negative-size': return 'scale';
    default: return 'import';
  }
}

/** Map a route-issue code to the template area it belongs to. */
function routeAreaFor(code: string): TemplateArea {
  switch (code) {
    case 'incompatible-version': return 'version';
    case 'grid-overlap':
    case 'blind-respawn':
    case 'bad-boundary': return 'collision';
    default: return 'import';
  }
}

/**
 * Check one car against the template. Pure: works on a spec that is not
 * in the roster, which is how imported cars are tested.
 */
export function checkCar(spec: CarSpec, exp: CarExport = buildCarExport(spec)): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const id = spec.id ?? '';
  if (!ID_PATTERN.test(id)) issues.push(issue('car', id, 'version', `malformed id "${id}"`));
  if (!spec.name?.trim()) issues.push(issue('car', id, 'version', 'car has no name'));
  if (!spec.className?.trim()) issues.push(issue('car', id, 'version', 'car has no class'));

  for (const i of validateCarExport(exp)) {
    issues.push(issue('car', id, carAreaFor(i.code), `${i.code}: ${i.message}`));
  }

  // --- scale ---
  const { length, width, height } = exp.sizeM;
  if (!inRange(length, CAR_SCALE.lengthM)) {
    issues.push(issue('car', id, 'scale', `length ${length.toFixed(2)} m outside ${CAR_SCALE.lengthM.join('..')}`));
  }
  if (!inRange(width, CAR_SCALE.widthM)) {
    issues.push(issue('car', id, 'scale', `width ${width.toFixed(2)} m outside ${CAR_SCALE.widthM.join('..')}`));
  }
  if (!inRange(height, CAR_SCALE.heightM)) {
    issues.push(issue('car', id, 'scale', `height ${height.toFixed(2)} m outside ${CAR_SCALE.heightM.join('..')}`));
  }
  if (!inRange(spec.shape.wheelRadius, CAR_SCALE.wheelRadiusM)) {
    issues.push(issue('car', id, 'scale', `wheel radius ${spec.shape.wheelRadius} m outside ${CAR_SCALE.wheelRadiusM.join('..')}`));
  }
  if (!inRange(spec.mass, CAR_SCALE.mass)) {
    issues.push(issue('car', id, 'scale', `mass ${spec.mass} outside ${CAR_SCALE.mass.join('..')}`));
  }
  if (!inRange(spec.topSpeed, CAR_SCALE.topSpeed)) {
    issues.push(issue('car', id, 'scale', `top speed ${spec.topSpeed} m/s outside ${CAR_SCALE.topSpeed.join('..')}`));
  }
  const wheelbase = spec.shape.wheelbase ?? 2.9;
  if (!(wheelbase >= CAR_SCALE.minWheelbaseM) || wheelbase > length) {
    issues.push(issue('car', id, 'scale', `wheelbase ${wheelbase} m must be ${CAR_SCALE.minWheelbaseM}..${length.toFixed(2)}`));
  }

  // --- materials ---
  const roles = new Set(exp.materials.map((m) => m.role));
  for (const role of REQUIRED_MATERIAL_ROLES) {
    if (!roles.has(role)) issues.push(issue('car', id, 'materials', `missing material role "${role}"`));
  }
  const byRole = new Map(exp.materials.map((m) => [m.role, m]));
  const body = byRole.get('body');
  if (body && body.roughness > 0.2) {
    issues.push(issue('car', id, 'materials', `body paint roughness ${body.roughness} > 0.2`));
  }
  const glass = byRole.get('glass');
  if (glass && glass.roughness > 0.1) {
    issues.push(issue('car', id, 'materials', `glass roughness ${glass.roughness} > 0.1`));
  }
  const tyre = byRole.get('tyre');
  if (tyre && tyre.roughness < 0.85) {
    issues.push(issue('car', id, 'materials', `tyre roughness ${tyre.roughness} < 0.85`));
  }

  // --- LOD ---
  const lod = new Map(exp.lods.map((l) => [l.level, l]));
  for (const level of LOD_TEMPLATE.levels) {
    if (!lod.has(level)) issues.push(issue('car', id, 'lod', `missing LOD "${level}"`));
  }
  const high = lod.get('high');
  const low = lod.get('low');
  const far = lod.get('far');
  if (high && high.segments < LOD_TEMPLATE.minHighSegments) {
    issues.push(issue('car', id, 'lod', `high LOD ${high.segments} segments < ${LOD_TEMPLATE.minHighSegments}`));
  }
  if (high && low && !(high.segments > low.segments)) {
    issues.push(issue('car', id, 'lod', `high ${high.segments} must exceed low ${low.segments}`));
  }
  if (low && far && !(low.segments > far.segments)) {
    issues.push(issue('car', id, 'lod', `low ${low.segments} must exceed far ${far.segments}`));
  }
  if (far && far.segments > LOD_TEMPLATE.maxFarSegments) {
    issues.push(issue('car', id, 'lod', `far LOD ${far.segments} segments > ${LOD_TEMPLATE.maxFarSegments}`));
  }
  for (const level of exp.lods) {
    if (level.castShadow !== (level.level === 'high')) {
      issues.push(issue('car', id, 'lod', `LOD "${level.level}" castShadow must be ${level.level === 'high'}`));
    }
  }

  // --- collision ---
  const c = exp.collider;
  if (Math.abs(c.sizeM.x - width) > COLLIDER_TOLERANCE_M || Math.abs(c.sizeM.z - length) > COLLIDER_TOLERANCE_M) {
    issues.push(issue('car', id, 'collision', `collider ${c.sizeM.x.toFixed(2)}x${c.sizeM.z.toFixed(2)} does not match footprint ${width.toFixed(2)}x${length.toFixed(2)}`));
  }
  if (c.sizeM.y > height + COLLIDER_TOLERANCE_M) {
    issues.push(issue('car', id, 'collision', `collider height ${c.sizeM.y.toFixed(2)} exceeds body ${height.toFixed(2)}`));
  }
  if (Math.abs(c.center.y - height / 2) > COLLIDER_TOLERANCE_M) {
    issues.push(issue('car', id, 'collision', `collider centre y ${c.center.y.toFixed(2)} != ${(height / 2).toFixed(2)}`));
  }

  // --- import: the export must survive a JSON round trip unchanged ---
  const roundTrip = JSON.parse(JSON.stringify(exp)) as CarExport;
  for (const i of validateCarExport(roundTrip)) {
    issues.push(issue('car', id, 'import', `round trip: ${i.code}: ${i.message}`));
  }
  if (JSON.stringify(roundTrip) !== JSON.stringify(exp)) {
    issues.push(issue('car', id, 'import', 'export changed after a JSON round trip'));
  }

  return issues;
}

/**
 * Check one route against the template. Pure: works on a spec that is not
 * in the catalogue, which is how imported routes are tested.
 */
export function checkRoute(spec: TrackSpec, data: RouteData = buildRouteData(spec)): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const id = spec.id ?? '';
  if (!ID_PATTERN.test(id)) issues.push(issue('route', id, 'version', `malformed id "${id}"`));
  if (!spec.name?.trim()) issues.push(issue('route', id, 'version', 'route has no name'));
  if (!spec.location?.trim()) issues.push(issue('route', id, 'version', 'route has no location'));

  for (const i of validateRouteData(data)) {
    issues.push(issue('route', id, routeAreaFor(i.code), `${i.code}: ${i.message}`));
  }

  // --- scale ---
  if (!inRange(data.lengthM, ROUTE_SCALE.lengthM)) {
    issues.push(issue('route', id, 'scale', `length ${data.lengthM.toFixed(0)} m outside ${ROUTE_SCALE.lengthM.join('..')}`));
  }
  if (!inRange(data.widthM, ROUTE_SCALE.widthM)) {
    issues.push(issue('route', id, 'scale', `width ${data.widthM} m outside ${ROUTE_SCALE.widthM.join('..')}`));
  }
  if (!inRange(spec.laps, ROUTE_SCALE.laps)) {
    issues.push(issue('route', id, 'scale', `laps ${spec.laps} outside ${ROUTE_SCALE.laps.join('..')}`));
  }
  if (!inRange(spec.points.length, ROUTE_SCALE.controlPoints)) {
    issues.push(issue('route', id, 'scale', `${spec.points.length} control points outside ${ROUTE_SCALE.controlPoints.join('..')}`));
  }
  if (data.samples.length < ROUTE_SCALE.minSamples) {
    issues.push(issue('route', id, 'scale', `${data.samples.length} samples < ${ROUTE_SCALE.minSamples}`));
  }
  for (const p of spec.points) {
    if (p.length !== 3 || !p.every(Number.isFinite)) {
      issues.push(issue('route', id, 'scale', 'control point is not a finite [x, y, z]'));
      break;
    }
  }

  // --- materials (theme) ---
  const t = spec.theme;
  for (const key of ['sky', 'skyLow', 'fog', 'ground', 'groundAlt', 'road', 'kerbA', 'kerbB', 'rail', 'accentLight', 'grandstand'] as const) {
    if (!isHexColor(t[key])) issues.push(issue('route', id, 'materials', `theme.${key} is not a 0xRRGGBB colour`));
  }
  if (!DECOR_FAMILIES.includes(t.decor)) {
    issues.push(issue('route', id, 'materials', `unknown decor family "${t.decor}"`));
  }
  if (!(t.fogDensity > 0) || t.fogDensity > ROUTE_SCALE.maxFogDensity) {
    issues.push(issue('route', id, 'materials', `fog density ${t.fogDensity} outside 0..${ROUTE_SCALE.maxFogDensity}`));
  }
  if (typeof t.night !== 'boolean') {
    issues.push(issue('route', id, 'materials', 'theme.night must be a boolean'));
  }

  // --- collision: grid and recovery clearances ---
  const halfWidth = data.boundaries.halfWidthM;
  for (const slot of data.gridSlots) {
    if (Math.abs(slot.lateralM) > halfWidth) {
      issues.push(issue('route', id, 'collision', `grid slot ${slot.slot} lateral ${slot.lateralM.toFixed(2)} m is off the road`));
    }
  }
  if (data.recoveryPoints.length < 8) {
    issues.push(issue('route', id, 'collision', `${data.recoveryPoints.length} recovery points < 8`));
  }

  // --- import: the route data must survive a JSON round trip ---
  const roundTrip = JSON.parse(JSON.stringify(data)) as RouteData;
  for (const i of validateRouteData(roundTrip)) {
    issues.push(issue('route', id, 'import', `round trip: ${i.code}: ${i.message}`));
  }

  return issues;
}

/**
 * Full template audit of the live content: per-car and per-route checks
 * plus catalogue, package and licence checks.
 */
export function auditContentTemplate(
  cars: readonly CarSpec[] = CARS,
  tracks: readonly TrackSpec[] = TRACKS,
): TemplateReport {
  const issues: TemplateIssue[] = [];

  const carIds = new Set<string>();
  for (const car of cars) {
    if (carIds.has(car.id)) issues.push(issue('car', car.id, 'import', 'duplicate car id'));
    carIds.add(car.id);
    issues.push(...checkCar(car));
  }
  const routeIds = new Set<string>();
  for (const track of tracks) {
    if (routeIds.has(track.id)) issues.push(issue('route', track.id, 'import', 'duplicate route id'));
    routeIds.add(track.id);
    issues.push(...checkRoute(track));
  }

  // --- versions: the live catalogue lists exactly these routes ---
  if (TRACK_CATALOGUE.version < 1) {
    issues.push(issue('catalogue', 'track-catalogue', 'version', `catalogue version ${TRACK_CATALOGUE.version}`));
  }
  for (const track of tracks) {
    if (!isCatalogueTrack(track.id)) {
      issues.push(issue('route', track.id, 'version', 'route is missing from the track catalogue'));
    }
  }

  // --- licence: provenance covers models and textures, nothing blocks release ---
  for (const problem of validateProvenance(PROVENANCE)) {
    issues.push(issue('catalogue', 'provenance', 'licence', problem));
  }
  for (const blocker of releaseBlockers(PROVENANCE)) {
    issues.push(issue('catalogue', blocker.id, 'licence', `unknown source blocks release (${blocker.kind})`));
  }
  for (const kind of ['model', 'texture'] as const) {
    if (!PROVENANCE.some((e) => e.kind === kind && e.distribute)) {
      issues.push(issue('catalogue', kind, 'licence', `no distributable ${kind} entry`));
    }
  }

  // --- import: every package installs with a matching hash, and the new
  // content really reaches the loader payloads ---
  const { store, packages } = bootPackages();
  for (const pkg of packages) {
    const status = store.status(pkg.manifest.id);
    if (status !== 'ok') {
      issues.push(issue('catalogue', pkg.manifest.id, 'import', `package status ${status}`));
    }
  }
  if (!store.canBoot()) issues.push(issue('catalogue', 'starter', 'import', 'starter package cannot boot'));

  const garage = packages.find((p) => p.manifest.id === 'garage');
  if (garage) {
    const payload = JSON.parse(garage.json) as { cars: { carId: string }[] };
    const exported = new Set(payload.cars.map((c) => c.carId));
    for (const car of cars) {
      if (!exported.has(car.id)) issues.push(issue('car', car.id, 'import', 'car missing from the garage package'));
    }
  }
  const locations = packages.find((p) => p.manifest.id === 'locations');
  if (locations) {
    const payload = JSON.parse(locations.json) as { tracks: { id: string }[] };
    const exported = new Set(payload.tracks.map((t) => t.id));
    for (const track of tracks) {
      if (!exported.has(track.id)) issues.push(issue('route', track.id, 'import', 'route missing from the locations package'));
    }
  }

  return { version: CONTENT_TEMPLATE_VERSION, cars: cars.length, routes: tracks.length, issues };
}
