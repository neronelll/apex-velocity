import * as THREE from 'three';
import type { Car } from '../entities/Car';
import type { CameraRig } from './CameraRig';

type Finish = Pick<THREE.Material, 'transparent' | 'opacity'>;
const finishes = new WeakMap<THREE.Group, Map<THREE.Material, Finish>>();

/** Materials belong to one car, even when its wheel geometries are shared.
 * Cache their original opacity per LOD so switching views also restores glass. */
function fade(group: THREE.Group, alpha: number): void {
  if ((group.userData.rivalAlpha ?? 1) === alpha) return;
  group.userData.rivalAlpha = alpha;
  let originals = finishes.get(group);
  if (!originals) {
    const initial = new Map<THREE.Material, Finish>();
    group.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      const material: THREE.Material = part.material;
      initial.set(material, { transparent: material.transparent, opacity: material.opacity });
    });
    finishes.set(group, initial);
    originals = initial;
  }
  for (const [material, original] of originals) {
    const transparent = original.transparent || alpha < 1;
    if (transparent !== material.transparent) {
      material.transparent = transparent;
      material.needsUpdate = true;
    }
    material.opacity = original.opacity * alpha;
  }
}

/** Contacts use a circular footprint. The longer rendered bonnet can still
 * pass through the camera or the player at the start. Fade just the obstructing
 * vehicle, leaving positions, collisions and race order entirely in simulation. */
export function updateRivalVisibility(rig: CameraRig, player: Car, cars: Car[]): void {
  const pos = player.group.position;
  const cam = rig.camera.position;
  const dx = pos.x - cam.x, dz = pos.z - cam.z;
  const distance = Math.hypot(dx, dz);
  const chase = (rig.mode === 'chase' || rig.mode === 'far') && distance > 1;
  const fx = chase ? dx / distance : Math.sin(player.yaw);
  const fz = chase ? dz / distance : Math.cos(player.yaw);
  for (const car of cars) {
    if (car === player) continue;
    const x = car.group.position.x - pos.x, z = car.group.position.z - pos.z;
    const along = x * fx + z * fz;
    const across = Math.abs(x * fz - z * fx);
    const length = player.spec.shape.length + car.spec.shape.length;
    const width = player.spec.shape.width + car.spec.shape.width;
    let alpha = 1;
    if (rig.mode !== 'side' && across < width && Math.abs(along) < length) {
      const edge = Math.max(across / width, Math.abs(along) / length);
      alpha = .09 + .91 * THREE.MathUtils.smoothstep(edge, .59, 1);
    }
    if (chase && along < -1 && along > -distance - car.spec.shape.length) {
      const side = THREE.MathUtils.smoothstep(across, .45, width);
      const above = THREE.MathUtils.smoothstep(cam.y - car.group.position.y, 2.8, 4.5);
      alpha = Math.min(alpha, .025 + .975 * Math.max(side, above));
    }
    fade(car.group, alpha);
  }
}
