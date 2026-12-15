/**
 * Procedurally generated canvas textures. Keeps the build asset-free.
 * Detailed version: asphalt with cracks/stains/aggregate, concrete,
 * building facades with glass balconies / AC units / signs, neon signs,
 * billboards with real layouts, road markings, tyre sidewall, carbon,
 * ground with texture detail, sky with sun glow and clouds.
 */

import * as THREE from 'three';
import { Rng } from '../utils/math';

const cache = new Map<string, THREE.Texture>();

function makeCanvas(w: number, h = w): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return { canvas, ctx };
}

const toCss = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

/** Mix two colors 0..1. */
function mix(a: number, b: number, t: number): string {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `rgb(${r},${g},${bl})`;
}

function finish(canvas: HTMLCanvasElement, key: string, repeat = true): THREE.Texture {
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Grain helper: random per-pixel noise. */
function grain(ctx: CanvasRenderingContext2D, w: number, h: number, rng: Rng, amt: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng.next() - 0.5) * amt;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

/** Seamless 16 m course layer. Fine aggregate is sampled at a separate
 * frequency so flecks never turn into large square stones in chase view. */
export function asphaltTexture(color: number): THREE.Texture {
  const key = `asphalt5-${color}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const n = 1024;
  const { canvas, ctx } = makeCanvas(n);
  const rng = new Rng(color + 71);
  const img = ctx.getImageData(0, 0, n, n);
  const wear = new Float32Array(n);
  for (let x = 0; x < n; x++) {
    const u = x / n;
    const lane = Math.abs(u - 0.5);
    wear[x] = 14 * (lane ** 8) * 256 + rng.range(-2.4, 2.4);
  }
  for (let y = 0; y < n; y++) {
    const phase = 2 * Math.PI * y / n;
    const drift = Math.round(4 * Math.sin(phase) + 1.5 * Math.cos(phase * 2));
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      // Real asphalt is a dark matte surface with fine stone; the old ±33
      // grain read as pale gravel from the chase camera.
      const grain = (rng.next() + rng.next() - 1) * 14 + (rng.next() - 0.5) * 7;
      // Slow tonal patches from old repairs and binder richness.
      const patch = 5.5 * Math.sin(phase * .7 + x * .011) * Math.cos(x * .026 - phase * .6)
        + 2.6 * Math.sin(x * .077 + phase * 1.9);
      const v = 4 - wear[(x + drift + n) % n] * .75 + grain + patch
        + 2.4 * Math.sin(14 * Math.PI * x / n + phase);
      img.data[i] = (color >> 16) + v + 3;
      img.data[i + 1] = ((color >> 8) & 255) + v;
      img.data[i + 2] = (color & 255) + v - 4;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(canvas, key);
}

/** Shared centimetre-scale surface data, not a second diffuse layer. */
export function aggregateTexture(): THREE.Texture {
  const key = 'aggregate';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(512);
  const rng = new Rng(8081);
  const img = ctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 126 + (rng.next() + rng.next() - 1) * 117;
    img.data[i] = v;
    // The dry road must stay matte even on the darkest grains.
    img.data[i + 1] = 167 + v * .29;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = finish(canvas, key);
  tex.colorSpace = THREE.NoColorSpace;
  tex.repeat.set(5, 5);
  return tex;
}

/** Unitless road roughness: matte dry asphalt with wide tonal variation and wet-sheen pooling. Roughness multiplies this map because Three samples roughnessMap.g. */
export function roadRoughnessTexture(): THREE.Texture {
  const key = 'road-roughness-2';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(512);
  const rng = new Rng(6419);
  const img = ctx.getImageData(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * 4;
    const low = .5 + .5 * Math.sin(x * .035 + 2.2 * Math.sin(y * .011)) * Math.cos(y * .027 - 1.7 * Math.sin(x * .009));
    const grain = rng.next() * .16;
    const v = Math.max(90, Math.min(242, Math.round(128 + low * 112 + grain * 255)));
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = finish(canvas, key);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Builds a tangent-space normal map from a height canvas. Sobel filter with wrap-around so the map stays tileable. */
function normalMapFromHeight(height: Float32Array, size: number, strength: number, key: string): THREE.Texture {
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xm = (x - 1 + size) % size, xp = (x + 1) % size;
    const ym = (y - 1 + size) % size, yp = (y + 1) % size;
    const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
    const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
    const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
    const i = (y * size + x) * 4;
    img.data[i] = (-dx * inv * .5 + .5) * 255;
    img.data[i + 1] = (-dy * inv * .5 + .5) * 255;
    img.data[i + 2] = inv * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = finish(canvas, key);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Procedural normal map for asphalt: fine aggregate bumps plus sparse cracks. Matches the 16 m asphalt repeat. */
export function asphaltNormalTexture(): THREE.Texture {
  const key = 'asphalt-normal-3';
  const hit = cache.get(key);
  if (hit) return hit;
  const n = 512;
  const rng = new Rng(313);
  const h = new Float32Array(n * n);
  // Smooth, tileable undulation only. Per-pixel white noise aliased into large
  // camouflage blotches once the map was minified in the chase camera.
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n * Math.PI * 2, v = y / n * Math.PI * 2;
    h[y * n + x] = .09 * Math.sin(u * 3 + 1.7) * Math.cos(v * 2 + .4)
      + .05 * Math.sin(u * 7 - v * 5 + 2.1) + .04 * Math.cos(v * 11 + u * 2);
  }
  // Aggregate stones: fewer and larger than before. Sub-pixel stones were the
  // high-frequency source that turned into blotches when the map was minified.
  for (let i = 0; i < 9000; i++) {
    const cx = rng.range(0, n), cy = rng.range(0, n), r = rng.range(1.6, 4.2);
    const a = rng.range(.22, .5);
    const x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r);
    const y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const q = 1 - Math.hypot(x - cx, y - cy) / r;
      if (q > 0) h[((y + n) % n) * n + ((x + n) % n)] += a * q;
    }
  }
  // Hairline cracks: short random walks carved down.
  for (let i = 0; i < 24; i++) {
    let x = rng.range(0, n), y = rng.range(0, n), ang = rng.range(0, Math.PI * 2);
    for (let s = 0; s < 70; s++) {
      ang += rng.range(-.5, .5);
      x = (x + Math.cos(ang) * 1.5 + n) % n;
      y = (y + Math.sin(ang) * 1.5 + n) % n;
      const xi = Math.floor(x), yi = Math.floor(y);
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++)
        h[((yi + oy) % n) * n + ((xi + ox + n) % n)] -= (ox === 0 && oy === 0) ? .18 : .06;
    }
  }
  return normalMapFromHeight(h, n, 2.4, key);
}

/** Procedural normal map for concrete: formwork pores and board grain. */
export function concreteNormalTexture(): THREE.Texture {
  const key = 'concrete-normal';
  const hit = cache.get(key);
  if (hit) return hit;
  const n = 256;
  const rng = new Rng(547);
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = rng.next() * .35;
  // Blow holes (air voids).
  for (let i = 0; i < 260; i++) {
    const cx = rng.range(0, n), cy = rng.range(0, n), r = rng.range(1, 2.6);
    const x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r);
    const y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const q = 1 - Math.hypot(x - cx, y - cy) / r;
      if (q > 0) h[((y + n) % n) * n + ((x + n) % n)] -= .7 * q;
    }
  }
  // Board-form grooves every 64 px.
  for (let y = 0; y < n; y += 64) for (let x = 0; x < n; x++) h[y * n + x] -= .45;
  return normalMapFromHeight(h, n, 3.0, key);
}

/** Procedural normal map for ground: clumps, pebbles and blade-scale noise. */
export function groundNormalTexture(): THREE.Texture {
  const key = 'ground-normal';
  const hit = cache.get(key);
  if (hit) return hit;
  const n = 512;
  const rng = new Rng(881);
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = rng.next() * .5;
  // Soil clumps.
  for (let i = 0; i < 1400; i++) {
    const cx = rng.range(0, n), cy = rng.range(0, n), r = rng.range(3, 11);
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const q = 1 - Math.hypot(x - cx, y - cy) / r;
        if (q > 0) h[((y + n) % n) * n + ((x + n) % n)] += .45 * q;
      }
  }
  // Pebbles.
  for (let i = 0; i < 2600; i++) {
    const cx = rng.range(0, n), cy = rng.range(0, n), r = rng.range(.8, 2.2);
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const q = 1 - Math.hypot(x - cx, y - cy) / r;
        if (q > 0) h[((y + n) % n) * n + ((x + n) % n)] += .8 * q;
      }
  }
  return normalMapFromHeight(h, n, 3.4, key);
}

/** Single-channel dirty factor for the road shader: 255 = clean, 0 = grimy.
 * Bright base with dark streaks, plus dark shoulder strips at both edges.
 * Red channel is sampled by RoadWear (Three reads .r for this use). */
export function dryTrackDirtyTexture(): THREE.Texture {
  const key = 'dry-track-dirty-v4';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(512);
  const rng = new Rng(1237);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 512, 512);
  const edge = ctx.createLinearGradient(0, 0, 512, 0);
  edge.addColorStop(0, 'rgba(18,12,6,0.96)');
  edge.addColorStop(0.10, 'rgba(18,12,6,0.82)');
  edge.addColorStop(0.18, 'rgba(18,12,6,0.28)');
  edge.addColorStop(0.26, 'rgba(18,12,6,0)');
  edge.addColorStop(0.5, 'rgba(0,0,0,0)');
  edge.addColorStop(0.88, 'rgba(0,0,0,0)');
  edge.addColorStop(0.74, 'rgba(18,12,6,0)');
  edge.addColorStop(0.82, 'rgba(18,12,6,0.28)');
  edge.addColorStop(0.90, 'rgba(18,12,6,0.82)');
  edge.addColorStop(1, 'rgba(18,12,6,0.96)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 512, 512);
  // Wheel ruts: dry dust collects there too, so the band is wider and
  // slightly stronger than the shoulder falloff.
  for (const cx of [154, 358]) {
    const band = ctx.createLinearGradient(cx - 74, 0, cx + 74, 0);
    band.addColorStop(0, 'rgba(0,0,0,0)');
    band.addColorStop(0.5, 'rgba(20,14,8,0.96)');
    band.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = band;
    ctx.fillRect(cx - 74, 0, 148, 512);
  }
  for (let i = 0; i < 90; i++) {
    const x = rng.range(0, 512), y = rng.range(0, 512), l = rng.range(60, 300);
    // Keep the middle of the lanes relatively clean so the dirt reads at the edges and in the ruts.
    const centre = 1 - Math.min(1, Math.abs(x - 256) / 190);
    ctx.strokeStyle = `rgba(24,17,10,${rng.range(0.10, 0.32) * (1 - .75 * centre)})`;
    ctx.lineWidth = rng.range(2, 9);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rng.range(-8, 8), y + l);
    ctx.stroke();
  }
  // Dust drifts ALONG the road, so the stains are stretched in V. Round blobs
  // read as camouflage patches every 16 m of tarmac.
  for (let i = 0; i < 34; i++) {
    const x = rng.range(0, 512), y = rng.range(0, 512), r = rng.range(14, 46);
    const centre = 1 - Math.min(1, Math.abs(x - 256) / 190);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, rng.range(2.4, 4.6));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, `rgba(26,19,11,${rng.range(0.14, 0.3) * (1 - .7 * centre)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  grain(ctx, 512, 512, rng, 14);
  const tex = finish(canvas, key);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}
export function kerbTexture(a: number, b: number): THREE.Texture {
  const key = `kerbs-${a}-${b}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(128, 512);
  ctx.fillStyle = toCss(a);
  ctx.fillRect(0, 0, 128, 256);
  ctx.fillStyle = toCss(b);
  ctx.fillRect(0, 256, 128, 256);
  for (let y = 0; y < 512; y += 32) {
    ctx.fillStyle = '#100a0644';
    ctx.fillRect(0, y, 128, 2);
    ctx.fillStyle = '#ffffff52';
    ctx.fillRect(0, y + 2, 128, 1);
  }
  // Rubber collects on the inside shoulder and in the expansion joints.
  const rng = new Rng(41);
  const edge = ctx.createLinearGradient(0, 0, 128, 0);
  edge.addColorStop(0, '#1a191659');
  edge.addColorStop(.33, '#27211d14');
  edge.addColorStop(.8, '#221c1700');
  edge.addColorStop(1, '#1e150f45');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = i % 4 ? '#18181927' : '#f6e1ba52';
    ctx.fillRect(128 * rng.next() ** 2, rng.range(0, 512), rng.range(.6, 3), rng.range(2, 23));
  }
  grain(ctx, 128, 512, rng, 36);
  return finish(canvas, key);
}

/** Concrete wall / sidewalk texture with form lines, stains and streaks. */
export function concreteTexture(base = 0x8a8f96, seed = 3): THREE.Texture {
  const key = `concrete-${base}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const rng = new Rng(seed * 31337 + base);
  ctx.fillStyle = toCss(base);
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 5000; i++) {
    ctx.fillStyle = rng.chance(0.5) ? `rgba(255,255,255,${rng.range(0.02, 0.08)})` : `rgba(0,0,0,${rng.range(0.03, 0.1)})`;
    ctx.fillRect(rng.range(0, size), rng.range(0, size), rng.range(1, 4), rng.range(1, 4));
  }
  // Vertical water streaks.
  for (let i = 0; i < 26; i++) {
    const x = rng.range(0, size);
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, `rgba(30,30,34,${rng.range(0.1, 0.3)})`);
    g.addColorStop(1, 'rgba(30,30,34,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, rng.range(0, 60), rng.range(2, 9), size);
  }
  // Horizontal formwork lines.
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 42; y < size; y += 64) ctx.fillRect(0, y, size, 2);
  // Cracks.
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 5; i++) {
    let x = rng.range(0, size), y = rng.range(0, size);
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) { x += rng.range(-20, 20); y += rng.range(-8, 24); ctx.lineTo(x, y); }
    ctx.stroke();
  }
  grain(ctx, size, size, rng, 14);
  return finish(canvas, key);
}

