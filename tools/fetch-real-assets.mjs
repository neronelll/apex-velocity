/**
 * Fetch the CC0 real-world asset set used by the True 3D graphics layer.
 * Sources: Poly Haven (polyhaven.com), Innerscene 3D Parts Library,
 * Grab3D (grab3d.com), Kenney Mini Characters and ambientCG Foam001.
 * Re-run to restore `public/assets/real/`; existing files are skipped.
 * Zip packs need the `unzip` command line tool.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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

/** Grab3D direct CC0 glTF models: key -> slug. */
const GRAB3D_MODELS = {
  cypress: 'cypress-tree',
  curb: 'curb-stripe-segment',
  skyscraper: 'skyscraper',
  officeTower: 'office-tower',
  highRise: 'high-rise-apartment',
  artDeco: 'art-deco-skyscraper',
  apartment: 'apartment-building',
  cityBlock: 'city-block-filler',
  warehouse: 'harbor-warehouse',
  villa: 'mediterranean-villa',
  beachHouse: 'beach-house',
  sailboat: 'sailboat',
  motorboat: 'motorboat',
  fishingBoat: 'fishing-boat',
  billboard: 'billboard',
  highwayBillboard: 'highway-billboard-blank',
  noticeBoard: 'notice-board',
  bannerPole: 'banner-pole',
  adColumn: 'advertising-column',
  sports: '1990s-sports-car',
  sedan: '1990s-sedan',
  hatchback: '1980s-hatchback',
  coupe: 'coupe',
};

// Kenney's own CDN blocks scripted downloads, so use the CC0 mirror of the same pack.
const KENNEY_URL = 'https://hydecogames.com/art/models/data/packs/kenney-mini-characters.zip';
const SPECTATORS = {
  spectatorA: 'character-male-a',
  spectatorB: 'character-female-a',
  spectatorC: 'character-male-b',
  spectatorD: 'character-female-b',
  spectatorE: 'character-male-c',
  spectatorF: 'character-female-c',
  spectatorG: 'character-male-d',
  spectatorH: 'character-female-d',
};
const FOAM_URL = 'https://ambientcg.com/get?file=Foam001_1K-JPG.zip';
const WATER_MAPS = {
  map: 'Foam001_1K-JPG_Color.jpg',
  normalMap: 'Foam001_1K-JPG_NormalGL.jpg',
  roughness: 'Foam001_1K-JPG_Roughness.jpg',
  opacity: 'Foam001_1K-JPG_Opacity.jpg',
};

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function download(url, rel, manifestPath) {
  const dest = path.join(ROOT, rel);
  if (existsSync(dest)) return { bytes: 0, cached: true };
  const buf = await fetchBuffer(url);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  manifestPath.push(rel);
  return { bytes: buf.length, cached: false };
}

async function extractZip(url) {
  const dir = mkdtempSync(path.join(tmpdir(), 'apex-real-'));
  const zip = path.join(dir, 'pack.zip');
  await writeFile(zip, await fetchBuffer(url));
  execFileSync('unzip', ['-q', '-o', zip, '-d', path.join(dir, 'out')]);
  return { dir, out: path.join(dir, 'out') };
}

async function copyExtracted(srcDir, fileName, rel, manifestPath) {
  const dest = path.join(ROOT, rel);
  if (existsSync(dest)) return 0;
  const from = path.join(srcDir, fileName);
  if (!existsSync(from)) throw new Error(`Missing ${fileName} in archive`);
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(from, dest);
  manifestPath.push(rel);
  return 1;
}

async function main() {
  const filesManifest = [];
  const manifest = {
    name: 'Apex Velocity — True 3D CC0 asset set',
    license: 'CC0 1.0 Universal (public domain)',
    sources: {
      'Poly Haven': 'https://polyhaven.com/license',
      Innerscene: 'https://www.innerscene.com/tools/library/terms',
      Grab3D: 'https://grab3d.com/',
      Kenney: 'https://kenney.nl/assets/mini-characters',
      ambientCG: 'https://ambientcg.com/view?id=Foam001',
    },
    hdri: {},
    textures: {},
    models: {},
    cars: {},
    water: {},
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

  for (const [key, slug] of Object.entries(GRAB3D_MODELS)) {
    const rel = `models/grab3d/${slug}.glb`;
    const url = `https://grab3d.com/dl/${slug}/${slug}.glb`;
    downloaded += (await download(url, rel, filesManifest)).bytes;
    if (key in { sports: 1, sedan: 1, hatchback: 1, coupe: 1 }) {
      manifest.cars[key] = { source: 'Grab3D', slug, file: rel };
    } else {
      manifest.models[key] = { source: 'Grab3D', slug, file: rel };
    }
    console.log('grab3d', key, slug);
  }

  // Kenney Mini Characters: skinned, animated CC0 spectators (GLB in the zip).
  const people = await extractZip(KENNEY_URL);
  try {
    const direct = path.join(people.out, 'Models', 'GLB format');
    const glbDir = existsSync(direct)
      ? direct
      : path.join(people.out, 'kenney-mini-characters', 'Models', 'GLB format');
    for (const [key, name] of Object.entries(SPECTATORS)) {
      const rel = `models/people/spectator-${key.slice(-1).toLowerCase()}.glb`;
      downloaded += (await copyExtracted(glbDir, `${name}.glb`, rel, filesManifest)) > 0 ? 1 : 0;
      manifest.models[key] = { source: 'Kenney', pack: 'Mini Characters', model: name, file: rel };
    }
  } finally {
    rmSync(people.dir, { recursive: true, force: true });
  }
  console.log('people', Object.keys(SPECTATORS).length);

  // ambientCG Foam001: scanned sea foam colour, normal, roughness and opacity.
  const foam = await extractZip(FOAM_URL);
  try {
    for (const [part, fileName] of Object.entries(WATER_MAPS)) {
      const rel = `tex/water/${part}.jpg`;
      downloaded += await copyExtracted(foam.out, fileName, rel, filesManifest);
      manifest.water[part] = { source: 'ambientCG', id: 'Foam001', file: rel };
    }
  } finally {
    rmSync(foam.dir, { recursive: true, force: true });
  }
  console.log('water Foam001');

  manifest.generated = new Date().toISOString();
  await writeFile(path.join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Downloaded ${(downloaded / 1048576).toFixed(2)} MB in ${filesManifest.length} new files.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
