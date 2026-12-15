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

export type TouchLayout = 'standard' | 'mirrored';

/** Steering feel profiles by source (04.02). */
export interface SteeringCurve {
  /** Input magnitude at which the output first leaves zero. */
  deadzone: number;
  /** Exponent applied after the deadzone (`<1` = fine control near centre). */
  exponent: number;
  /** Peak output for a full deflection. */
  peak: number;
}

export const STEERING_CURVES: Record<'keyboard' | 'touch' | 'gamepad', SteeringCurve> = {
  keyboard: { deadzone: 0, exponent: 1, peak: 1 },
  touch: { deadzone: 0.06, exponent: 0.72, peak: 0.92 },
  gamepad: { deadzone: 0.12, exponent: 0.85, peak: 1 },
};

/** Map an analog deflection through a source curve, signed. */
export function shapeSteering(value: number, curve: SteeringCurve): number {
  const magnitude = Math.abs(value);
  if (magnitude <= curve.deadzone || magnitude === 0) return 0;
  const scaled = (magnitude - curve.deadzone) / (1 - curve.deadzone);
  const shaped = Math.pow(clamp(scaled, 0, 1), curve.exponent) * curve.peak;
  return clamp(Math.sign(value) * shaped, -1, 1);
}

export class Input {
  private keys = new Set<string>();
  private touch = new Map<number, string>();
  private touchButtons: NodeListOf<HTMLElement> | null = null;
  private nitroPulse = 0;
  private prevKeys = new Set<string>();
  /** Mobile layout: standard (steer left) or mirrored (steer right). */
  touchLayout: TouchLayout = 'standard';
  private onLayoutChange: ((layout: TouchLayout) => void) | null = null;

  /** Analog steering smoothing so keyboard input feels like a stick. */
  steerValue = 0;
  /** 34.03 tilt steering, fed by Game from DeviceOrientation (-1..1, 0 off). */
  tiltValue = 0;
  /** Whether the tilt source is currently providing steering. */
  tiltActive = false;
  /** Frames since a boost key was pressed, used for edge detection. */
  boostPressed = false;
  boostReleased = false;

  keyboardActive = false;
  /** Reused output for the 60 Hz sample loop. */
  private readonly out: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

  attach(target: HTMLElement): void {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('orientationchange', this.onOrientation);
    this.bindTouch(target);
  }

  /** Notify the UI when the layout flips so it can mirror the clusters. */
  onTouchLayoutChange(callback: ((layout: TouchLayout) => void) | null): void {
    this.onLayoutChange = callback;
  }

  setTouchLayout(layout: TouchLayout): void {
    if (this.touchLayout === layout) return;
    this.touchLayout = layout;
    // Held touches belong to the old arrangement; dropping them avoids a
    // stuck steer or throttle after the clusters swap places.
    this.touch.clear();
    this.touchButtons?.forEach((button) => button.classList.remove('pressed'));
    this.onLayoutChange?.(layout);
  }

  toggleTouchLayout(): TouchLayout {
    this.setTouchLayout(this.touchLayout === 'standard' ? 'mirrored' : 'standard');
    return this.touchLayout;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const action = KEY_BINDINGS[e.code];
    if (!action || !this.keyboardActive || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => this.reset();

  private onVisibility = (): void => {
    if (document.hidden) this.reset();
  };

  private onOrientation = (): void => {
    // Rotation re-lays the touch clusters; held input from the old
    // orientation must not stay pressed in the new one.
    this.reset();
  };

  private bindTouch(root: HTMLElement): void {
    this.touchButtons = root.querySelectorAll<HTMLElement>('[data-touch]');
    this.touchButtons.forEach((button) => {
      const action = button.dataset.touch!;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        try { button.setPointerCapture?.(event.pointerId); }
        catch { /* Window release handlers also cover failed capture. */ }
        this.touch.set(event.pointerId, action);
        if (action === 'boost') this.nitroPulse = .72;
        if (action === 'down' || action === 'drift') this.nitroPulse = 0;
        button.classList.add('pressed');
      });
      const release = (event: PointerEvent): void => {
        this.touch.delete(event.pointerId);
        button.classList.toggle('pressed', this.isTouchDown(action));
      };
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });
  }

