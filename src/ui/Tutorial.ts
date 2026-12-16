/**
 * First-lap tutorial (34.02): a short sequence of prompts on the first
 * circuit lap. Each step closes on the real driving action it asks for
 * (steer, brake, slipstream, overtake, then the arcade pair drift +
 * nitro). The state survives a pause: the step and the progress made
 * before the pause are kept, and the prompt is shown again on resume.
 * Skipping marks the tutorial done for this save.
 *
 * Pure logic, no DOM: Game feeds it one frame of driving facts and
 * renders `prompt` through the HUD. State that must persist lives in
 * SaveData.tutorial (done/skipped flag) plus the in-race step index,
 * which is rebuilt from the save on every race start.
 */

import type { CarInput } from '../types';
import { t as tr, type Lang, type StringKey } from './strings';

export type TutorialStepId = 'steer' | 'brake' | 'slipstream' | 'overtake' | 'drift' | 'nitro';

export interface TutorialStepDef {
  id: TutorialStepId;
  /** Short imperative prompt shown to the player (English default). */
  text: string;
  /** 34.04 string-table key for the localized prompt. */
  key: StringKey;
  /** How long the underlying action must hold (seconds) to close the step. */
  holdSec: number;
}

export const TUTORIAL_STEPS: TutorialStepDef[] = [
  { id: 'steer', text: 'STEER — turn left and right', key: 'tutSteer', holdSec: 0.6 },
  { id: 'brake', text: 'BRAKE before the corner', key: 'tutBrake', holdSec: 0.5 },
  { id: 'slipstream', text: 'Follow a rival closely for SLIPSTREAM', key: 'tutSlipstream', holdSec: 1.2 },
  { id: 'overtake', text: 'OVERTAKE a rival', key: 'tutOvertake', holdSec: 0.4 },
  { id: 'drift', text: 'DRIFT: SPACE + steer in a turn', key: 'tutDrift', holdSec: 0.8 },
  { id: 'nitro', text: 'NITRO: SHIFT when the bar is charged', key: 'tutNitro', holdSec: 0.5 },
];

/** Localized prompt for a step; English text stays the default. */
export function stepText(def: TutorialStepDef, lang: Lang = 'en'): string {
  return lang === 'en' ? def.text : tr(lang, def.key);
}

/** Facts about this frame's driving, gathered by Game. */
export interface TutorialFacts {
  input: CarInput;
  speedKmh: number;
  /** Lateral slip 0..1 (telemetry slip). */
  slip: number;
  /** Slipstream strength 0..1 (car draft). */
  draft: number;
  /** Player position changed for the better this frame (gained a place). */
  gainedPlace: boolean;
  /** Nitro actually firing (telemetry boostActive). */
  nitroActive: boolean;
  /** Cumulative distance driven this race, metres. */
  distanceM: number;
}

export interface TutorialState {
  /** Index into TUTORIAL_STEPS, or TUTORIAL_STEPS.length when finished. */
  step: number;
  /** Seconds the current step's action has held so far. */
  hold: number;
  done: boolean;
  skipped: boolean;
}

export function newTutorialState(): TutorialState {
  return { step: 0, hold: 0, done: false, skipped: false };
}

/** A save that already finished or skipped the tutorial never starts it again. */
export function tutorialFinished(saved: { done?: boolean; skipped?: boolean } | undefined | null): boolean {
  return !!saved && (!!saved.done || !!saved.skipped);
}

function stepSatisfied(def: TutorialStepDef, f: TutorialFacts): boolean {
  const input = f.input;
  switch (def.id) {
    case 'steer':
      return Math.abs(input.steer) > 0.25 && f.speedKmh > 5;
    case 'brake':
      return input.brake > 0.25 && f.speedKmh > 20;
    case 'slipstream':
      return f.draft > 0.15 && f.speedKmh > 30;
    case 'overtake':
      return f.gainedPlace;
    case 'drift':
      return input.handbrake && f.speedKmh > 30 && f.slip > 0.25;
    case 'nitro':
      return f.nitroActive;
    default:
      return false;
  }
}

/**
 * Advance the tutorial by one frame. Returns the prompt to show now
 * (null when finished/skipped/inactive). The step closes only after
 * `holdSec` seconds of the requested action, so a single stray tap
 * does not skip a lesson. Overtake closes the moment a place is gained.
 */
export function tickTutorial(state: TutorialState, facts: TutorialFacts, dt: number, lang: Lang = 'en'): string | null {
  if (state.done || state.skipped) return null;
  if (state.step >= TUTORIAL_STEPS.length) {
    state.done = true;
    return null;
  }
  const def = TUTORIAL_STEPS[state.step];
  if (stepSatisfied(def, facts)) {
    state.hold += dt;
    if (state.hold >= def.holdSec || def.id === 'overtake') {
      state.step += 1;
      state.hold = 0;
      if (state.step >= TUTORIAL_STEPS.length) {
        state.done = true;
        return null;
      }
      return stepText(TUTORIAL_STEPS[state.step], lang);
    }
    return stepText(def, lang);
  }
  // Action released: keep the progress but do not decay it away, so a
  // pause (which stops ticks entirely) and a short release both keep
  // the partial hold. Decay slowly instead of resetting.
  state.hold = Math.max(0, state.hold - dt * 0.25);
  return stepText(def, lang);
}

/** Current prompt text, or null when there is nothing to show. */
export function tutorialPrompt(state: TutorialState, lang: Lang = 'en'): string | null {
  if (state.done || state.skipped || state.step >= TUTORIAL_STEPS.length) return null;
  return stepText(TUTORIAL_STEPS[state.step], lang);
}

export function skipTutorial(state: TutorialState): void {
  state.skipped = true;
  state.done = true;
  state.hold = 0;
}
