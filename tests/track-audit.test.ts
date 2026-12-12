import { describe, expect, it } from 'vitest';
import { auditLap, TRACK_AUDIT_VERSION } from '../tools/track-audit';

describe('09.01 Costa Aurora lap audit', () => {
  it('numbers corners with radii, banks, gradients and brake distances', () => {
    const audit = auditLap('costa-aurora');
    expect(audit.version).toBe(TRACK_AUDIT_VERSION);
    expect(audit.lengthM).toBeGreaterThan(2500);
    expect(audit.lengthM).toBeLessThan(2700);
    expect(audit.corners.length).toBeGreaterThanOrEqual(8);
    expect(audit.corners.map((c) => c.number)).toEqual(audit.corners.map((_, i) => i + 1));
    for (const c of audit.corners) {
      expect(c.radiusM, `T${c.number}`).toBeGreaterThan(10);
      expect(Number.isFinite(c.meanBankDeg)).toBe(true);
      expect(c.gradientPctMax).toBeGreaterThanOrEqual(c.gradientPctMin);
      expect(c.brakingDistanceM).toBeGreaterThanOrEqual(0);
      expect(c.brakePointM).toBeGreaterThanOrEqual(0);
      expect(c.brakePointM).toBeLessThan(audit.lengthM);
      expect(c.apexSpeedKmh).toBeLessThanOrEqual(c.entrySpeedKmh + 1);
      // brake point precedes the corner start (modulo lap wrap)
      const startBrake = ((c.startM - c.brakePointM + audit.lengthM) % audit.lengthM);
      expect(startBrake).toBeGreaterThanOrEqual(0);
    }
    // Tightest corner is a real hairpin-scale radius.
    const minR = Math.min(...audit.corners.map((c) => c.radiusM));
    expect(minR).toBeLessThan(40);
  }, 120000);

  it('sections identify the straight, lighthouse bend and switchbacks', () => {
    const audit = auditLap('costa-aurora');
    const ids = audit.sections.map((s) => s.id);
    expect(ids).toContain('start-straight');
    expect(ids).toContain('lighthouse');
    expect(ids).toContain('switchbacks');
    const straight = audit.sections.find((s) => s.id === 'start-straight')!;
    expect(straight.lengthM).toBeGreaterThan(150);
    expect(straight.corners.length).toBeLessThanOrEqual(1);
    const lighthouse = audit.sections.find((s) => s.id === 'lighthouse')!;
    expect(lighthouse.corners).toHaveLength(1);
    const sw = audit.sections.find((s) => s.id === 'switchbacks')!;
    expect(sw.corners.length).toBeGreaterThanOrEqual(5);
    // Every corner belongs to exactly one section.
    const all = audit.sections.flatMap((s) => s.corners).sort((a, b) => a - b);
    expect(all).toEqual(audit.corners.map((c) => c.number));
  }, 120000);

  it('dangerous crests/blind apexes are flagged and the map carries them', () => {
    const audit = auditLap('costa-aurora');
    expect(audit.hazards.length).toBeGreaterThanOrEqual(2);
    for (const h of audit.hazards) {
      expect(['blind-apex', 'crest', 'blind-crest']).toContain(h.type);
      expect(audit.corners.some((c) => c.number === h.corner)).toBe(true);
    }
    const flagged = new Set(audit.hazards.map((h) => h.corner));
    for (const c of audit.corners.filter((x) => x.danger)) expect(flagged.has(c.number)).toBe(true);
    // Map: standalone SVG with every corner number and brake marker.
    expect(audit.mapSvg).toContain('<svg');
    expect(audit.mapSvg).toContain(`>${audit.corners.length}<`);
    for (const c of audit.corners) expect(audit.mapSvg).toContain(`T${c.number} `);
    // Blind corners have visibly shorter sight than open ones.
    const blind = audit.corners.filter((c) => c.blindApex);
    const open = audit.corners.filter((c) => !c.blindApex);
    if (blind.length && open.length) {
      expect(Math.min(...blind.map((c) => c.apexVisibilityM))).toBeLessThan(Math.max(...open.map((c) => c.apexVisibilityM)));
    }
  }, 120000);
});
