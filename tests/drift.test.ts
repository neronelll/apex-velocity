import { describe, expect, it } from 'vitest';
import { updateDriftScore, driftTier, DRIFT_TIERS, type DriftState } from '../src/systems/DriftScore';

const fresh = (): DriftState => ({ current: 0, chain: 1, grace: 0, cleanTime: 0, total: 0, banked: 0 });

describe('drift scoring', () => {
  it('scores a clean drift and banks on stop', () => {
    const s = fresh();
    let ev = updateDriftScore(s, { speed: 20, slip: 0.5, drifting: true, dt: 1, onRoad: true, crashed: false });
    expect(ev.points).toBeGreaterThan(0);
    ev = updateDriftScore(s, { speed: 0, slip: 0, drifting: false, dt: 0.5, onRoad: true, crashed: false });
    // after grace expires the bank event fires once
    for (let i = 0; i < 6; i++) ev = updateDriftScore(s, { speed: 0, slip: 0, drifting: false, dt: 0.2, onRoad: true, crashed: false });
    expect(s.banked).toBeGreaterThan(0);
    expect(s.current).toBe(0);
  });

  it('grace keeps the chain alive for a short break', () => {
    const s = fresh();
    updateDriftScore(s, { speed: 22, slip: 0.5, drifting: true, dt: 1, onRoad: true, crashed: false });
    const before = s.current;
    // brief straighten under grace window: no bank, no loss
    updateDriftScore(s, { speed: 22, slip: 0.05, drifting: false, dt: 0.2, onRoad: true, crashed: false });
    expect(s.current).toBe(before);
    expect(s.banked).toBe(0);
  });

  it('crash loses the current unbanked drift', () => {
    const s = fresh();
    updateDriftScore(s, { speed: 22, slip: 0.5, drifting: true, dt: 1, onRoad: true, crashed: false });
    expect(s.current).toBeGreaterThan(0);
    updateDriftScore(s, { speed: 10, slip: 0.2, drifting: true, dt: 0.1, onRoad: true, crashed: true });
    expect(s.current).toBe(0);
    expect(s.banked).toBe(0);
  });

  it('chain grows with clean time and tiers rise', () => {
    const s = fresh();
    for (let i = 0; i < 20; i++) {
      updateDriftScore(s, { speed: 25, slip: 0.6, drifting: true, dt: 0.5, onRoad: true, crashed: false });
    }
    expect(s.chain).toBeGreaterThan(1);
    expect(driftTier(s.current)).not.toBe('—');
    expect(DRIFT_TIERS.length).toBeGreaterThan(0);
  });

  it('off-road stops gaining', () => {
    const s = fresh();
    const ev = updateDriftScore(s, { speed: 25, slip: 0.6, drifting: true, dt: 1, onRoad: false, crashed: false });
    expect(ev.points).toBe(0);
    expect(s.current).toBe(0);
  });
});
