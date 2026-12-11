/**
 * Fully synthesized audio: engine, tyres, wind, impacts and UI beeps.
 * No audio files are shipped, everything is built from oscillators and noise.
 */

import { clamp, damp } from '../utils/math';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private clutterGain: GainNode | null = null;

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
    return this.started && !this.muted;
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

    // --- engine ---
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineFilter.Q.value = 5;

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 60;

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

    this.oscA.connect(this.engineFilter);
    this.oscB.connect(bGain).connect(this.engineFilter);
    this.subOsc.connect(subGain).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);

    this.oscA.start();
    this.oscB.start();
    this.subOsc.start();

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

    this.started = true;
    this.muted = false;
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return !this.muted;
  }

  /** Called every frame while driving. */
  updateEngine(speedRatio: number, rpmRatio: number, throttle: number, tone = 1): void {
    if (!this.started || !this.ctx || !this.oscA || !this.oscB || !this.subOsc) return;
    const t = this.ctx.currentTime;
    this.currentTone = tone;
    const base = 46 + rpmRatio * 148;
    const freq = base * tone;
    this.oscA.frequency.setTargetAtTime(freq, t, 0.04);
    this.oscB.frequency.setTargetAtTime(freq * 1.505, t, 0.04);
    this.subOsc.frequency.setTargetAtTime(freq * 0.5, t, 0.06);

    if (this.engineFilter) {
      const cutoff = 420 + rpmRatio * 2200 + throttle * 900;
      this.engineFilter.frequency.setTargetAtTime(cutoff, t, 0.06);
    }
    if (this.engineGain) {
      const g = (0.045 + throttle * 0.075 + speedRatio * 0.03) * 0.9;
      this.engineGain.gain.setTargetAtTime(g, t, 0.05);
    }
  }

  updateWind(speedRatio: number): void {
    if (!this.started || !this.ctx || !this.windGain || !this.windFilter) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(Math.pow(speedRatio, 1.6) * 0.075, t, 0.08);
    this.windFilter.frequency.setTargetAtTime(420 + speedRatio * 1400, t, 0.1);
  }

  updateTyres(slip: number, onGrass: boolean): void {
    if (!this.started || !this.ctx || !this.tyreGain || !this.tyreFilter) return;
    const t = this.ctx.currentTime;
    const amount = clamp(slip, 0, 1);
    this.tyreGain.gain.setTargetAtTime(amount * 0.16, t, 0.04);
    this.tyreFilter.frequency.setTargetAtTime(onGrass ? 900 : 2200 + amount * 1600, t, 0.05);
  }

  /** Short burst of filtered noise, used for impacts and kerb rumble. */
  click(frequency = 1200, duration = 0.1, gain = 0.2): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.6;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  crash(strength: number): void {
    const s = clamp(strength, 0.1, 1);
    this.click(160 + s * 120, 0.18 + s * 0.22, 0.16 + s * 0.3);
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

  beep(freq = 660, duration = 0.12, gain = 0.16, type: OscillatorType = 'square'): void {
    if (!this.enabled || !this.ctx || !this.master) return;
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

  /** Silence the engine when the race ends. */
  idle(): void {
    if (!this.started || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0, t, 0.2);
    this.tyreGain?.gain.setTargetAtTime(0, t, 0.15);
    this.windGain?.gain.setTargetAtTime(0, t, 0.3);
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  resume(): void {
    void this.ctx?.resume();
  }
}

/** Helper used to smooth engine pitch between frames. */
export const smoothPitch = (current: number, target: number, dt: number): number =>
  damp(current, target, 9, dt);
