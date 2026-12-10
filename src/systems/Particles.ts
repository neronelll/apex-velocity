/** GPU point particles for tyre smoke, dust, sparks and nitro flames. */

import * as THREE from 'three';
import { smokeTexture } from '../world/Textures';

const MAX = 900;

const VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (420.0 / max(0.001, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    if (tex.a < 0.01) discard;
    gl_FragColor = vec4(vColor, tex.a * vAlpha);
  }
`;

export class ParticleSystem {
  readonly points: THREE.Points;
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private alphas: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private growth: Float32Array;
  private gravity: Float32Array;
  private drag: Float32Array;
  private cursor = 0;
  private geometry: THREE.BufferGeometry;

  constructor() {
    this.positions = new Float32Array(MAX * 3);
    this.colors = new Float32Array(MAX * 3);
    this.sizes = new Float32Array(MAX);
    this.alphas = new Float32Array(MAX);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.growth = new Float32Array(MAX);
    this.gravity = new Float32Array(MAX);
    this.drag = new Float32Array(MAX);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: smokeTexture() } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.points = new THREE.Points(this.geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    size: number;
    grow?: number;
    life: number;
    color: THREE.Color | { r: number; g: number; b: number };
    gravity?: number;
    drag?: number;
    alpha?: number;
  }): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX;
    this.positions[i * 3] = opts.x;
    this.positions[i * 3 + 1] = opts.y;
    this.positions[i * 3 + 2] = opts.z;
    this.vel[i * 3] = opts.vx;
    this.vel[i * 3 + 1] = opts.vy;
    this.vel[i * 3 + 2] = opts.vz;
    this.colors[i * 3] = opts.color.r;
    this.colors[i * 3 + 1] = opts.color.g;
    this.colors[i * 3 + 2] = opts.color.b;
    this.sizes[i] = opts.size;
    this.growth[i] = opts.grow ?? 0;
    this.alphas[i] = opts.alpha ?? 1;
    this.life[i] = opts.life;
    this.maxLife[i] = opts.life;
    this.gravity[i] = opts.gravity ?? 0;
    this.drag[i] = opts.drag ?? 1.6;
  }

  update(dt: number): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        if (this.alphas[i] !== 0) this.alphas[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      const i3 = i * 3;
      this.positions[i3] += this.vel[i3] * dt;
      this.positions[i3 + 1] += this.vel[i3 + 1] * dt;
      this.positions[i3 + 2] += this.vel[i3 + 2] * dt;
      this.vel[i3 + 1] -= this.gravity[i] * dt;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= d;
      this.vel[i3 + 1] *= d;
      this.vel[i3 + 2] *= d;
      this.sizes[i] += this.growth[i] * dt;
      this.alphas[i] = t * t * 0.9;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < MAX; i++) {
      this.life[i] = 0;
      this.alphas[i] = 0;
    }
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** Convenience presets. */
export const PARTICLE_COLORS = {
  smoke: new THREE.Color(0.78, 0.8, 0.84),
  dust: new THREE.Color(0.62, 0.5, 0.36),
  spark: new THREE.Color(1.0, 0.72, 0.28),
  nitro: new THREE.Color(0.35, 0.85, 1.0),
  grass: new THREE.Color(0.42, 0.55, 0.3),
};
