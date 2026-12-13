/**
 * Loading packages (07.05): the starter bundle is separate from the
 * garage (cars) and the locations (routes). Every package carries a
 * manifest — size, hash, version, dependencies and a fallback model —
 * and the loader needs only the starter bundle to boot.
 *
 * Integrity is content-addressed: each package payload is hashed
 * (FNV-1a over its canonical JSON). A package whose hash no longer
 * matches is dropped on its own; the previous good copy stays
 * available (`previousGood`).
 */

import { CARS } from './cars';
import { TRACKS } from './tracks';
import { buildCarExport } from './car-export';
import { buildRouteData } from '../world/Route';

export const PACKAGE_MANIFEST_VERSION = 1;

export type PackageId = 'starter' | 'garage' | 'locations';

export interface PackageManifest {
  id: PackageId;
  version: number;
  /** Byte size of the canonical payload JSON. */
  sizeBytes: number;
  /** FNV-1a hex hash of the canonical payload JSON. */
  hash: string;
  /** Packages that must load first. */
  dependencies: PackageId[];
  /** What to do when this package is missing or corrupt. */
  fallback: 'procedural' | 'none';
  description: string;
}

export interface PackagePayload {
  manifest: PackageManifest;
  /** Canonical JSON of the content (sorted keys), the hashed bytes. */
  json: string;
}

/** Deterministic JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** FNV-1a 32-bit hash over the string bytes, as 8 hex chars. */
export function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function makePackage(
  id: PackageId,
  content: unknown,
  dependencies: PackageId[],
  fallback: PackageManifest['fallback'],
  description: string,
): PackagePayload {
  const json = canonicalJson(content);
  return {
    manifest: {
      id,
      version: PACKAGE_MANIFEST_VERSION,
      sizeBytes: json.length,
      hash: contentHash(json),
      dependencies,
      fallback,
      description,
    },
    json,
  };
}

/** Build the three loading packages from the live game data. */
export function buildPackages(): PackagePayload[] {
  const starterContent = {
    game: 'apex-velocity',
    cars: CARS.map((c) => ({ id: c.id, name: c.name, className: c.className })),
  };
  const garageContent = {
    cars: CARS.map((c) => buildCarExport(c)),
  };
  const locationsContent = {
    tracks: TRACKS.map((t) => {
      const route = buildRouteData(t);
      return {
        id: route.id,
        name: route.name,
        location: route.location,
        lengthM: Math.round(route.lengthM),
        zones: route.aiZones.length,
        samples: route.samples.length,
      };
    }),
  };
  return [
    makePackage('starter', starterContent, [], 'none', 'Boot bundle: game id and car roster names.'),
    makePackage('garage', garageContent, ['starter'], 'procedural', 'Car exports (sizes, wheels, cameras, materials) for the garage.'),
    makePackage('locations', locationsContent, ['starter'], 'procedural', 'Route summaries (length, zones, samples) for track select.'),
  ];
}

export interface LoadedPackage {
  id: PackageId;
  /** Previous good copy kept when the current one is corrupt. */
  previousGood?: PackagePayload;
}

export type PackageStatus = 'ok' | 'corrupt' | 'missing' | 'dependency-missing';

/**
 * In-memory package store with the 07.05 rules:
 * - boot needs only `starter`;
 * - a corrupt package is dropped alone, its previous good copy stays;
 * - a package loads only after its dependencies.
 */
export class PackageStore {
  private installed = new Map<PackageId, PackagePayload>();
  private previous = new Map<PackageId, PackagePayload>();

  /** Install a payload; returns its status. A corrupt payload never replaces a good one. */
  install(payload: PackagePayload): PackageStatus {
    const { manifest } = payload;
    if (contentHash(payload.json) !== manifest.hash) {
      return 'corrupt';
    }
    for (const dep of manifest.dependencies) {
      if (!this.installed.has(dep)) return 'dependency-missing';
    }
    const current = this.installed.get(manifest.id);
    if (current && current.manifest.hash !== manifest.hash) {
      this.previous.set(manifest.id, current);
    }
    this.installed.set(manifest.id, payload);
    return 'ok';
  }

  status(id: PackageId): PackageStatus {
    const p = this.installed.get(id);
    if (!p) return 'missing';
    return contentHash(p.json) === p.manifest.hash ? 'ok' : 'corrupt';
  }

  get(id: PackageId): PackagePayload | undefined {
    return this.installed.get(id);
  }

  /** Previous good copy, available when the current install is corrupt/missing. */
  previousGood(id: PackageId): PackagePayload | undefined {
    return this.previous.get(id);
  }

  /** Remove one package only; its previous good copy becomes the active one. */
  drop(id: PackageId): PackagePayload | undefined {
    this.installed.delete(id);
    const prev = this.previous.get(id);
    if (prev) {
      this.installed.set(id, prev);
      this.previous.delete(id);
    }
    return prev;
  }

  /** Packages ready to load now (dependencies installed and hashes good). */
  ready(): PackageId[] {
    return [...this.installed.keys()].filter((id) => this.status(id) === 'ok');
  }

  /** Whether the game can boot: starter present and intact. */
  canBoot(): boolean {
    return this.status('starter') === 'ok';
  }

  manifests(): PackageManifest[] {
    return [...this.installed.values()].map((p) => p.manifest);
  }
}

/** Build all packages and install them in dependency order. */
export function bootPackages(): { store: PackageStore; packages: PackagePayload[] } {
  const packages = buildPackages();
  const store = new PackageStore();
  for (const p of packages) store.install(p);
  return { store, packages };
}
