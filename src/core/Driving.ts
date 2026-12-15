import type { Vehicle } from '../sim/Vehicle';
import type { AssistProfile, CarInput, GameSettings } from '../types';
import type { Track } from '../world/Track';
import { clamp } from '../utils/math';
import { brakingDecel, surfaceGrip, tyreFor } from '../sim/Tyres';
import {
  clampSettingsForRuleset,
  sanitizeInputForRuleset,
  type EventRuleset,
} from '../sim/Ruleset';

export interface AssistLimits {
  steeringCorrection: number;
  steeringDriverFade: number;
  brakeLateral: number;
  brakeHorizonScale: number;
  autoGasHandbrake: number;
}

export const ASSIST_PROFILES: Record<AssistProfile, AssistLimits> = {
  comfort: { steeringCorrection: 0.28, steeringDriverFade: 0.42, brakeLateral: 12.5, brakeHorizonScale: 1, autoGasHandbrake: 0.67 },
  sport: { steeringCorrection: 0.12, steeringDriverFade: 0.2, brakeLateral: 17.5, brakeHorizonScale: 0.7, autoGasHandbrake: 0.4 },
  pure: { steeringCorrection: 0, steeringDriverFade: 0, brakeLateral: 22, brakeHorizonScale: 0.5, autoGasHandbrake: 0 },
};

export function assistProfileFor(settings: GameSettings): AssistProfile {
  if (settings.assistProfile) return settings.assistProfile;
  if (settings.autoGas && settings.steeringAssist && settings.brakeAssist === 'high') return 'comfort';
  if (!settings.autoGas && !settings.steeringAssist && settings.brakeAssist === 'off') return 'pure';
  return 'sport';
}

export function assistLimitsFor(settings: GameSettings): AssistLimits {
  const limits = { ...ASSIST_PROFILES[assistProfileFor(settings)] };
  if (!settings.steeringAssist) { limits.steeringCorrection = 0; limits.steeringDriverFade = 0; }
  if (settings.brakeAssist === 'high') limits.brakeLateral = Math.min(limits.brakeLateral, 12.5);
  if (settings.brakeAssist === 'off') limits.brakeHorizonScale = 0;
  return limits;
}

export function isFullAssist(settings: GameSettings): boolean {
  return assistProfileFor(settings) === 'comfort';
}

export function describeAssistProfile(settings: GameSettings): string {
  const profile = assistProfileFor(settings);
  const bits: string[] = [];
  if (settings.autoGas) bits.push('AUTO GAS');
  if (settings.steeringAssist) bits.push(profile === 'comfort' ? 'STEER ASSIST' : 'LIGHT STEER');
  if (settings.brakeAssist !== 'off') bits.push(profile === 'comfort' ? 'BRAKE ASSIST' : 'LIGHT BRAKE');
  return bits.length ? bits.join(' · ') : 'NO ASSISTS';
}

export function isIdleInput(raw: CarInput): boolean {
  return Math.abs(raw.steer) < 0.02 && raw.throttle < 0.02 && raw.brake < 0.02 && !raw.handbrake && !raw.boost;
}

/**
 * Tracks whether the player ever gave a real driving command during a race.
 * A race driven entirely on assists (throttle/steer from the assistant
 * only) must not count as a rated win (04.03).
 */
export class DriverActivity {
  private active = false;
  private idleSeconds = 0;

  reset(): void { this.active = false; this.idleSeconds = 0; }

  /** Feed the raw player input once per fixed step. Race time only. */
  observe(raw: CarInput, dt: number): void {
    if (isIdleInput(raw)) this.idleSeconds += dt;
    else { this.active = true; this.idleSeconds = 0; }
  }

  /** True once the player has steered, throttled, braked or boosted. */
  hasDriven(): boolean { return this.active; }

  /** Consecutive idle time in seconds (diagnostics). */
  idleFor(): number { return this.idleSeconds; }

  /**
   * Whether this finish may count as a rated win. An idle/assisted-only
   * drive never counts, regardless of the finishing position.
   */
  countsAsRatedWin(position: number): boolean {
    return position === 1 && this.active;
  }
}

