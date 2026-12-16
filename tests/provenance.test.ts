import { describe, expect, it } from 'vitest';
import {
  PROVENANCE,
  releaseBlockers,
  validateProvenance,
  attributionNotice,
  type ProvenanceEntry,
} from '../src/data/provenance';

function clone(entries: ProvenanceEntry[]): ProvenanceEntry[] {
  return JSON.parse(JSON.stringify(entries)) as ProvenanceEntry[];
}

describe('07.02 provenance registry', () => {
  it('the live registry validates clean and covers all six kinds', () => {
    expect(validateProvenance()).toEqual([]);
    const kinds = new Set(PROVENANCE.map((e) => e.kind));
    expect([...kinds].sort()).toEqual(['code', 'font', 'logo', 'model', 'sound', 'texture']);
  });

  it('own work is the default; third parties carry attribution', () => {
    const originals = PROVENANCE.filter((e) => e.kind !== 'font' && e.id !== 'three-js');
    for (const e of originals) {
      expect(e.basis).toBe('original');
      expect(e.author).toMatch(/project team/i);
    }
    const notices = attributionNotice();
    // Orbitron + Rajdhani (OFL) and three.js (MIT) must appear.
    expect(notices.length).toBeGreaterThanOrEqual(3);
    expect(notices.some((n) => n.includes('Orbitron'))).toBe(true);
    expect(notices.some((n) => n.includes('three.js'))).toBe(true);
  });

  it('an unknown source blocks the release', () => {
    const entries = clone(PROVENANCE);
    entries.push({
      id: 'mystery-texture',
      kind: 'texture',
      author: '',
      basis: 'unknown',
      modify: false,
      distribute: false,
      attribution: '',
      source: '',
    });
    expect(releaseBlockers(entries).map((e) => e.id)).toContain('mystery-texture');
    expect(validateProvenance(entries).some((p) => p.includes('mystery-texture'))).toBe(true);
  });

  it('validator rejects duplicates and missing kinds', () => {
    const dup = clone(PROVENANCE);
    dup.push({ ...dup[0] });
    expect(validateProvenance(dup).some((p) => p.includes('duplicate'))).toBe(true);

    const noLogo = clone(PROVENANCE).filter((e) => e.kind !== 'logo');
    expect(validateProvenance(noLogo).some((p) => p.includes('no logo entry'))).toBe(true);
  });

  it('OFL/MIT entries without attribution text are rejected', () => {
    const entries = clone(PROVENANCE);
    const orbitron = entries.find((e) => e.id === 'font-orbitron')!;
    orbitron.attribution = '';
    expect(validateProvenance(entries).some((p) => p.includes('font-orbitron'))).toBe(true);
  });
});
