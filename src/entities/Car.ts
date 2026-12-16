/**
 * Scene adapter for the car simulation.
 * Numeric state and integration live in src/sim/CarSim; this class owns the
 * model and copies the simulated state onto it. Race logic only needs the
 * Vehicle interface, so a race can run with CarSim and no Mesh at all.
 */

import * as THREE from 'three';
import type { CarInput, CarSpec } from '../types';
import type { Track } from '../world/Track';
import { batchTrim, createCarModel, type CarDetail, type CarModel } from './CarModel';
import { buildCarExport } from '../data/car-export';
import { clamp, wrapAngle } from '../utils/math';
import { CarSim } from '../sim/CarSim';
import { ZERO_INPUT, type CarTelemetry, type Vehicle } from '../sim/Vehicle';

export type { CarTelemetry };

export const LOD_LOW_ENTER_M = 55;
export const LOD_LOW_EXIT_M = 42;
export const LOD_FAR_ENTER_M = 130;
export const LOD_FAR_EXIT_M = 105;

/**
 * Rival LOD choice with hysteresis (08.05): a rival enters the far
 * silhouette at >=130 m and only returns to low below 105 m, so a car
 * hovering near a threshold never toggles every frame (no flashes).
 * Rivals never use high; the player car is built high and stays high.
 */
export function nextLodDetail(current: CarDetail | 'flat', distanceM: number): 'low' | 'far' {
  const d = Number.isFinite(distanceM) ? Math.max(0, distanceM) : LOD_FAR_ENTER_M + 1;
  if (current === 'far') return d < LOD_FAR_EXIT_M ? 'low' : 'far';
  return d >= LOD_FAR_ENTER_M ? 'far' : 'low';
}

export class Car implements Vehicle {
  /** Number of scene cars made. A headless race keeps this at zero. */
  static created = 0;

  readonly spec: CarSpec;
  model: CarModel;
  private detail: CarDetail | 'flat';
  readonly sim: CarSim;

  lap = 0;
  lapProgress = 0;

  constructor(spec: CarSpec, detail: CarDetail | 'flat' = 'high') {
    Car.created += 1;
    this.spec = spec;
    this.detail = detail;
    this.sim = new CarSim(spec);
    this.model = detail === 'flat' ? {
      group: new THREE.Group(), wheels: [], frontWheels: [], frontPivots: [], allPivots: [],
      brakeLights: [], headLights: [], glow: new THREE.Mesh(),
      exportSpec: buildCarExport(spec), nodes: new Map(),
    } : createCarModel(spec, { detail });
    if (detail === 'high' || detail === 'low') batchTrim(this.model);
  }

  get group(): THREE.Group {
    return this.model.group;
  }

  get lodDetail(): CarDetail | 'flat' {
    return this.detail;
  }

  /** Replace the visual build without touching simulation state (08.05). */
  setDetail(detail: CarDetail | 'flat'): boolean {
    if (detail === this.detail || detail === 'flat' || this.detail === 'flat') return false;
    const old = this.model;
    const fresh = createCarModel(this.spec, { detail });
    if (detail !== 'far') batchTrim(fresh);
    const parent = old.group.parent;
    if (parent) {
      const index = parent.children.indexOf(old.group);
      parent.remove(old.group);
      parent.add(fresh.group);
      if (index >= 0 && index < parent.children.length - 1) {
        // Object3D has no insert-at API: rebuild only this parent's order.
        const children = parent.children.filter((c) => c !== fresh.group);
        children.splice(index, 0, fresh.group);
        parent.clear();
        for (const child of children) parent.add(child);
      }
    }
    this.model = fresh;
    this.detail = detail;
    this.syncTransform(1);
    this.applyVisuals();
    return true;
  }

  get position(): THREE.Vector3 {
    return this.sim.position;
  }

  get velocity(): THREE.Vector3 {
    return this.sim.velocity;
  }

  get yaw(): number {
    return this.sim.yaw;
  }

