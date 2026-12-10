/** Procedurally generated canvas textures. Keeps the build asset-free. */

import * as THREE from 'three';
import { Rng } from '../utils/math';

const cache = new Map<string, THREE.Texture>();

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return { canvas, ctx };
}

const toCss = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

/** Dark asphalt with fine grain and a few light specks. */
export function asphaltTexture(color: number): THREE.Texture {
  const key = `asphalt-${color}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const rng = new Rng(color % 99991);
  ctx.fillStyle = toCss(color);
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng.next() - 0.5) * 26;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);

  // Coarse patches to break up tiling.
  for (let i = 0; i < 42; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    const r = rng.range(6, 34);
    ctx.beginPath();
    ctx.fillStyle = `rgba(0,0,0,${rng.range(0.03, 0.1)})`;
    ctx.ellipse(x, y, r, r * rng.range(0.5, 1), rng.range(0, 3.14), 0, Math.PI * 2);
    ctx.fill();
  }

  // Rubber streaks along the driving direction.
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rng.range(0.05, 0.14)})`;
    const x = rng.range(0, size);
    ctx.fillRect(x, 0, rng.range(1, 4), size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Grass / sand / rock ground with mottled colour. */
export function groundTexture(base: number, alt: number): THREE.Texture {
  const key = `ground-${base}-${alt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const rng = new Rng((base ^ alt) % 88889);
  ctx.fillStyle = toCss(base);
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2600; i++) {
    const a = rng.next();
    ctx.fillStyle = a > 0.5 ? `rgba(255,255,255,${rng.range(0.015, 0.06)})` : `rgba(0,0,0,${rng.range(0.02, 0.08)})`;
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    ctx.fillRect(x, y, rng.range(1, 5), rng.range(1, 5));
  }

  for (let i = 0; i < 40; i++) {
    ctx.beginPath();
    ctx.fillStyle = toCss(alt);
    ctx.globalAlpha = rng.range(0.12, 0.4);
    ctx.ellipse(
      rng.range(0, size),
      rng.range(0, size),
      rng.range(8, 44),
      rng.range(6, 30),
      rng.range(0, 3.14),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Soft round sprite used for smoke, dust and sparks. */
export function smokeTexture(): THREE.Texture {
  const hit = cache.get('smoke');
  if (hit) return hit;
  const size = 128;
  const { canvas, ctx } = makeCanvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.5)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('smoke', tex);
  return tex;
}

/** Checkered finish line. */
export function checkerTexture(): THREE.Texture {
  const hit = cache.get('checker');
  if (hit) return hit;
  const size = 128;
  const { canvas, ctx } = makeCanvas(size);
  const cells = 8;
  const cell = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f6f8' : '#14171c';
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('checker', tex);
  return tex;
}

/** Neon sign / billboard with abstract stripes (no text, so no font issues). */
export function billboardTexture(colorA: number, colorB: number, seed: number): THREE.Texture {
  const key = `billboard-${colorA}-${colorB}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = toCss(colorA);
  ctx.fillRect(0, 0, w, h);
  const rng = new Rng(seed);
  ctx.fillStyle = toCss(colorB);
  for (let i = 0; i < 5; i++) {
    const y = rng.range(0, h);
    ctx.beginPath();
    ctx.moveTo(-10, y);
    ctx.lineTo(w * rng.range(0.5, 1), y - rng.range(6, 26));
    ctx.lineTo(w * rng.range(0.5, 1), y + rng.range(4, 16));
    ctx.lineTo(-10, y + rng.range(8, 26));
    ctx.fill();
  }
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#000';
  for (let i = 0; i < 20; i++) {
    ctx.fillRect(rng.range(0, w), 0, rng.range(1, 10), h);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Facade with a grid of randomly lit windows, reused by city blocks. */
export function windowsTexture(base: number, lit: number, seed = 5): THREE.Texture {
  const key = `windows-${base}-${lit}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = toCss(base);
  ctx.fillRect(0, 0, w, h);

  const rng = new Rng(seed * 7919 + base);
  const cols = 8;
  const rows = 22;
  const cw = w / cols;
  const ch = h / rows;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const on = rng.chance(0.34);
      ctx.fillStyle = on
        ? toCss(lit)
        : `rgba(255,255,255,${rng.range(0.02, 0.05)})`;
      ctx.globalAlpha = on ? rng.range(0.45, 0.95) : 1;
      ctx.fillRect(x * cw + cw * 0.22, y * ch + ch * 0.2, cw * 0.56, ch * 0.5);
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Vertical gradient used for the sky dome. */
export function skyTexture(top: number, bottom: number): THREE.Texture {
  const key = `sky-${top}-${bottom}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, toCss(top));
  g.addColorStop(0.55, toCss(top));
  g.addColorStop(0.82, toCss(bottom));
  g.addColorStop(1, toCss(bottom));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}
