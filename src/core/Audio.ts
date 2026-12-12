/**
 * Fully synthesized audio: engine, tyres, wind, impacts and UI beeps.
 * No audio files are shipped, everything is built from oscillators and noise.
 *
 * Powertrain sound (10.03): the engine voice is planned by
 * planEngineSound() into four named layers the AudioEngine then
 * renders — idle (low rumble at rest), load (the working saw/square
 * pair), lift-off (the softer blip when the throttle closes) and
 * the gear blip. Electric cars get a sine whine layer instead of
 * the comb.
 */

import { clamp, damp } from '../utils/math';

/** Powertrain categories the engine layers are tuned for (10.03). */
export type PowertrainCategory = 'combustion' | 'electric';

/** One frame of engine-layer targets, computed headlessly. */
export interface EngineSoundPlan {
  /** Master engine level 0..1 for this frame. */
  gain: number;
  /** Fundamental pitch in Hz after the category tuning. */
  freq: number;
  /** Second oscillator harmonic ratio (comb 1.505, electric 2.0). */
  harmonic: number;
  /** Sub-oscillator ratio of the fundamental (1/2 combustion, 1 electric). */
  sub: number;
  /** Low-pass cutoff in Hz. */
  cutoff: number;
  /** Idle layer level 0..1 (rises as the throttle closes at low rpm). */
  idle: number;
  /** Load layer level 0..1 (rises with throttle). */
  load: number;
  /** Lift-off layer level 0..1 (spike on throttle close, decays). */
  liftoff: number;
  /** Gear-shift layer level 0..1 (brief click at the shift instant). */
  shiftBlip: number;
  /** Electric whine layer level 0..1 (category electric only). */
  whine: number;
  /** Whine pitch in Hz (electric only). */
  whineFreq: number;
}

/**
 * Pure planner for the engine layers (10.03). Headless: tests call
 * it with telemetry frames and check the category invariants.
 *
 * @param throttle 0..1 pedal this frame
 * @param prevThrottle pedal last frame (lift-off detection)
 * @param gearChanged true only on the frame the gearbox shifts
 * @param speedRatio 0..1.2 of top speed
 * @param rpm01 0..1 within the gear
 * @param tone per-car pitch multiplier from the catalogue
 */