  set yaw(value: number) {
    this.sim.yaw = value;
  }

  get projection() {
    return this.sim.projection;
  }

  set projection(value) {
    this.sim.projection = value;
  }

  get sampleIndex(): number {
    return this.sim.sampleIndex;
  }

  set sampleIndex(value: number) {
    this.sim.sampleIndex = value;
  }

  get boost(): number {
    return this.sim.boost;
  }

  set boost(value: number) {
    this.sim.boost = value;
  }

  get draft(): number {
    return this.sim.draft;
  }

  set draft(value: number) {
    this.sim.draft = value;
  }

  get driftScore(): number {
    return this.sim.driftScore;
  }

  get bestDrift(): number {
    return this.sim.bestDrift;
  }

  get currentDrift(): number {
    return this.sim.currentDrift;
  }

  get driftChain(): number {
    return this.sim.driftChain;
  }

  get driftTierLabel(): string {
    return this.sim.driftTierLabel;
  }

  get boostTimer(): number {
    return this.sim.boostTimer;
  }

  get topSpeedReached(): number {
    return this.sim.topSpeedReached;
  }

  get tyreTemps() {
    return this.sim.tyreTemps;
  }

  set tyreTemps(value) {
    this.sim.tyreTemps = value;
  }

  get damage(): number {
    return this.sim.damage;
  }

  set damage(value: number) {
    this.sim.damage = value;
  }

  /** Contact hooks (06.04): delegate to the sim. */
  applyContactDamage(impact: number): void {
    this.sim.applyContactDamage(impact);
  }

  applyContactYawKick(kick: number): void {
    this.sim.applyContactYawKick(kick);
  }

  /** Recovery contact protection (06.05): delegate to the sim. */
  get contactProtected(): boolean {
    return this.sim.contactProtected;
  }

  set contactProtected(value: boolean) {
    this.sim.contactProtected = value;
  }

  get telemetry(): CarTelemetry {
    return this.sim.telemetry;
  }

  get speedKmh(): number {
    return this.sim.speedKmh;
  }

  /** Forward unit vector of the chassis. */
  forward(target = new THREE.Vector3()): THREE.Vector3 {
    return this.sim.forward(target);
  }

  /** Positive yaw turns toward this lateral axis, shared with Track. */
  right(target = new THREE.Vector3()): THREE.Vector3 {
    return this.sim.right(target);
  }

  /** Match the bank before the first simulation step, including the countdown. */
  alignToGrid(track: Track): void {
    const p = this.projection;
    if (!p) return;
    this.sim.prevPitch = this.sim.pitch = -Math.asin(clamp(p.tangent.y, -1, 1));
    this.sim.prevRoll = this.sim.roll = track.bankAt(p.along);
    this.syncTransform();
  }

  placeAt(track: Track, distance: number, lateral: number): void {
    this.sim.placeAt(track, distance, lateral);
    this.syncTransform();
  }

  /** Clear drift chain state (called on reset / new race). */
  resetDrift(): void {
    this.sim.resetDrift();
  }

  /** Put the car back on the racing line facing the right way. */
  resetToTrack(track: Track): void {
    this.sim.resetToTrack(track);
    this.syncTransform();
  }

  update(dt: number, input: CarInput, track: Track, allowBoost = true): void {
    this.stepSimulation(dt, input, track, allowBoost);
    this.applyVisuals();
    this.syncTransform();
  }

  /** Simulation-only step for multi-substep race frames. Game applies the
   *  visual pose once per rendered frame instead of after every substep. */
  stepSimulation(dt: number, input: CarInput, track: Track, allowBoost = true): void {
    this.sim.step(dt, input, track, allowBoost);
  }

  /** Apply wheel/brake state and the interpolated pose once per frame. */
  syncVisuals(alpha = 1): void {
    this.applyVisuals();
    this.syncTransform(alpha);
  }

