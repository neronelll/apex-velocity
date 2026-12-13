import { describe, expect, it } from 'vitest';
import {
  PACKAGE_MANIFEST_VERSION,
  PackageStore,
  bootPackages,
  buildPackages,
  canonicalJson,
  contentHash,
  type PackagePayload,
} from '../src/data/packages';

function corrupt(p: PackagePayload): PackagePayload {
  // Same declared hash, damaged payload bytes.
  return { manifest: p.manifest, json: p.json.slice(0, -3) + 'XXX' };
}

describe('07.05 loading packages', () => {
  it('boot needs only the starter package; garage/locations are separate', () => {
    const packages = buildPackages();
    const store = new PackageStore();
    const starter = packages.find((p) => p.manifest.id === 'starter')!;
    expect(store.install(starter)).toBe('ok');
    expect(store.canBoot()).toBe(true);
    // Not installed yet: the garage is simply not there at boot.
    expect(store.status('garage')).toBe('missing');
    expect(store.status('locations')).toBe('missing');
    expect(store.get('garage')).toBeUndefined();
  });

  it('manifests carry size, hash, version, dependencies and fallback', () => {
    const { packages } = bootPackages();
    expect(packages).toHaveLength(3);
    for (const p of packages) {
      expect(p.manifest.version).toBe(PACKAGE_MANIFEST_VERSION);
      expect(p.manifest.sizeBytes).toBe(p.json.length);
      expect(p.manifest.hash).toBe(contentHash(p.json));
      expect(Array.isArray(p.manifest.dependencies)).toBe(true);
    }
    const garage = packages.find((p) => p.manifest.id === 'garage')!.manifest;
    expect(garage.dependencies).toEqual(['starter']);
    expect(garage.fallback).toBe('procedural');
  });

  it('a package loads only after its dependencies', () => {
    const packages = buildPackages();
    const store = new PackageStore();
    const garage = packages.find((p) => p.manifest.id === 'garage')!;
    expect(store.install(garage)).toBe('dependency-missing');
    const starter = packages.find((p) => p.manifest.id === 'starter')!;
    expect(store.install(starter)).toBe('ok');
    expect(store.install(garage)).toBe('ok');
  });

  it('a corrupt package is dropped alone; the previous good copy stays', () => {
    const { store, packages } = bootPackages();
    const garage = packages.find((p) => p.manifest.id === 'garage')!;
    // Install a newer good build (different description -> different hash).
    const v2: PackagePayload = {
      manifest: { ...garage.manifest, hash: contentHash((garage.json + ' ') ), sizeBytes: garage.json.length + 1 },
      json: garage.json + ' ',
    };
    expect(store.install(v2)).toBe('ok');
    expect(store.previousGood('garage')?.manifest.hash).toBe(garage.manifest.hash);
    // Corrupt update: rejected, active package untouched.
    expect(store.install(corrupt(v2))).toBe('corrupt');
    expect(store.get('garage')?.manifest.hash).toBe(v2.manifest.hash);
    // Drop the current one: previous good becomes active again.
    const restored = store.drop('garage');
    expect(restored?.manifest.hash).toBe(garage.manifest.hash);
    expect(store.status('garage')).toBe('ok');
    // Starter is unaffected throughout.
    expect(store.canBoot()).toBe(true);
  });

  it('hashing is deterministic and canonical key order is stable', () => {
    expect(contentHash('apex')).toBe(contentHash('apex'));
    expect(contentHash('apex')).not.toBe(contentHash('apex '));
    expect(canonicalJson({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
  });
});
