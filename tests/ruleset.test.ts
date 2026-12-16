import { beforeEach, describe, expect, it } from 'vitest';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Driving } from '../src/core/Driving';
import { CarSim } from '../src/sim/CarSim';
import {
  ReplayFormatError,
  assertCompatible,
  createHeader,
  recordReplay,
  verifyReplay,
  type Replay,
  type ReplayFrame,
} from '../src/sim/Replay';
import {
  RULESETS,
  TrackLimitsTracker,
  buildRulesProfile,
  clampSettingsForRuleset,
  resolveRuleset,
  rulesCompatible,
  rulesetFromProfile,
  sanitizeInputForRuleset,
} from '../src/sim/Ruleset';
import { RaceManager } from '../src/systems/RaceManager';
import { SaveStore, type GhostData } from '../src/utils/storage';
import { Track } from '../src/world/Track';
import type { CarInput, GameSettings } from '../src/types';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const track = new Track(getTrack('costa-aurora'));
const spec = getCar('vipr');

const COMFORT_SETTINGS: GameSettings = {
  autoGas: true,
  steeringAssist: true,
  brakeAssist: 'high',
  assistProfile: 'comfort',
  quality: 'auto',
  ghost: true,
  speedFx: true,
  showFps: false,
};

function makeGhost(lapTime: number, carId = 'vipr'): GhostData {
  return {
    carId,
    lapTime,
    samples: [0, 0, 0, 0, 1, 0, 1, 0, 2, 0, 2, 0],
  };
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('31.04 arcade vs circuit regulations', () => {
  it('fixes drift, nitro, assists, track limits, recovery and penalties per ruleset', () => {
    const arcade = RULESETS.arcade;
    const circuit = RULESETS.circuit;

    expect(arcade.drift.allowed).toBe(true);
    expect(arcade.nitro.allowed).toBe(true);
    expect(arcade.assists.allowAutoGas).toBe(true);
    expect(arcade.assists.allowSteeringAssist).toBe(true);
    expect(arcade.trackLimits.mode).toBe('relaxed');
    expect(arcade.penalties.enabled).toBe(false);
    expect(arcade.recovery.penaltyMs).toBe(0);

    expect(circuit.drift.allowed).toBe(false);
    expect(circuit.drift.scoreMultiplier).toBe(0);
    expect(circuit.nitro.allowed).toBe(false);
    expect(circuit.assists.allowAutoGas).toBe(false);
    expect(circuit.assists.allowSteeringAssist).toBe(false);
    expect(circuit.assists.maxBrakeAssist).toBe('low');
    expect(circuit.trackLimits.mode).toBe('strict');
    expect(circuit.trackLimits.invalidateLapOnOffTrack).toBe(true);
    expect(circuit.penalties.enabled).toBe(true);
    expect(circuit.penalties.cornerCutPenaltyMs).toBeGreaterThan(0);
    expect(circuit.recovery.penaltyMs).toBeGreaterThan(0);

    expect(rulesCompatible('arcade', 'arcade')).toBe(true);
    expect(rulesCompatible('circuit', 'circuit')).toBe(true);
    expect(rulesCompatible('arcade', 'circuit')).toBe(false);
    expect(resolveRuleset(undefined).id).toBe('arcade');
  });

  it('enforces circuit assist limits and blocks nitro/handbrake in Driving without mutating settings', () => {
    const clamped = clampSettingsForRuleset(COMFORT_SETTINGS, RULESETS.circuit);
    expect(clamped.autoGas).toBe(false);
    expect(clamped.steeringAssist).toBe(false);
    expect(clamped.brakeAssist).toBe('low');
    expect(clamped.assistProfile).toBe('sport');
    // Saved settings object was not mutated.
    expect(COMFORT_SETTINGS.autoGas).toBe(true);
    expect(COMFORT_SETTINGS.brakeAssist).toBe('high');

    const sim = new CarSim(spec);
    sim.placeAt(track, 40, 0);
    for (let i = 0; i < 60; i++) {
      sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, track);
    }
    const driving = new Driving();
    const raw: CarInput = { throttle: 0, brake: 0, steer: 0.2, handbrake: true, boost: true };

    const arcadeOut = driving.sample(raw, sim, track, COMFORT_SETTINGS, 1 / 60, RULESETS.arcade);
    expect(arcadeOut.handbrake).toBe(true);
    expect(arcadeOut.throttle).toBeGreaterThan(0); // autoGas allowed in arcade

    const arcadeBoost = driving.sample(
      { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: true },
      sim,
      track,
      COMFORT_SETTINGS,
      1 / 60,
      RULESETS.arcade,
    );
    expect(arcadeBoost.boost).toBe(true);
    expect(arcadeBoost.throttle).toBeGreaterThan(0);

    driving.reset();
    const circuitOut = driving.sample(raw, sim, track, COMFORT_SETTINGS, 1 / 60, RULESETS.circuit);
    expect(circuitOut.handbrake).toBe(false);
    expect(circuitOut.boost).toBe(false);
    expect(circuitOut.throttle).toBe(0); // autoGas disabled in circuit
  });

  it('tracks off-track warnings, penalties, recovery penalties and lap invalidation only in circuit mode', () => {
    const offTrackLat = track.halfWidth + Track.KERB_W + 1.0;

    // Arcade: no warnings, no penalties, no lap invalidation.
    const arcadeTracker = new TrackLimitsTracker(RULESETS.arcade);
    expect(arcadeTracker.observe(0, track, offTrackLat, 25)).toBeNull();
    expect(arcadeTracker.applyRecoveryPenalty(0)).toBeNull();
    expect(arcadeTracker.status(0)).toMatchObject({
      warnings: 0,
      violations: 0,
      penaltyMs: 0,
      lapInvalidated: false,
    });

    // Circuit: 2 warnings, 3rd excursion adds corner-cut penalty, lap invalidated.
    const circuitTracker = new TrackLimitsTracker(RULESETS.circuit);
    const e1 = circuitTracker.observe(0, track, offTrackLat, 25);
    expect(e1?.kind).toBe('warning');
    expect(e1?.warnings).toBe(1);
    expect(e1?.lapInvalidated).toBe(true);
    // Still off-track on next tick: hysteresis prevents duplicate counts.
    expect(circuitTracker.observe(0, track, offTrackLat, 25)).toBeNull();
    // Return inside kerb, then go off-track again -> warning 2.
    expect(circuitTracker.observe(0, track, 0, 25)).toBeNull();
    const e2 = circuitTracker.observe(0, track, offTrackLat, 25);
    expect(e2?.kind).toBe('warning');
    expect(e2?.warnings).toBe(2);
    // 3rd excursion -> time penalty!
    expect(circuitTracker.observe(0, track, 0, 25)).toBeNull();
    const e3 = circuitTracker.observe(0, track, offTrackLat, 25);
    expect(e3?.kind).toBe('penalty');
    expect(e3?.penaltyMs).toBe(RULESETS.circuit.trackLimits.offTrackPenaltyMs);
    expect(circuitTracker.status(0).penaltyMs).toBe(2500);

    // Recovery and collision penalties accumulate.
    const rec = circuitTracker.applyRecoveryPenalty(0);
    expect(rec?.kind).toBe('recovery-penalty');
    expect(rec?.penaltyMs).toBe(RULESETS.circuit.recovery.penaltyMs);
    const col = circuitTracker.applyCollisionPenalty(0);
    expect(col?.kind).toBe('collision-penalty');
    expect(circuitTracker.status(0).penaltyMs).toBe(2500 + 3000 + 1500);

    // New lap clears lapInvalidated while keeping accumulated race penalties.
    circuitTracker.onNewLap(0);
    expect(circuitTracker.status(0).lapInvalidated).toBe(false);
    expect(circuitTracker.status(0).penaltyMs).toBe(7000);
  });

  it('applies circuit penalties to RaceManager finishTime and blocks invalidated bestLap', () => {
    const sim = new CarSim(spec);
    sim.placeAt(track, 0, 0);
    const race = new RaceManager({ track, laps: 1, difficulty: 'pro', ruleset: 'circuit' });
    const racer = race.addRacer({
      id: 0,
      car: sim,
      ai: null,
      name: 'PLAYER',
      color: 0xffffff,
      isPlayer: true,
      lap: 1,
      lapTimes: [],
      lastLap: 0,
      bestLap: 0,
      lapStart: 0,
      finished: false,
      finishTime: 0,
    });
    race.start();

    // Apply a recovery penalty on lap 1 (invalidates lap + adds 3000 ms).
    const ev = race.applyRecoveryPenalty(0);
    expect(ev?.penaltyMs).toBe(3000);
    expect(racer.lapInvalidated).toBe(true);
    expect(racer.penaltyMs).toBe(3000);

    // Step across sectors to finish lap 1.
    const stepDists = [
      track.length * 0.2,
      track.length * 0.4,
      track.length * 0.7,
      track.length * 0.95,
      track.length * 0.02,
    ];
    for (const d of stepDists) {
      sim.placeAt(track, d, 0);
      race.update(1);
    }
    expect(racer.finished).toBe(true);
    expect(racer.bestLap).toBe(0); // Dirty circuit lap is NOT counted as bestLap
    expect(racer.finishTime).toBeGreaterThanOrEqual(racer.lastLap + 3000 - 1);
  });

  it('separates replays by ruleset while keeping legacy replays readable as arcade', () => {
    const frames: ReplayFrame[] = [];
    for (let tick = 1; tick <= 90; tick++) {
      frames.push({ tick, throttle: 1, brake: 0, steer: 0.05, handbrake: false, boost: true });
    }

    const fresh = () => {
      const s = new CarSim(spec);
      s.placeAt(track, 30, 0);
      return s;
    };

    const arcadeReplay = recordReplay(
      fresh(),
      track,
      frames,
      createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 11, ruleset: 'arcade', checkpointEvery: 30 }),
    );
    const circuitReplay = recordReplay(
      fresh(),
      track,
      frames,
      createHeader({ trackId: 'costa-aurora', carId: 'vipr', seed: 11, ruleset: 'circuit', checkpointEvery: 30 }),
    );

    // Same raw inputs (with boost: true) diverge between arcade and circuit because circuit disables nitro.
    expect(arcadeReplay.checkpoints[2].checksum).not.toBe(circuitReplay.checkpoints[2].checksum);

    // Each verifies under its own ruleset and rejects the incompatible one.
    expect(verifyReplay(arcadeReplay, fresh(), track, 'arcade').ok).toBe(true);
    expect(verifyReplay(circuitReplay, fresh(), track, 'circuit').ok).toBe(true);
    expect(() => assertCompatible(arcadeReplay, undefined, undefined, 'circuit')).toThrow(ReplayFormatError);
    expect(() => assertCompatible(circuitReplay, undefined, undefined, 'arcade')).toThrow(ReplayFormatError);

    // Legacy replay (missing header.ruleset) stays readable under arcade with a warning, rejected under circuit.
    const legacyHeader = { ...arcadeReplay.header };
    delete legacyHeader.ruleset;
    const legacyReplay: Replay = { ...arcadeReplay, header: legacyHeader };
    const legacyCheck = verifyReplay(legacyReplay, fresh(), track, 'arcade');
    expect(legacyCheck.ok).toBe(true);
    expect(legacyCheck.warnings.some((w) => w.includes('Legacy replay'))).toBe(true);
    expect(() => assertCompatible(legacyReplay, undefined, undefined, 'circuit')).toThrow(ReplayFormatError);
  });

  it('separates records and ghosts by ruleset while preserving legacy records', () => {
    const store = new SaveStore();
    // Pre-existing legacy plain-key record & ghost.
    store.setBestLap('costa-aurora', 92000);
    store.setGhost('costa-aurora', makeGhost(92000));

    const arcadeProfile = buildRulesProfile('arcade', { difficulty: 'pro', settings: COMFORT_SETTINGS });
    const circuitProfile = buildRulesProfile('circuit', { difficulty: 'pro', settings: COMFORT_SETTINGS });
    expect(rulesetFromProfile(arcadeProfile)).toBe('arcade');
    expect(rulesetFromProfile(circuitProfile)).toBe('circuit');
    expect(arcadeProfile).toContain('autogas');
    expect(circuitProfile).not.toContain('autogas');
    expect(circuitProfile).not.toContain('steerassist');

    // A faster circuit lap must NOT overwrite the legacy/arcade record or ghost.
    expect(store.setBestLap('costa-aurora', 88000, 'GT', circuitProfile)).toBe(true);
    store.setGhost('costa-aurora', makeGhost(88000), 'GT', circuitProfile);
    expect(store.getBestLap('costa-aurora')).toBe(92000);
    expect(store.getBestLap('costa-aurora', 'GT', circuitProfile)).toBe(88000);
    expect(store.getBestLap('costa-aurora', 'GT', arcadeProfile)).toBe(0);

    // Circuit ghost lookup on a track with only a legacy ghost must NOT load the legacy/arcade ghost.
    store.setGhost('alpine-pass', makeGhost(50000));
    expect(store.getGhost('alpine-pass', 'GT', arcadeProfile)?.lapTime).toBe(50000);
    expect(store.getGhost('alpine-pass', 'GT', circuitProfile)).toBeNull();

    // Inspection helper separates legacy, arcade and circuit cleanly.
    store.setBestLap('costa-aurora', 90000, 'GT', arcadeProfile);
    const records = store.getRecordsForTrack('costa-aurora');
    expect(records.legacy).toBe(90000);
    expect(Object.values(records.byRuleset.arcade)).toEqual([90000]);
    expect(Object.values(records.byRuleset.circuit)).toEqual([88000]);

    // Ruleset preference persists cleanly in settings.
    store.data.settings.ruleset = 'circuit';
    store.save();
    expect(new SaveStore().data.settings.ruleset).toBe('circuit');
    expect(sanitizeInputForRuleset({ throttle: 1, brake: 0, steer: 0, handbrake: true, boost: true }, RULESETS.circuit))
      .toEqual({ throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false });
  });
});
