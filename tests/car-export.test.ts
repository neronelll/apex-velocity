import * as THREE from 'three';

import { describe, expect, it } from 'vitest';
import { CARS, getCar } from '../src/data/cars';
import {
  AXIS_CONVENTION,
  CAR_EXPORT_VERSION,
  buildCarExport,
  validateCarExport,
  validateRoster,
} from '../src/data/car-export';
import { createCarModel } from '../src/entities/CarModel';

// createCarModel draws canvas textures; stub just enough DOM for node.
class FakeCtx {
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 1;
  globalAlpha = 1;
  font = '';
  textAlign = '';
  save() {}
  restore() {}
  translate() {}
  rotate() {}
  scale() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  rect() {}
  arc() {}
  fill() {}
  stroke() {}
  fillRect() {}
  clearRect() {}
  fillText() {}
  drawImage() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
  measureText() {
    return { width: 10 };
  }
  getImageData(x: number, y: number, w: number, h: number) {
    void x; void y;
    return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
  }
  putImageData() {}
  strokeRect() {}
  ellipse() {}
  quadraticCurveTo() {}
  bezierCurveTo() {}
  setTransform() {}
  setLineDash() {}
}
class FakeCanvas {
  width = 0;
  height = 0;
  getContext() {
    return new FakeCtx();
  }
  toDataURL() {
    return '';
  }
}
(globalThis as Record<string, unknown>).document = {
  createElement: (tag: string) => (tag === 'canvas' ? new FakeCanvas() : {}),
};

describe('07.03 standard car export', () => {
  it('the whole roster honours the contract, in metres with fixed axes', () => {
    expect(validateRoster()).toEqual([]);
    for (const car of CARS) {
      const exp = buildCarExport(car);
      expect(exp.version).toBe(CAR_EXPORT_VERSION);
      expect(exp.units).toBe('metres');
      expect(exp.axes).toBe(AXIS_CONVENTION);
      expect(exp.proceduralFallback).toBe(true);
      // Shape stores half-extents; the export stores full sizes.
      expect(exp.sizeM.length).toBeCloseTo(car.shape.length * 2, 6);
      expect(exp.sizeM.width).toBeCloseTo(car.shape.width * 2, 6);
      expect(exp.sizeM.height).toBeCloseTo(car.shape.height * 2, 6);
    }
  });

  it('wheels, cameras, materials and LODs follow the contract', () => {
    const exp = buildCarExport(getCar('vipr'));
    expect(exp.wheels.map((w) => w.name)).toEqual(['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr']);
    expect(exp.wheels.filter((w) => w.axle === 'front')).toHaveLength(2);
    for (const w of exp.wheels) {
      expect(Math.abs(w.position.x)).toBeLessThanOrEqual(exp.sizeM.width / 2);
      expect(w.radiusM).toBe(getCar('vipr').shape.wheelRadius);
      expect(w.travelM).toBeGreaterThan(0);
    }
    expect(exp.cameras.map((c) => c.name).sort()).toEqual(['chase', 'cockpit', 'hood', 'orbit']);
    for (const m of exp.materials) {
      expect(m.roughness).toBeGreaterThanOrEqual(0);
      expect(m.roughness).toBeLessThanOrEqual(1);
    }
    expect(exp.lods.map((l) => l.level).sort()).toEqual(['far', 'high', 'low']);
    expect(exp.collider.sizeM.x).toBeCloseTo(exp.sizeM.width, 6);
    expect(exp.collider.sizeM.z).toBeCloseTo(exp.sizeM.length, 6);
  });

  it('garage (high) and track (low) builds share sizes and named nodes', () => {
    const spec = getCar('vipr');
    const hi = createCarModel(spec, { detail: 'high' });
    const lo = createCarModel(spec, { detail: 'low' });
    // Same export contract in both contexts.
    expect(hi.exportSpec).toEqual(lo.exportSpec);
    expect(validateCarExport(hi.exportSpec)).toEqual([]);
    // Wheels, lights and livery nodes exist by name in both builds.
    for (const model of [hi, lo]) {
      for (const name of ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr']) {
        const node = model.nodes.get(name);
        expect(node, name).toBeDefined();
        expect(node!.name).toBe(name);
      }
      expect(model.nodes.get('light-brake-l')).toBeDefined();
      expect(model.nodes.get('light-brake-r')).toBeDefined();
      expect(model.nodes.get('light-head-l')).toBeDefined();
      expect(model.nodes.get('light-head-r')).toBeDefined();
      expect(model.nodes.get('body')).toBeDefined();
      expect(model.nodes.get('glow')).toBeDefined();
      // Named wheel pivots agree with the export wheel positions.
      const expWheel = model.exportSpec.wheels.find((w) => w.name === 'wheel-fl')!;
      const fl = model.nodes.get('wheel-fl')!;
      expect(Math.abs(fl.position.z - expWheel.position.z)).toBeLessThan(0.35);
      expect(fl.position.y).toBeCloseTo(expWheel.position.y, 1);
    }
    // Physical extents of the built group match the export size.
    const box = new THREE.Box3().setFromObject(hi.group);
    const size = box.getSize(new THREE.Vector3());
    expect(size.z).toBeLessThanOrEqual(hi.exportSpec.sizeM.length * 1.15);
    expect(size.x).toBeLessThanOrEqual(hi.exportSpec.sizeM.width * 1.2);
  });

  it('validator rejects a broken export', () => {
    const exp = buildCarExport(getCar('vipr'));
    const bad = {
      ...exp,
      sizeM: { length: -1, width: exp.sizeM.width, height: exp.sizeM.height },
      wheels: [...exp.wheels, exp.wheels[0]],
      cameras: [
        ...exp.cameras,
        { name: 'chase' as const, position: { x: 0, y: 0.05, z: 0 }, lookAt: { x: 0, y: 0, z: 0 } },
      ],
      materials: [...exp.materials, { role: 'mystery' as never, color: 0, roughness: 0.5, metalness: 0 }],
      version: 99,
    };
    const codes = validateCarExport(bad).map((i) => i.code);
    expect(codes).toContain('incompatible-version');
    expect(codes).toContain('negative-size');
    expect(codes).toContain('duplicate');
    expect(codes).toContain('camera-inside-body');
    expect(codes).toContain('unknown-material');
  });
});
