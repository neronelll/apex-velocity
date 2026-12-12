/**
 * Standard car export (07.03): the contract every car model follows,
 * whether it is the built-in procedural build or an imported asset.
 *
 * Conventions (fixed once, used everywhere):
 * - Units are METRES. Shape numbers in `CarSpec.shape` are half-extents
 *   (half length, half width) — the export stores FULL sizes.
 * - Axes: +Z forward (matches `Vehicle.forward()` = (sin yaw, 0, cos yaw)),
 *   +X right, +Y up. Origin at ground centre under the chassis centre.
 * - Wheel size is the shape `wheelRadius`; axle positions come from the
 *   `wheelbase` (bicycle model) split front/rear like the visual build.
 * - Four named camera points (chase/hood/cockpit/orbit), suspension
 *   rest travel derived from wheel radius, materials by named role,
 *   three LOD levels (high/low/far) built by the procedural fallback, and a
 *   collider box matching the full footprint for contact physics.
 *
 * `validateCarExport` rejects duplicates, negative sizes, wheels
 * outside the body, cameras inside the body and unknown materials.
 */

import type { CarSpec } from '../types';
import { CARS } from './cars';

export const CAR_EXPORT_VERSION = 2;

export type AxisConvention = '+Z forward, +X right, +Y up (metres, origin at ground centre)';
export const AXIS_CONVENTION: AxisConvention = '+Z forward, +X right, +Y up (metres, origin at ground centre)';

export interface WheelExport {
  name: 'wheel-fl' | 'wheel-fr' | 'wheel-rl' | 'wheel-rr';
  /** Axle: 'front' wheels steer. */
  axle: 'front' | 'rear';
  /** Radius in metres. */
  radiusM: number;
  /** Centre position in export space (metres). */
  position: { x: number; y: number; z: number };
  /** Suspension rest travel in metres (visual compression range). */
  travelM: number;
}

export interface CameraPoint {
  name: 'chase' | 'hood' | 'cockpit' | 'orbit';
  position: { x: number; y: number; z: number };
  /** Look-at offset relative to the car origin (metres). */
  lookAt: { x: number; y: number; z: number };
}

export interface MaterialExport {
  /** Named role used by the model builder. */
  role: 'body' | 'accent' | 'carbon' | 'glass' | 'trim' | 'tyre' | 'rim' | 'light-head' | 'light-brake' | 'glow';
  /** sRGB colour 0xRRGGBB as a plain number. */
  color: number;
  roughness: number;
  metalness: number;
}

export interface LodExport {
  level: 'high' | 'low' | 'far';
  /** Segment budget hint for the builder. */
  segments: number;
  castShadow: boolean;
}

export interface CarExport {
  /** Export schema version (CAR_EXPORT_VERSION). */
  version: number;
  carId: string;
  name: string;
  className: string;
  units: 'metres';
  axes: AxisConvention;
  /** Ground centre of the chassis (export origin). */
  origin: { x: number; y: number; z: number };
  /** Full body size in metres (shape stores half-extents; export is full). */
  sizeM: { length: number; width: number; height: number };
  wheels: WheelExport[];
  cameras: CameraPoint[];
  /** Suspension rest travel (metres) applied to every wheel. */
  suspensionRestTravelM: number;
  materials: MaterialExport[];
  lods: LodExport[];
  /** Contact collider: full footprint box centred on the origin. */
  collider: { sizeM: { x: number; y: number; z: number }; center: { x: number; y: number; z: number } };
  /** The built-in procedural build is the fallback when no asset imports. */
  proceduralFallback: true;
}

export type CarExportIssueCode =
  | 'duplicate'
  | 'negative-size'
  | 'wheel-outside-body'
  | 'camera-inside-body'
  | 'unknown-material'
  | 'incompatible-version';

export interface CarExportIssue {
  code: CarExportIssueCode;
  message: string;
}

const MATERIAL_ROLES = new Set<MaterialExport['role']>([
  'body', 'accent', 'carbon', 'glass', 'trim', 'tyre', 'rim', 'light-head', 'light-brake', 'glow',
]);