/** Grass / sand / rock ground with mottled colour and blade detail. */
export function groundTexture(base: number, alt: number): THREE.Texture {
  const key = `ground2-${base}-${alt}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const size = 1024;
  const { canvas, ctx } = makeCanvas(size);
  const rng = new Rng((base ^ alt) % 88889);

  ctx.fillStyle = toCss(base);
  ctx.fillRect(0, 0, size, size);

  // Mottled patches.
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = rng.chance(0.5) ? mix(base, alt, rng.range(0.3, 0.8)) : mix(base, 0x000000, rng.range(0.05, 0.2));
    ctx.globalAlpha = rng.range(0.12, 0.45);
    ctx.beginPath();
    ctx.ellipse(rng.range(0, size), rng.range(0, size), rng.range(16, 140), rng.range(12, 90), rng.range(0, 3.14), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Blade / pebble detail.
  for (let i = 0; i < 42000; i++) {
    const x = rng.range(0, size), y = rng.range(0, size);
    ctx.strokeStyle = rng.chance(0.55) ? `rgba(255,255,255,${rng.range(0.03, 0.12)})` : `rgba(0,0,0,${rng.range(0.04, 0.14)})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rng.range(-2, 2), y - rng.range(1, 5));
    ctx.stroke();
  }
  // Small stones.
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = `rgba(200,200,205,${rng.range(0.1, 0.35)})`;
    ctx.beginPath();
    ctx.arc(rng.range(0, size), rng.range(0, size), rng.range(0.8, 2.6), 0, Math.PI * 2);
    ctx.fill();
  }
  grain(ctx, size, size, rng, 12);
  return finish(canvas, key);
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
  // Puffy irregular edge.
  const rng = new Rng(99);
  for (let i = 0; i < 40; i++) {
    const a = rng.range(0, Math.PI * 2), r = rng.range(14, 52);
    const x = size / 2 + Math.cos(a) * r, y = size / 2 + Math.sin(a) * r;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, rng.range(6, 18));
    gg.addColorStop(0, 'rgba(255,255,255,0.16)');
    gg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(x, y, 18, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('smoke', tex);
  return tex;
}

