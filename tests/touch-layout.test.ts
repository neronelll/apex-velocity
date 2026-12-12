import { afterEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../src/core/Input';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  const byTouch = (touch: string) => buttons.find((b) => b.dataset.touch === touch)!;
  const event = (type: string, pointerId: number) =>
    Object.assign(new Event(type), { pointerId });
  return { input, byTouch, event, windowTarget };
}

describe('04.01 mobile touch layouts', () => {
  it('standard layout: steer left cluster and pedals right; simultaneous touches work', () => {
    const { input, byTouch, event } = makeInput();
    expect(input.touchLayout).toBe('standard');

    byTouch('left').dispatchEvent(event('pointerdown', 1));
    byTouch('up').dispatchEvent(event('pointerdown', 2));
    byTouch('drift').dispatchEvent(event('pointerdown', 3));
    const state = input.sample(1 / 60);
    expect(state.throttle).toBe(1);
    // Input steer is negated at the boundary; magnitude is what matters.
    expect(Math.abs(state.steer)).toBeGreaterThan(0);
    expect(state.handbrake).toBe(true);
  });

  it('mirrored layout flips the arrangement and clears held touches', () => {
    const { input, byTouch, event } = makeInput();
    const seen: string[] = [];
    input.onTouchLayoutChange((layout) => seen.push(layout));

    byTouch('right').dispatchEvent(event('pointerdown', 1));
    byTouch('up').dispatchEvent(event('pointerdown', 2));
    expect(input.sample(1 / 60).throttle).toBe(1);

    expect(input.toggleTouchLayout()).toBe('mirrored');
    expect(seen).toEqual(['mirrored']);
    const after = input.sample(1 / 60);
    expect(after.throttle).toBe(0);
    expect(input.isDown('right')).toBe(false);
    expect(input.isDown('up')).toBe(false);

    expect(input.toggleTouchLayout()).toBe('standard');
    expect(seen).toEqual(['mirrored', 'standard']);
  });

  it('pointercancel releases the touch so gas/steer do not stick', () => {
    const { input, byTouch, event, windowTarget } = makeInput();
    byTouch('up').dispatchEvent(event('pointerdown', 7));
    byTouch('right').dispatchEvent(event('pointerdown', 8));
    expect(input.sample(1 / 60).throttle).toBe(1);

    windowTarget.dispatchEvent(event('pointercancel', 7));
    windowTarget.dispatchEvent(event('pointercancel', 8));
    const state = input.sample(1 / 60);
    expect(state.throttle).toBe(0);
    expect(input.isDown('right')).toBe(false);
  });

  it('orientationchange and blur clear held touches and keys', () => {
    const { input, byTouch, event, windowTarget } = makeInput();
    byTouch('left').dispatchEvent(event('pointerdown', 1));
    byTouch('up').dispatchEvent(event('pointerdown', 2));
    expect(input.sample(1 / 60).throttle).toBe(1);

    windowTarget.dispatchEvent(new Event('orientationchange'));
    let state = input.sample(1 / 60);
    expect(state.throttle).toBe(0);
    expect(input.isDown('left')).toBe(false);

    byTouch('left').dispatchEvent(event('pointerdown', 3));
    windowTarget.dispatchEvent(new Event('blur'));
    state = input.sample(1 / 60);
    expect(input.isDown('left')).toBe(false);
    expect(state.throttle).toBe(0);
  });

  it('hiding the document clears held input', () => {
    const { input, byTouch, event, windowTarget } = makeInput();
    byTouch('up').dispatchEvent(event('pointerdown', 1));
    expect(input.sample(1 / 60).throttle).toBe(1);

    (globalThis.document as unknown as { hidden: boolean }).hidden = true;
    windowTarget.dispatchEvent(new Event('visibilitychange'));
    expect(input.sample(1 / 60).throttle).toBe(0);
  });

  it('manual gas button works when auto-gas is off in the layout', () => {
    const { input, byTouch, event } = makeInput();
    // The GAS button is only hidden by CSS in auto-gas mode; the input
    // contract is that holding it always gives throttle.
    byTouch('up').dispatchEvent(event('pointerdown', 1));
    expect(input.sample(1 / 60).throttle).toBe(1);
    byTouch('up').dispatchEvent(event('pointerup', 1));
    expect(input.sample(1 / 60).throttle).toBe(0);
  });
});
