/**
 * Real Racing 3 style post chain: multi-mip HDR bloom for sun / lamps / nitro,
 * a cinematic grade with vignette, adaptive sharpening for a crisp
 * high-resolution image, and a cheap radial motion blur that only wakes up
 * at speed. Built on three/addons EffectComposer.
 *
 * Quality ladder (Game.setQuality):
 *   3 (high)   - full chain: Render -> Bloom -> Grade/MotionBlur/Sharpen/Tonemap
 *   2 (medium) - Render -> Grade/MotionBlur/Sharpen/Tonemap (no bloom)
 *   1,0        - direct renderer.render (no composer at all)
 *
 * When the composer renders into a HalfFloat render target, three.js skips
 * its built-in tone mapping and colour-space conversion for scene materials.
 * The final grade pass is rendered straight to the screen, where ShaderMaterial
 * applies renderer.toneMapping (AgX) + sRGB through the standard includes —
 * one full-screen pass fewer than a separate OutputPass, same output.
 *
 * MSAA: the render target uses samples = 8 on WebGL2 at pixelRatio < 1.5
 * and 4 at higher ratios, where pixels are small enough that 4x resolve is
 * perceptually the same while halving MSAA bandwidth on tile GPUs.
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
      threshold: 0.82, strength: 0.72, nitroBoost: 0.42,
      exposure: 1.14, warmth: -0.14, saturation: 1.1,
      motionBlur: 0.55, vignette: 0.36,
    };
  }
  if (night) {
    return {
      threshold: 0.7, strength: 1.0, nitroBoost: 0.58,
      exposure: 1.2, warmth: -0.02, saturation: 1.14,
      motionBlur: 0.6, vignette: 0.44,
    };
  }
  if (sunset) {
    return {
      threshold: 0.78, strength: 0.48, nitroBoost: 0.36,
      exposure: 1.08, warmth: 0.22, saturation: 1.03,
      motionBlur: 0.5, vignette: 0.32,
    };
  }
  return {
    threshold: 0.84, strength: 0.44, nitroBoost: 0.36,
    exposure: 1.06, warmth: 0.08, saturation: 1.02,
    motionBlur: 0.5, vignette: 0.3,
  };
}

/** Pushed tail-light / head-light HDR values so bloom picks lamps up cleanly. */
export const HDR_LAMP = {
  headlight: new THREE.Color(0xeaf4ff).multiplyScalar(2.6),
  brakeOff: new THREE.Color(0x8a0d1c).multiplyScalar(1.15),
  brakeOn: new THREE.Color(0xff2a3c).multiplyScalar(4.2),
  drl: new THREE.Color(0xb9e8ff).multiplyScalar(2.2),
};

