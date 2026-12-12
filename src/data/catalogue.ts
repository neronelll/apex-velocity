/**
 * Content catalogue (07.01): every piece of game content is described
 * by a versioned package with a permanent id.
 *
 * Packages:
 * - car: the vehicle identity (name/class) + links to its physics
 *   profile, 3D model recipe and default livery.
 * - physics: the simulation-driving numbers (top speed, accel, grip...).
 * - model: the procedural shape recipe.
 * - livery: body/accent colours and engine tone.
 * - location: a place (name + theme) that routes belong to.
 * - route: a circuit spec living at a location.
 * - event: a championship/series definition referencing routes.
 *
 * `validateCatalogue` rejects duplicate ids, missing references,
 * negative parameters and incompatible package versions. The live
 * game data (CARS/TRACKS) is projected into packages by
 * `buildCatalogue` so the validator always checks the real content.
 */

import { CARS } from './cars';
import { TRACKS, TRACK_CATALOGUE_VERSION } from './tracks';
import type { CarSpec, TrackSpec } from '../types';

export const CATALOGUE_SCHEMA_VERSION = 1;

export type PackageKind = 'car' | 'physics' | 'model' | 'livery' | 'location' | 'route' | 'event';

export interface Package {
  kind: PackageKind;
  /** Permanent id, unique across the whole catalogue. */
  id: string;
  /** Package schema version this entry was authored against. */
  version: number;
  /** Name shown in game / docs. */
  name: string;
  /** Referenced package ids (must exist in the catalogue). */
  refs: string[];
  /** Numeric parameters that must all be finite and >= 0. */
  params: Record<string, number>;
}

export interface Catalogue {
  schemaVersion: number;
  packages: Package[];
}

export type IssueCode =
  | 'duplicate-id'
  | 'missing-ref'
  | 'negative-param'
  | 'nonfinite-param'
  | 'incompatible-version'
  | 'bad-schema';

export interface CatalogueIssue {
  code: IssueCode;
  /** Package id the issue belongs to ('' for catalogue-level issues). */
  id: string;
  message: string;
}

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

function carPhysics(car: CarSpec): Package {
  return {
    kind: 'physics',
    id: `${car.id}-physics`,
    version: 1,
    name: `${car.name} physics`,
    refs: [],
    params: {
      topSpeed: car.topSpeed,
      accel: car.accel,
      grip: car.grip,
      steerRate: car.steerRate,
      brake: car.brake,
      mass: car.mass,
    },
  };
}

function carModel(car: CarSpec): Package {
  return {
    kind: 'model',
    id: `${car.id}-model`,
    version: 1,
    name: `${car.name} model`,
    refs: [],
    params: {
      length: car.shape.length,
      width: car.shape.width,
      height: car.shape.height,
      cabinLength: car.shape.cabinLength,
      cabinHeight: car.shape.cabinHeight,
      cabinOffset: car.shape.cabinOffset < 0 ? 0 : car.shape.cabinOffset,
      wheelRadius: car.shape.wheelRadius,
      spoilerHeight: car.shape.spoilerHeight,
      blockiness: car.shape.blockiness,
      wheelbase: car.shape.wheelbase ?? 2.9,
    },
  };
}

function carLivery(car: CarSpec): Package {
  return {
    kind: 'livery',
    id: `${car.id}-livery`,
    version: 1,
    name: `${car.name} livery`,
    refs: [],
    params: {
      bodyColor: car.bodyColor,
      accentColor: car.accentColor,
      tone: car.tone,
      ratingSpeed: car.rating.speed,
      ratingAccel: car.rating.accel,
      ratingHandling: car.rating.handling,
      ratingBrakes: car.rating.brakes,
    },
  };
}

function carPackage(car: CarSpec): Package {
  return {
    kind: 'car',
    id: car.id,
    version: 1,
    name: car.name,
    refs: [`${car.id}-physics`, `${car.id}-model`, `${car.id}-livery`],
    params: {},
  };
}

function locationId(track: TrackSpec): string {
  // One location package per track theme decor + night/wet variant:
  // tracks sharing a location string share the package.
  const slug = track.location.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `loc-${slug}`;
}

function routePackage(track: TrackSpec): Package {
  return {
    kind: 'route',
    id: track.id,
    version: TRACK_CATALOGUE_VERSION,
    name: track.name,
    refs: [locationId(track)],
    params: {
      width: track.width,
      laps: track.laps,
      pointCount: track.points.length,
    },
  };
}

function locationPackage(track: TrackSpec): Package {
  const t = track.theme;
  return {
    kind: 'location',
    id: locationId(track),
    version: 1,
    name: track.location,
    refs: [],
    params: {
      fogDensity: t.fogDensity,
      sunElevation: t.sunElevation,
      sunAzimuth: t.sunAzimuth < 0 ? 0 : t.sunAzimuth,
      night: t.night ? 1 : 0,
      wet: t.wet ? 1 : 0,
    },
  };
}

