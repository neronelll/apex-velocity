/**
 * Real Racing 3 style post chain: HDR bloom for sun / lamps / nitro,
 * a warm cinematic grade with vignette, and a cheap radial motion blur
 * that only wakes up at speed. Built on three/addons EffectComposer.
 *
 * Quality ladder (Game.setQuality):
 *   3 (high)   - full chain: Render -> Bloom -> Grade/MotionBlur -> Output
 *   2 (medium) - Render -> Grade/MotionBlur (no bloom) -> Output
 *   1,0        - direct renderer.render (no composer at all)
 *
 * When the composer renders into a HalfFloat render target, three.js skips
 * its built-in tone mapping and colour-space conversion for scene materials,
 * so the OutputPass applies renderer.toneMapping (AgX) + sRGB once at end.
 * That matches the direct-render look and adds bloom on top of HDR.
 *
 * MSAA: the render target uses samples = 4 on WebGL2, so aliasing stays
 * handled even though the default framebuffer MSAA is bypassed.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/** Per-track mood for the grade. Day/night/wet only shift strength, not hue logic. */
export interface GradeMood {
  /** Bloom threshold in linear HDR values. */
  threshold: number;
  /** Bloom strength at rest. */
  strength: number;
  /** Extra bloom while nitro is active (0..1). */
  nitroBoost: number;
  /** Exposure multiplier applied inside the grade before OutputPass tonemap. */
  exposure: number;
  /** Warmth push (-1 cool .. 1 warm). */
  warmth: number;
  /** Saturation multiplier. */
  saturation: number;
  /** Motion blur amount at top speed (0 = off). */
  motionBlur: number;
  /** Vignette darkness (0..1). */
  vignette: number;
}

export function gradeMoodFor(night: boolean, wet: boolean, sunset: boolean): GradeMood {
  if (wet) {
    return {
      threshold: 0.85, strength: 0.55, nitroBoost: 0.35,
      exposure: 1.04, warmth: -0.18, saturation: 1.02,
      motionBlur: 0.55, vignette: 0.42,
    };
  }
  if (night) {
    return {
      threshold: 0.72, strength: 0.85, nitroBoost: 0.5,
      exposure: 1.08, warmth: -0.06, saturation: 1.08,
      motionBlur: 0.6, vignette: 0.5,
    };
  }
  if (sunset) {
    return {
      threshold: 0.82, strength: 0.62, nitroBoost: 0.3,
      exposure: 1.02, warmth: 0.38, saturation: 1.12,
      motionBlur: 0.5, vignette: 0.38,
    };
  }
  return {
    threshold: 0.88, strength: 0.5, nitroBoost: 0.3,
    exposure: 1.0, warmth: 0.14, saturation: 1.06,
    motionBlur: 0.5, vignette: 0.36,
  };
}

/** Pushed tail-light / head-light HDR values so bloom picks lamps up cleanly. */
export const HDR_LAMP = {
  headlight: new THREE.Color(0xeaf4ff).multiplyScalar(2.6),
  brakeOff: new THREE.Color(0x8a0d1c).multiplyScalar(1.15),
  brakeOn: new THREE.Color(0xff2a3c).multiplyScalar(4.2),
  drl: new THREE.Color(0xb9e8ff).multiplyScalar(2.2),
};

