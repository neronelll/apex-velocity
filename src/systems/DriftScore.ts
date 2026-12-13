/** Pure drift scoring: chain, grace window, tiers, bank on clean stop.
 *  Kept free of Three.js so it can be unit-tested directly.
 *  Points are raw drift points; HUD displays x10 for the arcade feel.
 */

import { clamp } from '../utils/math';

export interface DriftState {
  /** Current unbanked drift points (raw). */
  current: number;
  /** Score multiplier 1.0 .. 4.0, grows with clean drift time. */
  chain: number;
  /** Seconds left of grace after drift ends before bank/loss. */
  grace: number;
  /** Continuous clean drift time in seconds. */
  cleanTime: number;
  /** Total banked points this race (raw). */
  total: number;
  /** Last banked amount, for HUD flash. */
  banked: number;
}

export interface DriftInput {
  speed: number; // m/s absolute longitudinal speed approx
  slip: number; // 0..~1.5
  drifting: boolean;
  dt: number;
  onRoad: boolean;
  crashed: boolean; // hard barrier/car impact this frame
}

export interface DriftEvent {
  /** Points gained this frame (raw, before x10 display). */
  points: number;
  /** Banked amount this frame, or 0. */
  bankedNow: number;
  /** True when a crash wiped the current drift. */
  lost: boolean;
}

export const freshDrift = (): DriftState => ({
  current: 0,
  chain: 1,
  grace: 0,
  cleanTime: 0,
  total: 0,
  banked: 0,
});

export const DRIFT_TIERS = [
  { min: 0, label: '—' },
  { min: 80, label: 'ROOKIE SLIDE' },
  { min: 250, label: 'SLIDE' },
  { min: 600, label: 'GREAT SLIDE' },
  { min: 1200, label: 'EXCELLENT' },
  { min: 2200, label: 'MASTER DRIFT' },
  { min: 3500, label: 'LEGENDARY' },
] as const;

export function driftTier(points: number): string {
  let label = '—';
  for (const t of DRIFT_TIERS) if (points >= t.min) label = t.label;
  return label;
}

/**
 * Advance drift scoring by one frame.
 * Rules:
 * - Gain only while drifting on road and not crashed.
 * - Gain rate grows with speed, slip and chain.
 * - Chain grows 1.0 -> 4.0 over ~12s of continuous clean drift.
 * - 0.9s grace after drift ends: resume keeps chain, expiry banks.
 * - Crash (hard impact) loses current unbanked points.
 */
export function updateDriftScore(s: DriftState, inp: DriftInput): DriftEvent {
  const dt = Math.max(0, inp.dt || 0);
  let points = 0;
  let bankedNow = 0;
  let lost = false;

  if (inp.crashed && s.current > 0) {
    s.current = 0;
    s.chain = 1;
    s.cleanTime = 0;
    s.grace = 0;
    lost = true;
    return { points: 0, bankedNow: 0, lost };
  }

  const active = inp.drifting && inp.onRoad && inp.speed > 8;

  if (active) {
    s.grace = 0.9;
    s.cleanTime += dt;
    // chain: +0.25 per second of clean drift, capped at 4
    s.chain = clamp(1 + s.cleanTime * 0.25, 1, 4);
    const slipFactor = clamp(inp.slip, 0, 1.2);
    const speedFactor = clamp(inp.speed / 30, 0.4, 1.6);
    points = inp.speed * slipFactor * dt * 2.6 * s.chain * speedFactor * 0.55;
    // Normalise so a typical 3s slide banks a few hundred raw points.
    points = Math.max(0, points);
    s.current += points;
  } else if (s.current > 0) {
    s.grace -= dt;
    if (s.grace <= 0) {
      bankedNow = Math.floor(s.current);
      s.total += bankedNow;
      s.banked = bankedNow;
      s.current = 0;
      s.chain = 1;
      s.cleanTime = 0;
      s.grace = 0;
    }
  } else {
    s.cleanTime = 0;
    if (s.chain !== 1) s.chain = 1;
  }

  return { points, bankedNow, lost };
}

/** Display points used by HUD/profile (arcade x10). */
export const displayDrift = (raw: number): number => Math.floor(raw * 10);
