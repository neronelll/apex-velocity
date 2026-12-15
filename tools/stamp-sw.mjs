/**
 * Stamp the built service worker with the versioned cache name and
 * the precache list (35.01). Runs after `vite build`: reads
 * dist/sw.js, collects hashed assets plus the shell, and writes the
 * stamped worker back. Idempotent — a second run re-stamps cleanly.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const cacheName = `apex-velocity-v1-${version}`;
const swPath = join(dist, 'sw.js');
if (!existsSync(swPath)) {
  console.error('stamp-sw: dist/sw.js missing — did the build copy public/?');
  process.exit(1);
}

const assetsDir = join(dist, 'assets');
const hashed = existsSync(assetsDir)
  ? readdirSync(assetsDir).map((f) => `./assets/${f}`)
  : [];
const precache = ['./', './index.html', './manifest.webmanifest', './sw.js', './icons/icon.svg', ...hashed];

let sw = readFileSync(swPath, 'utf8');
sw = sw.replace(/__APEX_CACHE_NAME__/, cacheName);
sw = sw.replace(/__APEX_PRECACHE__/, JSON.stringify(precache));
if (/__APEX_/.test(sw)) {
  console.error('stamp-sw: placeholders remain after stamping');
  process.exit(1);
}
writeFileSync(swPath, sw);
console.log(`stamp-sw: ${cacheName} precaches ${precache.length} entries`);
