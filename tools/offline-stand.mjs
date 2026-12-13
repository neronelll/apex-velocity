/**
 * Airplane-mode stand for the offline core (35.01): loads the built
 * game in headless Chromium, waits for the service worker to control
 * the page, then blocks the network (route abort for everything
 * http(s)) and reloads — the menu must come back from cache and a
 * race must start. Usage: node tools/offline-stand.mjs [--keep-server]
 * Expects package playwright with a local chromium (CI supplies it).
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 41741;
const base = `http://127.0.0.1:${PORT}/`;
const out = { swControlled: false, offlineReload: false, menuVisible: false, raceStarted: false, errors: [] };

const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT)], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return true;
    await wait(400);
  }
  return false;
}

let browser;
try {
  const up = await until(async () => {
    try { return (await fetch(base)).ok; } catch { return false; }
  }, 20000);
  if (!up) throw new Error('preview server did not start');
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  page.on('pageerror', (e) => out.errors.push(String(e).slice(0, 200)));
  await page.goto(base, { waitUntil: 'networkidle', timeout: 60000 });
  out.swControlled = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return !!reg.active;
  });
  // Go offline: abort every http(s) request from now on.
  await page.route('http**/*', (route) => route.abort());
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => out.errors.push('reload: ' + String(e).slice(0, 120)));
  out.offlineReload = await until(async () => page.evaluate(() => !!document.querySelector('#screen-title.active')), 20000);
  out.menuVisible = out.offlineReload;
  if (out.offlineReload) {
    // Start a quick race from the title screen while offline.
    const clicked = await page.evaluate(() => {
      const btn = document.querySelector('[data-action="quick-race"]');
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (clicked) {
      out.raceStarted = await until(async () => page.evaluate(() => {
        const hud = document.querySelector('#hud');
        return !!hud && !hud.classList.contains('hidden');
      }), 30000);
    }
  }
} catch (e) {
  out.errors.push(String(e).slice(0, 300));
} finally {
  await browser?.close().catch(() => {});
  server.kill('SIGTERM');
}
console.log(JSON.stringify(out, null, 2));
const ok = out.swControlled && out.offlineReload && out.menuVisible && out.raceStarted;
process.exit(ok ? 0 : 1);
