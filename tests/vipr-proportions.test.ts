import { describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { buildCarExport } from '../src/data/car-export';
import { blueprintSvg, proportionPassport } from '../tools/vipr-blueprint';

/** Rasterise an SVG path-ish check without a browser: count filled shapes. */
function svgStats(svg: string): { fills: number; texts: number } {
  return {
    fills: (svg.match(/fill="#c6ff2e"/g) ?? []).length,
    texts: (svg.match(/<text/g) ?? []).length,
  };
}

describe('08.01 VIPR proportions', () => {
  it('size comes from the same numbers physics and export use', () => {
    const p = proportionPassport('vipr');
    const spec = getCar('vipr');
    const exp = buildCarExport(spec);

    expect(p.dimensionsM.length).toBeCloseTo(spec.shape.length * 2, 6);
    expect(p.dimensionsM.width).toBeCloseTo(spec.shape.width * 2, 6);
    expect(p.dimensionsM.height).toBeCloseTo(spec.shape.height * 2, 6);
    expect(p.dimensionsM.length).toBeCloseTo(exp.sizeM.length, 6);
    expect(p.dimensionsM.width).toBeCloseTo(exp.sizeM.width, 6);
    expect(p.dimensionsM.height).toBeCloseTo(exp.sizeM.height, 6);
    expect(p.dimensionsM.wheelRadius).toBeCloseTo(spec.shape.wheelRadius, 6);
    // Wheelbase from the export axles — the bicycle model split.
    const frontZ = exp.wheels.find((w) => w.axle === 'front')!.position.z;
    const rearZ = exp.wheels.find((w) => w.axle === 'rear')!.position.z;
    expect(p.dimensionsM.wheelbase).toBeCloseTo(frontZ - rearZ, 6);
    expect(p.massBalanceRearShare).toBeCloseTo(frontZ / (frontZ - rearZ), 6);
    // Overhangs add up to the length.
    expect(p.overhangsM.front + p.overhangsM.rear + p.dimensionsM.wheelbase).toBeCloseTo(p.dimensionsM.length, 6);
    // Track (centre-to-centre) from the export wheels.
    expect(p.trackM).toBeCloseTo(Math.abs(exp.wheels[0].position.x) * 2, 6);
  });

  it('four orthographic sketches are drawn with dimension lines', () => {
    const p = proportionPassport('vipr');
    const svg = blueprintSvg(p);
    for (const label of ['SIDE', 'FRONT', 'TOP', 'REAR']) {
      expect(svg).toContain(`>${label}<`);
    }
    expect(svg).toContain(`${p.dimensionsM.length.toFixed(2)} m`);
    expect(svg).toContain(`${p.dimensionsM.width.toFixed(2)} m`);
    expect(svg).toContain(`${p.dimensionsM.height.toFixed(2)}`);
    expect(svg).toContain('wheelbase');
    const st = svgStats(svg);
    // Four body silhouettes filled with the body colour.
    expect(st.fills).toBe(5); // 4 silhouettes + glow swatch
    expect(st.texts).toBeGreaterThanOrEqual(10);
  });

  it('silhouette stays recognisable at phone scale (48 px)', () => {
    const p = proportionPassport('vipr');
    const svg = blueprintSvg(p);
    // Side view geometry at any scale: wheel diameter is a large share
    // of height, cabin is a distinct hump above the beltline — the two
    // features the human eye reads at 48 px.
    const wheelShare = (p.dimensionsM.wheelRadius * 2) / p.dimensionsM.height;
    expect(wheelShare).toBeGreaterThan(0.6);
    expect(wheelShare).toBeLessThan(0.85);
    const cabinRise = (p.cabinM.height - p.dimensionsM.height * 0.62) / p.dimensionsM.height;
    expect(cabinRise).toBeGreaterThan(0.15);
    // Cabin sits near the middle of the wheelbase (mass balance near 50%).
    expect(p.massBalanceRearShare).toBeGreaterThan(0.4);
    expect(p.massBalanceRearShare).toBeLessThan(0.6);
    expect(p.cabinM.offset).toBeGreaterThan(-0.6);
    expect(p.cabinM.offset).toBeLessThan(0.6);
    // SVG really contains wheels drawn as circles and a cabin block.
    expect((svg.match(/<circle/g) ?? []).length).toBe(6); // side 2 + front 2 + rear 2
  });

  it('light signature is fixed in the passport', () => {
    const p = proportionPassport('vipr');
    expect(p.lightSignature.head.color).toBe('#eaf4ff');
    expect(p.lightSignature.brake.color).toBe('#ff1e3c');
    expect(p.lightSignature.glow.color).toBe('#c6ff2e');
    // Headlights at the front, brake bar at the rear.
    expect(p.lightSignature.head.position[2]).toBeGreaterThan(p.dimensionsM.length * 0.4);
    expect(p.lightSignature.brake.position[2]).toBeLessThan(-p.dimensionsM.length * 0.4);
  });
});
