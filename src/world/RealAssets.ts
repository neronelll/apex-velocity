/**
 * True 3D asset layer: CC0 photographic HDRIs, scanned PBR textures and real
 * glTF tree/rock models. Assets live in `public/assets/real/` and are fetched
 * once before the game boots (see tools/fetch-real-assets.mjs for provenance).
 *
 * In Node/Vitest (no window, no preload) every accessor returns null and the
 * old code-generated builders still work; in the browser the real assets take
 * over the sky, road/ground/concrete materials and trees/rocks.
 */
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrackTheme } from '../types';

export type RealTextureKey = 'asphalt' | 'grass' | 'concrete' | 'rock';
export type RealModelKey = 'pine' | 'spruce' | 'palm' | 'datepalm' | 'bush' | 'cliff' | 'rock' | 'grass';
export type RealHdriKey = 'coast' | 'mountain' | 'sunset' | 'dusk' | 'overcast' | 'night' | 'clear';

export interface RealTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  arm: THREE.Texture;
}

export interface RealModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface RealModelPrototype {
  parts: RealModelPart[];
  /** Size in metres after the base is moved to y = 0 and the centre to x/z = 0. */
  size: THREE.Vector3;
  triangles: number;
}

const BASE = './assets/real/';
const assetUrl = (rel: string): string => new URL(BASE + rel, document.baseURI).href;

const textures = new Map<RealTextureKey, RealTextureSet>();
const hdris = new Map<RealHdriKey, THREE.Texture>();
const models = new Map<RealModelKey, RealModelPrototype>();
let loading: Promise<void> | null = null;
let loaded = false;

const TEXTURE_FILES: Record<RealTextureKey, string> = {
  asphalt: 'tex/asphalt', grass: 'tex/grass', concrete: 'tex/concrete', rock: 'tex/rock',
};
const MODEL_FILES: Record<RealModelKey, string> = {
  pine: 'models/trees/pine.glb',
  spruce: 'models/trees/spruce.glb',
  palm: 'models/trees/palm.glb',
  datepalm: 'models/trees/datepalm.glb',
  bush: 'models/props/bush.glb',
  cliff: 'models/ph/namaqualand_cliff_01/namaqualand_cliff_01.gltf',
  rock: 'models/ph/rock_07/rock_07.gltf',
  grass: 'models/ph/grass_bermuda_01/grass_bermuda_01.gltf',
};
const HDRI_FILES: Record<RealHdriKey, string> = {
  coast: 'hdri/coast.hdr', mountain: 'hdri/mountain.hdr', sunset: 'hdri/sunset.hdr',
  dusk: 'hdri/dusk.hdr', overcast: 'hdri/overcast.hdr', night: 'hdri/night.hdr',
  clear: 'hdri/clear.hdr',
};

/** Texture tiling per surface in the game's world units (road UVs = 1 per 16 m). */
const REPEAT: Record<RealTextureKey, [number, number]> = {
  asphalt: [4, 4], grass: [2, 2], concrete: [2, 2], rock: [2, 2],
};

function configureTexture(tex: THREE.Texture, srgb: boolean, repeat: [number, number]): THREE.Texture {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.needsUpdate = true;
  return tex;
}

/** Merge a glTF scene into a few material groups and put the base at y = 0. */
function bakePrototype(source: THREE.Object3D): RealModelPrototype {
  source.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const materials = new Map<string, THREE.Material>();
  source.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const material = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.Material;
    if (!material) return;
    // One material instance per glTF material, so instanced parts share GPU state.
    const key = material.uuid;
    if (!materials.has(key)) materials.set(key, material);
    let geo = obj.geometry.clone();
    geo.applyMatrix4(obj.matrixWorld);
    // Keep only attributes every primitive has; mergeGeometries needs identical sets.
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (!geo.index) {
      const count = geo.getAttribute('position').count;
      const index = new Uint32Array(count);
      for (let i = 0; i < count; i++) index[i] = i;
      geo.setIndex(new THREE.BufferAttribute(index, 1));
    }
    geo.morphAttributes = {};
    const bucket = buckets.get(materials.get(key)!);
    if (bucket) bucket.push(geo);
    else buckets.set(materials.get(key)!, [geo]);
  });

  const box = new THREE.Box3();
  for (const list of buckets.values()) {
    for (const geo of list) {
      geo.computeBoundingBox();
      if (geo.boundingBox) box.union(geo.boundingBox);
    }
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const parts: RealModelPart[] = [];
  let triangles = 0;
  for (const [material, list] of buckets) {
    const merged = mergeGeometries(list, false);
    for (const geo of list) geo.dispose();
    if (!merged) continue;
    // Base sits on the ground, lateral centre at the origin.
    merged.translate(-center.x, -box.min.y, -center.z);
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const index = merged.getIndex();
    const position = merged.getAttribute('position');
    triangles += index ? index.count / 3 : position.count / 3;
    parts.push({ geometry: merged, material });
  }
  return { parts, size, triangles };
}

async function loadTextureSet(key: RealTextureKey): Promise<void> {
  const loader = new THREE.TextureLoader();
  const base = TEXTURE_FILES[key];
  const repeat = REPEAT[key];
  const [map, normalMap, arm] = await Promise.all([
    loader.loadAsync(assetUrl(`${base}/map.jpg`)),
    loader.loadAsync(assetUrl(`${base}/normalMap.jpg`)),
    loader.loadAsync(assetUrl(`${base}/arm.jpg`)),
  ]);
  configureTexture(map, true, repeat);
  configureTexture(normalMap, false, repeat);
  configureTexture(arm, false, repeat);
  textures.set(key, { map, normalMap, arm });
}

