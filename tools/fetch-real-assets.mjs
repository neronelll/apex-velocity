/**
 * Fetch the CC0 real-world asset set used by the True 3D graphics layer.
 * Sources: Poly Haven (polyhaven.com), Innerscene 3D Parts Library and Grab3D.
 * Re-run to restore `public/assets/real/`; existing files are skipped.
 */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve('public/assets/real');
const API = 'https://api.polyhaven.com';

const HDRIS = {
  coast: 'kloofendal_48d_partly_cloudy_puresky',
  mountain: 'kloofendal_38d_partly_cloudy_puresky',
  sunset: 'industrial_sunset_puresky',
  dusk: 'qwantani_dusk_2_puresky',
  overcast: 'kloofendal_overcast_puresky',
  night: 'qwantani_night_puresky',
  clear: 'kloofendal_43d_clear_puresky',
};

const TEXTURES = {
  asphalt: 'asphalt_track',
  grass: 'grass_ground',
  concrete: 'concrete_wall_001',
  rock: 'cliff_side',
};

const POLY_MODELS = {
  cliff: 'namaqualand_cliff_01',
  rock: 'rock_07',
  grass: 'grass_bermuda_01',
};

const GLB_MODELS = {
  pine: { url: 'https://www.innerscene.com/api/library/mature-scots-pine-tree-280307e1/download', file: 'trees/pine.glb' },
  spruce: { url: 'https://www.innerscene.com/api/library/mature-norway-spruce-tree-48c2566f/download', file: 'trees/spruce.glb' },
  palm: { url: 'https://www.innerscene.com/api/library/palm-detailed-a8777b8c/download', file: 'trees/palm.glb' },
  datepalm: { url: 'https://www.innerscene.com/api/library/mature-date-palm-tree-af8bdc6f/download', file: 'trees/datepalm.glb' },
  bush: { url: 'https://grab3d.com/dl/bush/bush.glb', file: 'props/bush.glb' },
};

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function download(url, rel, manifestPath) {
  const dest = path.join(ROOT, rel);
  if (existsSync(dest)) return { bytes: 0, cached: true };
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  manifestPath.push(rel);
  return { bytes: buf.length, cached: false };
}

async function main() {
  const filesManifest = [];
  const manifest = {
    name: 'Apex Velocity — True 3D CC0 asset set',
    license: 'CC0 1.0 Universal (public domain)',
    sources: {
      'Poly Haven': 'https://polyhaven.com/license',
      Innerscene: 'https://www.innerscene.com/tools/library/terms',
      Grab3D: 'https://grab3d.com/models/nature/bush',
    },
    hdri: {},
    textures: {},
    models: {},
  };
  let downloaded = 0;

  for (const [key, id] of Object.entries(HDRIS)) {
    const files = await getJson(`${API}/files/${id}`);
    const hdr = files.hdri?.['1k']?.hdr;
    if (!hdr) throw new Error(`No 1k HDR for ${id}`);
    const rel = `hdri/${key}.hdr`;
    downloaded += (await download(hdr.url, rel, filesManifest)).bytes;
    manifest.hdri[key] = { source: 'Poly Haven', id, file: rel };
    console.log('hdri', key, id);
  }

  for (const [key, id] of Object.entries(TEXTURES)) {
    const files = await getJson(`${API}/files/${id}`);
    const entry = { source: 'Poly Haven', id, files: {} };
    for (const [part, channels] of [['map', 'Diffuse'], ['normalMap', 'nor_gl'], ['arm', 'arm']]) {
      const file = files[channels]?.['1k']?.jpg;
      if (!file) throw new Error(`No 1k jpg ${channels} for ${id}`);
      const rel = `tex/${key}/${part}.jpg`;
      downloaded += (await download(file.url, rel, filesManifest)).bytes;
      entry.files[part] = rel;
    }
    manifest.textures[key] = entry;
    console.log('texture', key, id);
  }

  for (const [key, id] of Object.entries(POLY_MODELS)) {
    const files = await getJson(`${API}/files/${id}`);
    const gltf = files.gltf?.['1k']?.gltf;
    if (!gltf) throw new Error(`No 1k gltf for ${id}`);
    const base = `models/ph/${id}`;
    downloaded += (await download(gltf.url, `${base}/${id}.gltf`, filesManifest)).bytes;
    for (const [rel, info] of Object.entries(gltf.include ?? {})) {
      downloaded += (await download(info.url, `${base}/${rel}`, filesManifest)).bytes;
    }
    manifest.models[key] = { source: 'Poly Haven', id, file: `${base}/${id}.gltf` };
    console.log('model', key, id);
  }

  for (const [key, info] of Object.entries(GLB_MODELS)) {
    downloaded += (await download(info.url, `models/${info.file}`, filesManifest)).bytes;
    manifest.models[key] = {
      source: info.url.includes('innerscene') ? 'Innerscene' : 'Grab3D',
      file: `models/${info.file}`,
    };
    console.log('model', key, info.file);
  }

  manifest.generated = new Date().toISOString();
  await writeFile(path.join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Downloaded ${(downloaded / 1048576).toFixed(2)} MB in ${filesManifest.length} new files.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