/** Grade + vignette + radial motion blur in one pass (cheap, one texture read set). */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1 },
    uWarmth: { value: 0.12 },
    uSaturation: { value: 1.06 },
    uVignette: { value: 0.38 },
    uBlur: { value: 0 },
    uAberration: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uExposure, uWarmth, uSaturation, uVignette, uBlur, uAberration;
    uniform vec2 uResolution;
    varying vec2 vUv;

    vec3 applyGrade(vec3 c) {
      c *= uExposure;
      // Slight S-curve for cinematic contrast without crushing shadows.
      c = mix(c, smoothstep(0.0, 1.0, c), 0.12);
      // Warm/cool split tone: warm highlights, cooler shadows when warmth < 0.
      float lum0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += vec3(0.045, 0.012, -0.028) * uWarmth * (lum0 * 1.6);
      c += vec3(-0.012, 0.004, 0.030) * uWarmth * (1.0 - clamp(lum0 * 2.2, 0.0, 1.0));
      // Saturation around luminance.
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(lum), c, uSaturation);
      return max(c, 0.0);
    }

    void main() {
      vec2 uv = vUv;
      vec3 color;
      if (uBlur > 0.001) {
        // Radial zoom blur away from screen centre, scaled by uBlur (0..~0.9).
        vec2 center = vec2(0.5, 0.46) + vec2(0.0, -0.02);
        vec2 dir = (uv - center) * uBlur * 0.045;
        color = texture2D(tDiffuse, uv).rgb * 0.34;
        color += texture2D(tDiffuse, uv - dir * 1.0).rgb * 0.22;
        color += texture2D(tDiffuse, uv - dir * 2.0).rgb * 0.18;
        color += texture2D(tDiffuse, uv - dir * 3.5).rgb * 0.14;
        color += texture2D(tDiffuse, uv + dir * 1.0).rgb * 0.12;
      } else {
        color = texture2D(tDiffuse, uv).rgb;
      }
      color = applyGrade(color);
      // Chromatic aberration toward the edges, driven by nitro / blur.
      if (uAberration > 0.001) {
        vec2 abDir = (uv - vec2(0.5, 0.48)) * uAberration * 0.006;
        color.r = mix(color.r, texture2D(tDiffuse, uv + abDir).r, 0.75);
        color.b = mix(color.b, texture2D(tDiffuse, uv - abDir).b, 0.75);
      }
      // Vignette: darken corners, keep centre untouched.
      vec2 d = uv - vec2(0.5, 0.48);
      float v = 1.0 - uVignette * smoothstep(0.42, 1.05, length(d) * 1.65);
      color *= v;
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export class PostFX {
  readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly output: OutputPass;
  private readonly renderPass: RenderPass;
  private mood: GradeMood = gradeMoodFor(false, false, false);
  /** Smoothed nitro glow 0..1. */
  private nitroGlow = 0;
  /** Smoothed motion-blur drive 0..1 (speed ratio gated by fx). */
  private blurDrive = 0;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    // MSAA on the composer target (WebGL2). 4x is the sweet spot on mobile.
    rt.samples = 4;
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(size.x, size.y);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(size.clone(), 0.5, 0.55, 0.88);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(GradeShader);
    (this.grade.uniforms as Record<string, THREE.IUniform>).uResolution.value = size.clone();
    this.composer.addPass(this.grade);

    this.output = new OutputPass();
    this.composer.addPass(this.output);
    this.applyMood();
  }

  setMood(mood: GradeMood): void {
    const m = this.mood;
    if (m.threshold === mood.threshold && m.strength === mood.strength && m.exposure === mood.exposure
      && m.warmth === mood.warmth && m.saturation === mood.saturation && m.vignette === mood.vignette
      && m.nitroBoost === mood.nitroBoost && m.motionBlur === mood.motionBlur) return;
    this.mood = mood;
    this.applyMood();
  }

  private applyMood(): void {
    this.bloom.threshold = this.mood.threshold;
    this.bloom.strength = this.mood.strength;
    this.bloom.radius = 0.55;
    const u = this.grade.uniforms as Record<string, THREE.IUniform>;
    u.uExposure.value = this.mood.exposure;
    u.uWarmth.value = this.mood.warmth;
    u.uSaturation.value = this.mood.saturation;
    u.uVignette.value = this.mood.vignette;
  }

  /** Level 2 (medium): no bloom, grade + motion blur only. */
  setBloomEnabled(on: boolean): void {
    this.bloom.enabled = on;
  }

  /** Call once per frame before render. speedRatio 0..1, nitro = boost active. */
  update(dt: number, speedRatio: number, nitro: boolean, fxOn: boolean): void {
    const targetGlow = nitro && fxOn ? 1 : 0;
    const rate = targetGlow > this.nitroGlow ? 7 : 3.5;
    this.nitroGlow += (targetGlow - this.nitroGlow) * Math.min(1, dt * rate);
    this.bloom.strength = this.mood.strength + this.nitroGlow * this.mood.nitroBoost;
    this.bloom.radius = 0.55 + this.nitroGlow * 0.18;

    // Motion blur ramps from ~55% speed and peaks near top speed.
    const targetBlur = fxOn ? THREE.MathUtils.clamp((speedRatio - 0.42) / 0.58, 0, 1) * this.mood.motionBlur : 0;
    this.blurDrive += (targetBlur - this.blurDrive) * Math.min(1, dt * 3.2);
    const u = this.grade.uniforms as Record<string, THREE.IUniform>;
    u.uBlur.value = this.blurDrive;
    u.uAberration.value = this.nitroGlow * 0.85 + this.blurDrive * 0.45;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    const size = this.composer.renderer.getDrawingBufferSize(new THREE.Vector2());
    (this.grade.uniforms as Record<string, THREE.IUniform>).uResolution.value = size;
    this.bloom.setSize(size.x, size.y);
  }

  /** Warm up the resolution-independent blur kernels so the first race frame does not hitch. */
  async compileAsync(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
    // EffectComposer compiles on first render; a single warm-up render into
    // the composer is the reliable pre-warm (same cost as one race frame).
    this.renderPass.camera = camera;
    this.renderPass.scene = scene;
    this.composer.render();
    void renderer;
  }

  render(): void {
    this.composer.render();
  }

  dispose(): void {
    this.composer.dispose();
  }
}