/** Checkered finish line with worn paint. */
export function checkerTexture(): THREE.Texture {
  const hit = cache.get('checker2');
  if (hit) return hit;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const rng = new Rng(4242);
  const cells = 10;
  const cell = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const light = (x + y) % 2 === 0;
      ctx.fillStyle = light ? '#eef1f4' : '#15181d';
      ctx.fillRect(x * cell, y * cell, cell, cell);
      // Worn paint speckle.
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = light ? `rgba(60,60,64,${rng.range(0.05, 0.25)})` : `rgba(230,235,240,${rng.range(0.04, 0.18)})`;
        ctx.fillRect(x * cell + rng.range(0, cell), y * cell + rng.range(0, cell), rng.range(1, 3), rng.range(1, 3));
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.strokeRect(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1);
    }
  }
  grain(ctx, size, size, rng, 16);
  return finish(canvas, 'checker2');
}

/**
 * Billboard with a designed layout: dark background, big diagonal slash,
 * brand-ish bars and a speed readout block. No text (keeps it font-safe),
 * but reads like a modern sports ad.
 */
export function billboardTexture(colorA: number, colorB: number, seed: number): THREE.Texture {
  const key = `billboard2-${colorA}-${colorB}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 512, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(seed);

  // Background gradient.
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, toCss(colorA));
  g.addColorStop(1, mix(colorA, 0x000000, 0.45));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Big diagonal slash in accent.
  ctx.fillStyle = toCss(colorB);
  ctx.beginPath();
  ctx.moveTo(w * 0.08, h);
  ctx.lineTo(w * 0.62, 0);
  ctx.lineTo(w * 0.78, 0);
  ctx.lineTo(w * 0.24, h);
  ctx.closePath();
  ctx.fill();

  // Thin parallel stripe.
  ctx.beginPath();
  ctx.moveTo(w * 0.3, h);
  ctx.lineTo(w * 0.84, 0);
  ctx.lineTo(w * 0.9, 0);
  ctx.lineTo(w * 0.36, h);
  ctx.closePath();
  ctx.globalAlpha = 0.7;
  ctx.fill();
  ctx.globalAlpha = 1;

  // Headline bars (abstract type): thick white block + thin subtitle bar.
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  const bx = w * 0.66, by = h * 0.22;
  ctx.fillRect(bx, by, w * 0.26, 26);
  ctx.fillRect(bx, by + 38, w * 0.19, 26);
  ctx.fillStyle = toCss(colorB);
  ctx.fillRect(bx, by + 76, w * 0.13, 12);
  // Small squares row.
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.35 + i * 0.16})`;
    ctx.fillRect(bx + i * 18, by + 100, 11, 11);
  }

  // Speed-line accents bottom-left.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let i = 0; i < 5; i++) {
    ctx.fillRect(w * 0.05, h * 0.72 + i * 12, rng.range(30, 90), 5);
  }

  // Subtle scanlines / gloss diagonal.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.35); ctx.lineTo(w * 0.5, 0); ctx.lineTo(w * 0.8, 0); ctx.lineTo(w * 0.3, h * 0.35);
  ctx.closePath(); ctx.fill();

  grain(ctx, w, h, rng, 10);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Neon vertical sign for city streets (glowing bars + dots). */
