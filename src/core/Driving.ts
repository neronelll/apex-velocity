import type { Vehicle } from '../sim/Vehicle';
import type { CarInput, GameSettings } from '../types';
import type { Track } from '../world/Track';
import { clamp } from '../utils/math';

export class Driving {
  private pressure = 0;
  reset(): void { this.pressure = 0; }

  /** Speed-sensitive steering scale (04.02): less lock at speed for stability. */
  static speedSteerScale(speedMs: number, topSpeedMs: number): number {
    const ratio = clamp(speedMs / Math.max(1, topSpeedMs), 0, 1);
    return 1 - 0.22 * ratio;
  }

  sample(raw: CarInput, car: Vehicle, track: Track, settings: GameSettings, dt: number): CarInput {
    const speed = car.speedKmh / 3.6;
    const wet = track.spec.theme.wet;
    const grip = clamp(car.spec.grip / 7.2, .78, 1.24) * (wet ? .83 : 1);
    const index = car.sampleIndex;
    const step = track.length / track.sampleCount;
    const heading = track.yawAt(index) - car.yaw;
    const aligned = Math.cos(heading) > .55;
    const manualBrake = raw.brake > .02;
    let steer = raw.steer;
    // Opposing input explicitly cancels assist: a driver steering against
    // the road correction wins outright (04.02).
    const driverSteer = raw.steer;
    if (settings.steeringAssist && aligned && !raw.handbrake && speed > 2) {
      // Preview a point on the road. Fade guidance as the driver takes the wheel.
      const look = 7 + speed * .42;
      const goal = track.sampleAt(index + Math.round(look / step)).pos;
      const error = Math.atan2(goal.x-car.position.x,goal.z-car.position.z)-car.yaw;
      const correction = clamp(Math.sin(error)*1.25, -.28, .28);
      const opposed = driverSteer * correction < 0 && Math.abs(driverSteer) > 0.02;
      steer = opposed
        ? clamp(driverSteer, -1, 1)
        : clamp(steer * (1-.42*clamp(speed/55,0,1)) + correction*(1-Math.abs(steer)), -1, 1);
    }
    // Speed-sensitive scale in the driving layer (in addition to the
    // bicycle-model understeer in CarSim), so high-speed lock stays calm.
    steer = clamp(steer * Driving.speedSteerScale(speed, car.spec.topSpeed), -1, 1);
    let limit = Infinity;
    if (settings.brakeAssist !== 'off' && aligned && !raw.handbrake && !manualBrake) {
      const high = settings.brakeAssist === 'high';
      const decel = car.spec.brake * (wet ? .66 : .79);
      const lateral = (high ? 12.5 : 17.5) * grip;
      const horizon = Math.min(300, speed*speed/(2*decel)+speed*.5+14);
      // Back-propagate each bend's speed limit with v² = u² + 2as.
      for(let k=0;k*step<horizon;k+=2) {
        const curvature = Math.abs(track.sampleAt(index+k).curvature);
        if(curvature < .001) continue;
        const remaining = Math.max(0,k*step-speed*(high ? .32 : .18));
        limit = Math.min(limit, lateral/curvature + 2*decel*remaining);
      }
      limit = Math.max(8,Math.sqrt(limit));
    }
    const target = clamp((speed-limit+.6)/3.2,0,1);
    this.pressure += (target-this.pressure)*(1-Math.exp(-dt*(target>this.pressure?16:10)));
    if (!Number.isFinite(limit) || speed < 6) this.reset();
    const brake = manualBrake ? raw.brake : this.pressure > .025 ? this.pressure : 0;
    const sliding = raw.handbrake && speed > 10 && Math.abs(steer) > .08;
    const gas = settings.autoGas ? (raw.handbrake ? (sliding ? .67 : 0) : 1) : raw.throttle;
    const throttle = brake ? 0 : gas*clamp((limit-speed)/2.8,0,1);
    return { ...raw, steer, throttle, brake, boost: raw.boost && !raw.handbrake && !brake && speed+2<limit };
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