export function planEngineSound(opts: {
  throttle: number;
  prevThrottle: number;
  gearChanged: boolean;
  speedRatio: number;
  rpm01: number;
  tone?: number;
  category?: PowertrainCategory;
}): EngineSoundPlan {
  const throttle = clamp(opts.throttle, 0, 1);
  const prevThrottle = clamp(opts.prevThrottle, 0, 1);
  const rpm01 = clamp(opts.rpm01, 0, 1);
  const speedRatio = clamp(opts.speedRatio, 0, 1.2);
  const tone = opts.tone ?? 1;
  const category = opts.category ?? 'combustion';
  const electric = category === 'electric';

  // Fundamental: a low, close value so the layers never jump at start.
  const base = 46 + rpm01 * 148;
  const freq = base * tone;

  // Idle layer: dominant at rest and on lift-off, gone under load.
  const idle = clamp(1 - throttle * 1.6 - rpm01 * 0.35, 0, 1);
  // Load layer: follows the pedal and rpm.
  const load = clamp(0.25 + throttle * 0.75 + rpm01 * 0.2, 0, 1);
  // Lift-off: the frame the pedal closes fast is a soft blip.
  const closing = prevThrottle - throttle;
  const liftoff = clamp(closing * 2.2, 0, 1) * clamp(1 - rpm01 * 0.3, 0, 1);
  // Gear layer: a one-frame click at the shift.
  const shiftBlip = opts.gearChanged ? 1 : 0;
  // Electric whine: tracks speed, silent at rest.
  const whine = electric ? clamp(speedRatio * 0.9 + throttle * 0.25, 0, 1) : 0;
  const whineFreq = freq * 6 + speedRatio * 2400;

  const gain = (0.04 + throttle * 0.07 + speedRatio * 0.03) * (electric ? 0.55 : 0.9);
  const cutoff = electric
    ? 900 + rpm01 * 1400 + throttle * 500
    : 420 + rpm01 * 2200 + throttle * 900;

  return {
    gain,
    freq,
    harmonic: electric ? 2.0 : 1.505,
    sub: electric ? 1.0 : 0.5,
    cutoff,
    idle,
    load,
    liftoff,
    shiftBlip,
    whine,
    whineFreq,
  };
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private clutterGain: GainNode | null = null;
  // 10.03 layer gains (idle / load / liftoff / shift / whine).
  private idleGain: GainNode | null = null;
  private loadGain: GainNode | null = null;
  private whineOsc: OscillatorNode | null = null;
  private whineGain: GainNode | null = null;
  private prevThrottle = 0;
  private prevGear: number | null = null;
  private category: PowertrainCategory = 'combustion';
  // 10.04: kerb rumble source (continuous filtered noise).
  private kerbGain: GainNode | null = null;
  private kerbFilter: BiquadFilterNode | null = null;
  // 10.04: transient voice cap + tab-hidden ducking latch.
  private voices = new VoiceBudget();
  private hidden: boolean = false;
  // 10.05 comfort channel volumes 0..1.
  private volEngine = 1;
  private volEnvironment = 1;
  private volUi = 1;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private tyreGain: GainNode | null = null;
  private tyreFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private volume = 0.7;
  private started = false;
  private muted = false;
  private currentTone = 1;

  get enabled(): boolean {
    return this.started && !this.muted && !this.hidden;
  }

  /** Must be called from a user gesture. Safe to call more than once. */
  init(): void {
    if (this.started) {
      void this.ctx?.resume();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let ctx: AudioContext;
    try { ctx = new Ctor(); } catch { return; }
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);

    // --- noise source shared by wind, tyres and impacts ---
    const len = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = 0.96 * last + 0.04 * white;
      data[i] = white * 0.5 + last * 2.4;
    }
    this.noiseBuffer = buffer;

    // --- engine (layered: idle sub through idleGain, load comb
    // through loadGain, electric whine on its own sine) ---
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineFilter.Q.value = 5;

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 60;
    this.loadGain = ctx.createGain();
    this.loadGain.gain.value = 0.7;

    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 90;
    const bGain = ctx.createGain();
    bGain.gain.value = 0.35;

    this.subOsc = ctx.createOscillator();
    this.subOsc.type = 'sine';
    this.subOsc.frequency.value = 30;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    this.idleGain = ctx.createGain();
    this.idleGain.gain.value = 0.8;

    this.whineOsc = ctx.createOscillator();
    this.whineOsc.type = 'sine';
    this.whineOsc.frequency.value = 400;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;

    this.oscA.connect(this.loadGain).connect(this.engineFilter);
    this.oscB.connect(bGain).connect(this.loadGain);
    this.subOsc.connect(subGain).connect(this.idleGain).connect(this.engineFilter);
    this.whineOsc.connect(this.whineGain).connect(this.engineGain);
    this.engineFilter.connect(this.engineGain).connect(this.master);

    this.oscA.start();
    this.oscB.start();
    this.subOsc.start();
    this.whineOsc.start();

    // --- wind ---
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buffer;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 700;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();

    // --- tyres ---
    const tyreSrc = ctx.createBufferSource();
    tyreSrc.buffer = buffer;
    tyreSrc.loop = true;
    this.tyreFilter = ctx.createBiquadFilter();
    this.tyreFilter.type = 'bandpass';
    this.tyreFilter.frequency.value = 2400;
    this.tyreFilter.Q.value = 6;
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0;
    tyreSrc.connect(this.tyreFilter).connect(this.tyreGain).connect(this.master);
    tyreSrc.start();

    // --- kerb rumble (10.04): low thudding band, only on the kerb ---
    const kerbSrc = ctx.createBufferSource();
    kerbSrc.buffer = buffer;
    kerbSrc.loop = true;
    this.kerbFilter = ctx.createBiquadFilter();
    this.kerbFilter.type = 'lowpass';
    this.kerbFilter.frequency.value = 240;
    this.kerbGain = ctx.createGain();
    this.kerbGain.gain.value = 0;
    kerbSrc.connect(this.kerbFilter).connect(this.kerbGain).connect(this.master);
    kerbSrc.start();

    this.started = true;
    this.muted = false;
  }

  /** Comfort channel volumes (10.05); clamped to 0..1. */
  setChannelVolumes(engine: number, environment: number, ui: number): void {
    this.volEngine = clamp(engine, 0, 1);
    this.volEnvironment = clamp(environment, 0, 1);
    this.volUi = clamp(ui, 0, 1);
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || this.hidden ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || this.hidden ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return !this.muted;
  }

  /** Set the powertrain category before driving (10.03). */
  setPowertrain(category: PowertrainCategory): void {
    this.category = category;
  }

  /**
   * Called every frame while driving. The layer targets come from
   * planEngineSound (10.03); gear is compared here so the shift
   * blip fires exactly once per change.
   */
  updateEngine(speedRatio: number, rpmRatio: number, throttle: number, tone = 1, gear?: number): void {
    if (!this.started || !this.ctx || !this.oscA || !this.oscB || !this.subOsc) return;
    const t = this.ctx.currentTime;
    this.currentTone = tone;
    const gearChanged = gear !== undefined && this.prevGear !== null && gear !== this.prevGear;
    if (gear !== undefined) this.prevGear = gear;
    const plan = planEngineSound({
      throttle,
      prevThrottle: this.prevThrottle,
      gearChanged,
      speedRatio,
      rpm01: rpmRatio,
      tone,
      category: this.category,
    });
    this.prevThrottle = throttle;

    this.oscA.frequency.setTargetAtTime(plan.freq, t, 0.04);
    this.oscB.frequency.setTargetAtTime(plan.freq * plan.harmonic, t, 0.04);
    this.subOsc.frequency.setTargetAtTime(plan.freq * plan.sub, t, 0.06);

    if (this.engineFilter) {
      this.engineFilter.frequency.setTargetAtTime(plan.cutoff, t, 0.06);
    }
    if (this.engineGain) {
      this.engineGain.gain.setTargetAtTime(plan.gain * this.volEngine, t, 0.05);
    }
    // Layers: idle sub rises at rest, load comb follows the pedal,
    // liftoff adds a soft swell on throttle close.
    if (this.idleGain) {
      this.idleGain.gain.setTargetAtTime(0.35 + plan.idle * 0.65, t, 0.08);
    }
    if (this.loadGain) {
      this.loadGain.gain.setTargetAtTime(clamp(0.25 + plan.load * 0.75 + plan.liftoff * 0.3, 0, 1.2), t, 0.05);
    }
    if (this.whineOsc && this.whineGain) {
      this.whineOsc.frequency.setTargetAtTime(plan.whineFreq, t, 0.06);
      this.whineGain.gain.setTargetAtTime(plan.whine * 0.06, t, 0.06);
    }
    if (plan.shiftBlip > 0) this.shift();
  }

  updateWind(speedRatio: number): void {
    if (!this.started || !this.ctx || !this.windGain || !this.windFilter) return;
    if (this.hidden) return;
    const t = this.ctx.currentTime;
    const plan = planAmbient({ slip: 0, surface: 'road', speedRatio, rivalProximity: 0, impact: 0 });
    this.windGain.gain.setTargetAtTime(plan.wind * 0.075, t, 0.08);
    this.windFilter.frequency.setTargetAtTime(plan.windFreq, t, 0.1);
  }

  /**
   * Ambient update (10.04): tyres, kerb, wind and rival approach
   * from one plan so the layers stay separated. Without an
   * explicit plan it falls back to a tyre-only update.
   */
  updateAmbient(plan: AmbientPlan): void {
    if (!this.started || !this.ctx || this.hidden) return;
    const t = this.ctx.currentTime;
    if (this.tyreGain && this.tyreFilter) {
      this.tyreGain.gain.setTargetAtTime(plan.tyre * 0.16 * this.volEnvironment, t, 0.04);
      this.tyreFilter.frequency.setTargetAtTime(plan.tyreFreq, t, 0.05);
    }
    if (this.kerbGain && this.kerbFilter) {
      this.kerbGain.gain.setTargetAtTime(plan.kerb * 0.22 * this.volEnvironment, t, 0.03);
    }
    if (this.windGain && this.windFilter) {
      this.windGain.gain.setTargetAtTime(plan.wind * 0.075 * this.volEnvironment, t, 0.08);
      this.windFilter.frequency.setTargetAtTime(plan.windFreq, t, 0.1);
    }
  }

  updateTyres(slip: number, onGrass: boolean): void {
    if (!this.started || !this.ctx || !this.tyreGain || !this.tyreFilter) return;
    const t = this.ctx.currentTime;
    const amount = clamp(slip, 0, 1);
    this.tyreGain.gain.setTargetAtTime(amount * 0.16, t, 0.04);
    this.tyreFilter.frequency.setTargetAtTime(onGrass ? 900 : 2200 + amount * 1600, t, 0.05);
  }

  /**
   * Short burst of filtered noise, used for impacts and kerb rumble.
   * Takes a transient voice slot (10.04); returns false when the
   * cap is hit and the burst was dropped.
   */
  click(frequency = 1200, duration = 0.1, gain = 0.2): boolean {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return false;
    if (!this.voices.take()) return false;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.6;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(gain * this.volUi, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.02);
    return true;
  }

  crash(strength: number): void {
    const s = clamp(strength, 0.1, 1);
    const played = this.click(160 + s * 120, 0.18 + s * 0.22, 0.16 + s * 0.3);
    void played;
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120 * s + 60, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(38, ctx.currentTime + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28 * s, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.3);
    osc.connect(g).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
  }

  beep(freq = 660, duration = 0.12, gain = 0.16, type: OscillatorType = 'square'): boolean {
    if (!this.enabled || !this.ctx || !this.master) return false;
    if (!this.voices.take()) return false;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
    return true;
  }

  countdownBeep(final = false): void {
    if (final) {
      this.beep(1320, 0.4, 0.2, 'square');
      this.beep(660, 0.4, 0.12, 'triangle');
    } else {
      this.beep(620, 0.14, 0.13, 'square');
    }
  }

  uiClick(): void {
    this.beep(880, 0.05, 0.07, 'square');
  }

  /** Short mechanical click when the gearbox shifts. */
  shift(): void {
    this.beep(300, 0.05, 0.09, 'square');
    this.click(1900, 0.05, 0.06);
  }

  /** Rising sting for a race finish. */
  fanfare(): void {
    this.beep(523, 0.18, 0.13, 'triangle');
    window.setTimeout(() => this.beep(784, 0.18, 0.12, 'triangle'), 150);
    window.setTimeout(() => this.beep(1046, 0.42, 0.12, 'triangle'), 300);
  }

  /** Two-note chime for an unlocked achievement. */
  achievement(): void {
    this.beep(880, 0.12, 0.12, 'sine');
    window.setTimeout(() => this.beep(1320, 0.28, 0.1, 'sine'), 110);
  }

  /** Deep thud for a new personal best. */
  record(): void {
    this.beep(196, 0.3, 0.14, 'triangle');
    window.setTimeout(() => this.beep(392, 0.4, 0.1, 'sine'), 120);
  }

  lapChime(): void {
    this.beep(880, 0.12, 0.12, 'triangle');
    window.setTimeout(() => this.beep(1320, 0.2, 0.1, 'triangle'), 90);
  }

  boostSound(): void {
    this.click(2200, 0.5, 0.14);
    // Rising whoosh layer so nitro has a clear voice.
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    const now = ctx.currentTime;
    f.frequency.setValueAtTime(900, now);
    f.frequency.exponentialRampToValueAtTime(3400, now + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.16, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    src.connect(f).connect(g).connect(this.master);
    src.start(now);
    src.stop(now + 0.55);
  }

  /** Mute key feedback: returns the new muted state. */
  setMutedAndReport(muted: boolean): boolean {
    this.setMuted(muted);
    return this.muted;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /**
   * Tab hidden/visible (10.04): duck the master and drop every
   * transient voice once, so returning never doubles the sound.
   */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || hidden ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
    if (hidden) {
      this.voices.clear();
      const t = this.ctx?.currentTime ?? 0;
      if (this.ctx) {
        this.engineGain?.gain.setTargetAtTime(0, t, 0.05);
        this.tyreGain?.gain.setTargetAtTime(0, t, 0.05);
        this.windGain?.gain.setTargetAtTime(0, t, 0.05);
        this.kerbGain?.gain.setTargetAtTime(0, t, 0.05);
      }
    }
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  /** Current transient voice count (10.04 cap check). */
  get voiceCount(): number {
    return this.voices.activeCount;
  }

  /** Take a transient voice slot; false when the cap is hit. */
  takeVoice(): boolean {
    return this.voices.take();
  }

  releaseVoice(): void {
    this.voices.release();
  }

  /** Silence the engine when the race ends (once, 10.04). */
  idle(): void {
    if (!this.started || !this.ctx) return;
    this.voices.clear();
    const t = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0, t, 0.2);
    this.tyreGain?.gain.setTargetAtTime(0, t, 0.15);
    this.windGain?.gain.setTargetAtTime(0, t, 0.3);
    this.kerbGain?.gain.setTargetAtTime(0, t, 0.2);
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }
}

