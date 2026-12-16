/**
 * Real glTF car bodies for the race and garage preview. Uses the CC0 Grab3D
 * vehicles (body, glass and four separate wheels) and keeps the game's export
 * contract: named wheel pivots, spinning wheel children, brake/head lights,
 * underglow and the body/cabin nodes. Falls back to the procedural model when
 * the asset preload did not run (Node tests, failed fetch).
 */
import * as THREE from 'three';
import type { CarSpec } from '../types';
import type { CarDetail, CarModel } from './CarModel';
import { buildCarExport } from '../data/car-export';
import { realCar, type RealCarKey } from '../world/RealAssets';

const CAR_KEY_BY_ID: Record<string, RealCarKey> = {
  vipr: 'sports',
  bolide: 'coupe',
  kodiak: 'hatchback',
  zephyr: 'sedan',
  wasp: 'coupe',
  titan: 'sedan',
  gecko: 'hatchback',
  nightowl: 'sports',
  meridian: 'sedan',
};

export function realCarKeyFor(spec: CarSpec): RealCarKey {
  return CAR_KEY_BY_ID[spec.id] ?? 'sports';
}

function cloneCarMaterial(src: THREE.Material, hi: boolean): THREE.Material {
  const mat = src.clone() as THREE.MeshStandardMaterial;
  if (!('isMeshStandardMaterial' in mat) || !mat.isMeshStandardMaterial) return mat;
  const name = src.name || '';
  if (/window|glass/i.test(name)) {
    mat.transparent = true;
    mat.opacity = Math.min(mat.opacity ?? 0.5, 0.62);
    mat.depthWrite = false;
    mat.roughness = 0.06;
    mat.metalness = 0.25;
    mat.envMapIntensity = 1.35;
    mat.side = THREE.FrontSide;
  } else if (/body/i.test(name)) {
    const paint = new THREE.MeshPhysicalMaterial({
      name: `${name}-paint`,
      map: mat.map,
      normalMap: mat.normalMap,
      roughnessMap: mat.roughnessMap,
      metalnessMap: mat.metalnessMap,
      aoMap: mat.aoMap,
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.42,
      clearcoat: hi ? 1 : 0.25,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.18,
    });
    return paint;
  } else {
    mat.roughness = Math.min(mat.roughness ?? 0.6, 0.72);
    mat.envMapIntensity = 1.1;
  }
  return mat;
}

/** Paint the real body texture with the car's livery colour, keeping its shading. */
function paintBodyMaterial(src: THREE.Material, color: number, hi: boolean): THREE.Material {
  const base = cloneCarMaterial(src, hi) as THREE.MeshPhysicalMaterial;
  const paint = new THREE.MeshPhysicalMaterial({
    name: `${src.name || 'body'}-paint`,
    map: base.map ?? null,
    normalMap: base.normalMap ?? null,
    roughnessMap: base.roughnessMap ?? null,
    metalnessMap: base.metalnessMap ?? null,
    aoMap: base.aoMap ?? null,
    color: 0xffffff,
    roughness: 0.3,
    metalness: 0.42,
    clearcoat: hi ? 1 : 0.25,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.18,
  });
  const tint = new THREE.Color(color);
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.uRealBodyColor = { value: tint };
    shader.fragmentShader = 'uniform vec3 uRealBodyColor;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
#ifdef USE_MAP
        vec3 bodySample = texture2D( map, vMapUv ).rgb;
        float bodyLum = dot( bodySample, vec3( 0.2126, 0.7152, 0.0722 ) );
        diffuseColor.rgb = uRealBodyColor * ( 0.16 + bodyLum * 2.4 );
#endif`,
    );
  };
  paint.customProgramCacheKey = () => 'real-car-body';
  return paint;
}