export function neonSignTexture(color: number, seed: number): THREE.Texture {
  const key = `neon-${color}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 128, h = 384;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(seed);
  ctx.fillStyle = '#0b0e16';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = toCss(color);
  ctx.lineWidth = 4;
  ctx.shadowColor = toCss(color);
  ctx.shadowBlur = 18;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  // Inner bars.
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    const y = 60 + i * 58;
    ctx.moveTo(30, y);
    ctx.lineTo(w - 30 - rng.range(0, 44), y);
    ctx.stroke();
  }
  // Dot column.
  ctx.fillStyle = toCss(color);
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    ctx.arc(w - 30, 52 + i * 46, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/**
 * Detailed building facade: concrete/brick base with window grid, glass
 * reflections on random panes, balconies, AC units, floor lines and grime.
 * Lit windows stay bright for night emissive use.
 */
export function windowsTexture(base: number, lit: number, seed = 5, variant = 0, night = false): THREE.Texture {
  const key = `windows5-${base}-${lit}-${seed}-${variant}-${night}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const w = 512;
  const h = 1024;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(seed * 7919 + base);
  const warmNight = ['#ffc36e', '#ffd086', '#ffb45a', '#ffdca4', '#f2a84a'];
  const coolNight = ['#7fcfff', '#a6dcff', '#c7ebff', '#6be0e8'];
  const neonNight = ['#ff6f9f', '#c79bff', '#ff9d5c', '#6ff0d0'];
  const pickNight = (): string => {
    const r = rng.next();
    return r < 0.58 ? rng.pick(warmNight) : r < 0.83 ? rng.pick(coolNight) : rng.pick(neonNight);
  };
  const shopSign = ['#ff2e63', '#00c8e0', '#ffb02e', '#9d6bff', '#2ee6a8', '#ff7a2e'];
  const drawShopfront = (x: number, y: number, sw: number, sh: number, cols: number, xx: number): void => {
    const sx = x + 1, sw2 = sw / cols - 2;
    ctx.fillStyle = '#0a0e16';
    ctx.fillRect(x, y, sw, sh);
    const litWarm = rng.chance(0.68);
    const glow = ctx.createLinearGradient(0, y + sh * 0.26, 0, y + sh);
    glow.addColorStop(0, litWarm ? '#f7d9a6' : '#a9dcf5');
    glow.addColorStop(0.45, litWarm ? '#e8ae62' : '#5fa8cc');
    glow.addColorStop(1, litWarm ? '#5c3718' : '#15344a');
    ctx.fillStyle = glow;
    ctx.fillRect(sx + 3, y + sh * 0.28, sw2 - 6, sh * 0.64);
    // Window mullions + shopper silhouettes.
    ctx.fillStyle = 'rgba(8,11,17,0.82)';
    ctx.fillRect(sx + sw2 * 0.5 - 1.5, y + sh * 0.28, 3, sh * 0.64);
    ctx.fillStyle = 'rgba(8,10,15,0.55)';
    for (let k = 0; k < 3; k++) {
      const px = sx + 5 + rng.range(0, Math.max(4, sw2 - 16));
      const ph = sh * rng.range(0.18, 0.4);
      ctx.fillRect(px, y + sh * 0.92 - ph, rng.range(3.5, 8), ph);
    }
    // Illuminated fascia sign above the glass.
    const sign = shopSign[(xx + Math.floor(rng.range(0, 3))) % shopSign.length];
    ctx.fillStyle = sign;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(sx + 2, y + sh * 0.05, sw2 - 4, sh * 0.15);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(sx + 8, y + sh * 0.09, sw2 * rng.range(0.25, 0.5), sh * 0.045);
  };

  // Base wall with vertical tonal variation + concrete panel seams.
  ctx.fillStyle = night ? mix(base, 0x04070f, 0.62) : toCss(base);
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 140; i++) {
    ctx.fillStyle = rng.chance(0.5)
      ? `rgba(255,255,255,${night ? 0.028 : 0.045})`
      : `rgba(0,0,0,${night ? 0.1 : 0.07})`;
    ctx.fillRect(rng.range(0, w), rng.range(0, h), rng.range(14, 110), rng.range(18, 150));
  }
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let x = w / 4; x < w; x += w / 4) ctx.fillRect(x - 1, 0, 2, h);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let x = w / 4; x < w; x += w / 4) ctx.fillRect(x + 1, 0, 1, h);
  // Floor slabs.
  const cols = [8,6,10][variant], rows = 18;
  const cw = w / cols, ch = h / rows;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let y = 0; y <= rows; y++) ctx.fillRect(0, y * ch - 1, w, 3);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  for (let y = 0; y <= rows; y++) ctx.fillRect(0, y * ch + 2, w, 2);

  for (let yy = 0; yy < rows; yy++) {
    for (let xx = 0; xx < cols; xx++) {
      if (night && yy === rows - 1) {
        // Ground-floor retail band with glowing shopfronts and fascia signs.
        drawShopfront(xx * cw, yy * ch, cw, ch, 1, xx + variant * 3);
        continue;
      }
      if (variant !== 0) {
        // Ribbon glazing on offices, vertical fins on hotel façades.
        const x=xx*cw,y=yy*ch;
        const office=variant===1;
        const litRoom=night && rng.chance(office?.18:.26);
        const glaze=ctx.createLinearGradient(x,y,x+cw*.23,y+ch);
        const blue=night?0x10203a:0x83a1b3;
        if (litRoom) {
          const tone = pickNight();
          glaze.addColorStop(0, tone);
          glaze.addColorStop(0.55, tone);
          glaze.addColorStop(1, office ? '#6a4530' : '#8a5a3c');
          ctx.fillStyle = glaze;
          ctx.fillRect(x+2,y+2,cw-4,ch*(office?.65:.89));
          // Blinds / interior partitions break up the lit rectangle.
          ctx.fillStyle = 'rgba(0,0,0,0.24)';
          for (let bl = 1; bl < 4; bl++) ctx.fillRect(x+2, y+2+bl*ch*(office?.15:.2), cw-4, 2);
          if (office) { ctx.fillStyle = 'rgba(8,12,20,0.78)'; ctx.fillRect(x+cw*.43, y+2, 2.5, ch*.65); }
          else { ctx.fillStyle = 'rgba(8,10,16,0.35)'; ctx.fillRect(x+2+rng.range(4,cw*.5), y+ch*.3, rng.range(5,12), ch*.58); }
        } else {
          glaze.addColorStop(0,mix(blue,base,.08+.64*yy/rows));
          glaze.addColorStop(1,night?mix(blue,0x060b16,.5):mix(blue,base,.81));
          ctx.fillStyle=glaze;
          ctx.fillRect(x+2,y+2,cw-4,ch*(office?.65:.89));
          ctx.fillStyle='rgba(150,190,230,0.07)';
          ctx.beginPath();
          ctx.moveTo(x+2, y+ch*(office?.65:.89));
          ctx.lineTo(x+cw*.55, y+2); ctx.lineTo(x+cw*.78, y+2); ctx.lineTo(x+2, y+ch*(office?.58:.76));
          ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle='rgba(15,22,32,.74)';
        ctx.fillRect(x+cw*.45,y+2,2,ch*.88);
        ctx.fillStyle=night?'#2b3650':'#c3c6c1';
        if(office) ctx.fillRect(x,y+ch*.75,cw,ch*.17);
        else ctx.fillRect(x,y,cw*.12,ch);
        if(night && (office ? yy%6===0 : xx===0)) {
          ctx.fillStyle=office?'#60cbff':'#ff7167';
          if(office) { ctx.fillRect(x,y+ch*.72,cw,2.4); ctx.fillRect(x,y+ch*.70,cw,5); ctx.globalAlpha=.35; ctx.fillStyle='#60cbff'; ctx.fillRect(x,y+ch*.76,cw,ch*.22); ctx.globalAlpha=1; }
          else ctx.fillRect(x+1,y,3,ch);
        }
        continue;
      }
      const x = xx * cw + cw * 0.16;
      const y = yy * ch + ch * 0.18;
      const ww = cw * 0.68, hh = ch * 0.58;
      const r = rng.next();

      // Frame.
      ctx.fillStyle = 'rgba(10,12,16,0.85)';
      ctx.fillRect(x - 3, y - 3, ww + 6, hh + 6);
      // Sill highlight under the frame.
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(x - 3, y + hh + 3, ww + 6, 2);

      if (r < (night ? 0.26 : 0.07)) {
        if (night) {
          const tone = pickNight();
          const g = ctx.createLinearGradient(x, y, x, y + hh);
          g.addColorStop(0, tone);
          g.addColorStop(0.55, tone);
          g.addColorStop(1, 'rgba(60,34,18,0.92)');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, ww, hh);
          // Ceiling lamp hotspot.
          const lg = ctx.createRadialGradient(
            x + ww * rng.range(0.25, 0.75), y + hh * rng.range(0.15, 0.45), 1,
            x + ww * 0.5, y + hh * 0.35, ww * 0.7,
          );
          lg.addColorStop(0, 'rgba(255,255,255,0.42)');
          lg.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = lg;
          ctx.fillRect(x, y, ww, hh);
          // Mullions, blinds, curtains and a resident silhouette.
          ctx.fillStyle = 'rgba(0,0,0,0.3)';
          if (rng.chance(0.55)) ctx.fillRect(x + ww / 2 - 1.5, y, 3, hh);
          if (rng.chance(0.4)) ctx.fillRect(x, y + hh / 2 - 1.5, ww, 3);
          if (rng.chance(0.42)) {
            ctx.fillStyle = 'rgba(0,0,0,0.24)';
            const bands = Math.floor(rng.range(3, 7));
            for (let bb = 0; bb < bands; bb++) ctx.fillRect(x, y + bb * (hh / bands), ww, 1.6);
          }
          if (rng.chance(0.3)) {
            ctx.fillStyle = 'rgba(8,10,16,0.5)';
            const px = x + ww * rng.range(0.3, 0.72);
            const ph = hh * rng.range(0.28, 0.55);
            ctx.fillRect(px, y + hh - ph, rng.range(4, 9), ph);
          }
          if (rng.chance(0.3)) {
            ctx.fillStyle = 'rgba(8,10,16,0.3)';
            ctx.fillRect(x, y, ww * rng.range(0.15, 0.4), hh);
          }
        } else {
          // Lit window with warm/cool tone and a darker mullion cross.
          const warm = rng.chance(0.75);
          ctx.fillStyle = warm ? toCss(lit) : '#bcd8ff';
          ctx.globalAlpha = rng.range(0.55, 1);
          ctx.fillRect(x, y, ww, hh);
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(0,0,0,0.3)';
          if (rng.chance(0.65)) ctx.fillRect(x + ww / 2 - 1.5, y, 3, hh);
          if (rng.chance(0.45)) ctx.fillRect(x, y + hh / 2 - 1.5, ww, 3);
          // Desk lamp / screen glow spot in some lit rooms.
          if (rng.chance(0.3)) {
            const lx = x + rng.range(ww * 0.2, ww * 0.8), ly = y + rng.range(hh * 0.3, hh * 0.8);
            const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, ww * 0.42);
            lg.addColorStop(0, 'rgba(255,255,255,0.5)');
            lg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = lg;
            ctx.beginPath(); ctx.arc(lx, ly, ww * 0.42, 0, Math.PI * 2); ctx.fill();
          }
          // Curtain edge.
          if (rng.chance(0.35)) {
            ctx.fillStyle = 'rgba(0,0,0,0.18)';
            ctx.fillRect(x, y, ww * rng.range(0.2, 0.45), hh);
          }
          // Plant silhouette on some sills.
          if (rng.chance(0.16)) {
            ctx.fillStyle = 'rgba(8,14,8,0.75)';
            const px = x + ww * rng.range(0.25, 0.7);
            for (let leaf = 0; leaf < 5; leaf++) {
              ctx.beginPath();
              ctx.ellipse(px + rng.range(-8, 8), y + hh - rng.range(4, 14), rng.range(3, 7), rng.range(6, 12), rng.range(-0.6, 0.6), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      } else if (r < 0.72) {
        // Dark glass with diagonal sky reflection.
        const g = ctx.createLinearGradient(x, y, x + ww, y + hh);
        const tone = rng.pick(['#1c2f4a', '#14202f', '#24384f', '#101b29']);
        g.addColorStop(0, tone);
        g.addColorStop(0.45, night?'#28364d':'#576f89');
        g.addColorStop(0.62, tone);
        g.addColorStop(1, '#0c1622');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, ww, hh);
        ctx.fillStyle = 'rgba(255,255,255,0.046)';
        ctx.beginPath();
        ctx.moveTo(x, y + hh * 0.75);
        ctx.lineTo(x + ww * 0.55, y);
        ctx.lineTo(x + ww * 0.8, y);
        ctx.lineTo(x + ww * 0.25, y + hh * 0.75);
        ctx.closePath(); ctx.fill();
      } else {
        // Blinded / empty window.
        ctx.fillStyle = mix(base, 0x000000, 0.35);
        ctx.fillRect(x, y, ww, hh);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        for (let s = 0; s < 4; s++) ctx.fillRect(x, y + s * (hh / 4), ww, 2);
      }

      // Balcony slab on some floors.
      if (rng.chance(0.16)) {
        ctx.fillStyle = 'rgba(16,18,22,0.9)';
        ctx.fillRect(x - 3, y + hh + 1, ww + 6, 4);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x - 3, y + hh + 5, ww + 6, 2);
        // Railing bars.
        ctx.fillStyle = 'rgba(12,14,18,0.9)';
        for (let b = 0; b < ww; b += 5) ctx.fillRect(x + b, y + hh - 5, 1.4, 6);
      }

      // AC unit under some windows.
      if (rng.chance(0.13)) {
        const ax = x + rng.range(0, ww - 12), ay = y + hh + 4;
        ctx.fillStyle = '#b8bec6';
        ctx.fillRect(ax, ay, 13, 9);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        for (let v = 0; v < 3; v++) ctx.fillRect(ax + 2 + v * 4, ay + 1, 2, 7);
      }
    }
  }

  if (night) {
    const accents = ['#ff2e63', '#00e0ff', '#ffb02e', '#9d6bff', '#c6ff2e'];
    // Roof crown light band (reads along the skyline under bloom).
    const crown = accents[(seed + variant) % accents.length];
    ctx.save();
    ctx.shadowColor = crown;
    ctx.shadowBlur = 16;
    ctx.fillStyle = crown;
    ctx.fillRect(0, 1, w, 7);
    ctx.restore();
    // Vertical neon blade baked into the facade on some buildings.
    const blades = variant === 0 ? 2 : 1;
    for (let i = 0; i < blades; i++) {
      const bx = rng.range(w * 0.08, w * 0.92);
      const col = accents[Math.floor(rng.range(0, accents.length))];
      ctx.save();
      ctx.shadowColor = col;
      ctx.shadowBlur = 14;
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(bx, ch * 1.2, 5, h * rng.range(0.42, 0.8));
      ctx.restore();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(bx + 1.5, ch * 1.2, 2, h * rng.range(0.2, 0.4));
    }
  }
  // Grime streaks running down.
  for (let i = 0; i < 30; i++) {
    const x = rng.range(0, w);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgba(8,8,10,${rng.range(0.08, 0.22)})`);
    g.addColorStop(1, 'rgba(8,8,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, rng.range(0, 80), rng.range(2, 7), h);
  }
  // A couple of pipes.
  ctx.fillStyle = 'rgba(140,148,158,0.8)';
  for (let i = 0; i < 2; i++) {
    const x = rng.range(10, w - 10);
    ctx.fillRect(x, 0, 3, h);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x + 3, 0, 1.5, h);
    ctx.fillStyle = 'rgba(140,148,158,0.8)';
  }

  grain(ctx, w, h, rng, 10);
  return finish(canvas, key);
}

/**
 * Race livery painted on a canvas: diagonal stripes, sponsor panels,
 * a big door number and small logos. Applied as a decal skin over the
 * body colour so cars are never plain single-colour.
 */
export function liveryTexture(body: number, accent: number, number: number, seed = 1): THREE.Texture {
  const key = `livery-${body}-${accent}-${number}-${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 1024, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(seed * 31337 + number);

  // Base: body colour with a soft vertical shade.
  ctx.fillStyle = toCss(body);
  ctx.fillRect(0, 0, w, h);
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,255,255,0.10)');
  shade.addColorStop(0.55, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  // Diagonal accent slashes along the side.
  ctx.fillStyle = toCss(accent);
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  ctx.moveTo(w * 0.06, h); ctx.lineTo(w * 0.44, 0); ctx.lineTo(w * 0.56, 0); ctx.lineTo(w * 0.18, h);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w * 0.2, h); ctx.lineTo(w * 0.58, 0); ctx.lineTo(w * 0.63, 0); ctx.lineTo(w * 0.25, h);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.moveTo(w * 0.62, h); ctx.lineTo(w * 0.84, 0); ctx.lineTo(w * 0.9, 0); ctx.lineTo(w * 0.68, h);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;

  // White sponsor panel with dark text bars (no font risk: blocks + letters).
  ctx.fillStyle = '#f2f5f8';
  ctx.fillRect(w * 0.66, h * 0.14, w * 0.3, h * 0.3);
  ctx.fillStyle = toCss(accent);
  ctx.fillRect(w * 0.68, h * 0.18, w * 0.16, 14);
  ctx.fillRect(w * 0.68, h * 0.18 + 24, w * 0.11, 14);
  ctx.fillRect(w * 0.68, h * 0.18 + 48, w * 0.2, 10);
  ctx.fillStyle = '#11141a';
  ctx.fillRect(w * 0.88, h * 0.18, 26, 26);

  // Fake sponsor stickers row along the bottom edge.
  const stickers = ['#ff2e63', '#00f0ff', '#ffd23f', '#9d6bff', '#2ee6a8', '#f2f5f8'];
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = stickers[i % stickers.length];
    ctx.fillRect(w * 0.08 + i * (w * 0.14), h * 0.82, w * 0.1, 16);
  }

  // Big racing number in a white roundel on the door (right half).
  const nx = w * 0.42, ny = h * 0.46;
  ctx.fillStyle = '#f2f5f8';
  ctx.beginPath();
  ctx.arc(nx, ny, 58, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = toCss(accent);
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.fillStyle = toCss(accent);
  ctx.font = 'bold 92px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), nx, ny + 4);

  // Camber stripe near the rear.: thin accent line + checker squares.
  ctx.fillStyle = toCss(accent);
  ctx.fillRect(w * 0.86, 0, 10, h);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? '#11141a' : '#f2f5f8';
    ctx.fillRect(w * 0.9 + (i % 2) * 12, Math.floor(i / 2) * 24, 12, 24);
    ctx.fillStyle = i % 2 ? '#f2f5f8' : '#11141a';
    ctx.fillRect(w * 0.9 + (1 - (i % 2)) * 12, Math.floor(i / 2) * 24, 12, 24);
  }

  // Panel gaps: door outline + handle recess.
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(w * 0.34, h * 0.18, w * 0.3, h * 0.68);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(w * 0.56, h * 0.34, 34, 7);

  grain(ctx, w, h, rng, 6);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

/** Licence plate with a plate number in bold type. Drawn once per number. */
export function plateTexture(number: number): THREE.Texture {
  const key = `plate-${number}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 512, h = 144;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(number * 131 + 7);

  ctx.fillStyle = '#10151d';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e3edf2';
  ctx.font = 'italic 900 94px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX', 191, 77);
  ctx.fillStyle = '#ff5341';
  ctx.fillRect(337, 21, 7, 102);
  ctx.font = 'italic bold 75px Arial, sans-serif';
  ctx.fillStyle = '#eef1f7';
  ctx.fillText(String(number % 100).padStart(2, '0'), 421, 76);
  // Border + screws.
  ctx.strokeStyle = '#11141a';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = '#9aa3ad';
  for (const [sx, sy] of [[16, 16], [w - 16, 16], [16, h - 16], [w - 16, h - 16]] as const) {
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  grain(ctx, w, h, rng, 8);
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  cache.set(key, tex);
  return tex;
}

/** Front radiator core: dark fin grid with a metal tank band. */
export function radiatorTexture(): THREE.Texture {
  const hit = cache.get('radiator-hq');
  if (hit) return hit;
  const w = 512, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(555);
  ctx.fillStyle = '#0b0d10';
  ctx.fillRect(0, 0, w, h);
  // Vertical fin columns.
  for (let x = 0; x < w; x += 7) {
    const g = ctx.createLinearGradient(x, 0, x + 7, 0);
    g.addColorStop(0, '#2c3138');
    g.addColorStop(0.5, '#15181d');
    g.addColorStop(1, '#39404a');
    ctx.fillStyle = g;
    ctx.fillRect(x, 6, 5, h - 12);
  }
  // Horizontal passes.
  ctx.fillStyle = 'rgba(120,130,140,0.5)';
  for (let y = 12; y < h; y += 34) ctx.fillRect(0, y, w, 2);
  // Top tank band with cap.
  ctx.fillStyle = '#565e68';
  ctx.fillRect(0, 0, w, 22);
  ctx.fillStyle = '#d7dde5';
  ctx.fillRect(w * 0.72, -4, 44, 26);
  ctx.fillStyle = '#101216';
  ctx.fillRect(w * 0.72, 16, 44, 4);
  // Bottom tank.
  ctx.fillStyle = '#3c434c';
  ctx.fillRect(0, h - 18, w, 18);
  // Side tanks.
  ctx.fillStyle = '#454d57';
  ctx.fillRect(0, 0, 16, h);
  ctx.fillRect(w - 16, 0, 16, h);
  // Dust and stone chips.
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(200,190,170,0.25)' : 'rgba(0,0,0,0.4)';
    ctx.fillRect(rng.range(0, w), rng.range(0, h), rng.range(1, 4), rng.range(1, 3));
  }
  grain(ctx, w, h, rng, 14);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('radiator-hq', tex);
  return tex;
}

/** Tyre sidewall + tread texture (used on wheel cylinders). */
/** Circumferential abrasion, rubber pickup and sidewall markings on a slick. */
export function slickTexture(): THREE.Texture {
  const key = 'prototype-slick';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(512, 256);
  const rng = new Rng(2107);
  ctx.fillStyle = '#181a1d';
  ctx.fillRect(0, 0, 512, 256);
  for (let y = 76; y < 180; y++) {
    ctx.fillStyle = mix(0x17181a, 0x393a3b, rng.range(.18,.7));
    ctx.fillRect(0, y, 512, 1);
  }
  for (let i = 0; i < 1450; i++) {
    ctx.fillStyle = i % 2 ? '#07070870' : '#9d958d24';
    ctx.fillRect(rng.range(0,512), rng.range(73,182), rng.range(1,12), rng.range(.6,2));
  }
  ctx.fillStyle = '#eed182';
  for (const y of [51, 205]) {
    for (let i = 0; i < 4; i++) {
      const x = 128*i;
      ctx.fillRect(x+12,y-2,83,4);
      ctx.fillRect(x+100,y-2,5,4);
      ctx.fillRect(x+110,y-2,5,4);
    }
  }
  grain(ctx, 512, 256, rng, 11);
  return finish(canvas, key);
}

export function tyreTexture(): THREE.Texture {
  const hit = cache.get('tyre-hq');
  if (hit) return hit;
  const w = 512, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(2024);
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, w, h);
  // Tread blocks (denser at 512px).
  for (let x = 0; x < w; x += 26) {
    for (const rowY of [h * 0.28, h * 0.5, h * 0.72]) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.4)';
      ctx.save();
      ctx.translate(x + 13, rowY);
      ctx.rotate(rng.chance(0.5) ? -0.4 : 0.4);
      ctx.fillRect(-10, -h * 0.09, 20, h * 0.18);
      ctx.restore();
    }
  }
  // Centre wear band.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(0, h * 0.47, w, h * 0.06);
  // Sidewall rings.
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 3;
  for (const y of [18, h - 18]) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  // Red / white sidewall dots (balance marks).
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 ? '#e8b23a' : '#d23b4e';
    ctx.beginPath();
    ctx.arc(30 + i * 80, 30, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(30 + i * 80, h - 30, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  // Brand-ish bars on sidewall.
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  for (let i = 0; i < 14; i++) ctx.fillRect(20 + i * 36, 34, 24, 8);
  grain(ctx, w, h, rng, 18);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('tyre-hq', tex);
  return tex;
}

/** Carbon-fibre weave for splitters, spoilers and mirrors. */
export function carbonTexture(): THREE.Texture {
  const hit = cache.get('carbon-hq');
  if (hit) return hit;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  const cell = 10;
  for (let y = 0; y < size / cell; y++) {
    for (let x = 0; x < size / cell; x++) {
      const horiz = (x + y) % 2 === 0;
      const g = horiz
        ? ctx.createLinearGradient(x * cell, y * cell, (x + 1) * cell, y * cell)
        : ctx.createLinearGradient(x * cell, y * cell, x * cell, (y + 1) * cell);
      g.addColorStop(0, '#17191d');
      g.addColorStop(0.5, '#3a3f47');
      g.addColorStop(1, '#101216');
      ctx.fillStyle = g;
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set('carbon-hq', tex);
  return tex;
}

/** Vertical gradient sky with a sun / moon glow and soft cloud bands. */
export function skyTexture(top: number, bottom: number): THREE.Texture {
  const key = `sky2-${top}-${bottom}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = 512, h = 256;
  const { canvas, ctx } = makeCanvas(w, h);
  const rng = new Rng(top ^ bottom);

  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, toCss(top));
  g.addColorStop(0.55, mix(top, bottom, 0.55));
  g.addColorStop(0.82, toCss(bottom));
  g.addColorStop(1, mix(bottom, top, 0.25));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Sun glow low on the horizon (soft radial).
  const sunX = w * rng.range(0.3, 0.7);
  const sunY = h * 0.8;
  const sg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 130);
  sg.addColorStop(0, 'rgba(255,240,200,0.55)');
  sg.addColorStop(0.25, 'rgba(255,220,160,0.22)');
  sg.addColorStop(1, 'rgba(255,220,160,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, w, h);

  // Soft cloud bands.
  for (let i = 0; i < 26; i++) {
    const x = rng.range(-60, w), y = rng.range(h * 0.18, h * 0.72), r = rng.range(20, 90);
    const cg = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rng.chance(0.4);
    cg.addColorStop(0, dark ? 'rgba(20,24,38,0.20)' : 'rgba(255,255,255,0.16)');
    cg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.8, r * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Horizon haze.
  const hz = ctx.createLinearGradient(0, h * 0.72, 0, h);
  hz.addColorStop(0, 'rgba(255,255,255,0)');
  hz.addColorStop(1, 'rgba(255,255,255,0.20)');
  ctx.fillStyle = hz;
  ctx.fillRect(0, h * 0.72, w, h * 0.28);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, tex);
  return tex;
}

