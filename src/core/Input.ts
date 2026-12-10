/** Keyboard, gamepad and touch input with a unified race input state. */

import { clamp } from '../utils/math';
import type { CarInput } from '../types';

interface KeyMap {
  [code: string]: string;
}

const KEY_BINDINGS: KeyMap = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'drift',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
};

export type ActionKey = 'up' | 'down' | 'left' | 'right' | 'drift' | 'boost';

export class Input {
  private keys = new Set<string>();
  private touch = new Set<string>();
  private prevKeys = new Set<string>();

  /** Analog steering smoothing so keyboard input feels like a stick. */
  steerValue = 0;
  /** Frames since a boost key was pressed, used for edge detection. */
  boostPressed = false;
  boostReleased = false;

  private listeners: { [event: string]: Array<() => void> } = {};

  attach(target: HTMLElement): void {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.bindTouch(target);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const action = KEY_BINDINGS[e.code];
    if (action) e.preventDefault();
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.touch.clear();
  };

  private bindTouch(root: HTMLElement): void {
    const buttons = root.querySelectorAll<HTMLElement>('[data-touch]');
    buttons.forEach((btn) => {
      const action = btn.dataset.touch as string;
      const down = (ev: Event) => {
        ev.preventDefault();
        this.touch.add(action);
        btn.classList.add('pressed');
      };
      const up = (ev: Event) => {
        ev.preventDefault();
        this.touch.delete(action);
        btn.classList.remove('pressed');
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    });
  }

  isDown(action: ActionKey): boolean {
    if (this.touch.has(action)) return true;
    for (const code in KEY_BINDINGS) {
      if (KEY_BINDINGS[code] === action && this.keys.has(code)) return true;
    }
    return false;
  }

  /** Read the gamepad for the given pad index (0 by default). */
  private readGamepad(): {
    throttle: number;
    brake: number;
    steer: number;
    drift: boolean;
    boost: boolean;
    active: boolean;
  } {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && pads[0];
    if (!pad) return { throttle: 0, brake: 0, steer: 0, drift: false, boost: false, active: false };

    const lx = pad.axes[0] ?? 0;
    const rt = pad.buttons[7]?.value ?? 0;
    const lt = pad.buttons[6]?.value ?? 0;
    const drift = (pad.buttons[0]?.pressed ?? false) || (pad.buttons[5]?.pressed ?? false);
    const boost = (pad.buttons[2]?.pressed ?? false) || (pad.buttons[1]?.pressed ?? false);
    const active = Math.abs(lx) > 0.12 || rt > 0.05 || lt > 0.05 || drift || boost;
    return { throttle: rt, brake: lt, steer: lx, drift, boost, active };
  }

  /** Build a car input for this frame. dt is used to smooth the steering. */
  sample(dt: number): CarInput {
    const pad = this.readGamepad();

    let steerTarget = 0;
    if (this.isDown('left')) steerTarget -= 1;
    if (this.isDown('right')) steerTarget += 1;
    if (Math.abs(pad.steer) > 0.12) steerTarget = clamp(pad.steer, -1, 1);

    // Steering weight: return to centre faster than it turns in.
    const rate = Math.abs(steerTarget) > 0.01 ? 9 : 13;
    this.steerValue += (steerTarget - this.steerValue) * clamp(rate * dt, 0, 1);

    let throttle = this.isDown('up') ? 1 : 0;
    let brake = this.isDown('down') ? 1 : 0;
    if (pad.active) {
      if (pad.throttle > 0.05) throttle = Math.max(throttle, pad.throttle);
      if (pad.brake > 0.05) brake = Math.max(brake, pad.brake);
    }

    const boostNow = this.isDown('boost') || pad.boost;
    this.boostPressed = boostNow && !this.prevKeys.has('boost');
    this.boostReleased = !boostNow && this.prevKeys.has('boost');
    if (boostNow) this.prevKeys.add('boost');
    else this.prevKeys.delete('boost');

    return {
      throttle,
      brake,
      // SIGN FIX (inverted steering): in this game's yaw convention,
      // increasing yaw rotates the car toward track.right, which is
      // screen-LEFT from the chase camera (camera looks along +forward,
      // so screen-right = -(up x forward) = -track.right).
      // Player input is screen-based (Right key/stick = +1), so negate
      // here, at the input boundary. Car physics and AI keep working in
      // yaw space and stay correct.
      steer: -this.steerValue,
      handbrake: this.isDown('drift'),
      boost: boostNow,
    };
  }

  /** Clear the smoothing so a new race starts neutral. */
  reset(): void {
    this.steerValue = 0;
    this.keys.clear();
    this.touch.clear();
    this.prevKeys.clear();
  }
}
