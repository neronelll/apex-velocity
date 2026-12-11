/**
 * Scene adapter for the car simulation.
 * Numeric state and integration live in src/sim/CarSim; this class owns the
 * model and copies the simulated state onto it. Race logic only needs the
 * Vehicle interface, so a race can run with CarSim and no Mesh at all.
 */

import * as THREE from 'three';
import type { CarInput, CarSpec } from '../types';
import type { Track } from '../world/Track';
import { createCarModel, type CarModel } from './CarModel';
import { buildCarExport } from '../data/car-export';
import { clamp, wrapAngle } from '../utils/math';
import { CarSim } from '../sim/CarSim';
import { ZERO_INPUT, type CarTelemetry, type Vehicle } from '../sim/Vehicle';

export type { CarTelemetry };

export class Car implements Vehicle {
  /** Number of scene cars made. A headless race keeps this at zero. */
  static created = 0;

  readonly spec: CarSpec;
  readonly model: CarModel;
  readonly sim: CarSim;

  lap = 0;
  lapProgress = 0;

  constructor(spec: CarSpec, detail: 'high' | 'low' | 'flat' = 'high') {
    Car.created += 1;
    this.spec = spec;
    this.sim = new CarSim(spec);
    this.model = detail === 'flat' ? {
      group: new THREE.Group(), wheels: [], frontWheels: [], frontPivots: [], allPivots: [],
      brakeLights: [], headLights: [], glow: new THREE.Mesh(),
      exportSpec: buildCarExport(spec), nodes: new Map(),
    } : createCarModel(spec, { detail });
  }

  get group(): THREE.Group {
    return this.model.group;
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
    this.sim.step(dt, input, track, allowBoost);
    this.applyVisuals();
    this.syncTransform();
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
      const glow = sim.brakeGlow;
      mat.color.setRGB(0.55 + glow * 0.45, 0.03 + glow * 0.08, 0.05 + glow * 0.1);
    }
    // Contact flash (06.04): brake-light emissive doubles as the hit flash.
    if (sim.telemetry.contactFlash > 0.01) {
      const flash = sim.telemetry.contactFlash;
      for (const bl of this.model.brakeLights) {
        const mat = bl.material as THREE.MeshBasicMaterial;
        mat.color.setRGB(0.55 + flash * 0.45, 0.03 + flash * 0.5, 0.05 + flash * 0.5);
      }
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
    g.position.set(
      prev.x + (cur.x - prev.x) * t,
      prev.y + (cur.y - prev.y) * t + sim.heave + clamp(sim.kerbLift, -0.02, 0.12),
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
      pivot.position.y = base + clamp(travels[i] ?? 0, -0.02, 0.18);
    }
  }

  /** Used when the game is paused or the car has no input. */
  updateVisualOnly(dt: number): void {
    this.syncTransform(1);
  }

  /** Idle input helper for countdown states. */
  static readonly idle = ZERO_INPUT;
}