export function gantryTexture(name: string, accent: number): THREE.Texture {
  const key = `gantry-${name}-${accent}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(2048, 200);
  const gradient = ctx.createLinearGradient(0, 0, 0, 200);
  gradient.addColorStop(0, '#fdfbf2');
  gradient.addColorStop(1, '#c5c6bf');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 2048, 200);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const x of [251, 1797]) {
    ctx.fillStyle = '#101d2a';
    ctx.fillRect(x - 251, 0, 502, 200);
    ctx.font = 'italic 900 112px Arial, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('APEX', x + 47, 105);
    ctx.fillStyle = toCss(accent);
    for (let i = 0; i < 3; i++) {
      const dx = x - 210 + i * 27;
      ctx.beginPath();
      ctx.moveTo(dx, 142); ctx.lineTo(dx + 41, 58);
      ctx.lineTo(dx + 60, 58); ctx.lineTo(dx + 19, 142);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#172533';
  ctx.font = 'italic 900 124px Arial, sans-serif';
  ctx.fillText(name, 1024, 89, 958);
  ctx.font = '700 31px Arial, sans-serif';
  ctx.fillText('I N T E R N A T I O N A L    •    C I R C U I T', 1024, 168);
  ctx.fillStyle = '#28374632';
  for (let x = 0; x < 2048; x += 256) ctx.fillRect(x, 0, 2, 200);
  grain(ctx, 2048, 200, new Rng(104), 9);
  return finish(canvas, key, false);
}
/** Distance board face (09.03): dark board, big number, corner direction arrow. */
export function distanceBoardTexture(metres: number, direction: 'left' | 'right'): THREE.Texture {
  const dir = direction === 'left' ? -1 : 1;
  const key = `distboard-${metres}-${direction}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(256, 192);
  ctx.fillStyle = '#10151d';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#f2f4f6';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 240, 176);
  // Direction arrow (toward the turn side).
  ctx.fillStyle = '#ffbe3d';
  ctx.save();
  ctx.translate(46, 96);
  ctx.scale(dir, 1);
  ctx.beginPath();
  ctx.moveTo(-34, -14);
  ctx.lineTo(10, -14);
  ctx.lineTo(10, -30);
  ctx.lineTo(40, 0);
  ctx.lineTo(10, 30);
  ctx.lineTo(10, 14);
  ctx.lineTo(-34, 14);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 92px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(metres), 158, 104);
  return finish(canvas, key, false);
}

