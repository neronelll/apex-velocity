#!/usr/bin/env node
/**
 * 01.05 · Fast regression runner.
 *
 * Serves the production build and drives Chromium through the game:
 *
 *   node tools/regression.mjs                        # WebGL pass (short)
 *   node tools/regression.mjs --mode=fallback        # full two-lap race in lite mode
 *   node tools/regression.mjs --mode=mobile          # touch emulation pass
 *   node tools/regression.mjs --fault=button --expect=red
 *   node tools/regression.mjs --fault=render --expect=red
 *   node tools/regression.mjs --url=http://127.0.0.1:3000
 *
 * `--mode=fallback` blocks WebGL2 so the game uses its own lite renderer,
 * where the simulation runs in real time even on a software GPU. The full
 * two-lap race and the results screen are checked there.
 *
 * CHROMIUM_PATH points at a Chromium binary; without it Playwright's own
 * download is used.
 */

import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { runScenario, runRaceScenario, runMobileScenario } from './regression-scenario.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, ...value] = arg.replace(/^--/, '').split('=');
    return [key, value.join('=') || 'true'];
  }),
);

const mode = args.get('mode') ?? 'webgl';
const fault = args.get('fault') ?? 'none';
const expect = args.get('expect') ?? 'green';
const explicitUrl = args.get('url');
const out = args.get('out') ?? join(root, `docs/qa/01.05/run-${mode}${fault === 'none' ? '' : `-${fault}`}.json`);

if (!['webgl', 'fallback', 'mobile'].includes(mode)) {
  console.error(`Unknown mode "${mode}". Use webgl, fallback or mobile.`);
  process.exit(2);
}
if (!['none', 'button', 'render'].includes(fault)) {
  console.error(`Unknown fault "${fault}". Use none, button or render.`);
  process.exit(2);
}
if (!['green', 'red'].includes(expect)) {
  console.error(`Unknown expectation "${expect}". Use green or red.`);
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function serveDist() {
  try {
    await readFile(join(dist, 'index.html'));
  } catch {
    console.error('dist/index.html is missing. Run "npm run build" first.');
    process.exit(2);
  }
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent((request.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const file = join(dist, path === '/' ? 'index.html' : path);
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(200, { 'content-type': MIME['.html'] });
      response.end(await readFile(join(dist, 'index.html')));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

const started = Date.now();
const local = explicitUrl ? null : await serveDist();
const url = explicitUrl ?? local.url;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});

let report;
try {
  const context = await browser.newContext(
    mode === 'mobile'
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { viewport: { width: 640, height: 360 } },
  );
  if (mode === 'fallback') {
    await context.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
        return original.call(this, type, ...rest);
      };
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  const log = (line) => console.log(`  ${line}`);
  console.log(`${mode} regression · fault=${fault} · ${url}`);
  if (mode === 'mobile') report = await runMobileScenario(page, { url, log });
  else if (mode === 'fallback') report = await runRaceScenario(page, { url, log });
  else report = await runScenario(page, { url, fault, log });
  await context.close();
} finally {
  await browser.close();
  if (local) local.server.close();
}

report.durationMs = Date.now() - started;
report.expect = expect;
report.passed = expect === 'green' ? report.ok : !report.ok;

await mkdir(join(root, 'docs/qa/01.05'), { recursive: true });
await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);

if (report.ok) {
  const result = report.results ? ` · ${report.results.place} ${report.results.total}` : '';
  console.log(`GREEN in ${(report.durationMs / 1000).toFixed(1)} s${result}`);
} else {
  console.log(`RED after ${(report.durationMs / 1000).toFixed(1)} s: ${report.failure}`);
}

if (!report.passed) {
  console.error(expect === 'green' ? 'Regression run failed.' : 'Fault did not make the run red: the harness cannot detect it.');
  process.exit(1);
}
