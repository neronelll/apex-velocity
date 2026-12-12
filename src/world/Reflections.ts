import * as THREE from 'three';
import { Rng } from '../utils/math';

/** A continuous environment for the clear coat and windows. Keep the sky,
 * grandstands and asphalt in world space so the highlights travel in turns.
 * One filtered texture for the lifetime of the renderer, no per-car captures. */
export function circuitReflections(renderer: THREE.WebGLRenderer): THREE.Texture {
  const sky = document.createElement('canvas');
  sky.width = 1024;
  sky.height = 512;
  const c = sky.getContext('2d')!;
  const random = new Rng(219421);
  const gradient = c.createLinearGradient(0, 0, 0, 512);
  for (const [at, color] of [
    [0, '#4079ba'], [.35, '#99c4ea'], [.47, '#fff8e6'], [.5, '#b8ccd2'],
    [.505, '#313943'], [.54, '#8a8b86'], [.6, '#505461'], [1, '#161b23'],
  ] as const) gradient.addColorStop(at, color);
  c.fillStyle = gradient;
  c.fillRect(0, 0, 1024, 512);
  for (let x = 0; x < 1024; x += 3) {
    const h = Math.sin(x / 32) * 7 + random.range(9, 24);
    c.fillStyle = random.pick(['#343e32', '#405a45', '#516356']);
    c.fillRect(x, 256 - h, 4, h);
  }
  for (const start of [52, 336, 694]) {
    const h = random.range(58, 84);
    c.fillStyle = '#15253a';
    c.fillRect(start, 256 - h, 175, h);
    c.fillStyle = '#faf9f0';
    c.fillRect(start - 6, 252 - h, 187, 6);
    c.fillRect(start, 256 - h * .45, 175, 4);
    for (let dx = 0; dx < 172; dx += 9) {
      c.fillStyle = random.pick(['#344453', '#87a1ae', '#5a7383']);
      c.fillRect(start + dx, 264 - h, 7, h * .38);
    }
    c.fillStyle = '#b0281c';
    c.fillRect(start - 10, 248, 198, 9);
  }
  const input = new THREE.CanvasTexture(sky);
  input.colorSpace = THREE.SRGBColorSpace;
  input.mapping = THREE.EquirectangularReflectionMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromEquirectangular(input).texture;
  } finally {
    generator.dispose();
    input.dispose();
  }
}