async function loadHdri(key: RealHdriKey): Promise<void> {
  const tex = await new RGBELoader().loadAsync(assetUrl(HDRI_FILES[key]));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.wrapS = THREE.RepeatWrapping;
  hdris.set(key, tex);
}

async function loadModel(key: RealModelKey): Promise<void> {
  const gltf = await new GLTFLoader().loadAsync(assetUrl(MODEL_FILES[key]));
  const proto = bakePrototype(gltf.scene);
  if (proto.parts.length) models.set(key, proto);
}

/**
 * Fetch every real asset once. Failures are per asset: a missing file simply
 * leaves that slot on the fallback path instead of breaking the boot.
 */
export function preloadRealAssets(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loading) return loading;
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof fetch === 'undefined') {
    loaded = true;
    return Promise.resolve();
  }
  const jobs: Promise<void>[] = [];
  for (const key of Object.keys(TEXTURE_FILES) as RealTextureKey[]) {
    jobs.push(loadTextureSet(key).catch((err) => { console.warn(`[real] texture ${key} unavailable`, err); }));
  }
  for (const key of Object.keys(HDRI_FILES) as RealHdriKey[]) {
    jobs.push(loadHdri(key).catch((err) => { console.warn(`[real] hdri ${key} unavailable`, err); }));
  }
  for (const key of Object.keys(MODEL_FILES) as RealModelKey[]) {
    jobs.push(loadModel(key).catch((err) => { console.warn(`[real] model ${key} unavailable`, err); }));
  }
  loading = Promise.all(jobs).then(() => { loaded = true; loading = null; });
  return loading;
}

export function realAssetSummary(): { textures: string[]; hdris: string[]; models: Record<string, { triangles: number; size: number[] }> } {
  const out: Record<string, { triangles: number; size: number[] }> = {};
  for (const [key, proto] of models) {
    out[key] = { triangles: Math.round(proto.triangles), size: proto.size.toArray().map((v) => +v.toFixed(2)) };
  }
  return { textures: [...textures.keys()], hdris: [...hdris.keys()], models: out };
}

export function realTextureSet(key: RealTextureKey): RealTextureSet | null {
  return textures.get(key) ?? null;
}

/** Real concrete diffuse map for walls and structures, when loaded. */
export function realConcreteTexture(): THREE.Texture | null {
  return textures.get('concrete')?.map ?? null;
}

export function realModel(key: RealModelKey): RealModelPrototype | null {
  return models.get(key) ?? null;
}

export function realModelsReady(): boolean {
  return models.size > 0;
}

/** Pick a real HDRI for a circuit's theme, or null before the preload ends. */
export function realHdriFor(theme: TrackTheme): THREE.Texture | null {
  let key: RealHdriKey;
  // Night wins over wet: Tokyo Spiral is a rainy night city, not a grey day.
  if (theme.night) key = 'night';
  else if (theme.wet) key = 'overcast';
  else if (theme.decor === 'coast') key = 'coast';
  else if (theme.decor === 'forest') key = 'mountain';
  else if (theme.decor === 'canyon') key = 'sunset';
  else if (theme.decor === 'harbor') key = 'dusk';
  else key = 'clear';
  return hdris.get(key) ?? null;
}

/** Yaw applied to the HDRI dome per theme so the sun sits near the light rig. */
export function hdriYaw(theme: TrackTheme): number {
  if (theme.night) return 0.4;
  if (theme.wet) return 2.4;
  switch (theme.decor) {
    case 'coast': return 1.1;
    case 'forest': return -0.8;
    case 'canyon': return 2.1;
    case 'harbor': return 0.7;
    default: return 0;
  }
}

/** Filter the HDRI into an IBL map for paint, glass, chrome and wet asphalt. */
export function hdriEnvironment(renderer: THREE.WebGLRenderer, hdri: THREE.Texture): THREE.WebGLRenderTarget {
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromEquirectangular(hdri);
  } finally {
    generator.dispose();
  }
}

export interface RealPlacement {
  position: THREE.Vector3;
  rotationY?: number;
  scale?: number | THREE.Vector3;
  tint?: number;
  tintAmount?: number;
}

/**
 * Draw many copies of a baked glTF prototype with one InstancedMesh per
 * material part. Returns the number of instances placed.
 */
export function placeRealModel(
  parent: THREE.Object3D,
  key: RealModelKey,
  placements: RealPlacement[],
  options: { name?: string; castShadow?: boolean; receiveShadow?: boolean } = {},
): number {
  const proto = models.get(key);
  if (!proto || !placements.length) return 0;
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const color = new THREE.Color();
  const group = new THREE.Group();
  group.name = options.name ?? `real-${key}`;
  for (const part of proto.parts) {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, placements.length);
    placements.forEach((p, i) => {
      pos.copy(p.position);
      euler.set(0, p.rotationY ?? 0, 0);
      quat.setFromEuler(euler);
      if (typeof p.scale === 'number') scale.setScalar(p.scale);
      else if (p.scale) scale.copy(p.scale);
      else scale.setScalar(1);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
      if (p.tint !== undefined) {
        const amount = p.tintAmount ?? 1;
        color.setHex(p.tint).lerp(new THREE.Color(1, 1, 1), 1 - amount);
        mesh.setColorAt(i, color);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = options.castShadow ?? true;
    mesh.receiveShadow = options.receiveShadow ?? true;
    mesh.frustumCulled = false;
    mesh.name = `${group.name}-${part.material.name || 'part'}`;
    group.add(mesh);
  }
  parent.add(group);
  return placements.length;
}
