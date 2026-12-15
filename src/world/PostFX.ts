/**
 * Real Racing 3 style post chain: HDR bloom for sun / lamps / nitro,
 * a warm cinematic grade with vignette, and a cheap radial motion blur
 * that only wakes up at speed. Built on three/addons EffectComposer.
 *
 * Quality ladder (Game.setQuality):
 *   3 (high)   - full chain: Render -> Bloom -> Grade/MotionBlur/Tonemap/Output
 *   2 (medium) - Render -> Grade/MotionBlur/Tonemap/Output (no bloom)
 *   1,0        - direct renderer.render (no composer at all)
 *
 * When the composer renders into a HalfFloat render target, three.js skips
 * its built-in tone mapping and colour-space conversion for scene materials.
 * The final grade pass is rendered straight to the screen, where ShaderMaterial
 * applies renderer.toneMapping (AgX) + sRGB through the standard includes —
 * one full-screen pass fewer than a separate OutputPass, same output.
 *
 * MSAA: the render target uses samples = 4 on WebGL2, so aliasing stays
 * handled even though the default framebuffer MSAA is bypassed.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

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
      threshold: 0.85, strength: 0.6, nitroBoost: 0.4,
      exposure: 1.1, warmth: -0.16, saturation: 1.06,
      motionBlur: 0.55, vignette: 0.38,
    };
  }
  if (night) {
    return {
      threshold: 0.72, strength: 0.9, nitroBoost: 0.55,
      exposure: 1.16, warmth: -0.04, saturation: 1.12,
      motionBlur: 0.6, vignette: 0.46,
    };
  }
  if (sunset) {
    return {
      threshold: 0.82, strength: 0.68, nitroBoost: 0.35,
      exposure: 1.08, warmth: 0.34, saturation: 1.16,
      motionBlur: 0.5, vignette: 0.34,
    };
  }
  return {
    threshold: 0.88, strength: 0.58, nitroBoost: 0.35,
    exposure: 1.06, warmth: 0.12, saturation: 1.12,
    motionBlur: 0.5, vignette: 0.32,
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
    tBloom: { value: null as THREE.Texture | null },
    uBloomStrength: { value: 0 },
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
    uniform sampler2D tBloom;
    uniform float uBloomStrength;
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
      if (uBloomStrength > 0.0001) {
        color += texture2D(tBloom, uv).rgb * uBloomStrength;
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
      // Final pass goes to screen: AgX tone map + sRGB output, same as the
      // former OutputPass, without the extra full-resolution draw.
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

/**
 * Dual-Kawase bloom: half-res bright downsample, quarter-res blur, half-res
 * tent upsample with a tight glow mix. Replaces UnrealBloomPass's 5-mip,
 * 12-pass chain (high pass + 10 separable blurs + composite + additive
 * blend) with three small passes. The glow is mixed in the existing grade
 * pass, so no extra composite pass is needed.
 */
class FastBloomPass extends Pass {
  enabled = true;
  strength = 0.5;
  radius = 0.55;
  threshold = 0.88;
  readonly texture: THREE.Texture;
  private readonly bright: THREE.WebGLRenderTarget;
  private readonly blurred: THREE.WebGLRenderTarget;
  private readonly output: THREE.WebGLRenderTarget;
  private readonly prefilterMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly oldClear = new THREE.Color();
  private width = 1;
  private height = 1;