/** Grade + vignette + sharpening + radial motion blur in one pass. */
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
    uSharpen: { value: 0.34 },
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
    uniform float uExposure, uWarmth, uSaturation, uVignette, uBlur, uAberration, uSharpen;
    uniform vec2 uResolution;
    varying vec2 vUv;

    vec3 fetchRaw(vec2 uv) {
      return texture2D(tDiffuse, uv).rgb;
    }

    // Adaptive unsharp mask (CAS-like) on one pixel whose raw centre value is
    // passed in: 5 fetches total. Restores crisp edge contrast after MSAA
    // resolve without ringing on flat surfaces. The motion-blur branch below
    // sharpens only the centre tap instead of re-running this per blur tap
    // (25 fetches -> 9), and aberration reads raw taps (10 fetches -> 2).
    vec3 sharpened(vec2 uv, vec3 c) {
      if (uSharpen <= 0.001) return c;
      vec2 px = 1.06 / uResolution;
      vec3 blur = (fetchRaw(uv + vec2(0.0, px.y)) + fetchRaw(uv - vec2(0.0, px.y))
                 + fetchRaw(uv + vec2(px.x, 0.0)) + fetchRaw(uv - vec2(px.x, 0.0))) * 0.25;
      vec3 detail = c - blur;
      // Soft-limit the sharpening on HDR highlights so lamps do not halo.
      float peak = max(c.r, max(c.g, c.b));
      float guard = 1.0 / (1.0 + max(0.0, peak - 1.2));
      return c + detail * uSharpen * 2.0 * guard * (0.6 + 0.4 * smoothstep(0.0, 0.35, peak));
    }

    vec3 applyGrade(vec3 c) {
      c *= uExposure;
      // Filmic S-curve with lifted toe: deep blacks stay readable, midtones
      // gain contrast, highlights roll into the AgX shoulder.
      c = max(c, 0.0);
      // S-curve on [0,1] only and identity above 1: applying the Hermite
      // polynomial to HDR values > 1 folds highlights back down and flips
      // blue-white lamps to orange. HDR-only shoulder stays for AgX.
      vec3 soft = min(c, vec3(1.0));
      vec3 curved = soft * soft * (3.0 - 2.0 * soft) + max(c - 1.0, 0.0);
      float mixAmt = mix(0.11, 0.16, smoothstep(0.0, 1.0, soft.g));
      c = mix(c, curved, mixAmt);
      // Warm/cool split tone: warm highlights, cooler shadows when warmth < 0.
      float lum0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += vec3(0.045, 0.012, -0.028) * uWarmth * (lum0 * 1.6);
      c += vec3(-0.012, 0.004, 0.030) * uWarmth * (1.0 - clamp(lum0 * 2.2, 0.0, 1.0)) * smoothstep(0., .14, lum0);
      // Saturation around luminance, with a slight vibrance bias toward
      // already-saturated hues so the scene keeps a photographic feel.
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 sat = mix(vec3(lum), c, uSaturation);
      float maxC = max(sat.r, max(sat.g, sat.b));
      float minC = min(sat.r, min(sat.g, sat.b));
      float chroma = maxC - minC;
      sat = mix(vec3(lum), sat, 1.0 + 0.06 * (1.0 - clamp(chroma, 0.0, 1.0)));
      return max(sat, 0.0);
    }

    void main() {
      vec2 uv = vUv;
      vec3 c0 = fetchRaw(uv);
      vec3 color;
      if (uBlur > 0.001) {
        // Radial zoom blur away from screen centre, scaled by uBlur (0..~0.9).
        // Centre tap keeps the unsharp detail; the motion-offset taps are raw
        // (they are blur ghosts by design, sharpening them added nothing).
        vec2 center = vec2(0.5, 0.46) + vec2(0.0, -0.02);
        vec2 dir = (uv - center) * uBlur * 0.042;
        color = sharpened(uv, c0) * 0.34;
        color += fetchRaw(uv - dir * 1.0) * 0.22;
        color += fetchRaw(uv - dir * 2.0) * 0.18;
        color += fetchRaw(uv - dir * 3.5) * 0.14;
        color += fetchRaw(uv + dir * 1.0) * 0.12;
      } else {
        color = sharpened(uv, c0);
      }
      if (uBloomStrength > 0.0001) {
        vec3 bloom = texture2D(tBloom, uv).rgb;
        // Tint bloom slightly toward the scene hue so glow stays natural.
        float bl = dot(bloom, vec3(0.2126, 0.7152, 0.0722));
        color += bloom * uBloomStrength * (0.9 + 0.1 * smoothstep(0.0, 1.0, bl));
      }
      color = applyGrade(color);
      // Chromatic aberration toward the edges, driven by nitro / blur.
      // Raw taps: the fringe channels do not need the unsharp pass.
      if (uAberration > 0.001) {
        vec2 abDir = (uv - vec2(0.5, 0.48)) * uAberration * 0.006;
        color.r = mix(color.r, fetchRaw(uv + abDir).r, 0.75);
        color.b = mix(color.b, fetchRaw(uv - abDir).b, 0.75);
      }
      // Soft filmic vignette: smooth falloff, no visible ring.
      vec2 d = (uv - vec2(0.5, 0.48)) * vec2(1.0, 0.86);
      float v = 1.0 - uVignette * smoothstep(0.36, 1.02, length(d) * 1.62);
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
 * Dual-filter bloom pyramid:
 *   prefilter (half res, soft-knee bright pass + 4-tap tent)
 *   -> down X4 (quarter, eighth, sixteenth res with 4-tap box)
 *   -> up X3   (tent upsample with additive blend with each mip)
 * Outputs half-res bloom texture consumed by the grade pass. Five small
 * passes, smooth wide glow + tight core, no separate composite.
 */
class FastBloomPass extends Pass {
  enabled = true;
  strength = 0.5;
  radius = 0.55;
  threshold = 0.88;
  readonly texture: THREE.Texture;
  private readonly mips: THREE.WebGLRenderTarget[] = [];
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
    // mip 0: half, 1: quarter, 2: eighth, 3: sixteenth (output stored in mip 0).
    for (let i = 0; i < 4; i++) {
      const rt = new THREE.WebGLRenderTarget(1, 1, rtOpts);
      rt.texture.name = `FastBloom.mip${i}`;
      this.mips.push(rt);
    }
    this.texture = this.mips[0].texture;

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
        uThreshold: { value: 0.85 },
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;
        vec3 bright(vec2 uv) {
          vec3 c = texture2D(tDiffuse, uv).rgb;
          c = min(c, vec3(12.0));
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          // Soft knee threshold: smooth transition instead of a hard edge.
          float knee = uThreshold * 0.55 + 0.0001;
          float soft = clamp(lum - uThreshold + knee, 0.0, 2.0 * knee);
          soft = soft * soft / (4.0 * knee);
          float contrib = max(soft, lum - uThreshold) / max(lum, 0.0001);
          return c * contrib;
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
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        varying vec2 vUv;
        void main() {
          // 2x downsample with four bilinear taps (smooth 4x4 box).
          vec2 d = uTexel;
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
        tLow: { value: null },
        tHigh: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uMix: { value: 0.72 },
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tLow;
        uniform sampler2D tHigh;
        uniform vec2 uTexel;
        uniform float uMix;
        varying vec2 vUv;
        vec3 tent(vec2 uv) {
          vec2 d = uTexel;
          // 9-tap tent upsample, stable and smooth at any resolution.
          vec3 s = texture2D(tLow, uv).rgb * 4.0;
          s += (texture2D(tLow, uv + vec2(d.x, 0.0)).rgb + texture2D(tLow, uv - vec2(d.x, 0.0)).rgb
              + texture2D(tLow, uv + vec2(0.0, d.y)).rgb + texture2D(tLow, uv - vec2(0.0, d.y)).rgb) * 2.0;
          s += texture2D(tLow, uv + d).rgb + texture2D(tLow, uv - d).rgb
             + texture2D(tLow, uv + vec2(d.x, -d.y)).rgb + texture2D(tLow, uv + vec2(-d.x, d.y)).rgb;
          return s * (1.0 / 16.0);
        }
        void main() {
          vec3 low = tent(vUv);
          vec3 high = texture2D(tHigh, vUv).rgb;
          gl_FragColor = vec4(mix(high, low, uMix) + low * 0.35, 1.0);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.prefilterMat);
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const sizes: [number, number][] = [
      [Math.max(2, Math.round(width * 0.5)), Math.max(2, Math.round(height * 0.5))],
      [Math.max(2, Math.round(width * 0.25)), Math.max(2, Math.round(height * 0.25))],
      [Math.max(2, Math.round(width * 0.125)), Math.max(2, Math.round(height * 0.125))],
      [Math.max(2, Math.round(width * 0.0625)), Math.max(2, Math.round(height * 0.0625))],
    ];
    this.mips.forEach((rt, i) => rt.setSize(sizes[i][0], sizes[i][1]));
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
    const mipCount = this.mips.length;

    // 1. Bright-pass + downsample from HDR scene into mip 0 (half res).
    this.prefilterMat.uniforms.tDiffuse.value = readBuffer.texture;
    (this.prefilterMat.uniforms.uTexel.value as THREE.Vector2).set(1 / readBuffer.width, 1 / readBuffer.height);
    this.prefilterMat.uniforms.uThreshold.value = this.threshold;
    this.fsQuad.material = this.prefilterMat;
    renderer.setRenderTarget(this.mips[0]);
    renderer.clear();
    this.fsQuad.render(renderer);

    // 2. Deepen the pyramid down to 1/16 res.
    this.fsQuad.material = this.downMat;
    for (let i = 1; i < mipCount; i++) {
      const src = this.mips[i - 1];
      const dst = this.mips[i];
      this.downMat.uniforms.tDiffuse.value = src.texture;
      (this.downMat.uniforms.uTexel.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
      renderer.setRenderTarget(dst);
      renderer.clear();
      this.fsQuad.render(renderer);
    }

    // 3. Upsample back up the pyramid, blending each mip on the way.
    //    Final composite lands in mip 0, leaving mip 1 intact? No: we need
    //    separate targets for the up-chain so the low mip is not overwritten
    //    before it is read. Write into mip 0 only at the last step, using
    //    mip 1 as the running result would clobber its own source; instead
    //    up-sample in place from deepest to mip 1 is safe because each step
    //    reads mip[i+1] and writes mip[i] after mip[i] was consumed by the
    //    down pass. Final step reads mip 1 and writes mip 0.
    this.fsQuad.material = this.upMat;
    for (let i = mipCount - 2; i >= 0; i--) {
      const low = this.mips[i + 1];
      const high = this.mips[i];
      this.upMat.uniforms.tLow.value = low.texture;
      this.upMat.uniforms.tHigh.value = high.texture;
      (this.upMat.uniforms.uTexel.value as THREE.Vector2).set(1 / low.width, 1 / low.height);
      // Deeper mips carry the wide soft glow; blend more of the wide term
      // at the top level for a long, natural lens halation.
      this.upMat.uniforms.uMix.value = 0.55 + this.radius * 0.28;
      renderer.setRenderTarget(high);
      renderer.clear();
      this.fsQuad.render(renderer);
    }

    renderer.setRenderTarget(null);
    renderer.setClearColor(this.oldClear, oldAlpha);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    this.mips.forEach((rt) => rt.dispose());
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
  private bloomEnabled = true;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const logical = renderer.getSize(new THREE.Vector2());
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    // MSAA on the composer target (WebGL2): 8x at low pixel ratios, 4x once
    // pixels are small (see header). setSize re-checks when quality changes.
    rt.samples = renderer.getPixelRatio() >= 1.5 ? 4 : 8;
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
    gu.uSharpen.value = 0.34;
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
    u.uBloomStrength.value = this.bloomEnabled ? this.bloom.strength : 0;
    u.uExposure.value = this.mood.exposure;
    u.uWarmth.value = this.mood.warmth;
    u.uSaturation.value = this.mood.saturation;
    u.uVignette.value = this.mood.vignette;
  }

  /** Level 2 (medium): no bloom, grade + motion blur + sharpen only. */
  setBloomEnabled(on: boolean): void {
    this.bloomEnabled = on;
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
    u.uBloomStrength.value = this.bloomEnabled ? this.bloom.strength : 0;
    u.tBloom.value = this.bloom.texture;
    u.uBlur.value = this.blurDrive;
    u.uAberration.value = this.nitroGlow * 0.85 + this.blurDrive * 0.45;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    const wantSamples = pixelRatio >= 1.5 ? 4 : 8;
    const rt1 = this.composer.renderTarget1;
    const rt2 = this.composer.renderTarget2;
    if (rt1.samples !== wantSamples) {
      rt1.samples = wantSamples;
      rt2.samples = wantSamples;
      rt1.dispose();
      rt2.dispose();
    }
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    const size = this.composer.renderer.getDrawingBufferSize(new THREE.Vector2());
    const u = this.grade.uniforms as Record<string, THREE.IUniform>;
    u.uResolution.value = size;
    // Sharpen slightly less on higher pixel ratios (more real detail present).
    u.uSharpen.value = pixelRatio >= 1.5 ? 0.3 : 0.42;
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
