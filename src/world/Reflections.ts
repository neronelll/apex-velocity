import * as THREE from 'three';
import { Rng } from '../utils/math';
import type { TrackTheme } from '../types';

/** Three.js equirectUv uses atan(z,x). Scene north is +Z, azimuth grows toward +X. */
export function reflectionSunU(azimuth: number): number {
  return THREE.MathUtils.euclideanModulo(.75 - azimuth / 360, 1);
}

/** Filter a single track panorama at load time. The yaw of its sun matches
 * the sky shader. All glossy materials share the same world-space map. */
export function circuitReflections(renderer: THREE.WebGLRenderer, theme: TrackTheme): THREE.WebGLRenderTarget {
  const sky = document.createElement('canvas');
  sky.width = 1024;
  sky.height = 512;
  const c = sky.getContext('2d')!;
  const random = new Rng(219421 + theme.sunAzimuth);
  const { night, decor } = theme;
  const gradient = c.createLinearGradient(0, 0, 0, 512);
  for (const [at, day, dark] of [
    [0, '#235996', '#070e29'], [.29, '#78b9fa', '#14234b'], [.44, '#dbedf9', '#41345b'],
    [.485, '#fff5db', '#957496'], [.5, '#434c59', '#141622'],
    [.518, '#181d21', '#090913'], [.535, '#b8b2a5', '#41455b'],
    [.56, '#6d7172', '#232738'], [.72, '#34383c', '#101121'], [1, '#12151a', '#050713'],
  ] as const) gradient.addColorStop(at, night ? dark : day);
  c.fillStyle = gradient;
  c.fillRect(0, 0, 1024, 512);
  if (!night) {
    const x = reflectionSunU(theme.sunAzimuth) * 1024;
    const y = 256 - theme.sunElevation * 512 / 180;
    for (const center of [x - 1024, x, x + 1024]) {
      const sun = c.createRadialGradient(center, y, 4, center, y, 88);
      sun.addColorStop(0, '#fff9df');
      sun.addColorStop(.14, '#fff1c8b5');
      sun.addColorStop(1, '#fff6db00');
      c.fillStyle = sun;
      c.fillRect(0, 0, 1024, 256);
    }
    for (let i = 0; i < 32; i++) {
      c.fillStyle = '#ffffff52';
      c.beginPath();
      c.ellipse(random.range(0,1024), random.range(80,214), random.range(8,70), random.range(2,7), -.08, 0, 2*Math.PI);
      c.fill();
    }
  }
  for (let x = 0; x < 1024; x += 3) {
    const h = (Math.sin(x / 32) * 7 + random.range(9, 24)) * (decor === 'forest' ? 2.8 : 1);
    c.fillStyle = night ? '#0c1022' : random.pick(['#192a29', '#334836', '#465343']);
    c.fillRect(x, 256 - h, 4, h);
  }
  const spans = decor === 'city' || decor === 'harbor' ? [8, 201, 400, 608, 836] :
    decor === 'forest' ? [336] : [52, 336, 694];
  for (const start of spans) {
    const h = random.range(58, 105) * (decor === 'city' ? 1.65 : 1);
    c.fillStyle = '#101826';
    c.fillRect(start, 256 - h, 175, h);
    c.fillStyle = night ? '#31baff' : '#faf9f0';
    c.fillRect(start - 6, 252 - h, 187, 6);
    c.fillRect(start, 256 - h * .45, 175, 4);
    for (let dx = 0; dx < 172; dx += 9) {
      c.fillStyle = night ? random.pick(['#14213e','#ffcc7c','#6ed2ff']) : random.pick(['#344453', '#87a1ae', '#5a7383']);
      c.fillRect(start + dx, 264 - h, 7, h * .38);
    }
    c.fillStyle = night ? '#fa3678' : '#be3021';
    c.fillRect(start - 10, 248, 198, 9);
  }
  const input = new THREE.CanvasTexture(sky);
  input.colorSpace = THREE.SRGBColorSpace;
  input.mapping = THREE.EquirectangularReflectionMapping;
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromEquirectangular(input);
  } finally {
    generator.dispose();
    input.dispose();
  }
}