/** Chevron face (09.03): repeated arrows pointing the turn direction. */
export function chevronTexture(direction: 'left' | 'right'): THREE.Texture {
  const key = `chevron-${direction}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const dir = direction === 'left' ? -1 : 1;
  const { canvas, ctx } = makeCanvas(512, 192);
  ctx.fillStyle = '#15181d';
  ctx.fillRect(0, 0, 512, 192);
  ctx.fillStyle = '#ff4933';
  for (let i = 0; i < 3; i++) {
    const cx = 96 + i * 160;
    ctx.save();
    ctx.translate(cx, 96);
    ctx.scale(dir, 1);
    ctx.beginPath();
    ctx.moveTo(-58, -58);
    ctx.lineTo(6, -58);
    ctx.lineTo(58, 0);
    ctx.lineTo(6, 58);
    ctx.lineTo(-58, 58);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = '#f2f4f6';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 184);
  return finish(canvas, key, false);
}

/** Sector marker face (09.03): big S1/S2/S3 on accent ground. */
export function sectorTexture(sector: number, accent: number): THREE.Texture {
  const key = `sector-${sector}-${accent}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(256, 192);
  ctx.fillStyle = toCss(accent);
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#10151d';
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 236, 172);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 120px system-ui, sans-serif';
  ctx.fillStyle = '#10151d';
  ctx.fillText(`S${sector}`, 128, 104);
  return finish(canvas, key, false);
}

