/**
 * Racing line + speed profile (06.01), pure track math, no scene objects.
 *
 * The line is the centre line pushed to the inside of each bend and
 * smoothed over a wide window, so entry, apex and exit blend instead of
 * snapping side to side. Lateral offset is clamped to a corridor inside
 * the barriers. The speed profile comes from the line's own curvature:
 * v = sqrt(latAccel / |κ|), then a backward pass enforces the braking
 * limit (v² = u² + 2as) and a forward pass the acceleration limit.
 * Wet profiles use less lateral acceleration and brake earlier.
 */

import type { Track } from '../world/Track';
import { clamp } from '../utils/math';

export const RACING_LINE_VERSION = 'apex-racing-line@1';

export interface RacingLineOptions {
  topSpeed: number;
  /** Lateral acceleration budget in m/s^2. */
  latAccel: number;
  /** Service braking deceleration in m/s^2 (already surface-scaled). */
  brakeDecel: number;
  /** Acceleration limit in m/s^2 for the forward pass. */
  accelLimit: number;
  wet: boolean;
  /** Distance from the road edge the line must keep clear. */
  corridorMargin?: number;
}

export interface RacingLine {
  version: string;
  /** Lateral offset per track sample, metres from the centre line. */
  lateral: number[];
  /** Speed limit per track sample, m/s. */
  speed: number[];
  /** Curvature of the racing line per sample, rad/m signed. */
  curvature: number[];
  sampleSpacing: number;
  maxLateral: number;
  wet: boolean;
}

function windowAverage(values: number[], halfWindow: number): number[] {
  const n = values.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -halfWindow; k <= halfWindow; k++) {
      sum += values[(i + k + n) % n];
    }
    out[i] = sum / (halfWindow * 2 + 1);
  }
  return out;
}

/** Braking deceleration the driving layer assumes for this surface. */
export function brakingDecel(specBrake: number, wet: boolean): number {
  return specBrake * (wet ? 0.66 : 0.79);
}

export function buildRacingLine(track: Track, opts: RacingLineOptions): RacingLine {
  const n = track.sampleCount;
  const spacing = track.length / n;
  const margin = opts.corridorMargin ?? 2.2;
  const maxLat = Math.max(0, track.halfWidth - margin);
  const wetLat = opts.wet ? 0.75 : 1;
  const latAccel = opts.latAccel * wetLat;

  // Inside-of-corner target: apex sits opposite the curvature sign in
  // lateral space (same convention the old AI line used). A wide moving
  // average turns the per-corner target into entry/apex/exit ramps.
  const centre = track.samples.map((s) => s.curvature);
  const kappaWide = windowAverage(centre, Math.max(2, Math.round(18 / spacing)));
  const gain = maxLat / 0.015;
  let lateral = kappaWide.map((k) => clamp(-k * gain, -maxLat, maxLat));
  lateral = windowAverage(lateral, Math.max(2, Math.round(14 / spacing)));
  lateral = windowAverage(lateral, Math.max(2, Math.round(10 / spacing)));
  lateral = lateral.map((v) => clamp(v, -maxLat, maxLat));

  // Curvature of the smoothed line itself (planar, like Track).
  const px = new Array<number>(n);
  const pz = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const s = track.samples[i];
    px[i] = s.pos.x + s.right.x * lateral[i];
    pz[i] = s.pos.z + s.right.z * lateral[i];
  }
  const curvature = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n;
    const q = (i + 1) % n;
    const r = (i + 2) % n;
    const ax = px[i] - px[p];
    const az = pz[i] - pz[p];
    const bx = px[r] - px[q];
    const bz = pz[r] - pz[q];
    const cross = ax * bz - az * bx;
    const dot = ax * bx + az * bz;
    curvature[i] = Math.atan2(-cross, dot) / spacing;
  }
  const curveSm = windowAverage(curvature, 2);

  // Corner speed from the line curvature, capped by the car's top speed.
  const speed = curveSm.map((k) => {
    const a = Math.abs(k);
    if (a < 1e-4) return opts.topSpeed;
    return Math.min(opts.topSpeed, Math.sqrt(latAccel / a));
  });

  // Backward pass: never arrive at a corner faster than braking allows.
  for (let rep = 0; rep < 2; rep++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = speed[(i + 1) % n];
      const allowed = Math.sqrt(next * next + 2 * opts.brakeDecel * spacing);
      if (allowed < speed[i]) speed[i] = allowed;
    }
    // Forward pass: never leave a corner faster than acceleration allows.
    for (let i = 0; i < n; i++) {
      const prev = speed[(i + n - 1) % n];
      const allowed = Math.sqrt(prev * prev + 2 * opts.accelLimit * spacing);
      if (allowed < speed[i]) speed[i] = allowed;
    }
  }

  return {
    version: RACING_LINE_VERSION,
    lateral,
    speed,
    curvature: curveSm,
    sampleSpacing: spacing,
    maxLateral: maxLat,
    wet: opts.wet,
  };
}

/**
 * Speed the car may have at sample `index` and still brake down to the
 * profile limits ahead: min over the horizon of sqrt(v[k]² + 2·a·d).
 * This is what makes the wet profile brake earlier, not just slower.
 */
export function profileSpeedNow(
  line: RacingLine,
  index: number,
  topSpeed: number,
  brakeDecel: number,
  horizonM: number,
): number {
  const n = line.speed.length;
  const steps = Math.min(n, Math.max(1, Math.round(horizonM / line.sampleSpacing)));
  let allowed = topSpeed;
  const speeds = line.speed;
  // Incremental wrap avoids a modulo in every horizon sample.
  let at = ((index % n) + n) % n;
  for (let k = 0; k <= steps; k += 2) {
    const v = Math.min(speeds[at], topSpeed);
    const d = k * line.sampleSpacing;
    allowed = Math.min(allowed, Math.sqrt(v * v + 2 * brakeDecel * d));
    at += 2; if (at >= n) at -= n;
  }
  return allowed;
}
