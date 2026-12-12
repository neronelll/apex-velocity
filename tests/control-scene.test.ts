import { describe, expect, it } from 'vitest';
import { buildControlScene, framePeaks, MASTER_CEILING, PHASE01_BASELINE, BUDGET_TOLERANCE, CURRENT_SCENE_BASELINE, CONTROL_SCENE_VERSION } from '../tools/control-scene';
import { planEngineSound, planAmbient } from '../src/core/Audio';

describe('10.06 control scene', () => {
  it('three events run: nitro overtake, wet drift, mass start — none clips, braking cue survives', () => {
    const report = buildControlScene('test-sha-0000');
    expect(report.stamp.version).toBe(CONTROL_SCENE_VERSION);
    expect(report.stamp.buildSha).toBe('test-sha-0000');
    const kinds = report.events.map((e) => e.kind).sort();
    expect(kinds).toEqual(['mass-start', 'nitro-overtake', 'wet-drift']);
    for (const e of report.events) {
      expect(e.clipped).toBe(false);
      expect(e.peakLayers).toBeLessThanOrEqual(MASTER_CEILING);
      expect(e.peakLayers).toBeGreaterThan(0);
      expect(e.brakeCueSeen).toBe(true);
      expect(e.seconds).toBeGreaterThan(0);
    }
    expect(report.anyClipping).toBe(false);
    expect(report.brakingSignalsIntact).toBe(true);
    expect(report.withinBudget).toBe(true);
  }, 300000);

  it('static scene stays inside the current triangle budget (baseline 10.06)', () => {
    const report = buildControlScene('test-sha-0001');
    const limit = CURRENT_SCENE_BASELINE.staticTriangles * (1 + BUDGET_TOLERANCE);
    expect(report.budget.staticTriangles).toBeGreaterThan(0);
    expect(report.budget.staticTriangles).toBeLessThanOrEqual(limit);
    expect(report.budget.staticMeshes).toBeGreaterThan(0);
    expect(report.budget.baseline.frameBudgetMs).toBeCloseTo(1000 / 30, 5);
  }, 300000);

  it('framePeaks sums the loudest simultaneous layers, never above the ceiling at volume 1', () => {
    const engine = planEngineSound({ throttle: 1, prevThrottle: 1, gearChanged: true, speedRatio: 1, rpm01: 1, tone: 1 });
    const ambient = planAmbient({ slip: 1, surface: 'kerb', speedRatio: 1, rivalProximity: 1, impact: 1 });
    const peak = framePeaks(engine, ambient);
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThanOrEqual(MASTER_CEILING);
  });

  it('report is stamped to exactly one build SHA (video and log belong together)', () => {
    const a = buildControlScene('sha-A');
    const b = buildControlScene('sha-B');
    expect(a.stamp.buildSha).toBe('sha-A');
    expect(b.stamp.buildSha).toBe('sha-B');
    // Same deterministic inputs: events repeat bit-for-bit.
    expect(a.events.map((e) => e.peakLayers)).toEqual(b.events.map((e) => e.peakLayers));
  }, 300000);
});
