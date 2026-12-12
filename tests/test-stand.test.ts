import { describe, expect, it } from 'vitest';
import { checkPackageIntegrity, runStand } from '../tools/test-stand';
import { bootPackages } from '../src/data/packages';

describe('07.06 verification stand', () => {
  it('one sample (VIPR on Costa) passes the whole stand', () => {
    const report = runStand({ carId: 'vipr', trackId: 'costa-aurora' });
    const failed = report.failures.map((f) => `${f.path}: ${f.message}`);
    expect(failed, failed.join('\n')).toEqual([]);
    expect(report.checks.length).toBeGreaterThanOrEqual(30);
    // The bench really ran: rotation, cameras, day/night, geometry,
    // materials, size, budget, packages.
    const paths = report.checks.map((c) => c.path);
    for (const prefix of [
      'model.turntable',
      'cameras.chase',
      'light.day.sun',
      'light.night.sun',
      'geometry.wheels.wheel-fl',
      'materials.body-color',
      'size.footprint',
      'budget.triangles.high',
      'packages.garage.hash',
    ]) {
      expect(paths).toContain(prefix);
    }
  }, 120000);

  it('broken packages are rejected with exact path and reason', () => {
    const { packages } = bootPackages();
    const garage = packages.find((p) => p.manifest.id === 'garage')!;

    // Tampered payload: hash path names expected vs computed.
    const tampered = { manifest: garage.manifest, json: garage.json.slice(0, -3) + 'XXX' };
    const hashCheck = checkPackageIntegrity(tampered).find((c) => c.path === 'packages.garage.hash')!;
    expect(hashCheck.ok).toBe(false);
    expect(hashCheck.message).toContain('expected');
    expect(hashCheck.message).toContain('computed');

    // Tampered size in the manifest.
    const badSize = {
      manifest: { ...garage.manifest, sizeBytes: garage.manifest.sizeBytes + 10 },
      json: garage.json,
    };
    const sizeCheck = checkPackageIntegrity(badSize).find((c) => c.path === 'packages.garage.size')!;
    expect(sizeCheck.ok).toBe(false);
    expect(sizeCheck.message).toContain(`${garage.manifest.sizeBytes + 10}`);
    expect(sizeCheck.message).toContain(`${garage.json.length}`);

    // Future version.
    const badVersion = {
      manifest: { ...garage.manifest, version: 99 },
      json: garage.json,
    };
    const verCheck = checkPackageIntegrity(badVersion).find((c) => c.path === 'packages.garage.version')!;
    expect(verCheck.ok).toBe(false);
    expect(verCheck.message).toContain('99');
  });
});