/**
 * Pure planner for the ambient layers (10.04): tyres, kerb rumble,
 * wind, rival proximity, contact and UI. Headless — tests call it
 * with telemetry frames and check the layer separation.
 */
export interface AmbientPlan {
  /** Tyre slip layer 0..1 (gain handled by the caller). */
  tyre: number;
  /** Tyre bandpass frequency in Hz. */
  tyreFreq: number;
  /** Kerb rumble layer 0..1 (only on the kerb). */
  kerb: number;
  /** Wind layer 0..1. */
  wind: number;
  /** Wind bandpass frequency in Hz. */
  windFreq: number;
  /** Rival approach layer 0..1 (proximity whoosh). */
  rival: number;
  /** Rival bandpass frequency in Hz. */
  rivalFreq: number;
  /** Contact layer 0..1 (impact strength this frame). */
  contact: number;
  /** UI layer level 0..1 (set by uiEvent frames only). */
  ui: number;
}

export function planAmbient(opts: {
  slip: number;
  surface: 'road' | 'kerb' | 'grass';
  speedRatio: number;
  rivalProximity: number;
  impact: number;
  uiEvent?: boolean;
}): AmbientPlan {
  const slip = clamp(opts.slip, 0, 1);
  const speedRatio = clamp(opts.speedRatio, 0, 1.2);
  const proximity = clamp(opts.rivalProximity, 0, 1);
  const impact = clamp(opts.impact, 0, 1);
  // Kerb rumble: only while the car actually sits on the kerb.
  // Grass is a low thud layer, folded into the tyre band.
  const kerb = opts.surface === 'kerb' ? clamp(speedRatio * 1.2, 0, 1) : 0;
  const tyreFreq = opts.surface === 'grass' ? 900 : 2200 + slip * 1600;
  const wind = Math.pow(speedRatio, 1.6);
  return {
    tyre: slip,
    tyreFreq,
    kerb,
    wind,
    windFreq: 420 + speedRatio * 1400,
    rival: proximity,
    rivalFreq: 700 + proximity * 1800,
    contact: impact,
    ui: opts.uiEvent ? 1 : 0,
  };
}

/**
 * Hard cap on simultaneous ambient sources (10.04). The engine
 * plan, wind, tyres and kerb run continuously, but transient
 * one-shots (rivals, contacts, UI clicks) share a small token
 * bucket so a busy frame cannot stack unlimited voices.
 */
export const AMBIENT_MAX_SOURCES = 6;
export class VoiceBudget {
  private active = 0;
  /** Try to take a voice; true when a slot was free. */
  take(): boolean {
    if (this.active >= AMBIENT_MAX_SOURCES) return false;
    this.active++;
    return true;
  }
  release(): void {
    this.active = Math.max(0, this.active - 1);
  }
  get activeCount(): number {
    return this.active;
  }
  /** Hard reset (pause / tab hide): all voices are dropped once. */
  clear(): void {
    this.active = 0;
  }
}

/** Helper used to smooth engine pitch between frames. */
export const smoothPitch = (current: number, target: number, dt: number): number =>
  damp(current, target, 9, dt);