/** Start-light housing face (09.03): two columns of lamps (left state, right state). */
export function startLightsTexture(): THREE.Texture {
  const key = 'startlights-v1';
  const cached = cache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(256, 320);
  ctx.fillStyle = '#0b0e13';
  ctx.fillRect(0, 0, 256, 320);
  ctx.strokeStyle = '#3a4353';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 244, 308);
  return finish(canvas, key, false);
}


/** One continuous vinyl along the concrete wall, in track metres. */
export function sponsorTexture(): THREE.Texture {
  const key = 'apex-trackside';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(2048, 128);
  for (let i = 0; i < 4; i++) {
    const x = i * 512;
    ctx.fillStyle = ['#b51622', '#b51622', '#edece5', '#13253a'][i];
    ctx.fillRect(x, 0, 512, 128);
    ctx.save();
    ctx.translate(x + 256, 67);
    ctx.fillStyle = i === 2 ? '#0e2842' : '#fff';
    ctx.font = 'italic 900 78px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(i < 2 ? 'APEX' : 'VELOCITY', i < 2 ? 24 : 0, 0);
    if (i < 2) {
      for (let j = 0; j < 3; j++) {
        const dx = -178 + j * 19;
        ctx.beginPath();
        ctx.moveTo(dx, 24); ctx.lineTo(dx + 26, -31);
        ctx.lineTo(dx + 39, -31); ctx.lineTo(dx + 13, 24); ctx.fill();
      }
    }
    ctx.restore();
    ctx.fillStyle = '#01081250';
    ctx.fillRect(x, 0, 2, 128);
    ctx.fillRect(x, 120, 512, 8);
  }
  grain(ctx, 2048, 128, new Rng(902), 10);
  return finish(canvas, key);
}

export function meshFenceTexture(): THREE.Texture {
  const key = 'galvanised-mesh';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(512, 256);
  ctx.strokeStyle = '#202830';
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  for (let x = -256; x <= 768; x += 16) {
    ctx.moveTo(x, 0); ctx.lineTo(x + 256, 256);
    ctx.moveTo(x, 0); ctx.lineTo(x - 256, 256);
  }
  ctx.stroke();
  ctx.fillStyle = '#2c3539';
  for (const y of [0, 65, 240]) ctx.fillRect(0, y, 512, 3);
  return finish(canvas, key);
}

/** Irregular whorls rather than a solid cone. Alpha-tested crossed cards
 * retain their silhouette from the side with no transparent sorting. */
export function pineTexture(): THREE.Texture {
  const key = 'alpine-spruce';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(256, 512);
  const rng = new Rng(9001);
  ctx.fillStyle = '#534335';
  ctx.fillRect(124, 106, 8, 406);
  ctx.fillRect(126, 16, 4, 420);
  for (let i = 0; i < 290; i++) {
    const t = 1 - i / 290;
    const y = 10 + t * 412;
    const crown = 1 - .24 * Math.max(0, Math.sin(t * 67 + .8));
    const length = (4 + 108 * t ** .81) * crown * rng.range(.38, 1.13);
    const side = i % 2 ? -1 : 1;
    const tip = rng.range(-0.15, 0.26);
    const lit = rng.range(.24, .93) * (.99 - .17 * t) + (side < 0 ? .13 : 0);
    ctx.strokeStyle = mix(0x0d2923, 0x88a45b, lit);
    ctx.lineWidth = 1 + t * 2;
    ctx.beginPath();
    for (let j = 0; j < 40; j++) {
      const k = j / 40;
      const x = 128 + side * k * length;
      const h = y + length * (k * .49 - k * k * .25 + tip * k);
      const tuft = (2 + 11 * t) * (1.2 - .7 * k) * rng.range(.3, 1.45);
      ctx.moveTo(x, h);
      ctx.lineTo(x + side * tuft * .42, h + tuft);
      ctx.moveTo(x, h);
      ctx.lineTo(x + side * tuft * .6, h - tuft * rng.range(0, .8));
    }
    ctx.stroke();
  }
  return finish(canvas, key, false);
}

/** Textured seating rake. Rows share one atlas, including breaks for aisles. */
export function spectatorsTexture(): THREE.Texture {
  const key = 'spectators';
  const hit = cache.get(key);
  if (hit) return hit;
  const { canvas, ctx } = makeCanvas(1024, 512);
  const rng = new Rng(9357);
  ctx.fillStyle = '#28333a';
  ctx.fillRect(0, 0, 1024, 512);
  for (let row = 0; row < 12; row++) {
    const y = row * 42;
    ctx.fillStyle = '#7b7c77';
    ctx.fillRect(0, y + 26, 1024, 15);
    ctx.fillStyle = '#c9bfb1';
    ctx.fillRect(0, y + 26, 1024, 3);
    for (let seat = 0; seat < 32; seat++) {
      if (seat % 16 < 2) continue;
      const x = seat * 32 + 16 + rng.range(-3,3);
      ctx.fillStyle = row < 6 ? '#274665' : '#5e7993';
      ctx.fillRect(x - 15, y + 11, 30, 28);
      if (rng.chance(.12)) continue;
      const top = y + rng.range(3, 10);
      ctx.fillStyle = rng.pick(['#c18963','#eabda1','#875743','#c9a388']);
      ctx.beginPath();
      ctx.arc(x, top + 5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rng.pick(['#202533','#564837','#1d1b18','#e2dfd5','#bd3324']);
      ctx.fillRect(x - 7, top - 2, 14, 5);
      ctx.fillStyle = rng.pick(['#eeedda','#365983','#811e23','#e1b254','#dc3716','#c8d6e0','#1b3653','#272629']);
      ctx.fillRect(x - 10, top + 11, 20, 17);
      ctx.fillRect(x - 13, top + 13, 26, 9);
      ctx.fillStyle = '#192632';
      ctx.fillRect(x - 9, top + 28, 17, 7);
    }
  }
  const shade = ctx.createLinearGradient(0, 0, 0, 512);
  shade.addColorStop(0, '#070f25bc');
  shade.addColorStop(.58, '#040d2433');
  shade.addColorStop(1, '#0919320a');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1024, 512);
  grain(ctx, 1024, 512, rng, 18);
  return finish(canvas, key);
}

