/**
 * Replay compatibility.
 *
 * A replay carries the engine versions that made it, the fixed step, the
 * inputs per tick and checkpoints of the quantised car pose. A mismatch in
 * versions is rejected with a typed error; a mismatch in checkpoints reports
 * the first tick that diverged. Equality across platforms is never assumed:
 * the platform is recorded and a different one only produces a warning.
 */

import type { CarInput, RulesetId } from '../types';
import type { Track } from '../world/Track';
import type { CarSim } from './CarSim';
import {
  DEFAULT_RULESET,
  isRulesetId,
  resolveRuleset,
  rulesCompatible,
  sanitizeInputForRuleset,
} from './Ruleset';

export interface EngineVersions {
  physics: string;
  track: string;
  car: string;
  input: string;
}

export const ENGINE_VERSIONS: EngineVersions = {
  physics: 'apex-physics@1',
  track: 'apex-track@1',
  car: 'apex-car@1',
  input: 'apex-input@1',
};

export const REPLAY_FORMAT = 'apex-replay@1';

export interface ReplayHeader {
  format: string;
  versions: EngineVersions;
  trackId: string;
  carId: string;
  seed: number;
  /** Fixed step in seconds. */
  step: number;
  /** Record a checkpoint every N ticks. */
  checkpointEvery: number;
  /** Where the replay was recorded. Equality with another platform is not assumed. */
  platform: string;
  /** Event regulation set (31.04). Omitted in legacy replays (treated as 'arcade'). */
  ruleset?: RulesetId;
}

export interface ReplayFrame extends CarInput {
  tick: number;
}

export interface Checkpoint {
  tick: number;
  checksum: string;
}

export interface Replay {
  header: ReplayHeader;
  frames: ReplayFrame[];
  checkpoints: Checkpoint[];
}

export type ReplayErrorCode = 'format' | 'physics' | 'track' | 'car' | 'input' | 'step' | 'ruleset';

export class ReplayFormatError extends Error {
  readonly code: ReplayErrorCode;

  constructor(code: ReplayErrorCode, message: string) {
    super(message);
    this.name = 'ReplayFormatError';
    this.code = code;
  }
}

export interface Divergence {
  tick: number;
  expected: string;
  actual: string;
}

