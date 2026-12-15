/** GPU point particles for tyre smoke, spray, dust, sparks and nitro flames. */

import * as THREE from 'three';
import { smokeTexture } from '../world/Textures';

/**
 * Hard pool size. The pool is a ring buffer: emitting past the end
 * overwrites the oldest slot, so the count of live particles can
 * never exceed this number no matter how many cars emit at once.
 */
export const PARTICLE_MAX = 900;
/**
 * Per-car budget inside the shared pool. Eight cars drifting and
 * boosting at once therefore saturate the ring at 8 x 90 = 720 of
 * 900 slots and never push the stream past it (10.02). The player
 * car gets a larger share because its cues matter most.
 */
export const PARTICLE_BUDGET_PER_CAR = 90;
export const PARTICLE_BUDGET_PLAYER = 180;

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
  private readonly startAlpha = new Float32Array(PARTICLE_MAX);
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private growth: Float32Array;
  private gravity: Float32Array;
  private drag: Float32Array;
  private cursor = 0;
  private geometry: THREE.BufferGeometry;
  /** Live (not yet expired) particles, maintained incrementally. */
  private live = 0;
  /** Highest pool slot touched since clear; lets update skip untouched slots. */
  private used = 0;
  /** Total particles ever emitted; monotonic, for tests/diagnostics. */
  emittedTotal = 0;
  /** Particles refused by resolveBudget; monotonic, for tests/diagnostics. */
  droppedTotal = 0;
  /** Per-emitter live counts, keyed by the Game emitter id (10.02). */
  private byEmitter = new Map<number, number>();
  /** Slot -> emitter id, -1 when the slot holds no counted particle. */
  private slotEmitter: Int32Array;

  constructor() {
    this.positions = new Float32Array(PARTICLE_MAX * 3);
    this.colors = new Float32Array(PARTICLE_MAX * 3);
    this.sizes = new Float32Array(PARTICLE_MAX);
    this.alphas = new Float32Array(PARTICLE_MAX);
    this.vel = new Float32Array(PARTICLE_MAX * 3);
    this.life = new Float32Array(PARTICLE_MAX);
    this.maxLife = new Float32Array(PARTICLE_MAX);
    this.growth = new Float32Array(PARTICLE_MAX);
    this.gravity = new Float32Array(PARTICLE_MAX);
    this.drag = new Float32Array(PARTICLE_MAX);
    this.slotEmitter = new Int32Array(PARTICLE_MAX).fill(-1);

    this.geometry = new THREE.BufferGeometry();
    // All four buffers are rewritten every frame (emit + update): mark them
    // dynamic so drivers keep them in streamable memory instead of the
    // static path (full re-upload still happens, just through the fast lane).
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));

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
    /** Emitter id for the per-car budget (10.02); -1 = unbudgeted. */
    emitter?: number;
  }): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % PARTICLE_MAX;
    if (i >= this.used) {
      this.used = i + 1;
      this.geometry.setDrawRange(0, this.used);
    }
    const prevEmitter = this.slotEmitter[i];
    if (this.life[i] > 0) {
      this.live--;
      if (prevEmitter >= 0) this.decEmitter(prevEmitter);
    }
    this.slotEmitter[i] = opts.emitter ?? -1;
    if (this.slotEmitter[i] >= 0) this.byEmitter.set(this.slotEmitter[i], (this.byEmitter.get(this.slotEmitter[i]) ?? 0) + 1);
    this.live++;
    this.emittedTotal++;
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
    this.startAlpha[i] = this.alphas[i] = opts.alpha ?? 1;
    this.life[i] = opts.life;
    this.maxLife[i] = opts.life;
    this.gravity[i] = opts.gravity ?? 0;
    this.drag[i] = opts.drag ?? 1.6;
    this.geometry.attributes.aColor.needsUpdate = true;
  }

  update(dt: number): void {
    if (this.live === 0) return;
    const count = this.used;
    for (let i = 0; i < count; i++) {
      if (this.life[i] <= 0) {
        if (this.alphas[i] !== 0) this.alphas[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.live = Math.max(0, this.live - 1);
        const em = this.slotEmitter[i];
        if (em >= 0) {
          this.decEmitter(em);
          this.slotEmitter[i] = -1;
        }
        this.alphas[i] = 0;
        continue;
      }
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
      this.alphas[i] = t * t * this.startAlpha[i];
    }
    // The last expired sprite also has to disappear from the GPU buffer.
    this.geometry.attributes.aAlpha.needsUpdate = true;
    if (this.live > 0) {
      this.geometry.attributes.position.needsUpdate = true;
      this.geometry.attributes.aSize.needsUpdate = true;
      this.geometry.attributes.aColor.needsUpdate = true;
    }
  }

  clear(): void {
    for (let i = 0; i < PARTICLE_MAX; i++) {
      this.life[i] = 0;
      this.alphas[i] = 0;
    }
    this.slotEmitter.fill(-1);
    this.byEmitter.clear();
    this.live = 0;
    this.used = 0;
    this.cursor = 0;
    this.geometry.setDrawRange(0, 0);
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  /** Live particle count; never above PARTICLE_MAX by construction. */
  activeCount(): number {
    return this.live;
  }

  /** Live particles owned by one emitter id (per-car budget check). */
  countFor(e: number): number {
    return this.byEmitter.get(e) ?? 0;
  }

  /**
   * Budget gate (10.02): true when this emitter may still emit.
   * Counts only live particles, so an expired burst frees its share.
   */
  canEmit(e: number, budget: number): boolean {
    return this.countFor(e) < budget;
  }

  private decEmitter(e: number): void {
    const n = (this.byEmitter.get(e) ?? 0) - 1;
    if (n <= 0) this.byEmitter.delete(e);
    else this.byEmitter.set(e, n);
  }

  dispose(): void {
    this.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** Wet spray shows only on a wet track above walking pace (10.02). */
export function sprayActive(wet: boolean, speedMs: number): boolean {
  return wet && speedMs > 12;
}

/** Convenience presets. */
export const PARTICLE_COLORS = {
  smoke: new THREE.Color(0.78, 0.8, 0.84),
  dust: new THREE.Color(0.62, 0.5, 0.36),
  spark: new THREE.Color(1.0, 0.72, 0.28),
  nitro: new THREE.Color(0.35, 0.85, 1.0),
  grass: new THREE.Color(0.42, 0.55, 0.3),
  /** Wheel spray thrown up on a wet road (10.02). */
  spray: new THREE.Color(0.68, 0.78, 0.9),
};
