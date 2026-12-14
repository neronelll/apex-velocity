/**
 * Chase / cockpit / far / hood / side camera, stabilised (10.01).
 *
 * Stabilisation rules the rig guarantees for the driving views:
 *  - Velocity alignment: in a drift the camera slerps from the chassis
 *    heading toward the velocity heading, so the body never swings
 *    sideways out of frame and the horizon does not roll with the slide.
 *  - Slope following: the desired position and look point are planted on
 *    the track frame (positionAt/frameAt), so crests do not pitch the
 *    horizon and the camera never dips under a rising brow.
 *  - Occlusion: the segment camera->car is sampled against the track
 *    surface; if a crest or bank would hide the body, the camera rises
 *    only as far as needed (and eases back down afterwards).
 *  - Wall: next to a barrier the camera stays inside the barrier line
 *    instead of swinging through the wall in a turn.
 *  - The selected view is the caller's to persist (GameSettings.cameraMode);
 *    setMode/cycle only change the rig.
 */

import * as THREE from 'three';
import type { Car } from '../entities/Car';
import type { Track } from '../world/Track';
import { clamp, damp, wrapAngle } from '../utils/math';

export type CameraMode = 'chase' | 'cockpit' | 'far' | 'hood' | 'side';

/**
 * Comfort gates (10.05): shake/flash switches that travel with the
 * fx flag. Vibration has no camera part; it is gated in Game.
 * Brightness is the 34.04 effects intensity: 1 keeps the old on/off
 * behaviour, 0.5 halves the rumble and the FOV kick, 0 silences both.
 */
export interface ComfortFx {
  shake: boolean;
  flashes: boolean;
  /** 34.04 intensity 0..1; undefined keeps the switches at full. */
  intensity?: number;
}

/**
 * Effective camera fx after the comfort gates (10.05): micro-shake
 * and the nitro FOV flash both die when their switch is off, while
 * the steady speed stretch stays (it is orientation, not a flash).
 */
export function cameraFx(
  fx: boolean,
  comfort?: ComfortFx,
): { rumbleOn: boolean; flashOn: boolean; intensity: number } {
  const level = comfort?.intensity !== undefined ? Math.min(1, Math.max(0, comfort.intensity)) : 1;
  return {
    rumbleOn: fx && (comfort?.shake ?? true),
    flashOn: fx && (comfort?.flashes ?? true),
    intensity: fx ? level : 0,
  };
}

export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'far', 'hood', 'side'];

/**
 * Per-view seating (34.01): base back/height/look distances in metres and
 * the extra offsets that keep the same framing in a portrait window,
 * where the horizontal field of view is narrow. Each view has its own
 * seat instead of one shared offset.
 */
export interface ViewSeat {
  /** Distance behind the car on the track frame (negative = ahead of it). */
  backM: number;
  /** Height above the track surface (chase/far) or above the car (hood/cockpit/side). */
  heightM: number;
  /** Look-ahead distance along the track, metres. */
  lookM: number;
  /** Extra back distance in portrait. */
  portraitBackM: number;
  /** Extra height in portrait. */
  portraitHeightM: number;
  /** Extra look-ahead in portrait. */
  portraitLookM: number;
  /**
   * Lowest horizontal field of view kept in a portrait window, degrees.
   * A portrait phone shrinks the horizontal view to a slit; the on-car
   * views widen their vertical FOV so the corner ahead stays visible.
   */
  minHorizontalFovDeg: number;
}

export const VIEW_SEATS: Record<CameraMode, ViewSeat> = {
  chase: { backM: 5.56, heightM: 1.93, lookM: 6, portraitBackM: 2.65, portraitHeightM: 0.85, portraitLookM: 1.5, minHorizontalFovDeg: 0 },
  far: { backM: 12.5, heightM: 5.6, lookM: 8, portraitBackM: 3.4, portraitHeightM: 1.6, portraitLookM: 3, minHorizontalFovDeg: 0 },
  cockpit: { backM: -0.16, heightM: 1.13, lookM: 24, portraitBackM: 0, portraitHeightM: 0.12, portraitLookM: 6, minHorizontalFovDeg: 46 },
  hood: { backM: -0.88, heightM: 1.15, lookM: 24, portraitBackM: 0, portraitHeightM: 0.1, portraitLookM: 5, minHorizontalFovDeg: 48 },
  side: { backM: 0, heightM: 3.2, lookM: 0, portraitBackM: 0, portraitHeightM: 0.45, portraitLookM: 0, minHorizontalFovDeg: 0 },
};