  /** Copy simulated wheel, brake and body state onto the model. */
  private applyVisuals(): void {
    const sim = this.sim;
    for (const w of this.model.wheels) {
      w.rotation.x = sim.wheelAngle;
    }
    // Front wheel pivots carry the same physical angle as the model.
    for (const pivot of this.model.frontPivots) {
      pivot.rotation.y = sim.wheelSteerAngle;
    }
    for (const bl of this.model.brakeLights) {
      const mat = bl.material as THREE.MeshBasicMaterial;
      const glowVal = sim.brakeGlow;
      // HDR push: bloom threshold ~0.85 in PostFX. Off ~0.6 dim, on >2.5.
      const r = 0.45 + glowVal * 3.4;
      const g = 0.02 + glowVal * 0.16;
      const b = 0.03 + glowVal * 0.20;
      mat.color.setRGB(r, g, b);
    }
    // Contact flash (06.04): brake-light emissive doubles as the hit flash.
    if (sim.telemetry.contactFlash > 0.01) {
      const flash = sim.telemetry.contactFlash;
      for (const bl of this.model.brakeLights) {
        const mat = bl.material as THREE.MeshBasicMaterial;
        mat.color.setRGB(1.2 + flash * 2.4, .024 + flash * .15, .03 + flash * .05);
      }
    }
    // Headlights: steady HDR so bloom catches them at night/golden hour.
    for (const hl of this.model.headLights) {
      const mat = hl.material as THREE.MeshBasicMaterial;
      if (mat.color.r < 2) mat.color.setRGB(2.2, 2.35, 2.6);
    }
  }

  /**
   * Apply the rendered pose to the visual group.
   * alpha 0..1 blends the last two fixed steps; 1 shows the latest step.
   */
  syncTransform(alpha = 1): void {
    const g = this.model.group;
    const sim = this.sim;
    const t = Math.min(1, Math.max(0, alpha));
    const prev = sim.prevPosition;
    const cur = sim.position;
    // A single lifted tyre only partly raises the sprung body. Compensate
    // the same movement at the hubs to keep the opposite tyre on the road.
    const extension = Math.max(0, .02 + Math.min(...sim.wheelTravel));
    const lift = sim.heave + Math.min(sim.kerbLift * .3, extension);
    g.position.set(
      prev.x + (cur.x - prev.x) * t,
      prev.y + (cur.y - prev.y) * t + lift,
      prev.z + (cur.z - prev.z) * t,
    );
    const yaw = sim.prevYaw + wrapAngle(sim.yaw - sim.prevYaw) * t;
    const pitch = sim.prevPitch + (sim.pitch - sim.prevPitch) * t;
    const roll = sim.prevRoll + (sim.roll - sim.prevRoll) * t;
    g.rotation.set(0, 0, 0);
    g.rotateY(yaw);
    g.rotateX(pitch);
    g.rotateZ(roll);
    // Per-corner suspension (08.04): move each wheel pivot by its
    // travel (+ = lifted on a kerb). Limited so a wheel can never
    // sink through the road or rise into the arch. allPivots order
    // is FL, FR, RL, RR — the same as sim.wheelTravel.
    const travels = sim.wheelTravel;
    const pivots = this.model.allPivots;
    for (let i = 0; i < pivots.length; i++) {
      const pivot = pivots[i];
      let base = pivot.userData.travelBaseY as number | undefined;
      if (base === undefined) {
        base = pivot.position.y;
        pivot.userData.travelBaseY = base;
      }
      // Visual travel follows steep crest geometry (09.02) but stays
      // clear of sinking through the road or rising into the arch.
      pivot.position.y = base + clamp((travels[i] ?? 0) - lift, -0.14, 0.22);
    }
  }

  /** Used when the game is paused or the car has no input. */
  updateVisualOnly(dt: number): void {
    this.syncTransform(1);
  }

  /** Idle input helper for countdown states. */
  static readonly idle = ZERO_INPUT;
}
