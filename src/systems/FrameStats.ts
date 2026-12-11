/**
 * Bounded frame-time buffer for local diagnostics.
 * Never grows past its capacity and never writes to the DOM.
 */

export interface FrameSummary {
  capacity: number;
  sampleCount: number;
  p50: number;
  p95: number;
  p99: number;
  longestMs: number;
  longFrames: number;
  longFramePct: number;
  avgCalls: number;
  avgTriangles: number;
  rendererMode: string;
  samples: number[];
}

/** A frame slower than this counts as long (30 FPS budget). */
export const LONG_FRAME_MS = 1000 / 30;

const round = (value: number): number => Math.round(value * 100) / 100;

export class FrameStats {
  readonly capacity: number;
  private samples: number[] = [];
  private calls: number[] = [];
  private triangles: number[] = [];
  private next = 0;

  constructor(capacity = 240) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  record(ms: number, calls = 0, triangles = 0): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.samples[this.next] = ms;
    this.calls[this.next] = calls;
    this.triangles[this.next] = triangles;
    this.next = (this.next + 1) % this.capacity;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  clear(): void {
    this.samples = [];
    this.calls = [];
    this.triangles = [];
    this.next = 0;
  }

  /** Nearest-rank percentile over the current window. */
  percentile(p: number): number {
    if (!this.samples.length) return 0;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index];
  }

  summary(rendererMode = 'unknown'): FrameSummary {
    const longFrames = this.samples.filter((ms) => ms > LONG_FRAME_MS).length;
    const avg = (values: number[]): number =>
      values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
    return {
      capacity: this.capacity,
      sampleCount: this.samples.length,
      p50: round(this.percentile(50)),
      p95: round(this.percentile(95)),
      p99: round(this.percentile(99)),
      longestMs: round(this.samples.length ? Math.max(...this.samples) : 0),
      longFrames,
      longFramePct: this.samples.length ? round((longFrames / this.samples.length) * 100) : 0,
      avgCalls: round(avg(this.calls)),
      avgTriangles: round(avg(this.triangles)),
      rendererMode,
      samples: this.samples.map(round),
    };
  }
}