/** Minimum height of the camera above the track surface, per mode. */
const MIN_GROUND_CLEARANCE: Record<CameraMode, number> = {
  chase: 0.9,
  cockpit: 0.65,
  far: 1.0,
  hood: 0.5,
  side: 1.1,
};

/** Extra height added when the line to the car is blocked (occlusion). */
const OCCLUSION_LIFT_MAX = 4.5;
/** How far along the camera->car segment the occlusion test samples. */
const OCCLUSION_SAMPLES = 8;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  /** Smoothed velocity-heading blend (0 = chassis heading, 1 = velocity). */
  private velBlend = 0;
  private shake = 0;
  private lookTarget = new THREE.Vector3();
  private smoothedSteer = 0;
  private smoothedCurve = 0;
  /** Smoothed occlusion lift in metres (eases back to 0 when clear). */
  private occlusionLift = 0;
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private readonly baseFov = 62;
  private readonly anchor = new THREE.Vector3();
  private readonly translation = new THREE.Vector3();
  private fovKick = 0;
  private orbit = 0;
  private initialized = false;
  private readonly desiredPosScratch = new THREE.Vector3();
  private readonly desiredLookScratch = new THREE.Vector3();
  private readonly roadFwdScratch = new THREE.Vector3();
  private readonly lookDirScratch = new THREE.Vector3();
  private readonly projScratch: import('../types').Projection = { index: 0, along: 0, lateral: 0, tangent: new THREE.Vector3(), right: new THREE.Vector3(), center: new THREE.Vector3(), surfaceY: 0 };
  private readonly clampProjScratch: import('../types').Projection = { index: 0, along: 0, lateral: 0, tangent: new THREE.Vector3(), right: new THREE.Vector3(), center: new THREE.Vector3(), surfaceY: 0 };
  private readonly fixedScratch = new THREE.Vector3();
  private readonly sampleScratch = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.5, 2200);
    this.camera.position.set(0, 8, -16);
  }

  cycle(): CameraMode {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + 1) % CAMERA_MODES.length]);
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.velBlend = this.smoothedSteer = this.smoothedCurve = this.occlusionLift = 0;
    this.shake = this.fovKick = 0;
    this.initialized = false;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  update(dt: number, car: Car, track: Track, fx = true, comfort?: ComfortFx): void {
    const gate = cameraFx(fx, comfort);
    const speedKmh = car.telemetry.speedKmh;
    const speedRatio = clamp(speedKmh / 320, 0, 1);
    // 0 in landscape, 1 in a tall portrait window (34.01).
    const portrait = clamp((1.45 - this.camera.aspect) / 1.05, 0, 1);
    // Look-ahead: steer input + upcoming curvature point the camera into the turn.
    this.smoothedSteer = damp(this.smoothedSteer, clamp(car.telemetry.steer ?? 0, -1, 1), 8, dt);
    this.smoothedCurve = damp(this.smoothedCurve, clamp((car.telemetry.curvatureAhead ?? 0) * 90, -1, 1), 5, dt);
    const lookBias = clamp(this.smoothedSteer * 0.7 + this.smoothedCurve * 0.5, -1.2, 1.2);

    // --- Velocity-aligned heading -------------------------------------
    // Blend the chassis forward toward the velocity direction while the
    // car slides, so the chase view keeps the body centred and the
    // horizon level instead of rotating with the drift angle.
    const vel = car.velocity;
    const velSpeed = Math.hypot(vel.x, vel.z);
    let align = 0;
    if (velSpeed > 3) {
      const velYaw = Math.atan2(vel.x, vel.z);
      align = clamp(Math.abs(wrapAngle(velYaw - car.yaw)) / 0.45, 0, 1) * clamp((velSpeed - 3) / 8, 0, 1);
    }
    this.velBlend = damp(this.velBlend, align, 4, dt);

    const chassisFwd = car.forward();
    const chassisRight = car.right();
    // Signed slip between velocity heading and chassis heading.
    const slip = velSpeed > 3 ? wrapAngle(Math.atan2(vel.x, vel.z) - car.yaw) : 0;

    this.orbit += dt * 0.12;

    // A damped world position lagged by speed / lambda metres. Move both
    // endpoints with the interpolated chassis, then damp the relative pose.
    const carPos = car.group.position;
    if (this.initialized) {
      this.translation.subVectors(carPos, this.anchor);
      this.currentPos.add(this.translation);
      this.currentLook.add(this.translation);
    }
    this.anchor.copy(carPos);
    const proj = track.project(carPos, car.sampleIndex, this.projScratch);
    // Chase/far positions are planted on the track frame (positionAt at
    // the car's own along-distance), so slopes and banks match the mesh.
    let desiredPos: THREE.Vector3 = this.desiredPosScratch;
    let desiredLook: THREE.Vector3 = this.desiredLookScratch;
    let followLambda = 7;
    let lookAhead = 8;

    switch (this.mode) {
      case 'cockpit':
      case 'hood': {
        // Hood view follows the chassis exactly (it is bolted to the car);
        // slope comes from the car height itself.
        const cockpit = this.mode === 'cockpit';
        const seat = VIEW_SEATS[this.mode];
        const forward = -seat.backM;
        const look = seat.lookM + portrait * seat.portraitLookM;
        desiredPos = this.desiredPosScratch.copy(carPos).addScaledVector(chassisFwd, forward);
        desiredPos.y = carPos.y + seat.heightM + portrait * seat.portraitHeightM;
        // 34.01: in a slide the on-car views turn part-way back toward
        // the road tangent, so the trajectory centre stays in the narrow
        // frame instead of swinging out with the chassis.
        const roadFwd = this.roadFwdScratch.set(proj.tangent.x, 0, proj.tangent.z);
        if (roadFwd.lengthSq() < 1e-6) roadFwd.copy(chassisFwd);
        roadFwd.normalize();
        const lookDir = this.lookDirScratch.copy(chassisFwd).lerp(roadFwd, this.velBlend * 0.75).normalize();
        desiredLook = this.desiredLookScratch.copy(carPos).addScaledVector(lookDir, look);
        const rise = track.surfaceYAt(proj.along + 12, proj.lateral) - proj.surfaceY;
        desiredLook.y = desiredPos.y + clamp(rise * 2, -3.2, 3.2) - (cockpit ? 1.18 : 1.55);
        followLambda = 26;
        lookAhead = look;
        break;
      }
      case 'far': {
        const seat = VIEW_SEATS.far;
        const back = seat.backM + portrait * seat.portraitBackM;
        const along = proj.along - back;
        const lat = clamp(proj.lateral, -track.halfWidth * 0.6, track.halfWidth * 0.6) - lookBias * 1.2 - Math.sin(slip) * back * this.velBlend * 0.7;
        desiredPos = track.positionAt(along, lat, this.desiredPosScratch);
        desiredPos.y += seat.heightM + speedRatio * 0.6 + portrait * seat.portraitHeightM;
        desiredLook = track.positionAt(proj.along + lookAhead + portrait * seat.portraitLookM + speedRatio * 6, lat * 0.4 + lookBias * 2.0 + Math.sin(slip) * 4 * this.velBlend, this.desiredLookScratch);
        desiredLook.y += 1.4;
        followLambda = 5;
        break;
      }
      case 'side': {
        const angle = this.orbit;
        const seat = VIEW_SEATS.side;
        // 32.02: keep the orbit over the road. An 11–14 m radius put the
        // camera at the barrier line on a tight corner, inside the trees
        // and rocks beside the track; the car's line already fills the
        // frame from inside the road width. 34.01: a portrait window is
        // narrower, so the orbit tightens to keep the car large in frame.
        const radius = Math.min(11 + speedRatio * 3, track.halfWidth * 0.85) * (1 - portrait * 0.12);
        desiredPos = this.desiredPosScratch.copy(carPos)
          .addScaledVector(chassisFwd, Math.cos(angle) * radius)
          .addScaledVector(chassisRight, Math.sin(angle) * radius);
        desiredPos.y += seat.heightM + portrait * seat.portraitHeightM;
        desiredLook = this.desiredLookScratch.copy(carPos); desiredLook.y += 1;
        followLambda = 4;
        break;
      }
      default: {
        const seat = VIEW_SEATS.chase;
        const back = seat.backM + 0.24 * speedRatio + portrait * seat.portraitBackM;
        const lat = proj.lateral - lookBias * 0.34 - Math.sin(slip) * back * this.velBlend * 0.52;
        desiredPos = track.positionAt(proj.along - back, lat, this.desiredPosScratch);
        desiredPos.y += seat.heightM + speedRatio * 0.14 + portrait * seat.portraitHeightM;
        desiredLook = track.positionAt(proj.along + seat.lookM + portrait * seat.portraitLookM + speedRatio * 3,
          proj.lateral * 0.95 + lookBias * 1.35 + Math.sin(slip) * 1.5 * this.velBlend, this.desiredLookScratch);
        desiredLook.y += 0.88 + portrait * 0.2;
        followLambda = 9;
        break;
      }
    }

    // Driving views (chase/far) are planted on the track frame; the hood
    // and side views stay anchored to the car itself.

    // --- Wall clamp ---------------------------------------------------
    // Keep the camera inside the barrier line: a camera swung outside
    // the wall in a turn would clip into trackside scenery. Only hood
    // and cockpit sit on the car itself; chase, far and side are clamped.
    if (this.mode === 'chase' || this.mode === 'far' || this.mode === 'side') {
      // 32.02: the side orbit also stays over the road surface. A point on
      // the barrier line can sit inside the grandstand or bridge beside
      // the track when the car takes a wider line; the road edge cannot.
      const limit = this.mode === 'side' ? track.halfWidth + 1.0 : track.barrierOffset - 0.4;
      this.clampInsideBarrier(desiredPos, track, car.sampleIndex, limit);
    }

    // --- Slope / surface clearance ------------------------------------
    // The desired point already sits on the frame surface for chase/far.
    // The smoothing below can lag downhill changes, so enforce a floor
    // against the smoothed position as well (applied after smoothing).
    const clearance = MIN_GROUND_CLEARANCE[this.mode];

    const snap = !this.initialized;
    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(desiredLook);
      this.initialized = true;
    }

    this.currentPos.x = damp(this.currentPos.x, desiredPos.x, followLambda, dt);
    this.currentPos.y = damp(this.currentPos.y, desiredPos.y, followLambda * 0.85, dt);
    this.currentPos.z = damp(this.currentPos.z, desiredPos.z, followLambda, dt);

    this.lookTarget.copy(desiredLook);
    this.currentLook.x = damp(this.currentLook.x, this.lookTarget.x, 9, dt);
    this.currentLook.y = damp(this.currentLook.y, this.lookTarget.y, 9, dt);
    this.currentLook.z = damp(this.currentLook.z, this.lookTarget.z, 9, dt);

    // Floor the smoothed camera above the surface below it — over a
    // crest the lagging smoothed Y must not dip through the brow.
    // Also keep the smoothed chase/far/side camera inside the barrier
    // so smoothing lag on tight hairpins never swings through walls or trees.
    if (this.mode === 'chase' || this.mode === 'far' || this.mode === 'side') {
      const limit = this.mode === 'side' ? track.halfWidth + 1.0 : track.barrierOffset - 0.4;
      this.clampInsideBarrier(this.currentPos, track, car.sampleIndex, limit);
    }
    {
      const floorY = track.surfaceYAtPoint(this.currentPos.x, this.currentPos.y, this.currentPos.z, car.sampleIndex) + clearance;
      if (this.currentPos.y < floorY) this.currentPos.y = floorY;
    }

    // --- Occlusion lift ------------------------------------------------
    // Sample the segment camera->car against the track surface. If a
    // crest/bank would hide the body, lift the camera just enough to
    // see over it; ease back down when the line clears.
    if (this.mode === 'chase' || this.mode === 'far') {
      const target = this.occlusionLiftTarget(this.currentPos, carPos, track, car.sampleIndex);
      this.occlusionLift = damp(this.occlusionLift, target, target > this.occlusionLift ? 10 : 2.5, dt);
    } else {
      this.occlusionLift = 0;
    }

    // Shake from impacts and from raw speed (10.05 comfort gate).
    this.shake = Math.max(0, this.shake - dt * 1.9);
    const rumble = gate.rumbleOn ? (speedRatio * 0.035 + this.shake * 0.5) * gate.intensity : 0;
    const t = performance.now() * 0.001;
    const sx = Math.sin(t * 41.3) * rumble * 0.6;
    const sy = Math.cos(t * 37.7) * rumble * 0.5;

    this.camera.position.copy(this.currentPos); this.camera.position.x += sx; this.camera.position.y += sy;
    if (this.mode === 'chase' || this.mode === 'far') {
      this.camera.position.y += this.occlusionLift;
    }
    this.camera.lookAt(this.currentLook);

    // FOV kick only while nitro is on (plus the steady speed stretch).
    // The kick is a flash: comfortFlashes off kills it (10.05).
    const nitroOn = gate.flashOn && car.telemetry.boostActive;
    this.fovKick = damp(this.fovKick, nitroOn ? 1 : 0, nitroOn ? 6 : 3, dt);
    const base = this.mode === 'chase' ? this.baseFov : this.mode === 'hood' ? 71 : 68;
    let targetFov = base + (fx ? speedRatio * 7 * gate.intensity : 0) + this.fovKick * 7 * gate.intensity;
    // Portrait: keep a minimum horizontal field for the on-car views so a
    // corner does not fall out of the narrow window (34.01).
    const minH = VIEW_SEATS[this.mode].minHorizontalFovDeg;
    if (portrait > 0 && minH > 0) {
      const half = THREE.MathUtils.degToRad(minH) / 2;
      const vertical = (2 * Math.atan(Math.tan(half) / this.camera.aspect) * 180) / Math.PI;
      targetFov = Math.max(targetFov, vertical);
    }
    this.camera.fov = snap ? targetFov : damp(this.camera.fov, targetFov, 4, dt);
    this.camera.updateProjectionMatrix();
  }

  /**
   * Pull a point back inside the barrier line. The point is projected
   * onto the track; if it sits beyond the barrier offset, its lateral
   * coordinate is clamped and the point replanted on the surface frame.
   */
  private clampInsideBarrier(point: THREE.Vector3, track: Track, hint: number, limitM?: number): void {
    const p = track.project(point, hint, this.clampProjScratch);
    const limit = limitM ?? track.barrierOffset - 0.4;
    if (Math.abs(p.lateral) <= limit) return;
    const lat = Math.sign(p.lateral) * limit;
    const fixed = track.positionAt(p.along, lat, this.fixedScratch);
    point.x = fixed.x;
    point.z = fixed.z;
    // Keep the frame height so the clearance logic below still applies.
    point.y = fixed.y + Math.max(0, point.y - p.surfaceY);
  }

  /**
   * Height the camera must gain so the segment to the car clears the
   * track surface everywhere along it (0 when already clear).
   */
  private occlusionLiftTarget(from: THREE.Vector3, to: THREE.Vector3, track: Track, hint: number): number {
    let need = 0;
    for (let i = 1; i < OCCLUSION_SAMPLES; i++) {
      const t = i / OCCLUSION_SAMPLES;
      const px = from.x + (to.x - from.x) * t;
      const py = from.y + (to.y - from.y) * t;
      const pz = from.z + (to.z - from.z) * t;
      const surface = track.surfaceYAtPoint(px, py, pz, hint) + 0.35;
      if (py < surface) need = Math.max(need, surface - py);
    }
    return Math.min(OCCLUSION_LIFT_MAX, need);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Place the camera for a slow orbit around a parked car (menu use). */
  orbitCar(car: Car, dt: number, radius = 9, height = 3): void {
    this.orbit += dt * 0.35;
    const pos = this.sampleScratch.copy(car.position); pos.x += Math.cos(this.orbit) * radius; pos.y += height; pos.z += Math.sin(this.orbit) * radius;
    this.camera.position.lerp(pos, clamp(dt * 4, 0, 1));
    this.sampleScratch.copy(car.position); this.sampleScratch.y += 0.7;
    this.camera.lookAt(this.sampleScratch);
    this.camera.fov = damp(this.camera.fov, 42, 3, dt);
    this.camera.updateProjectionMatrix();
  }
}
