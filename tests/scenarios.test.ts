import { describe, expect, it } from 'vitest';
import {
  SCENARIOS, SCENARIO_CONFIG_VERSION, SCENARIO_PHYSICS_VERSION, runScenario,
} from '../tools/scenarios';

const byId = (id: string) => SCENARIOS.find((s) => s.id === id)!;

describe('standard race scenarios', () => {
  it('has three fixed configurations with ids and versions', () => {
    expect(SCENARIOS).toHaveLength(3);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(3);
    for (const s of SCENARIOS) {
      expect(s.trackId).toBeTruthy();
      expect(s.carId).toBe('vipr');
      expect(s.seed).toBeGreaterThan(0);
    }
    expect(SCENARIO_CONFIG_VERSION).toBe('apex-scenario@1');
    expect(SCENARIO_PHYSICS_VERSION).toBe('apex-physics@1');
  });

  it('runs the dry Costa Aurora sprint with seven rivals to the finish', () => {
    const result = runScenario(byId('costa-dry'));
    expect(result.rivals).toBe(7);
    expect(result.standings).toHaveLength(8);
    expect(result.finished).toBe(true);
    expect(result.player.lap).toBe(2);
    expect(result.player.bestLapMs).toBeGreaterThan(0);
    expect(result.track).toMatchObject({ id: 'costa-aurora', weather: 'dry' });
  });

  it('marks the wet Tokyo Spiral and the night Neon Bay', () => {
    const tokyo = runScenario(byId('tokyo-wet'));
    expect(tokyo.track).toMatchObject({ id: 'tokyo-spiral', weather: 'wet', timeOfDay: 'night' });
    const neon = runScenario(byId('neon-night'));
    expect(neon.track).toMatchObject({ id: 'neon-bay', weather: 'clear', timeOfDay: 'night' });
  });

  it('repeats the same seed with the same result', () => {
    const a = runScenario(byId('neon-night'));
    const b = runScenario(byId('neon-night'));
    expect(b.checksum).toBe(a.checksum);
    expect(b.simulatedMs).toBe(a.simulatedMs);
    expect(b.player.bestLapMs).toBe(a.player.bestLapMs);
  });
});
