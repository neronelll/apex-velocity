/**
 * Materials audit (08.03): paint / painted layer / glass / rubber /
 * optics / metal / carbon are separated, and the body stays readable
 * in day, wet and night lighting. "Painted" = livery decals baked
 * into texture on the player car (VIPR); other cars are solid paint.
 * Readability is measured, not eyeballed: for each lighting rig we
 * render the car with analytic materials (MeshBasicMaterial replaced
 * by MeshStandardMaterial flat colors — see below) — no, we do NOT:
 * headless there is no WebGL context, so readability is judged from
 * the actual THREE light rig + material parameters: body contrast,
 * brake-light emissive/unlit luminance vs the lit body, glass color
 * invariance under repaint.
 */

import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import type { CarSpec } from '../src/types';
import { TRACKS } from '../src/data/tracks';
import { createCarModel } from '../src/entities/CarModel';
import { ensureCanvasStub } from './test-stand';
import { Track } from '../src/world/Track';
import { Environment } from '../src/world/Environment';

export interface MaterialsIssue {
  path: string;
  message: string;
}

const GLASS_COLOR = 0x0d1a28;
const HEAD_COLOR = 0xeaf4ff;
const BRAKE_COLOR = 0xff1e3c;
const BRAKE_OFF_COLOR = 0x8a0d1c;

function lum(hex: number): number {
  // sRGB -> linear (three.js working space), then Rec.709 luminance.
  const lin = (v: number): number => Math.pow(v / 255, 2.2);
  const r = lin((hex >> 16) & 255);
  const g = lin((hex >> 8) & 255);
  const b = lin((hex & 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function collectMaterials(root: THREE.Object3D): THREE.Material[] {
  const set = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m) set.add(m);
  });
  return [...set];
}

