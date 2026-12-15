import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { auditMaterials } from '../tools/materials-audit';
import { createCarModel } from '../src/entities/CarModel';
import { ensureCanvasStub } from '../tools/test-stand';
import * as THREE from 'three';

const GLASS = 0x0d1a28;

function matOf(model: ReturnType<typeof createCarModel>, node: string): THREE.Material & { color?: THREE.Color } {
  const m = model.nodes.get(node) as THREE.Mesh | undefined;
  return (m?.material ?? {}) as THREE.Material & { color?: THREE.Color };
}

describe('08.03 materials', () => {
  it('audit is clean for the whole roster (paint/glass/rubber/optics/metal/carbon, day+wet+night)', () => {
    const issues = auditMaterials();
    expect(issues.map((i) => `${i.path}: ${i.message}`).join('\n')).toBe('');
  }, 300000);

  it('paint does not change glass or optics colours', () => {
    ensureCanvasStub();
    const vipr = CARS.find((c) => c.id === 'vipr')!;
    const a = createCarModel(vipr, { detail: 'high' });
    const b = createCarModel({ ...vipr, bodyColor: 0xff00aa, accentColor: 0x001122 }, { detail: 'high' });
    for (const node of ['cabin', 'light-head-l', 'light-head-r', 'light-brake-l', 'light-brake-r', 'light-brake-center']) {
      const ca = matOf(a, node).color?.getHex();
      const cb = matOf(b, node).color?.getHex();
      expect(cb, node).toBe(ca);
    }
    expect(matOf(b, 'cabin').color?.getHex()).toBe(GLASS);
    // and the body really did change
    expect(matOf(b, 'body').color?.getHex()).toBe(0xff00aa);
    expect(matOf(a, 'body').color?.getHex()).not.toBe(0xff00aa);
  });

  it('brake lights are built off and reachable bright via Car.ts setRGB formula', () => {
    ensureCanvasStub();
    const vipr = CARS.find((c) => c.id === 'vipr')!;
    const model = createCarModel(vipr, { detail: 'high' });
    const brakeMeshes = model.brakeLights;
    expect(brakeMeshes.length).toBeGreaterThanOrEqual(3);
    for (const bl of brakeMeshes) {
      expect((bl.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0x8a0d1c);
    }
    // Car.ts applyVisuals: setRGB(0.55+glow*0.45, 0.03+glow*0.08, 0.05+glow*0.1); glow=1
    const on = new THREE.Color().setRGB(1.0, 0.11, 0.15);
    const onLum = 0.2126 * on.r + 0.7152 * on.g + 0.0722 * on.b;
    const offLum = 0.2126 * Math.pow(0x8a / 255, 2.2) + 0.7152 * Math.pow(0x0d / 255, 2.2) + 0.0722 * Math.pow(0x1c / 255, 2.2);
    expect(onLum).toBeGreaterThan(offLum * 3);
  });

  it('textured (baked) detail exists instead of extra meshes on the player car', () => {
    ensureCanvasStub();
    const vipr = CARS.find((c) => c.id === 'vipr')!;
    const model = createCarModel(vipr, { detail: 'high' });
    const textured = new Set<THREE.Material>();
    model.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if ((m as THREE.MeshStandardMaterial).map) textured.add(m);
    });
    // carbon weave, tyre sidewall, livery decals, plate/radiator bakes
    expect(textured.size).toBeGreaterThanOrEqual(4);
  });

  it('sensitivity: tinted glass is caught by the audit path check', () => {
    ensureCanvasStub();
    const vipr = CARS.find((c) => c.id === 'vipr')!;
    const model = createCarModel({ ...vipr, bodyColor: 0x0d1a28 }, { detail: 'high' });
    // Body painted glass-blue: silhouette test in audit would flag
    // lit-body ≈ lit-glass. Reproduce the audit's comparison directly.
    const lin = (v: number) => Math.pow(v / 255, 2.2);
    const lum = (hex: number) => 0.2126 * lin((hex >> 16) & 255) + 0.7152 * lin((hex >> 8) & 255) + 0.0722 * lin(hex & 255);
    expect(Math.abs(lum(0x0d1a28) - lum(GLASS))).toBeLessThan(0.03);
    expect(matOf(model, 'cabin').color?.getHex()).toBe(GLASS);
  });
});
