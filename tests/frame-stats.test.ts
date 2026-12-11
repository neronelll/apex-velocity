import { describe, expect, it } from 'vitest';
import { FrameStats, LONG_FRAME_MS } from '../src/systems/FrameStats';

describe('frame stats', () => {
  it('computes p50, p95 and p99 over the window', () => {
    const stats = new FrameStats(200);
    for (let i = 1; i <= 100; i++) stats.record(i);
    const s = stats.summary('webgl');
    expect(s.sampleCount).toBe(100);
    expect(s.p50).toBe(50);
    expect(s.p95).toBe(95);
    expect(s.p99).toBe(99);
    expect(s.longestMs).toBe(100);
  });

  it('keeps at most its capacity and drops the oldest frames', () => {
    const stats = new FrameStats(120);
    for (let i = 0; i < 300; i++) stats.record(i + 1);
    const s = stats.summary();
    expect(s.capacity).toBe(120);
    expect(s.sampleCount).toBe(120);
    expect(Math.max(...s.samples)).toBe(300);
    expect(Math.min(...s.samples)).toBe(181);
  });

  it('counts long frames against the 30 FPS budget', () => {
    const stats = new FrameStats(10);
    for (let i = 0; i < 8; i++) stats.record(10);
    stats.record(LONG_FRAME_MS + 5);
    stats.record(LONG_FRAME_MS + 25);
    const s = stats.summary();
    expect(s.longFrames).toBe(2);
    expect(s.longFramePct).toBe(20);
  });

  it('reports draw calls and triangles and clears cleanly', () => {
    const stats = new FrameStats(8);
    stats.record(16, 120, 50000);
    stats.record(20, 100, 40000);
    const s = stats.summary('fallback-2d');
    expect(s.avgCalls).toBe(110);
    expect(s.avgTriangles).toBe(45000);
    expect(s.rendererMode).toBe('fallback-2d');
    stats.clear();
    expect(stats.sampleCount).toBe(0);
    expect(stats.summary().p95).toBe(0);
  });

  it('ignores invalid frame times', () => {
    const stats = new FrameStats(4);
    stats.record(Number.NaN);
    stats.record(-1);
    expect(stats.sampleCount).toBe(0);
  });
});