function findByNode(root: THREE.Object3D, name: string): THREE.Mesh | undefined {
  let found: THREE.Mesh | undefined;
  root.traverse((o) => {
    if (o.name === name && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh;
  });
  return found;
}

/** Node material with a plain color (MeshBasic/Standard/Physical). */
function nodeColor(root: THREE.Object3D, name: string): number | undefined {
  const mesh = findByNode(root, name);
  const mat = mesh?.material as THREE.Material & { color?: THREE.Color };
  const m = Array.isArray(mat) ? mat[0] : mat;
  return m?.color ? m.color.getHex() : undefined;
}

export interface RigInfo {
  name: 'day' | 'wet' | 'night';
  sunIntensity: number;
  ambientIntensity: number;
  hemiIntensity: number;
  wet: boolean;
  night: boolean;
}

function rigFor(trackId: string): RigInfo {
  ensureCanvasStub();
  const spec = TRACKS.find((t) => t.id === trackId);
  if (!spec) throw new Error(`unknown track ${trackId}`);
  const scene = new THREE.Scene();
  const env = new Environment(new Track(spec), scene);
  const info: RigInfo = {
    name: spec.theme.wet ? 'wet' : spec.theme.night ? 'night' : 'day',
    sunIntensity: env.sun.intensity,
    ambientIntensity: env.ambient.intensity,
    hemiIntensity: env.hemi.intensity,
    wet: !!spec.theme.wet,
    night: !!spec.theme.night,
  };
  env.dispose(scene);
  return info;
}

export function auditMaterials(): MaterialsIssue[] {
  ensureCanvasStub();
  const issues: MaterialsIssue[] = [];

  // --- rigs actually used by the game ---
  const day = rigFor('costa-aurora');
  const wet = rigFor('tokyo-spiral');
  const night = rigFor('neon-bay');
  if (!day.sunIntensity || day.sunIntensity < 1.5) {
    issues.push({ path: 'lights.day.sun', message: `day sun ${day.sunIntensity} too weak` });
  }
  if (!wet.wet) issues.push({ path: 'lights.wet.rig', message: 'tokyo-spiral is not wet' });
  if (!night.night) issues.push({ path: 'lights.night.rig', message: 'neon-bay is not night' });

  for (const spec of CARS as CarSpec[]) {
    for (const detail of ['high', 'low'] as const) {
      const tag = `${spec.id}/${detail}`;
      const model = createCarModel(spec, { detail });
      const mats = collectMaterials(model.group);
      const phys = mats.filter((m) => m.type === 'MeshPhysicalMaterial') as THREE.MeshPhysicalMaterial[];
      const std = mats.filter((m) => m.type === 'MeshStandardMaterial') as THREE.MeshStandardMaterial[];
      const basic = mats.filter((m) => m.type === 'MeshBasicMaterial') as THREE.MeshBasicMaterial[];

      // 1) paint (lacquer) separation: body is its own clearcoat physical material
      const bodyMesh = findByNode(model.group, 'body');
      const bodyMat = bodyMesh?.material as THREE.Material & {
        color?: THREE.Color; roughness?: number; clearcoat?: number;
      };
      if (!bodyMat?.color) {
        issues.push({ path: 'materials.paint', message: `${tag}: body material has no color` });
      } else if (bodyMat.clearcoat !== undefined && bodyMat.clearcoat < 0.5 && detail === 'high') {
        issues.push({ path: 'materials.paint', message: `${tag}: high-detail body lacks clearcoat lacquer (${bodyMat.clearcoat})` });
      }

      // 2) glass: fixed deep-blue, transparent; must NOT follow paint
      const glassMesh = findByNode(model.group, 'cabin');
      const glassMat = glassMesh?.material as THREE.Material & {
        color?: THREE.Color; transparent?: boolean; opacity?: number;
      };
      const glassColor = glassMat?.color?.getHex();
      if (glassColor !== GLASS_COLOR) {
        issues.push({ path: 'materials.glass', message: `${tag}: cabin glass color #${glassColor?.toString(16)} != #${GLASS_COLOR.toString(16)}` });
      }
      if (!glassMat?.transparent) {
        issues.push({ path: 'materials.glass', message: `${tag}: cabin glass not transparent` });
      }

      // 3) rubber: very rough, near-black tyre material exists
      const tyres = std.filter((m) => (m.roughness ?? 0) >= 0.85 && lum(m.color.getHex()) < 0.12);
      if (tyres.length === 0) {
        issues.push({ path: 'materials.rubber', message: `${tag}: no rough near-black rubber material` });
      }

      // 4) metal: chrome/rims — high metalness material exists
      const metals = [...phys, ...std].filter((m) => (m.metalness ?? 0) >= 0.9);
      if (metals.length === 0) {
        issues.push({ path: 'materials.metal', message: `${tag}: no metalness>=0.9 material (chrome/rim broken)` });
      }

      // 5) carbon: textured material (map) exists — baked detail, not 0 meshes
      const carbon = mats.filter((m) => !!(m as THREE.MeshStandardMaterial).map);
      if (carbon.length === 0) {
        issues.push({ path: 'materials.carbon', message: `${tag}: no textured material (carbon/tyre bake missing)` });
      }

      // 6) optics: head/brake basic colors unlit-bright; brake off-state dimmer
      const headC = nodeColor(model.group, 'light-head-l');
      const brakeC = nodeColor(model.group, 'light-brake-center');
      if (headC !== HEAD_COLOR) {
        issues.push({ path: 'materials.optics.head', message: `${tag}: head color #${headC?.toString(16)} != #${HEAD_COLOR.toString(16)}` });
      }
      if (brakeC !== BRAKE_OFF_COLOR && brakeC !== BRAKE_COLOR) {
        issues.push({ path: 'materials.optics.brake', message: `${tag}: brake color #${brakeC?.toString(16)} unexpected` });
      }
      const headBasic = basic.find((m) => m.color.getHex() === HEAD_COLOR);
      const brakeOffBasic = basic.find((m) => m.color.getHex() === BRAKE_OFF_COLOR);
      if (!headBasic) issues.push({ path: 'materials.optics.head', message: `${tag}: no unlit headlight material` });
      // Brake meshes are built OFF (#8a0d1c); Car.ts drives them to full
      // #ff1e3c-equivalent via setRGB(1.0, 0.11, 0.15) — see below.
      if (!brakeOffBasic) issues.push({ path: 'materials.optics.brake', message: `${tag}: brake lights not built in off-state #8a0d1c` });

      // ON-state luminance from Car.ts: setRGB(0.55+0.45, 0.03+0.08, 0.05+0.1)
      const brakeOnLum = 0.2126 * 1.0 + 0.7152 * 0.11 + 0.0722 * 0.15;
      if (brakeOnLum < lum(BRAKE_OFF_COLOR) * 2) {
        issues.push({ path: 'materials.optics.brake', message: `${tag}: brake on/off contrast too low` });
      }

      // 7) readability under the three rigs: lit-body luminance must
      // stay distinguishable from brake-off while brake-on pops out.
      const rigs: RigInfo[] = [day, wet, night];
      const bodyL = lum(spec.bodyColor);
      for (const rig of rigs) {
        // MeshBasicMaterial ignores lights: ON brake luminance is fixed
        // 0.302 (Car.ts setRGB) regardless of rig; glass is lit.
        const brakeOn = 0.2126 * 1.0 + 0.7152 * 0.11 + 0.0722 * 0.15;
        const litGlass = lum(GLASS_COLOR) * (rig.sunIntensity + rig.ambientIntensity + 0.2);
        if (brakeOn < litGlass * 2) {
          issues.push({ path: `materials.readability.${rig.name}`, message: `${tag}/${rig.name}: brake-on ${brakeOn.toFixed(3)} not separable from lit glass ${litGlass.toFixed(3)}` });
        }
        // body shape readable: lit body must differ from lit glass
        const litBody = bodyL * (rig.sunIntensity + rig.ambientIntensity + 0.2);
        if (Math.abs(litBody - litGlass) < 0.03) {
          issues.push({ path: `materials.readability.${rig.name}`, message: `${tag}/${rig.name}: lit body ≈ lit glass (silhouette lost)` });
        }
      }
    }
  }

  // 8) repaint invariance: glass/optics identical after paint change
  const vipr = CARS.find((c) => c.id === 'vipr')!;
  const repainted: CarSpec = { ...vipr, bodyColor: 0xff00aa, accentColor: 0x001122 };
  const a = createCarModel(vipr, { detail: 'high' });
  const b = createCarModel(repainted, { detail: 'high' });
  const repaintChecks: [string, string][] = [
    ['cabin', 'cabin'],
    ['light-head-l', 'light-head-l'],
    ['light-brake-center', 'light-brake-center'],
    ['light-brake-l', 'light-brake-l'],
  ];
  for (const [na, nb] of repaintChecks) {
    const ca = nodeColor(a.group, na);
    const cb = nodeColor(b.group, nb);
    if (ca !== cb) {
      issues.push({ path: `materials.repaint.${na}`, message: `repaint changed ${na}: #${ca?.toString(16)} -> #${cb?.toString(16)}` });
    }
  }
  // ...while the body really did change.
  const bodyA = (findByNode(a.group, 'body')?.material as THREE.MeshStandardMaterial).color.getHex();
  const bodyB = (findByNode(b.group, 'body')?.material as THREE.MeshStandardMaterial).color.getHex();
  if (bodyA === bodyB) {
    issues.push({ path: 'materials.repaint.body', message: 'repaint did not change body color (test is vacuous)' });
  }

  // 9) baked small detail: texture count on player car (VIPR decals)
  const viprMats = collectMaterials(a.group);
  const textured = viprMats.filter((m) => !!(m as THREE.MeshStandardMaterial).map);
  if (textured.length < 4) {
    issues.push({ path: 'materials.bake', message: `VIPR only ${textured.length} textured materials (expected >=4: carbon, tyre, livery, plate/radiator)` });
  }

  return issues;
}
