import * as THREE from 'three';
import { Rng } from '../utils/math';
import type { TrackTheme } from '../types';
import { buildSky } from './Atmosphere';

/** Three.js equirectUv uses atan(z,x). Scene north is +Z, azimuth grows toward +X. */
export function reflectionSunU(azimuth: number): number {
  return THREE.MathUtils.euclideanModulo(.75 - azimuth / 360, 1);
}

/** Unit vector toward the sun, the same one the sky shader and the lights use. */
export function themeSunDirection(theme: TrackTheme): THREE.Vector3 {
  const elevation = THREE.MathUtils.degToRad(theme.sunElevation);
  const azimuth = THREE.MathUtils.degToRad(theme.sunAzimuth);
  return new THREE.Vector3(
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.cos(azimuth),
  );
}

/** Filter the real circuit sky into an environment map. The glossy paint,
 * glass and wet asphalt then reflect the same clouds and sun the player sees,
 * instead of a separately drawn approximation. Cost is one load-time pass. */
export function skyReflections(renderer: THREE.WebGLRenderer, theme: TrackTheme): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const sky = buildSky(theme, themeSunDirection(theme));
  // Keep linear values (the sun may exceed 1): tone mapping is applied when
  // the reflection is drawn, not baked into the environment map.
  const skyMaterial = sky.material as THREE.ShaderMaterial;
  skyMaterial.toneMapped = false;
  skyMaterial.defines.CIRCUIT_PROBE = 1;
  sky.frustumCulled = false;
  scene.add(sky);

  // Night city: surround the probe with bright HDR neon billboards and warm
  // window clusters. PMREM blurs them into coloured light streaks that the
  // wet road, clearcoat paint and glass pick up as neon reflections.
  const extras: THREE.Mesh[] = [];
  if (theme.night) {
    const rng = new Rng(90210 + theme.sunAzimuth);
    const city = theme.decor === 'city' || theme.decor === 'harbor';
    const palette = city
      ? [0xff2e63, 0x00f0ff, 0xffb02e, 0x9d6bff, 0xff4fd8, 0x4f8fff, 0xff7a2e, 0xbfe6ff]
      : [0xffd9a0, 0xbfd8ff];
    const panel = new THREE.PlaneGeometry(1, 1);
    const count = city ? 40 : 12;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + rng.range(-0.1, 0.1);
      const radius = rng.range(42, 155);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(rng.pick(palette)),
        toneMapped: false, side: THREE.DoubleSide, fog: false,
      });
      mat.color.multiplyScalar(city ? rng.range(1.6, 3.8) : rng.range(0.35, 0.8));
      const mesh = new THREE.Mesh(panel, mat);
      if (i % 4 === 0) {
        // Low canopy strip: smears into a long coloured streak on wet roads.
        mesh.scale.set(rng.range(18, 46), rng.range(1.2, 2.8), 1);
        mesh.position.set(Math.sin(angle) * radius, rng.range(4.5, 11), Math.cos(angle) * radius);
      } else {
        mesh.scale.set(rng.range(4.5, 11.0), rng.range(12, 34), 1);
        mesh.position.set(Math.sin(angle) * radius, rng.range(4, 13) + mesh.scale.y * 0.22, Math.cos(angle) * radius);
      }
      mesh.lookAt(0, mesh.position.y * 0.45, 0);
      scene.add(mesh);
      extras.push(mesh);
    }
    if (city) {
      // Warm window blocks: broad low-intensity city glow between the neon.
      for (let i = 0; i < 10; i++) {
        const angle = (i / 10) * Math.PI * 2 + 0.19;
        const radius = rng.range(90, 165);
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(rng.chance(0.7) ? 0xffd59a : 0xa8d4ff),
          toneMapped: false, side: THREE.DoubleSide, fog: false,
        });
        mat.color.multiplyScalar(rng.range(0.45, 0.95));
        const mesh = new THREE.Mesh(panel, mat);
        mesh.scale.set(rng.range(14, 30), rng.range(14, 34), 1);
        mesh.position.set(Math.sin(angle) * radius, mesh.scale.y * 0.5, Math.cos(angle) * radius);
        mesh.lookAt(0, mesh.position.y * 0.4, 0);
        scene.add(mesh);
        extras.push(mesh);
      }
    }
  }
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromScene(scene, 0, 1, 4000);
  } finally {
    generator.dispose();
    sky.geometry.dispose();
    (sky.material as THREE.Material).dispose();
    for (const mesh of extras) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

/** Filter a single track panorama at load time. The yaw of its sun matches
 * the sky shader. All glossy materials share the same world-space map. */
export function circuitReflections(renderer: THREE.WebGLRenderer, theme: TrackTheme): THREE.WebGLRenderTarget {
  const sky = document.createElement('canvas');
  sky.width = 2048;
  sky.height = 1024;
  const c = sky.getContext('2d')!;
  const random = new Rng(219421 + theme.sunAzimuth);
  const { night, decor } = theme;
  const gradient = c.createLinearGradient(0, 0, 0, 1024);
  for (const [at, day, dark] of [
    [0, '#235996', '#070e29'], [.29, '#78b9fa', '#14234b'], [.44, '#dbedf9', '#41345b'],
    [.485, '#fff5db', '#957496'], [.5, '#434c59', '#141622'],
    [.518, '#181d21', '#090913'], [.535, '#b8b2a5', '#41455b'],
    [.56, '#6d7172', '#232738'], [.72, '#34383c', '#101121'], [1, '#12151a', '#050713'],
  ] as const) gradient.addColorStop(at, night ? dark : day);
  c.fillStyle = gradient;
  c.fillRect(0, 0, 2048, 1024);
  if (!night) {
    const x = reflectionSunU(theme.sunAzimuth) * 2048;
    const y = 512 - theme.sunElevation * 1024 / 180;
    for (const center of [x - 2048, x, x + 2048]) {
      const sun = c.createRadialGradient(center, y, 8, center, y, 176);
      sun.addColorStop(0, '#fff9df');
      sun.addColorStop(.14, '#fff1c8b5');
      sun.addColorStop(1, '#fff6db00');
      c.fillStyle = sun;
      c.fillRect(0, 0, 2048, 512);
    }
    for (let i = 0; i < 32; i++) {
      c.fillStyle = '#ffffff52';
      c.beginPath();
      c.ellipse(random.range(0,2048), random.range(160,428), random.range(16,140), random.range(4,14), -.08, 0, 2*Math.PI);
      c.fill();
    }
  }
  for (let x = 0; x < 2048; x += 6) {
    const h = (Math.sin(x / 32) * 7 + random.range(9, 24)) * (decor === 'forest' ? 2.8 : 1);
    c.fillStyle = night ? '#0c1022' : random.pick(['#192a29', '#334836', '#465343']);
    c.fillRect(x, 512 - h, 8, h);
  }
  const spans = decor === 'city' || decor === 'harbor' ? [16, 402, 800, 1216, 1672] :
    decor === 'forest' ? [672] : [104, 672, 1388];
  for (const start of spans) {
    const h = random.range(58, 105) * (decor === 'city' ? 1.65 : 1);
    c.fillStyle = '#101826';
    c.fillRect(start, 512 - h, 350, h);
    c.fillStyle = night ? '#31baff' : '#faf9f0';
    c.fillRect(start - 12, 504 - h, 374, 12);
    c.fillRect(start, 512 - h * .45, 350, 8);
    for (let dx = 0; dx < 344; dx += 18) {
      c.fillStyle = night ? random.pick(['#14213e','#ffcc7c','#6ed2ff']) : random.pick(['#344453', '#87a1ae', '#5a7383']);
      c.fillRect(start + dx, 528 - h, 14, h * .38);
    }
    c.fillStyle = night ? '#fa3678' : '#be3021';
    c.fillRect(start - 20, 496, 396, 18);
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
