import { describe, expect, it, beforeEach } from 'vitest';
import {
  TUTORIAL_STEPS,
  newTutorialState,
  skipTutorial,
  tickTutorial,
  tutorialFinished,
  tutorialPrompt,
  type TutorialFacts,
} from '../src/ui/Tutorial';
import { SaveStore } from '../src/utils/storage';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

/**
 * 34.02 tutorial by actions: each of the six steps closes only on the
 * real driving action it asks for, held for its hold time. A pause
 * (no ticks) keeps the step and the partial hold; skipping saves once.
 */

function facts(partial: Partial<TutorialFacts>): TutorialFacts {
  return {
    input: { throttle: 0.8, brake: 0, steer: 0, handbrake: false, boost: false },
    speedKmh: 60,
    slip: 0,
    draft: 0,
    gainedPlace: false,
    nitroActive: false,
    distanceM: 100,
    ...partial,
  };
}

describe('34.02 tutorial by actions', () => {
  it('covers steer, brake, slipstream, overtake and the arcade pair', () => {
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual([
      'steer', 'brake', 'slipstream', 'overtake', 'drift', 'nitro',
    ]);
    for (const step of TUTORIAL_STEPS) {
      expect(step.text.length, step.id).toBeGreaterThan(3);
      expect(step.holdSec, step.id).toBeGreaterThan(0);
    }
  });

  it('closes each step only on its own action, held for the hold time', () => {
    const state = newTutorialState();
    const dt = 1 / 60;
    const run = (make: (i: number) => TutorialFacts, seconds: number) => {
      const n = Math.round(seconds / dt);
      for (let i = 0; i < n; i++) tickTutorial(state, make(i), dt);
    };

    // Idle driving (no steer) never closes the steer step.
    run(() => facts({}), 2);
    expect(state.step).toBe(0);

    // Steering closes it only after the hold, not on the first tap.
    run(() => facts({ input: { throttle: 0.8, brake: 0, steer: 0.5, handbrake: false, boost: false } }), 0.3);
    expect(state.step).toBe(0);
    run(() => facts({ input: { throttle: 0.8, brake: 0, steer: 0.5, handbrake: false, boost: false } }), 0.6);
    expect(state.step).toBe(1);

    // Brake at speed.
    run(() => facts({ input: { throttle: 0, brake: 0.9, steer: 0, handbrake: false, boost: false } }), 0.8);
    expect(state.step).toBe(2);

    // Slipstream needs real draft behind a rival.
    run(() => facts({ draft: 0.4 }), 1.6);
    expect(state.step).toBe(3);

    // Overtake needs a gained place; merely sitting in traffic does not close it.
    run(() => facts({}), 1);
    expect(state.step).toBe(3);
    tickTutorial(state, facts({ gainedPlace: true }), dt);
    expect(state.step).toBe(4);

    // Drift: handbrake + speed + real slip.
    run(
      () => facts({
        input: { throttle: 0.6, brake: 0, steer: 0.4, handbrake: true, boost: false },
        slipKmhStub: undefined,
        slip: 0.5,
      } as Partial<TutorialFacts>),
      1.2,
    );
    expect(state.step).toBe(5);

    // Nitro firing closes the last step and finishes the tutorial.
    run(() => facts({ nitroActive: true }), 0.8);
    expect(state.done).toBe(true);
    expect(tutorialPrompt(state)).toBeNull();
  });

  it('keeps the step and the partial hold across a pause', () => {
    const state = newTutorialState();
    const dt = 1 / 60;
    const steer = () => facts({ input: { throttle: 0.8, brake: 0, steer: 0.5, handbrake: false, boost: false } });
    for (let i = 0; i < 20; i++) tickTutorial(state, steer(), dt);
    const holdBefore = state.hold;
    expect(holdBefore).toBeGreaterThan(0);
    // Pause: Game stops ticking entirely, so nothing advances or decays.
    expect(tutorialPrompt(state)).toContain('STEER');
    expect(state.step).toBe(0);
    expect(state.hold).toBe(holdBefore);
    // Resume: the same action finishes the step.
    for (let i = 0; i < 40 && state.step === 0; i++) tickTutorial(state, steer(), dt);
    expect(state.step).toBe(1);
  });

  it('skip ends the tutorial and a finished save never starts it again', () => {
    const state = newTutorialState();
    skipTutorial(state);
    expect(state.skipped).toBe(true);
    expect(state.done).toBe(true);
    expect(tickTutorial(state, facts({}), 1)).toBeNull();
    expect(tutorialFinished({ skipped: true })).toBe(true);
    expect(tutorialFinished({ done: true })).toBe(true);
    expect(tutorialFinished({})).toBe(false);
    expect(tutorialFinished(undefined)).toBe(false);
  });

  it('persists the outcome in the save and sanitizes bad values', () => {
    const store = new SaveStore();
    store.setTutorial({ skipped: true });
    expect(store.getTutorial()).toEqual({ skipped: true });
    store.setTutorial({ done: true });
    expect(store.getTutorial()).toEqual({ done: true });
    // A garbage blob value is dropped by normalizeSave on the next load.
    const storage = (globalThis as unknown as { localStorage: FakeStorage }).localStorage;
    const blob = JSON.parse(storage.getItem('apex-velocity:v1')!) as Record<string, unknown>;
    blob.tutorial = { done: 'yes', skipped: 1 };
    storage.setItem('apex-velocity:v1', JSON.stringify(blob));
    const reloaded = new SaveStore();
    expect(reloaded.getTutorial()).toEqual({});
  });
});