  private isTouchDown(action: string): boolean {
    for (const active of this.touch.values()) {
      if (active === action) return true;
    }
    return false;
  }

  isDown(action: ActionKey): boolean {
    if (this.isTouchDown(action)) return true;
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
    let pads: (Gamepad | null)[] = [];
    try { pads = navigator.getGamepads?.() ?? []; }
    catch { /* Embedded browsers may block gamepad access. */ }
    const pad = Array.from(pads).find((candidate) => candidate?.mapping === 'standard');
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
    let steerSource: 'keyboard' | 'touch' | 'gamepad' = 'keyboard';
    if (this.isDown('left')) steerTarget -= 1;
    if (this.isDown('right')) steerTarget += 1;
    const touchSteer = (this.isTouchDown('right') ? 1 : 0) - (this.isTouchDown('left') ? 1 : 0);
    if (touchSteer !== 0) steerSource = 'touch';
    // 34.03: tilt is an extra steering source for phones. Buttons still
    // win when held; tilt only fills an otherwise neutral stick, so a
    // thumb tap never fights the lean.
    if (touchSteer === 0 && this.tiltActive && Math.abs(this.tiltValue) > 0.001) {
      steerTarget = clamp(this.tiltValue, -1, 1);
      steerSource = 'touch';
    }
    if (Math.abs(pad.steer) > 0.12) {
      steerTarget = clamp(pad.steer, -1, 1);
      steerSource = 'gamepad';
    }
    // Source curves (04.02): touch/gamepad get a deadzone and a softer
    // centre so small deflections stay controllable; keyboard stays linear.
    steerTarget = shapeSteering(steerTarget, STEERING_CURVES[steerSource]);

    // Steering weight: return to centre faster than it turns in.
    const rate = Math.abs(steerTarget) < .01 ? 15 : this.steerValue * steerTarget < 0 ? 13 : 7;
    this.steerValue += (steerTarget - this.steerValue) * (1 - Math.exp(-rate * dt));

    let throttle = this.isDown('up') ? 1 : 0;
    let brake = this.isDown('down') ? 1 : 0;
    if (pad.active) {
      if (pad.throttle > 0.05) throttle = Math.max(throttle, pad.throttle);
      if (pad.brake > 0.05) brake = Math.max(brake, pad.brake);
    }

    if (brake > 0 || this.isDown('drift') || pad.drift) this.nitroPulse = 0;
    const boostNow = this.isDown('boost') || pad.boost || this.nitroPulse > 0;
    this.nitroPulse = Math.max(0, this.nitroPulse - dt);
    this.boostPressed = boostNow && !this.prevKeys.has('boost');
    this.boostReleased = !boostNow && this.prevKeys.has('boost');
    if (boostNow) this.prevKeys.add('boost');
    else this.prevKeys.delete('boost');

    const out = this.out;
    out.throttle = throttle;
    out.brake = brake;
    // SIGN FIX (inverted steering): in this game's yaw convention,
    // increasing yaw rotates the car toward track.right, which is
    // screen-LEFT from the chase camera (camera looks along +forward,
    // so screen-right = -(up x forward) = -track.right).
    // Player input is screen-based (Right key/stick = +1), so negate
    // here, at the input boundary. Car physics and AI keep working in
    // yaw space and stay correct.
    out.steer = -this.steerValue;
    out.handbrake = this.isDown('drift') || pad.drift;
    out.boost = boostNow;
    return out;
  }

  /** Clear the smoothing so a new race starts neutral. */
  reset(): void {
    this.steerValue = 0;
    this.nitroPulse = 0;
    // 34.03: held tilt must not steer the car through a pause/restart;
    // the next sensor event re-feeds the lean.
    this.tiltValue = 0;
    this.tiltActive = false;
    this.keys.clear();
    this.touch.clear();
    this.prevKeys.clear();
    this.boostPressed = this.boostReleased = false;
    this.touchButtons?.forEach((button) => button.classList.remove('pressed'));
  }
}