export function createRealCarModel(spec: CarSpec, detail: CarDetail): CarModel | null {
  const key = realCarKeyFor(spec);
  const proto = realCar(key);
  if (!proto) return null;
  const hi = detail === 'high';
  const group = new THREE.Group();
  group.userData.realCar = true;
  group.userData.realCarKey = key;
  const nodes = new Map<string, THREE.Object3D>();
  const nameNode = (name: string, obj: THREE.Object3D): THREE.Object3D => {
    obj.name = name;
    nodes.set(name, obj);
    return obj;
  };

  // Scale the real vehicle to the handling spec length.
  const k = (spec.shape.length * 2) / Math.max(proto.size.z, 0.1);
  const halfLen = proto.size.z * k * 0.5;
  const halfWidth = proto.size.x * k * 0.5;
  const height = proto.size.y * k;

  const body = new THREE.Group();
  body.name = 'body';
  nameNode('body', body);
  group.add(body);
  const cabin = new THREE.Group();
  cabin.name = 'cabin';
  nameNode('cabin', cabin);
  group.add(cabin);

  for (const part of proto.bodyParts) {
    const src = part.material as THREE.MeshStandardMaterial;
    const isGlass = /window|glass/i.test(src.name || '');
    const isBody = /body/i.test(src.name || '');
    const mat = isBody
      ? paintBodyMaterial(src, spec.bodyColor, hi)
      : cloneCarMaterial(src, hi);
    const mesh = new THREE.Mesh(part.geometry, mat);
    mesh.scale.setScalar(k);
    mesh.castShadow = hi;
    mesh.receiveShadow = true;
    (isGlass ? cabin : body).add(mesh);
  }
  if (!cabin.children.length) {
    const proxy = new THREE.Object3D();
    proxy.name = 'cabin';
    nameNode('cabin', proxy);
    cabin.visible = false;
  }

  const wheels: THREE.Object3D[] = [];
  const frontPivots: THREE.Object3D[] = [];
  const frontWheels: THREE.Object3D[] = [];
  const allPivots: THREE.Object3D[] = [];
  const wheelNames = ['wheel-fl', 'wheel-fr', 'wheel-rl', 'wheel-rr'] as const;
  for (const corner of ['fl', 'fr', 'rl', 'rr'] as const) {
    const wheel = proto.wheels[corner];
    const pivot = new THREE.Object3D();
    const pname = wheelNames[corner === 'fl' ? 0 : corner === 'fr' ? 1 : corner === 'rl' ? 2 : 3];
    pivot.name = pname;
    pivot.position.copy(wheel.position).multiplyScalar(k);
    const spin = new THREE.Object3D();
    spin.position.x = 0;
    spin.name = `${pname}-spin`;
    for (const part of wheel.parts) {
      const mesh = new THREE.Mesh(part.geometry, cloneCarMaterial(part.material, hi));
      mesh.scale.setScalar(k);
      mesh.castShadow = hi;
      mesh.receiveShadow = true;
      spin.add(mesh);
    }
    pivot.add(spin);
    nodes.set(pname, pivot);
    group.add(pivot);
    wheels.push(spin);
    allPivots.push(pivot);
    if (corner === 'fl' || corner === 'fr') {
      frontPivots.push(pivot);
      frontWheels.push(spin);
    }
  }

  // Light overlays: the fresh paint replaces the baked lamp colour, so add
  // small HDR lenses at the real model's nose and tail.
  const headLights: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];
  const headMat = new THREE.MeshBasicMaterial({ color: 0xeaf4ff });
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x8a0d1c });
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 0.32, 0.06, 0.035), headMat);
    hl.position.set(side * halfWidth * 0.6, height * 0.55, halfLen + 0.018);
    group.add(hl);
    headLights.push(hl);
    nameNode(side < 0 ? 'light-head-l' : 'light-head-r', hl);
    const bl = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 0.4, 0.065, 0.035), brakeMat);
    bl.position.set(side * halfWidth * 0.58, height * 0.66, -halfLen - 0.018);
    group.add(bl);
    brakeLights.push(bl);
    nameNode(side < 0 ? 'light-brake-l' : 'light-brake-r', bl);
  }
  const thirdBrake = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 0.52, 0.035, 0.03), brakeMat);
  thirdBrake.position.set(0, height * 0.58, -halfLen - 0.018);
  group.add(thirdBrake);
  brakeLights.push(thirdBrake);
  nameNode('light-brake-center', thirdBrake);

  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(halfWidth * 2.1, halfLen * 2.05),
    new THREE.MeshBasicMaterial({
      color: spec.bodyColor, transparent: true, opacity: 0.035,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.03;
  nameNode('glow', glow);
  group.add(glow);

  group.traverse((obj) => { obj.frustumCulled = true; });
  return {
    group, wheels, frontWheels, frontPivots, allPivots,
    brakeLights, headLights, glow,
    exportSpec: buildCarExport(spec), nodes,
  };
}
