/** 35.02: size/hash/schema checks, interrupted delivery keeps the
 *  live pack, removal frees bytes and never touches the profile. */
import { describe, expect, it } from 'vitest';
import {
  PackageStore, bootPackages, buildPackages, contentHash,
  validatePayload, payloadBytes, PACKAGE_MANIFEST_VERSION,
  type PackagePayload,
} from '../src/data/packages';

function clone(p: PackagePayload, patch: Partial<PackagePayload['manifest']> = {}, json = p.json): PackagePayload {
  const manifest = { ...p.manifest, ...patch, hash: patch.hash ?? contentHash(json), sizeBytes: patch.sizeBytes ?? json.length };
  return { manifest, json };
}

describe('35.02 delivery checks', () => {
  it('hash mismatch is corrupt even at the right size', () => {
    const p = buildPackages()[1];
    const tampered = clone(p, { hash: 'deadbeef' });
    expect(validatePayload(tampered)).toBe('corrupt');
    const store = new PackageStore();
    store.install(buildPackages()[0]);
    expect(store.install(tampered)).toBe('corrupt');
    expect(store.status('garage')).toBe('missing');
  });
  it('declared size mismatch is rejected with its own status', () => {
    const p = buildPackages()[1];
    const wrongSize = clone(p, { sizeBytes: p.json.length + 10 });
    expect(validatePayload(wrongSize)).toBe('size-mismatch');
    const store = new PackageStore();
    store.install(buildPackages()[0]);
    expect(store.install(wrongSize)).toBe('size-mismatch');
    expect(store.status('garage')).toBe('missing');
  });
  it('newer manifest schema is incompatible, older/garbage versions too', () => {
    const p = buildPackages()[1];
    expect(validatePayload(clone(p, { version: PACKAGE_MANIFEST_VERSION + 1 }))).toBe('incompatible');
    expect(validatePayload(clone(p, { version: 0 }))).toBe('incompatible');
    expect(validatePayload(clone(p, { version: 1.5 }))).toBe('incompatible');
    expect(validatePayload(p)).toBe('ok');
  });
  it('payloadBytes counts UTF-8 bytes', () => {
    const p = buildPackages()[0];
    expect(payloadBytes(p)).toBeGreaterThanOrEqual(p.json.length);
    expect(payloadBytes(clone(p, {}, 'Курск'))).toBe(10);
  });
});

describe('35.02 interrupted delivery keeps the working pack', () => {
  it('a batch with one bad member installs nothing', () => {
    const { store, packages } = bootPackages();
    const garage = packages.find((p) => p.manifest.id === 'garage')!;
    const locations = packages.find((p) => p.manifest.id === 'locations')!;
    const goodUpdate = clone(garage, {}, garage.json + ' ');
    const badUpdate = clone(locations, { sizeBytes: 1 });
    const before = store.get('garage')!.manifest.hash;
    const res = store.deliver([goodUpdate, badUpdate]);
    expect(res.ok).toBe(false);
    expect(res.statuses.locations).toBe('size-mismatch');
    // Live packs untouched: the interrupted download kept the working copies.
    expect(store.get('garage')!.manifest.hash).toBe(before);
    expect(store.status('locations')).toBe('ok');
    expect(store.canBoot()).toBe(true);
  });
  it('a clean batch installs atomically and keeps previous good copies', () => {
    const { store, packages } = bootPackages();
    const garage = packages.find((p) => p.manifest.id === 'garage')!;
    const v2 = clone(garage, {}, garage.json + '  ');
    const res = store.deliver([v2]);
    expect(res.ok).toBe(true);
    expect(store.get('garage')!.manifest.hash).toBe(v2.manifest.hash);
    expect(store.previousGood('garage')?.manifest.hash).toBe(garage.manifest.hash);
  });
  it('batch dependencies resolve inside the batch', () => {
    const store = new PackageStore();
    const [starter, garage] = buildPackages();
    const bad = store.deliver([garage, starter]); // garage listed first
    expect(bad.ok).toBe(false);
    expect(bad.statuses.garage).toBe('dependency-missing');
    expect(store.status('starter')).toBe('missing');
    const good = store.deliver([starter, garage]);
    expect(good.ok).toBe(true);
    expect(store.canBoot()).toBe(true);
  });
});

describe('35.02 removal frees space, profile untouched', () => {
  it('usedBytes/removableBytes track the active packs', () => {
    const { store } = bootPackages();
    const total = store.usedBytes();
    expect(total).toBeGreaterThan(0);
    expect(store.removableBytes('garage')).toBeGreaterThan(0);
    expect(store.removableBytes('garage')).toBeLessThan(total);
  });
  it('cannot remove a package installed dependents still need', () => {
    const { store } = bootPackages();
    const refused = store.remove('starter');
    expect(refused.removed).toBe(false);
    expect(refused.blockedBy).toContain('garage');
    expect(store.canBoot()).toBe(true);
    // Leaf package removes cleanly and frees its bytes.
    const before = store.usedBytes();
    const freed = store.removableBytes('locations');
    expect(store.remove('locations').removed).toBe(true);
    expect(store.status('locations')).toBe('missing');
    expect(store.usedBytes()).toBe(before - freed);
    expect(store.canBoot()).toBe(true);
  });
});