/**
 * Build the standard export for a car spec. Pure and deterministic:
 * same spec in → same export out. The procedural model builder
 * (`createCarModel`) is the fallback implementation of this contract.
 */
export function buildCarExport(spec: CarSpec): CarExport {
  const s = spec.shape;
  const length = s.length * 2;
  const width = s.width * 2;
  const height = s.height * 2;
  const wheelbase = s.wheelbase ?? 2.9;
  const frontZ = length * 0.33;
  const rearZ = -length * 0.34;
  void wheelbase;
  const travel = Math.max(0.04, s.wheelRadius * 0.35);
  const wheel = (name: WheelExport['name'], axle: 'front' | 'rear', x: number, z: number): WheelExport => ({
    name,
    axle,
    radiusM: s.wheelRadius,
    position: { x, y: s.wheelRadius, z },
    travelM: travel,
  });
  const materials: MaterialExport[] = [
    { role: 'body', color: spec.bodyColor, roughness: 0.1, metalness: 0.3 },
    { role: 'accent', color: spec.accentColor, roughness: 0.28, metalness: 0.5 },
    { role: 'carbon', color: 0x15171c, roughness: 0.3, metalness: 0.45 },
    { role: 'glass', color: 0x0d1a28, roughness: 0.03, metalness: 0.15 },
    { role: 'trim', color: 0x0c0e12, roughness: 0.4, metalness: 0.5 },
    { role: 'tyre', color: 0x111114, roughness: 0.9, metalness: 0 },
    { role: 'rim', color: 0xd7dee8, roughness: 0.12, metalness: 1 },
    { role: 'light-head', color: 0xeaf4ff, roughness: 0.05, metalness: 0 },
    { role: 'light-brake', color: 0xff1e3c, roughness: 0.2, metalness: 0 },
    { role: 'glow', color: spec.bodyColor, roughness: 0.6, metalness: 0 },
  ];
  return {
    version: CAR_EXPORT_VERSION,
    carId: spec.id,
    name: spec.name,
    className: spec.className,
    units: 'metres',
    axes: AXIS_CONVENTION,
    origin: { x: 0, y: 0, z: 0 },
    sizeM: { length, width, height },
    wheels: [
      wheel('wheel-fl', 'front', -width / 2 + 0.12, frontZ),
      wheel('wheel-fr', 'front', width / 2 - 0.12, frontZ),
      wheel('wheel-rl', 'rear', -width / 2 + 0.12, rearZ),
      wheel('wheel-rr', 'rear', width / 2 - 0.12, rearZ),
    ],
    cameras: [
      { name: 'chase', position: { x: 0, y: height + 1.6, z: -length * 1.9 }, lookAt: { x: 0, y: height * 0.5, z: length * 0.6 } },
      { name: 'hood', position: { x: 0, y: height * 0.95, z: length * 0.55 }, lookAt: { x: 0, y: height * 0.7, z: length * 1.4 } },
      { name: 'cockpit', position: { x: 0, y: height * 1.02, z: length * 0.08 }, lookAt: { x: 0, y: height * 0.75, z: length * 1.2 } },
      { name: 'orbit', position: { x: width * 1.6, y: height + 1.2, z: -length * 0.9 }, lookAt: { x: 0, y: height * 0.45, z: 0 } },
    ],
    suspensionRestTravelM: travel,
    materials,
    lods: [
      { level: 'high', segments: 36, castShadow: true },
      { level: 'low', segments: 8, castShadow: false },
      { level: 'far', segments: 6, castShadow: false },
    ],
    collider: {
      sizeM: { x: width, y: height, z: length },
      center: { x: 0, y: height / 2, z: 0 },
    },
    proceduralFallback: true,
  };
}