/** FNV-1a over quantised positions and yaw, so two runs can be compared. */
export function poseChecksum(sims: Pick<CarSim, 'position' | 'yaw'>[]): string {
  let hash = 0x811c9dc5;
  const feed = (value: number): void => {
    hash ^= value & 0xffffffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  for (const sim of sims) {
    feed(Math.round(sim.position.x * 100));
    feed(Math.round(sim.position.y * 100));
    feed(Math.round(sim.position.z * 100));
    feed(Math.round(sim.yaw * 10000));
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface HeaderOptions {
  trackId: string;
  carId: string;
  seed: number;
  platform?: string;
  step?: number;
  checkpointEvery?: number;
  versions?: EngineVersions;
  ruleset?: RulesetId;
}

export function createHeader(options: HeaderOptions): ReplayHeader {
  return {
    format: REPLAY_FORMAT,
    versions: { ...(options.versions ?? ENGINE_VERSIONS) },
    trackId: options.trackId,
    carId: options.carId,
    seed: options.seed,
    step: options.step ?? 1 / 60,
    checkpointEvery: Math.max(1, Math.floor(options.checkpointEvery ?? 30)),
    platform: options.platform ?? 'unknown',
    ruleset: isRulesetId(options.ruleset) ? options.ruleset : DEFAULT_RULESET,
  };
}

/** Resolve the effective ruleset of a replay header (legacy headers default to 'arcade'). */
export function replayRuleset(header: Pick<ReplayHeader, 'ruleset'>): RulesetId {
  return isRulesetId(header.ruleset) ? header.ruleset : DEFAULT_RULESET;
}

/**
 * Check the replay against the running engine.
 * Throws ReplayFormatError on a hard mismatch, returns soft warnings otherwise.
 */
export function assertCompatible(
  replay: Replay,
  versions: EngineVersions = ENGINE_VERSIONS,
  platform = replay.header.platform,
  expectedRuleset?: RulesetId,
): string[] {
  const header = replay.header;
  if (header.format !== REPLAY_FORMAT) {
    throw new ReplayFormatError('format', `Replay format ${header.format} is not ${REPLAY_FORMAT}`);
  }
  const keys: (keyof EngineVersions)[] = ['physics', 'track', 'car', 'input'];
  for (const key of keys) {
    if (header.versions[key] !== versions[key]) {
      throw new ReplayFormatError(
        key,
        `Replay ${key} version ${header.versions[key]} does not match ${versions[key]}`,
      );
    }
  }
  if (!(header.step > 0)) {
    throw new ReplayFormatError('step', `Replay step ${header.step} is not a positive number`);
  }
  if (header.ruleset !== undefined && !isRulesetId(header.ruleset)) {
    throw new ReplayFormatError('ruleset', `Unknown replay ruleset "${String(header.ruleset)}"`);
  }
  const actualRuleset = replayRuleset(header);
  if (expectedRuleset !== undefined && !rulesCompatible(actualRuleset, expectedRuleset)) {
    throw new ReplayFormatError(
      'ruleset',
      `Replay ruleset "${actualRuleset}" is incompatible with "${expectedRuleset}"`,
    );
  }
  const warnings: string[] = [];
  if (header.ruleset === undefined) {
    warnings.push('Legacy replay has no ruleset tag: treating as arcade');
  }
  if (header.platform !== platform) {
    warnings.push(
      `Replay was recorded on ${header.platform}, replay runs on ${platform}: equality across platforms is not checked`,
    );
  }
  return warnings;
}

/** Record a replay from a list of inputs, stepping the simulation as it goes. */
export function recordReplay(
  sim: CarSim,
  track: Track,
  frames: ReplayFrame[],
  header: ReplayHeader,
): Replay {
  const ruleset = resolveRuleset(replayRuleset(header));
  const checkpoints: Checkpoint[] = [];
  for (const frame of frames) {
    sim.step(header.step, sanitizeInputForRuleset(frame, ruleset), track);
    if (frame.tick % header.checkpointEvery === 0) {
      checkpoints.push({ tick: frame.tick, checksum: poseChecksum([sim]) });
    }
  }
  return { header, frames, checkpoints };
}

/** First checkpoint that differs, or null when every checkpoint matches. */
export function firstDivergence(expected: Checkpoint[], actual: Checkpoint[]): Divergence | null {
  const length = Math.min(expected.length, actual.length);
  for (let i = 0; i < length; i++) {
    if (expected[i].tick !== actual[i].tick || expected[i].checksum !== actual[i].checksum) {
      return { tick: expected[i].tick, expected: expected[i].checksum, actual: actual[i].checksum };
    }
  }
  if (expected.length !== actual.length) {
    const extra = expected[length] ?? actual[length];
    return {
      tick: extra?.tick ?? -1,
      expected: expected[length]?.checksum ?? 'missing',
      actual: actual[length]?.checksum ?? 'missing',
    };
  }
  return null;
}

/** Re-run the inputs on a fresh simulation and compare checkpoints. */
export function verifyReplay(
  replay: Replay,
  sim: CarSim,
  track: Track,
  expectedRuleset?: RulesetId,
): { ok: boolean; divergence: Divergence | null; warnings: string[] } {
  const warnings = assertCompatible(replay, ENGINE_VERSIONS, replay.header.platform, expectedRuleset);
  const ruleset = resolveRuleset(replayRuleset(replay.header));
  const checkpoints: Checkpoint[] = [];
  for (const frame of replay.frames) {
    sim.step(replay.header.step, sanitizeInputForRuleset(frame, ruleset), track);
    if (frame.tick % replay.header.checkpointEvery === 0) {
      checkpoints.push({ tick: frame.tick, checksum: poseChecksum([sim]) });
    }
  }
  const divergence = firstDivergence(replay.checkpoints, checkpoints);
  return { ok: divergence === null, divergence, warnings };
}
