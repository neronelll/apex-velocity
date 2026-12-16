/** Canvas minimap: track outline, rivals and the player arrow. */

import type { Track } from '../world/Track';
import type { Racer } from '../systems/RaceManager';
import { clamp } from '../utils/math';

interface Point {
  x: number;
  y: number;
}

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private outline: Point[] = [];
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private size = 260;
  private dpr = 1;
  /** Static outline cached once per track/size; per-frame drawing only moves dots. */
  private baseCanvas: HTMLCanvasElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap needs a 2D context');
    this.ctx = ctx;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.updateSize();
  }

  updateSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssSize = Math.max(rect.width, rect.height, 120);
    this.size = cssSize;
    this.canvas.width = Math.round(cssSize * this.dpr);
    this.canvas.height = Math.round(cssSize * this.dpr);
    if (this.outline.length) this.fit(this.outline);
    this.renderBase();
  }

  setTrack(track: Track): void {
    this.outline = track.flatOutline();
    this.updateSize();
  }

  /** Redraw the track outline/start marker into an offscreen layer. */
  private renderBase(): void {
    if (!this.outline.length) { this.baseCanvas = null; return; }
    const px = Math.max(1, this.canvas.width);
    if (!this.baseCanvas) this.baseCanvas = document.createElement('canvas');
    const base = this.baseCanvas;
    if (base.width !== px || base.height !== px) { base.width = px; base.height = px; }
    const ctx = base.getContext('2d');
    if (!ctx) return;
    const s = this.size;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    const sc = this.scale, ox = this.offsetX, oy = this.offsetY;
    ctx.moveTo(this.outline[0].x * sc + ox, this.outline[0].y * sc + oy);
    for (let i = 1; i < this.outline.length; i++) {
      ctx.lineTo(this.outline[i].x * sc + ox, this.outline[i].y * sc + oy);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(10, 14, 22, 0.9)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(this.outline[0].x * sc + ox, this.outline[0].y * sc + oy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  private fit(pts: Point[]): void {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const pad = this.size * 0.14;
    this.scale = Math.min((this.size - pad * 2) / w, (this.size - pad * 2) / h);
    this.offsetX = (this.size - w * this.scale) / 2 - minX * this.scale;
    this.offsetY = (this.size - h * this.scale) / 2 - minY * this.scale;

  }

  private toScreen(x: number, z: number): Point {
    return {
      x: x * this.scale + this.offsetX,
      y: z * this.scale + this.offsetY,
    };
  }

  draw(racers: Racer[], playerYaw: number): void {
    const ctx = this.ctx;
    const s = this.size;
    if (this.outline.length === 0) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, s, s);
      return;
    }
    if (!this.baseCanvas) this.renderBase();

    // One drawImage replaces the multi-hundred-point outline stroke path.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.baseCanvas) ctx.drawImage(this.baseCanvas, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const sc = this.scale, ox = this.offsetX, oy = this.offsetY;

    // Rivals.
    for (const racer of racers) {
      if (racer.isPlayer) continue;
      const pos = racer.car.position;
      ctx.fillStyle = `#${racer.color.toString(16).padStart(6, '0')}`;
      ctx.beginPath();
      ctx.arc(pos.x * sc + ox, pos.z * sc + oy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player arrow.
    const player = racers.find((r) => r.isPlayer);
    if (player) {
      ctx.save();
      ctx.translate(player.car.position.x * sc + ox, player.car.position.z * sc + oy);
      ctx.rotate(-playerYaw + Math.PI);
      ctx.fillStyle = '#c6ff2e';
      ctx.shadowColor = 'rgba(198,255,46,0.9)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(0, -5.4);
      ctx.lineTo(3.6, 4.2);
      ctx.lineTo(0, 2.2);
      ctx.lineTo(-3.6, 4.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  /** Draw a static preview for the circuit select screen. */
  drawPreview(canvas: HTMLCanvasElement, outline: Point[], color: string): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(120, rect.width);
    const h = Math.max(80, rect.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of outline) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const sw = Math.max(1, maxX - minX);
    const sh = Math.max(1, maxY - minY);
    const pad = 16;
    const scale = Math.min((w - pad * 2) / sw, (h - pad * 2) / sh);
    const ox = (w - sw * scale) / 2 - minX * scale;
    const oy = (h - sh * scale) / 2 - minY * scale;

    ctx.lineJoin = 'round';
    ctx.beginPath();
    outline.forEach((p, i) => {
      const x = p.x * scale + ox;
      const y = p.y * scale + oy;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
}

/** Utility for normalising an outline for thumbnails. */
export const outlineCache = (track: Track): Point[] => {
  const pts = track.flatOutline();
  return pts.map((p) => ({ x: p.x, y: p.y }));
};

export const clampPoint = clamp;