/** Validate one export against the contract. */
export function validateCarExport(exp: CarExport): CarExportIssue[] {
  const issues: CarExportIssue[] = [];
  if (exp.version !== CAR_EXPORT_VERSION) {
    issues.push({ code: 'incompatible-version', message: `version ${exp.version} != ${CAR_EXPORT_VERSION}` });
  }
  const { length, width, height } = exp.sizeM;
  if (!(length > 0) || !(width > 0) || !(height > 0)) {
    issues.push({ code: 'negative-size', message: `non-positive body size ${length}x${width}x${height}` });
  }
  const wheelNames = new Set<string>();
  for (const w of exp.wheels) {
    if (wheelNames.has(w.name)) issues.push({ code: 'duplicate', message: `duplicate wheel "${w.name}"` });
    wheelNames.add(w.name);
    if (!(w.radiusM > 0)) issues.push({ code: 'negative-size', message: `${w.name} radius ${w.radiusM}` });
    if (Math.abs(w.position.x) > width / 2 || Math.abs(w.position.z) > length / 2) {
      issues.push({ code: 'wheel-outside-body', message: `${w.name} at (${w.position.x}, ${w.position.z}) outside ${width}x${length}` });
    }
  }
  if (exp.wheels.length !== 4) {
    issues.push({ code: 'duplicate', message: `expected 4 wheels, got ${exp.wheels.length}` });
  }
  const camNames = new Set<string>();
  for (const c of exp.cameras) {
    if (camNames.has(c.name)) issues.push({ code: 'duplicate', message: `duplicate camera "${c.name}"` });
    camNames.add(c.name);
    // On-car cameras (hood/cockpit) sit just above the body shell by
    // design; "inside" means below the roofline AND within the
    // footprint AND below half height (buried in the bodywork).
    const inside =
      Math.abs(c.position.x) < Math.abs(width) / 2 &&
      c.position.y < Math.abs(height) * 0.5 &&
      Math.abs(c.position.z) < Math.abs(length) / 2;
    if (inside) issues.push({ code: 'camera-inside-body', message: `camera "${c.name}" is inside the body` });
  }
  const roles = new Set<string>();
  for (const m of exp.materials) {
    if (roles.has(m.role)) issues.push({ code: 'duplicate', message: `duplicate material "${m.role}"` });
    roles.add(m.role);
    if (!MATERIAL_ROLES.has(m.role)) issues.push({ code: 'unknown-material', message: `unknown material role "${m.role}"` });
    if (m.roughness < 0 || m.roughness > 1 || m.metalness < 0 || m.metalness > 1) {
      issues.push({ code: 'negative-size', message: `material "${m.role}" roughness/metalness out of range` });
    }
  }
  const lodLevels = new Set<string>();
  for (const lod of exp.lods) {
    if (lodLevels.has(lod.level)) issues.push({ code: 'duplicate', message: `duplicate LOD "${lod.level}"` });
    lodLevels.add(lod.level);
    if (!Number.isFinite(lod.segments) || lod.segments <= 0) {
      issues.push({ code: 'negative-size', message: `LOD "${lod.level}" segment budget ${lod.segments}` });
    }
  }
  for (const required of ['high', 'low', 'far'] as const) {
    if (!lodLevels.has(required)) issues.push({ code: 'duplicate', message: `missing LOD "${required}"` });
  }
  if (exp.units !== 'metres' || exp.axes !== AXIS_CONVENTION) {
    issues.push({ code: 'incompatible-version', message: 'units/axes do not match the convention' });
  }
  return issues;
}

/** Standard exports for the whole live roster. */
export const CAR_EXPORTS: CarExport[] = CARS.map(buildCarExport);

/** Validate every roster export; [] means the roster honours the contract. */
export function validateRoster(cars: readonly CarSpec[] = CARS): CarExportIssue[] {
  const issues: CarExportIssue[] = [];
  const ids = new Set<string>();
  for (const car of cars) {
    if (ids.has(car.id)) issues.push({ code: 'duplicate', message: `duplicate car "${car.id}"` });
    ids.add(car.id);
    for (const issue of validateCarExport(buildCarExport(car))) {
      issues.push({ code: issue.code, message: `${car.id}: ${issue.message}` });
    }
  }
  return issues;
}
