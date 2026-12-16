import { describe, expect, it } from 'vitest';
import { planAmbient, VoiceBudget, AMBIENT_MAX_SOURCES, AudioEngine } from '../src/core/Audio';

describe('10.04 ambient sound plan', () => {
  it('braking and sliding are audible without picture: tyre layer follows slip', () => {
    const calm = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.4, rivalProximity: 0, impact: 0 });
    const sliding = planAmbient({ slip: 0.9, surface: 'road', speedRatio: 0.4, rivalProximity: 0, impact: 0 });
    expect(calm.tyre).toBe(0);
    expect(sliding.tyre).toBeGreaterThan(0.8);
    expect(sliding.tyreFreq).toBeGreaterThan(calm.tyreFreq);
  });

  it('kerb rumble only on the kerb, grass folds into the tyre band', () => {
    const road = planAmbient({ slip: 0.2, surface: 'road', speedRatio: 0.8, rivalProximity: 0, impact: 0 });
    const kerb = planAmbient({ slip: 0.2, surface: 'kerb', speedRatio: 0.8, rivalProximity: 0, impact: 0 });
    const grass = planAmbient({ slip: 0.2, surface: 'grass', speedRatio: 0.8, rivalProximity: 0, impact: 0 });
    expect(road.kerb).toBe(0);
    expect(kerb.kerb).toBeGreaterThan(0.5);
    expect(grass.kerb).toBe(0);
    expect(grass.tyreFreq).toBeLessThan(road.tyreFreq);
  });

  it('wind rises with speed, rival approach rises with proximity', () => {
    const slow = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.1, rivalProximity: 0, impact: 0 });
    const fast = planAmbient({ slip: 0, surface: 'road', speedRatio: 1, rivalProximity: 1, impact: 0 });
    expect(fast.wind).toBeGreaterThan(slow.wind * 20);
    expect(fast.windFreq).toBeGreaterThan(slow.windFreq);
    expect(fast.rival).toBe(1);
    expect(fast.rivalFreq).toBeGreaterThan(slow.rivalFreq);
    expect(slow.rival).toBe(0);
  });

  it('contact and UI layers are separate channels', () => {
    const hit = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.5, rivalProximity: 0, impact: 0.7 });
    const ui = planAmbient({ slip: 0, surface: 'road', speedRatio: 0.5, rivalProximity: 0, impact: 0, uiEvent: true });
    expect(hit.contact).toBeGreaterThan(0.6);
    expect(hit.ui).toBe(0);
    expect(ui.ui).toBe(1);
    expect(ui.contact).toBe(0);
  });

  it('voice budget caps simultaneous sources and clears on pause/hide', () => {
    const budget = new VoiceBudget();
    let taken = 0;
    for (let i = 0; i < AMBIENT_MAX_SOURCES + 10; i++) {
      if (budget.take()) taken++;
    }
    expect(taken).toBe(AMBIENT_MAX_SOURCES);
    expect(budget.activeCount).toBe(AMBIENT_MAX_SOURCES);
    budget.release();
    expect(budget.activeCount).toBe(AMBIENT_MAX_SOURCES - 1);
    expect(budget.take()).toBe(true);
    budget.clear();
    expect(budget.activeCount).toBe(0);
    budget.release();
    expect(budget.activeCount).toBe(0);
  });

  it('hidden tab ducks once: no double sound after pause or resume', () => {
    const audio = new AudioEngine();
    expect(audio.enabled).toBe(false); // never started headlessly
    audio.setHidden(true);
    expect(audio.isHidden).toBe(true);
    const voicesAfterHide = audio.voiceCount;
    audio.setHidden(true); // duplicate hide is a no-op
    expect(audio.voiceCount).toBe(voicesAfterHide);
    audio.setHidden(false);
    expect(audio.isHidden).toBe(false);
    audio.setHidden(false);
    expect(audio.isHidden).toBe(false);
  });

  it('clamps out-of-range telemetry', () => {
    const p = planAmbient({ slip: 9, surface: 'road', speedRatio: 9, rivalProximity: -1, impact: 9 });
    expect(p.tyre).toBeLessThanOrEqual(1);
    expect(p.wind).toBeLessThanOrEqual(1.5);
    expect(p.rival).toBeGreaterThanOrEqual(0);
    expect(p.contact).toBeLessThanOrEqual(1);
  });
});