/** One shared atlas. Each quarter has a glazed upper storey and a recessed garage. */
export function pitFrontTexture(): THREE.Texture {
  const key = 'pit-front';
  const hit = cache.get(key);
  if (hit) return hit;
  const {canvas, ctx: c} = makeCanvas(2048,512);
  const rng = new Rng(150);
  for (let bay=0; bay<4; bay++) {
    c.save();
    c.translate(512*bay,0);
    const stripe = ['#d64428','#257ea6','#edaf30','#41645c'][bay];
    const glass = c.createLinearGradient(0,0,0,245);
    glass.addColorStop(0,'#243444');
    glass.addColorStop(.28,'#7595a9');
    glass.addColorStop(.64,'#b4c6cc');
    glass.addColorStop(.67,'#4e6770');
    glass.addColorStop(1,'#24313e');
    c.fillStyle = glass;
    c.fillRect(0,0,512,256);
    for (let i=0;i<60;i++) {
      const h = rng.range(10,52);
      c.fillStyle = '#0a1a2e47';
      c.fillRect(rng.range(0,512),182-h,rng.range(8,38),h);
    }
    for (let i=0;i<6;i++) {
      const x = 85*i;
      c.fillStyle = i%3 ? '#09213c50' : '#1f3548a3';
      c.fillRect(x,0,85,245);
      c.fillStyle = '#f9f8dfa3';
      c.fillRect(x+11,54,64,3);
      c.fillStyle = '#122237';
      c.fillRect(x,0,5,256);
      c.fillStyle = '#c9e2f2';
      c.fillRect(x+5,0,1,256);
    }
    for (const y of [16,88,214,242]) {
      c.fillStyle = '#15232c'; c.fillRect(0,y,512,6);
      c.fillStyle = '#b7c8ca'; c.fillRect(0,y,512,1);
    }
    const interior = c.createLinearGradient(0,256,0,512);
    interior.addColorStop(0,'#121822');
    interior.addColorStop(.55,'#495764');
    interior.addColorStop(.87,'#1c2633');
    interior.addColorStop(1,'#797976');
    c.fillStyle = interior; c.fillRect(0,256,512,256);
    for (let i=0;i<4;i++) {
      c.fillStyle='#fffbda'; c.fillRect(34+i*120,324,85,5);
      c.fillStyle='#c8e8ff20'; c.fillRect(28+i*120,313,98,28);
      c.fillStyle='#18202a'; c.fillRect(22+i*123,382,111,105);
      c.fillStyle=stripe; c.fillRect(22+i*123,382,111,9);
      for (let j=0;j<5;j++) {
        c.fillStyle='#6b737d'; c.fillRect(32+i*123,405+j*15,91,2);
      }
    }
    if (bay===1) {
      c.fillStyle='#46535c'; c.fillRect(0,313,512,196);
      for(let y=313;y<510;y+=9){c.fillStyle='#253139';c.fillRect(0,y,512,2);}
    }
    c.fillStyle=stripe; c.fillRect(0,256,512,56);
    c.fillStyle='#101b23'; c.fillRect(10,256,81,56);
    c.fillStyle='#fff'; c.font='900 43px Arial'; c.fillText('0'+(bay+1),22,300);
    c.font='italic 900 29px Arial'; c.fillText(['APEX','RIVET','ORBIT','VECTOR'][bay],113,295);
    c.restore();
  }
  grain(c,2048,512,rng,9);
  return finish(canvas,key,false);
}

/** Alpha-cut leaves, from the petiole (bottom) to the tip. */
export function palmLeafTexture(): THREE.Texture {
  const key='palm-leaf';
  const hit=cache.get(key);
  if (hit) return hit;
  const {canvas,ctx:c}=makeCanvas(128,512);
  const rng=new Rng(913);
  c.fillStyle='#83923e'; c.fillRect(62,2,4,510);
  for(const side of [-1,1]) for(let y=24;y<494;y+=rng.range(4,8)){
    const width=side*58*Math.sin(Math.PI*y/512)**.6*rng.range(.73,1);
    const h=rng.range(23,54);
    c.fillStyle=mix(0x244527,0xa0b34a,rng.range(.1,.94));
    c.beginPath(); c.moveTo(64,y);
    c.quadraticCurveTo(64+width*.65,y-h*.9,64+width,y-h);
    c.quadraticCurveTo(64+width*.54,y-h*.38,64,y+11);
    c.fill();
  }
  return finish(canvas,key,false);
}

/** Alpha-cut tuft of grass blades for the verge. Transparent background. */
export function grassBladeTexture(): THREE.Texture {
  const key='verge-grass';
  const hit=cache.get(key);
  if(hit) return hit;
  const {canvas,ctx:c}=makeCanvas(256);
  const rng=new Rng(6417);
  c.clearRect(0,0,256,256);
  c.lineCap='round';
  for(let i=0;i<118;i++){
    const bx=128+rng.range(-98,98), by=252+rng.range(-4,4);
    const length=rng.range(46,152), lean=rng.range(-42,42);
    c.strokeStyle=mix(0x2c4a1d,0xb7c263,rng.range(.12,.92));
    c.lineWidth=rng.range(1.2,3.2);
    c.beginPath();
    c.moveTo(bx,by);
    c.quadraticCurveTo(bx+lean*.3,by-length*.58,bx+lean,by-length);
    c.stroke();
  }
  for(let i=0;i<22;i++){
    const bx=128+rng.range(-88,88), by=252;
    c.strokeStyle=mix(0x6d7a35,0xd7cf84,rng.range(.2,.9));
    c.lineWidth=rng.range(.9,1.8);
    c.beginPath(); c.moveTo(bx,by); c.lineTo(bx+rng.range(-18,18),by-rng.range(30,80)); c.stroke();
  }
  const tex=finish(canvas,key,false);
  tex.premultiplyAlpha=false;
  return tex;
}

/** Layered Mediterranean crowns or verge shrubs. */
export function canopyTexture(): THREE.Texture {
  const key='broadleaf';
  const hit=cache.get(key);
  if (hit) return hit;
  const {canvas,ctx:c}=makeCanvas(512);
  const rng=new Rng(501);
  for (let i=0;i<148;i++) {
    const angle=rng.range(0,Math.PI*2), r=183*Math.sqrt(rng.next());
    const x=256+Math.cos(angle)*r,y=254+Math.sin(angle)*r;
    const k=rng.range(.37,1);
    for(let j=0;j<102;j++){
      const a=rng.range(0,Math.PI*2), d=58*Math.sqrt(rng.next());
      const dx=d*Math.cos(a),dy=d*Math.sin(a);
      const sun=THREE.MathUtils.clamp(k*.58+.28-(y+dy*3+dx)/572,0,1);
      c.fillStyle=mix(0x132d20,0xa2b04c,sun);
      c.beginPath(); c.ellipse(x+dx,y+dy,rng.range(3,14),rng.range(3,10),a,0,2*Math.PI); c.fill();
    }
  }
  return finish(canvas,key,false);
}

export function cargoTexture(): THREE.Texture {
  const key='corrugated-steel';
  const hit=cache.get(key);
  if (hit) return hit;
  const {canvas,ctx:c}=makeCanvas(512,128);
  c.fillStyle='#a2a3a2'; c.fillRect(0,0,512,128);
  for(let x=6;x<505;x+=18){
    c.fillStyle='#dddddc'; c.fillRect(x,5,12,116);
    c.fillStyle='#727677'; c.fillRect(x+12,5,3,116);
    c.fillStyle='#fff'; c.fillRect(x,5,2,116);
  }
  c.fillStyle='#e7e8e4'; c.fillRect(0,0,512,5);
  c.fillStyle='#605c58'; c.fillRect(0,120,512,8);
  c.fillStyle='#ffffffd0'; c.font='italic 900 38px Arial'; c.fillText('AV  //  CARGO',38,74);
  c.fillRect(442,22,44,24); c.fillRect(442,49,44,3);
  grain(c,512,128,new Rng(78),32);
  return finish(canvas,key);
}
