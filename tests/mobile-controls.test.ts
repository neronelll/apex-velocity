import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { Input } from '../src/core/Input';
import {
  calibrateTilt,
  sanitizeTilt,
  tiltSteer,
  DEFAULT_TILT,
} from '../src/core/Tilt';

/**
 * 34.03 mobile controls: simultaneous touches, both hand layouts,
 * gamepad through the standard mapping, tilt with calibration.
 * Buttons stay the main control: tilt only fills a neutral stick.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

function makeInput() {
  const windowTarget = new EventTarget();
  vi.stubGlobal('window', windowTarget);
  vi.stubGlobal('document', { hidden: false });
  const buttons = ['left', 'right', 'up', 'down', 'drift', 'boost'].map((touch) =>
    Object.assign(new EventTarget(), {
      dataset: { touch },
      classList: { add() {}, remove() {}, toggle() {} },
    }),
  );
  const input = new Input();
  input.attach({ querySelectorAll: () => buttons } as unknown as HTMLElement);
  const byTouch = (t: string) => buttons.find((b) => b.dataset.touch === t)!;
  const event = (type: string, pointerId: number) =>
    Object.assign(new Event(type), { pointerId });
  return { input, byTouch, event, windowTarget };
}

describe('34.03 mobile controls', () => {
  it('simultaneous touches: steer + gas + drift + nitro at once', () => {
    const { input, byTouch, event } = makeInput();
    byTouch('right').dispatchEvent(event('pointerdown', 1));
    byTouch('up').dispatchEvent(event('pointerdown', 2));
    byTouch('drift').dispatchEvent(event('pointerdown', 3));
    byTouch('boost').dispatchEvent(event('pointerdown', 4));
    const state = input.sample(1 / 60);
    expect(state.throttle).toBe(1);
    expect(state.handbrake).toBe(true);
    expect(Math.abs(state.steer)).toBeGreaterThan(0);
    // Last press wins for the pulse: boost pressed after drift stays on;
    // pressing brake/drift afterwards cancels it (see touch.test.ts).
    expect(state.boost).toBe(true);
  });

  it('both hand layouts keep every action reachable', () => {
    const { input, byTouch, event } = makeInput();
    for (const layout of ['standard', 'mirrored'] as const) {
      input.setTouchLayout(layout);
      expect(input.touchLayout).toBe(layout);
      byTouch('left').dispatchEvent(event('pointerdown', 10));
      byTouch('up').dispatchEvent(event('pointerdown', 11));
      byTouch('down').dispatchEvent(event('pointerdown', 12));
      const state = input.sample(1 / 60);
      expect(state.throttle).toBe(1);
      expect(state.brake).toBe(1);
      expect(input.isDown('left')).toBe(true);
      input.reset();
      expect(input.sample(1 / 60).throttle).toBe(0);
    }
  });

  it('reset after a pause clears tilt so the car does not lean on its own', () => {
    const { input } = makeInput();
    input.tiltValue = 0.8;
    input.tiltActive = true;
    input.reset();
    expect(input.tiltValue).toBe(0);
    expect(input.tiltActive).toBe(false);
    expect(input.sample(1 / 60).steer).toBeCloseTo(0, 5);
  });

  it('tilt steers only when enabled and buttons still win', () => {
    const { input, byTouch, event } = makeInput();
    input.tiltValue = 0.9;
    input.tiltActive = true;
    // Steering is smoothed (rate 7/s): it needs a few frames to build.
    let state = input.sample(1 / 60);
    for (let i = 0; i < 30; i++) state = input.sample(1 / 60);
    expect(Math.abs(state.steer)).toBeGreaterThan(0.5);
    // A held button overrides the lean (smoothing needs frames to swing).
    byTouch('left').dispatchEvent(event('pointerdown', 5));
    for (let i = 0; i < 30; i++) state = input.sample(1 / 60);
    expect(state.steer).toBeGreaterThan(0); // left button = + in boundary space
    byTouch('left').dispatchEvent(event('pointerup', 5));
    input.tiltActive = false;
    for (let i = 0; i < 30; i++) state = input.sample(1 / 60);
    expect(Math.abs(state.steer)).toBeLessThan(0.2);
  });

  it('gamepad standard mapping drives throttle, brake and steer', () => {
    const { input } = makeInput();
    const pad = {
      mapping: 'standard',
      axes: [0.6],
      buttons: [
        { pressed: false, value: 0 }, { pressed: false, value: 0 },
        { pressed: false, value: 0 }, { pressed: false, value: 0 },
        { pressed: false, value: 0 }, { pressed: false, value: 0 },
        { pressed: false, value: 0.4 }, { pressed: false, value: 0.8 },
      ],
    };
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    // Steering is smoothed: sample until the stick builds up.
    let state = input.sample(1 / 60);
    for (let i = 0; i < 30; i++) state = input.sample(1 / 60);
    expect(state.throttle).toBeCloseTo(0.8, 1);
    expect(state.brake).toBeCloseTo(0.4, 1);
    expect(Math.abs(state.steer)).toBeGreaterThan(0.2);
  });

  it('tilt calibration: neutral is the player lean, deadzone holds centre', () => {
    const cal = { ...DEFAULT_TILT, enabled: true };
    expect(tiltSteer(0, cal)).toBe(0);
    expect(tiltSteer(1.5, cal)).toBe(0); // inside the deadzone
    expect(tiltSteer(30, cal)).toBeGreaterThan(0.8); // full lock right
    expect(tiltSteer(-30, cal)).toBeLessThan(-0.8); // full lock left
    // Off means no steering at all, whatever the sensor says.
    expect(tiltSteer(30, { ...cal, enabled: false })).toBe(0);
    expect(tiltSteer(null, cal)).toBe(0);

    const calibrated = calibrateTilt(12, cal);
    expect(calibrated.neutralDeg).toBe(12);
    expect(tiltSteer(12, calibrated)).toBe(0);
    expect(tiltSteer(12 + 30, calibrated)).toBeGreaterThan(0.8);
  });

  it('sanitizeTilt clamps garbage to safe ranges', () => {
    expect(sanitizeTilt(undefined)).toEqual(DEFAULT_TILT);
    expect(sanitizeTilt({ neutralDeg: 500, fullLockDeg: 1, enabled: 'yes' })).toEqual({
      neutralDeg: 90, fullLockDeg: 8, enabled: false,
    });
    expect(sanitizeTilt({ neutralDeg: -5, fullLockDeg: 30, enabled: true })).toEqual({
      neutralDeg: -5, fullLockDeg: 30, enabled: true,
    });
  });
});
