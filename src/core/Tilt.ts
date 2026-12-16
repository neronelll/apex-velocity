/**
 * Tilt steering (34.03): a pure-logic helper that turns the phone's
 * left-right tilt (DeviceOrientation gamma) into a steering value.
 *
 * Buttons stay the main control. Tilt is an optional extra source:
 * when enabled it feeds the same steering target as the touch buttons
 * and the gamepad, through the touch steering curve. Calibration
 * stores the neutral angle so "hold the phone level" is the player's
 * own straight, not a hard-coded zero.
 *
 * No DOM, no permissions here: Game owns the sensor listener and the
 * saved calibration. This module only maps angles to steering.
 */

import { clamp } from '../utils/math';
import { shapeSteering, STEERING_CURVES } from './Input';

/** Tilt (deg) at which steering reaches full lock. */
export const TILT_FULL_LOCK_DEG = 22;
/** Deadzone (deg) around the calibrated neutral angle. */
export const TILT_DEADZONE_DEG = 2.5;

export interface TiltCalibration {
  /** Neutral gamma (deg) captured by "calibrate here". */
  neutralDeg: number;
  /** Full-lock angle (deg), clamped to a sane range on load. */
  fullLockDeg: number;
  /** Whether tilt steering is on at all. */
  enabled: boolean;
}

export const DEFAULT_TILT: TiltCalibration = {
  neutralDeg: 0,
  fullLockDeg: TILT_FULL_LOCK_DEG,
  enabled: false,
};

/** Clamp an untrusted saved calibration into valid ranges. */
export function sanitizeTilt(raw: unknown): TiltCalibration {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TILT };
  const src = raw as Record<string, unknown>;
  const neutral = Number(src.neutralDeg);
  const full = Number(src.fullLockDeg);
  return {
    neutralDeg: Number.isFinite(neutral) ? clamp(neutral, -90, 90) : 0,
    fullLockDeg: Number.isFinite(full) ? clamp(full, 8, 45) : TILT_FULL_LOCK_DEG,
    enabled: src.enabled === true,
  };
}

/**
 * Map a gamma reading (deg; + = tilted right) to shaped steering.
 * Returns 0 when tilt is off, so it can be mixed unconditionally.
 * Sign matches the touch buttons at the input boundary: tilting
 * right must steer right, the same +1 the buttons produce before
 * Input negates it for yaw space.
 */
export function tiltSteer(gammaDeg: number | null | undefined, cal: TiltCalibration): number {
  if (!cal.enabled || gammaDeg === null || gammaDeg === undefined || !Number.isFinite(gammaDeg)) return 0;
  const rel = gammaDeg - cal.neutralDeg;
  const mag = Math.abs(rel);
  if (mag <= TILT_DEADZONE_DEG) return 0;
  const scaled = clamp((mag - TILT_DEADZONE_DEG) / Math.max(1, cal.fullLockDeg), 0, 1);
  return shapeSteering(Math.sign(rel) * scaled, STEERING_CURVES.touch);
}

/** Capture the current reading as the neutral angle. */
export function calibrateTilt(gammaDeg: number, cal: TiltCalibration): TiltCalibration {
  return {
    ...cal,
    neutralDeg: Number.isFinite(gammaDeg) ? clamp(gammaDeg, -90, 90) : cal.neutralDeg,
  };
}
