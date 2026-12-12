/**
 * Fixed simulation tick with an accumulator.
 *
 * Rendering may run at any rate. The simulation always advances in whole
 * steps of 1/60 s. A slow frame runs the missing steps, up to a cap; the
 * rest of a very long frame (a hidden tab, a long stall) is dropped and
 * counted, so the race never replays a backlog.
 */

export const FIXED_STEP = 1 / 60;
/** Most steps one frame may run. 5 steps = 83 ms of catch-up. */
export const MAX_STEPS_PER_FRAME = 5;

export interface FixedStepSummary {
  stepMs: number;
  maxSteps: number;
  /** 0..1 blend between the last two steps, for the rendered pose. */
  alpha: number;
  simulatedMs: number;
  /** Time dropped because it was beyond the catch-up cap. */
  lostMs: number;
  lastDroppedSteps: number;
}

export class FixedStepClock {
  readonly step: number;
  readonly maxSteps: number;
  private acc = 0;
  private simulated = 0;
  private lost = 0;
  private dropped = 0;

  constructor(step = FIXED_STEP, maxSteps = MAX_STEPS_PER_FRAME) {
    this.step = step;
    this.maxSteps = Math.max(1, Math.floor(maxSteps));
  }

  /** Feed the frame time and get the number of fixed steps to run now. */
  advance(frameDt: number): number {
    this.dropped = 0;
    if (!Number.isFinite(frameDt) || frameDt <= 0) return 0;
    const cap = this.step * this.maxSteps;
    const work = Math.min(frameDt, cap);
    this.lost += (frameDt - work) * 1000;
    this.acc += work;
    let steps = 0;
    while (this.acc >= this.step - 1e-9 && steps < this.maxSteps) {
      this.acc -= this.step;
      this.simulated += this.step * 1000;
      steps += 1;
    }
    // Float dust can leave a hair over one step; keep the blend in range.
    if (this.acc >= this.step) {
      this.dropped = Math.floor(this.acc / this.step);
      this.lost += this.acc * 1000;
      this.acc = 0;
    }
    return steps;
  }

  /** Drop the pending time, e.g. after a pause or a new race start. */
  reset(): void {
    this.acc = 0;
    this.dropped = 0;
  }

  get alpha(): number {
    return Math.min(1, Math.max(0, this.acc / this.step));
  }

  get lostMs(): number {
    return this.lost;
  }

  get simulatedMs(): number {
    return this.simulated;
  }

  get lastDroppedSteps(): number {
    return this.dropped;
  }

  summary(): FixedStepSummary {
    return {
      stepMs: Math.round(this.step * 1000 * 100) / 100,
      maxSteps: this.maxSteps,
      alpha: Math.round(this.alpha * 1000) / 1000,
      simulatedMs: Math.round(this.simulated),
      lostMs: Math.round(this.lost),
      lastDroppedSteps: this.dropped,
    };
  }
}