/** Project the live game data into catalogue packages. */
export function buildCatalogue(cars: readonly CarSpec[] = CARS, tracks: readonly TrackSpec[] = TRACKS): Catalogue {
  const packages: Package[] = [];
  for (const car of cars) {
    packages.push(carPackage(car), carPhysics(car), carModel(car), carLivery(car));
  }
  const locations = new Map<string, Package>();
  for (const track of tracks) {
    const loc = locationPackage(track);
    if (!locations.has(loc.id)) locations.set(loc.id, loc);
    packages.push(routePackage(track));
  }
  packages.push(...locations.values());
  packages.push({
    kind: 'event',
    id: 'grand-slam',
    version: TRACK_CATALOGUE_VERSION,
    name: 'GRAND SLAM',
    refs: tracks.map((t) => t.id),
    params: {},
  });
  return { schemaVersion: CATALOGUE_SCHEMA_VERSION, packages };
}

/**
 * Validate a catalogue. Returns every issue found; an empty list means
 * the catalogue is sound. Rules:
 * - schemaVersion must equal CATALOGUE_SCHEMA_VERSION (older schemas
 *   are migrated by the loader, newer ones are incompatible);
 * - ids are permanent, well-formed and unique across ALL kinds;
 * - every ref must resolve to an existing package;
 * - every numeric param must be finite and >= 0;
 * - package versions must be positive integers; the route/event
 *   packages must match the track catalogue version they were built
 *   against (TRACK_CATALOGUE_VERSION passed in).
 */
export function validateCatalogue(
  catalogue: Catalogue,
  opts: { expectedTrackCatalogueVersion?: number } = {},
): CatalogueIssue[] {
  const issues: CatalogueIssue[] = [];
  const expectedTrackVersion = opts.expectedTrackCatalogueVersion ?? TRACK_CATALOGUE_VERSION;

  if (!catalogue || typeof catalogue !== 'object') {
    return [{ code: 'bad-schema', id: '', message: 'catalogue is not an object' }];
  }
  if (catalogue.schemaVersion !== CATALOGUE_SCHEMA_VERSION) {
    issues.push({
      code: 'incompatible-version',
      id: '',
      message: `schemaVersion ${catalogue.schemaVersion} != ${CATALOGUE_SCHEMA_VERSION}`,
    });
  }
  if (!Array.isArray(catalogue.packages)) {
    issues.push({ code: 'bad-schema', id: '', message: 'packages is not an array' });
    return issues;
  }

  const byId = new Map<string, Package>();
  for (const pkg of catalogue.packages) {
    if (!pkg || typeof pkg !== 'object') {
      issues.push({ code: 'bad-schema', id: '', message: 'package is not an object' });
      continue;
    }
    if (!ID_PATTERN.test(pkg.id ?? '')) {
      issues.push({ code: 'bad-schema', id: pkg.id ?? '', message: `malformed id "${pkg.id ?? ''}"` });
    }
    if (byId.has(pkg.id)) {
      issues.push({ code: 'duplicate-id', id: pkg.id, message: `duplicate package id "${pkg.id}"` });
    } else {
      byId.set(pkg.id, pkg);
    }
    if (!Number.isInteger(pkg.version) || pkg.version < 1) {
      issues.push({ code: 'incompatible-version', id: pkg.id, message: `bad version ${pkg.version}` });
    }
    if ((pkg.kind === 'route' || pkg.kind === 'event') && pkg.version !== expectedTrackVersion) {
      issues.push({
        code: 'incompatible-version',
        id: pkg.id,
        message: `${pkg.kind} version ${pkg.version} != track catalogue ${expectedTrackVersion}`,
      });
    }
    for (const [key, value] of Object.entries(pkg.params ?? {})) {
      if (!Number.isFinite(value)) {
        issues.push({ code: 'nonfinite-param', id: pkg.id, message: `${key} is not finite (${value})` });
      } else if (value < 0) {
        issues.push({ code: 'negative-param', id: pkg.id, message: `${key} is negative (${value})` });
      }
    }
  }

  for (const pkg of catalogue.packages) {
    if (!pkg || typeof pkg !== 'object') continue;
    for (const ref of pkg.refs ?? []) {
      if (!byId.has(ref)) {
        issues.push({ code: 'missing-ref', id: pkg.id, message: `"${pkg.id}" references missing "${ref}"` });
      }
    }
  }
  return issues;
}

/** Live catalogue built from the current game data. */
export const CATALOGUE: Catalogue = buildCatalogue();

/** Package lookup by kind + permanent id. */
export function getPackage(id: string, catalogue: Catalogue = CATALOGUE): Package | undefined {
  return catalogue.packages.find((p) => p.id === id);
}