  constructor() {
    super();
    this.needsSwap = false;
    const rtOpts = {
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
    } as const;
    this.bright = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.blurred = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.output = new THREE.WebGLRenderTarget(1, 1, rtOpts);
    this.bright.texture.name = 'FastBloom.bright';
    this.blurred.texture.name = 'FastBloom.blurred';
    this.output.texture.name = 'FastBloom.output';
    this.texture = this.output.texture;

    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    this.prefilterMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uThreshold: { value: 0.88 },
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;
        vec3 bright(vec2 uv) {
          vec3 c = texture2D(tDiffuse, uv).rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          return c * smoothstep(uThreshold, uThreshold + 0.02, lum);
        }
        void main() {
          vec2 d = uTexel * 0.5;
          vec3 c = bright(vUv + vec2(d.x, d.y)) + bright(vUv + vec2(-d.x, d.y))
                 + bright(vUv + vec2(d.x, -d.y)) + bright(vUv + vec2(-d.x, -d.y));
          gl_FragColor = vec4(c * 0.25, 1.0);
        }
      `,
    });
    this.downMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: 1 },
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uRadius;
        varying vec2 vUv;
        void main() {
          // 2x downsample with four half-texel bilinear taps (smooth box).
          vec2 d = uTexel * (0.5 * uRadius);
          vec3 c = texture2D(tDiffuse, vUv + vec2(d.x, d.y)).rgb
                 + texture2D(tDiffuse, vUv + vec2(-d.x, d.y)).rgb
                 + texture2D(tDiffuse, vUv + vec2(d.x, -d.y)).rgb
                 + texture2D(tDiffuse, vUv + vec2(-d.x, -d.y)).rgb;
          gl_FragColor = vec4(c * 0.25, 1.0);
        }
      `,
    });
    this.upMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: {
        tBlurred: { value: null },
        tTight: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: 1 },
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tBlurred;
        uniform sampler2D tTight;
        uniform vec2 uTexel;
        uniform float uRadius;
        varying vec2 vUv;
        void main() {
          // Tent upsample from quarter-res plus the tight half-res glow.
          vec2 d = uTexel * (1.1 * uRadius);
          vec3 wide = texture2D(tBlurred, vUv + vec2(d.x, d.y)).rgb
                    + texture2D(tBlurred, vUv + vec2(-d.x, d.y)).rgb
                    + texture2D(tBlurred, vUv + vec2(d.x, -d.y)).rgb
                    + texture2D(tBlurred, vUv + vec2(-d.x, -d.y)).rgb;
          wide *= 0.25;
          vec3 tight = texture2D(tTight, vUv).rgb;
          gl_FragColor = vec4(width * 0.58 + tight * 0.42, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.prefilterMat);
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const halfW = Math.max(2, Math.round(width * 0.5));
    const halfH = Math.max(2, Math.round(height * 0.5));
    const quarterW = Math.max(2, Math.round(width * 0.25));
    const quarterH = Math.max(2, Math.round(height * 0.25));
    this.bright.setSize(halfW, halfH);
    this.output.setSize(halfW, halfH);
    this.blurred.setSize(quarterW, quarterH);
  }

  render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const oldAutoClear = renderer.autoClear;
    const oldAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.oldClear);
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    const radius = 0.5 + this.radius * 0.9;

    // 1. Bright-pass downsample from the HDR scene to half resolution.
    this.prefilterMat.uniforms.tDiffuse.value = readBuffer.texture;
    (this.prefilterMat.uniforms.uTexel.value as THREE.Vector2).set(1 / readBuffer.width, 1 / readBuffer.height);
    this.prefilterMat.uniforms.uThreshold.value = this.threshold;
    this.fsQuad.material = this.prefilterMat;
    renderer.setRenderTarget(this.bright);
    renderer.clear();
    this.fsQuad.render(renderer);

    // 2. Quarter-res blur/downsample.
    this.downMat.uniforms.tDiffuse.value = this.bright.texture;
    (this.downMat.uniforms.uTexel.value as THREE.Vector2).set(1 / this.bright.width, 1 / this.bright.height);
    this.downMat.uniforms.uRadius.value = radius;
    this.fsQuad.material = this.downMat;
    renderer.setRenderTarget(this.blurred);
    renderer.clear();
    this.fsQuad.render(renderer);

    // 3. Half-res tent upsample + tight glow mix -> final bloom texture.
    this.upMat.uniforms.tBlurred.value = this.blurred.texture;
    this.upMat.uniforms.tTight.value = this.bright.texture;
    (this.upMat.uniforms.uTexel.value as THREE.Vector2).set(1 / this.blurred.width, 1 / this.blurred.height);
    this.upMat.uniforms.uRadius.value = radius;
    this.fsQuad.material = this.upMat;
    renderer.setRenderTarget(this.output);
    renderer.clear();
    this.fsQuad.render(renderer);

    renderer.setRenderTarget(null);
    renderer.setClearColor(this.oldClear, oldAlpha);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    this.bright.dispose();
    this.blurred.dispose();
    this.output.dispose();
    this.prefilterMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.fsQuad.dispose();
  }
}

export class PostFX {
  readonly composer: EffectComposer;
  private readonly bloom: FastBloomPass;
  private readonly grade: ShaderPass;
  private readonly renderPass: RenderPass;
  private mood: GradeMood = gradeMoodFor(false, false, false);
  /** Smoothed nitro glow 0..1. */
  private nitroGlow = 0;
  /** Smoothed motion-blur drive 0..1 (speed ratio gated by fx). */
  private blurDrive = 0;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const logical = renderer.getSize(new THREE.Vector2());
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    // MSAA on the composer target (WebGL2). 4x is the sweet spot on mobile.
    rt.samples = 8;
    this.composer = new EffectComposer(renderer, rt);
    // EffectComposer already carries renderer.getPixelRatio(). Passing the
    // drawing-buffer size here multiplied by the pixel ratio a second time
    // (e.g. 2880x1620 -> 4320x2430 before the first resize). Size in CSS
    // pixels so the composer targets match the canvas exactly.
    this.composer.setSize(logical.x, logical.y);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new FastBloomPass();
    this.bloom.setSize(size.x, size.y);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(GradeShader);
    const gu = this.grade.uniforms as Record<string, THREE.IUniform>;
    gu.uResolution.value = size.clone();
    gu.tBloom.value = this.bloom.texture;
    gu.uBloomStrength.value = 0;
    this.composer.addPass(this.grade);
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
    u.uBloomStrength.value = this.bloom.enabled ? this.bloom.strength : 0;
    u.uExposure.value = this.mood.exposure;
    u.uWarmth.value = this.mood.warmth;
    u.uSaturation.value = this.mood.saturation;
    u.uVignette.value = this.mood.vignette;
  }

  /** Level 2 (medium): no bloom, grade + motion blur only. */
  setBloomEnabled(on: boolean): void {
    this.bloom.enabled = on;
    const u = this.grade.uniforms as Record<string, THREE.IUniform>;
    u.uBloomStrength.value = on ? this.bloom.strength : 0;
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
    u.uBloomStrength.value = this.bloom.enabled ? this.bloom.strength : 0;
    u.tBloom.value = this.bloom.texture;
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
    this.bloom.dispose();
  }
}