/** Legacy helper kept for callers: idle-only driving never wins rated. */
export function idleWinsRated(): boolean {
  return new DriverActivity().countsAsRatedWin(1);
}

export class Driving {
  private pressure = 0;
  /** Reused output; sample() runs every fixed step. */
  private readonly out: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
  private readonly rawCopy: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
  private circuitRuleset: EventRuleset | null = null;
  private circuitSource: GameSettings | null = null;
  private circuitSettings: GameSettings | null = null;
  reset(): void { this.pressure = 0; }

  /** Speed-sensitive steering scale (04.02): less lock at speed for stability. */
  static speedSteerScale(speedMs: number, topSpeedMs: number): number {
    const ratio = clamp(speedMs / Math.max(1, topSpeedMs), 0, 1);
    return 1 - 0.22 * ratio;
  }

  sample(
    raw: CarInput,
    car: Vehicle,
    track: Track,
    settings: GameSettings,
    dt: number,
    ruleset?: EventRuleset,
  ): CarInput {
    // Cache the clamped ruleset settings; the save does not change mid-race.
    return this.sampleWithLimits(raw, car, track, settings, dt, ruleset);
  }

  private sampleWithLimits(
    raw: CarInput,
    car: Vehicle,
    track: Track,
    settings: GameSettings,
    dt: number,
    ruleset?: EventRuleset,
  ): CarInput {
    // Arcade allows every saved assist setting, so clamping would only copy
    // the same object. Circuit clamps once per settings/ruleset identity.
    let effectiveSettings: GameSettings;
    if (ruleset && ruleset.id !== 'arcade') {
      if (this.circuitSource !== settings || this.circuitRuleset !== ruleset) {
        this.circuitSource = settings;
        this.circuitRuleset = ruleset;
        this.circuitSettings = clampSettingsForRuleset(settings, ruleset);
      }
      effectiveSettings = this.circuitSettings!;
    } else {
      effectiveSettings = settings;
    }
    let effectiveRaw = raw;
    if (ruleset) {
      const handbrake = ruleset.drift.allowed ? raw.handbrake : false;
      const boost = ruleset.nitro.allowed ? raw.boost : false;
      if (handbrake !== raw.handbrake || boost !== raw.boost) {
        const copy = this.rawCopy;
        copy.throttle = raw.throttle; copy.brake = raw.brake; copy.steer = raw.steer;
        copy.handbrake = handbrake; copy.boost = boost;
        effectiveRaw = copy;
      }
    }
    const speed = car.speedKmh / 3.6;
    const wet = !!track.spec.theme.wet;
    // 31.03: same tyre/surface model as the simulation.
    const surface = car.telemetry.surface;
    const grip = clamp(car.spec.grip / 7.2, .78, 1.24) * surfaceGrip(surface, wet, tyreFor(car.spec));
    const index = car.sampleIndex;
    const step = track.length / track.sampleCount;
    const heading = track.yawAt(index) - car.yaw;
    const aligned = Math.cos(heading) > .55;
    const manualBrake = effectiveRaw.brake > .02;
    // Same values as assistLimitsFor(effectiveSettings), without a fresh
    // object every 1/60 s fixed step.
    const profile = ASSIST_PROFILES[assistProfileFor(effectiveSettings)];
    const steeringCorrection = effectiveSettings.steeringAssist ? profile.steeringCorrection : 0;
    const steeringDriverFade = effectiveSettings.steeringAssist ? profile.steeringDriverFade : 0;
    const brakeLateral = effectiveSettings.brakeAssist === 'high'
      ? Math.min(profile.brakeLateral, 12.5) : profile.brakeLateral;
    const brakeHorizonScale = effectiveSettings.brakeAssist === 'off' ? 0 : profile.brakeHorizonScale;
    const autoGasHandbrake = profile.autoGasHandbrake;
    let steer = effectiveRaw.steer;
    // Opposing input explicitly cancels assist: a driver steering against
    // the road correction wins outright (04.02).
    const driverSteer = effectiveRaw.steer;
    if (steeringCorrection > 0 && aligned && !effectiveRaw.handbrake && speed > 2) {
      // Preview a point on the road. Fade guidance as the driver takes the wheel.
      const look = 7 + speed * .42;
      const goal = track.sampleAt(index + Math.round(look / step)).pos;
      const error = Math.atan2(goal.x-car.position.x,goal.z-car.position.z)-car.yaw;
      const correction = clamp(Math.sin(error)*1.25, -steeringCorrection, steeringCorrection);
      const opposed = driverSteer * correction < 0 && Math.abs(driverSteer) > 0.02;
      steer = opposed
        ? clamp(driverSteer, -1, 1)
        : clamp(steer * (1-steeringDriverFade*clamp(speed/55,0,1)) + correction*(1-Math.abs(steer)), -1, 1);
    }
    // Speed-sensitive scale in the driving layer (in addition to the
    // bicycle-model understeer in CarSim), so high-speed lock stays calm.
    steer = clamp(steer * Driving.speedSteerScale(speed, car.spec.topSpeed), -1, 1);
    let limit = Infinity;
    if (brakeHorizonScale > 0 && aligned && !effectiveRaw.handbrake && !manualBrake) {
      const high = effectiveSettings.brakeAssist === 'high';
      const decel = brakingDecel(car.spec, surface, wet) * 0.79;
      const lateral = brakeLateral * grip;
      const horizon = Math.min(300, (speed*speed/(2*decel)+speed*.5+14) * brakeHorizonScale);
      // Back-propagate each bend's speed limit with v² = u² + 2as.
      const samples = track.samples;
      const n = samples.length;
      let sample = index % n;
      for(let k=0;k*step<horizon;k+=2) {
        const curvature = Math.abs(samples[sample].curvature);
        sample += 2; if (sample >= n) sample -= n;
        if(curvature < .001) continue;
        const remaining = Math.max(0,k*step-speed*(high ? .32 : .18));
        limit = Math.min(limit, lateral/curvature + 2*decel*remaining);
      }
      limit = Math.max(8,Math.sqrt(limit));
    }
    const target = clamp((speed-limit+.6)/3.2,0,1);
    this.pressure += (target-this.pressure)*(1-Math.exp(-dt*(target>this.pressure?16:10)));
    if (!Number.isFinite(limit) || speed < 6) this.reset();
    const brake = manualBrake ? effectiveRaw.brake : this.pressure > .025 ? this.pressure : 0;
    const sliding = effectiveRaw.handbrake && speed > 10 && Math.abs(steer) > .08;
    const gas = effectiveSettings.autoGas ? (effectiveRaw.handbrake ? (sliding ? autoGasHandbrake : 0) : 1) : effectiveRaw.throttle;
    const throttle = brake ? 0 : gas*clamp((limit-speed)/2.8,0,1);
    const out = this.out;
    out.steer = steer;
    out.throttle = throttle;
    out.brake = brake;
    out.handbrake = effectiveRaw.handbrake;
    out.boost = effectiveRaw.boost && !effectiveRaw.handbrake && !brake && speed+2<limit;
    // effectiveRaw is already sanitized for the active ruleset, so out is too.
    return out;
  }
}

export function updateDrafts(cars: Vehicle[],dt: number): void {
  for(const car of cars){
    let best = 0;
    for(const lead of cars){
      if(lead===car || lead.speedKmh<45 || car.speedKmh<35 ||
         Math.abs(lead.position.y-car.position.y)>3) continue;
      const alignment=Math.cos(car.yaw-lead.yaw);
      if(alignment<.9) continue;
      const dx=lead.position.x-car.position.x, dz=lead.position.z-car.position.z;
      const sin=Math.sin(lead.yaw), cos=Math.cos(lead.yaw);
      const gap=dx*sin+dz*cos;
      const reach=Math.min(58,18+lead.speedKmh*.16);
      if(gap<3 || gap>=reach) continue;
      const offset=Math.abs(dx*cos-dz*sin)/(1.65+.035*gap);
      if(offset>=1) continue;
      const air=clamp((Math.min(lead.speedKmh,car.speedKmh)-45)/85,0,1);
      best=Math.max(best,air*(1-offset*offset)*clamp((reach-gap)/(reach-6),0,1)*(alignment-.9)*10);
    }
    car.draft += (best-car.draft)*(1-Math.exp(-dt*(best>car.draft?3.5:6)));
  }
}
