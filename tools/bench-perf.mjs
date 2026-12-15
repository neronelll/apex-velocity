/**
 * Perf bench (owner request 2026-12-15: game must RUN faster, nothing shrunk).
 * Same-machine A/B: load-to-menu, CPU updateRace step, drawScene submit,
 * and live rAF deltas in a real race at high quality. Numbers are this
 * machine/Chromium (ANGLE Metal); phone numbers need physical devices.
 * Run after `npm run build`:  node tools/bench-perf.mjs [label]
 */
import { preview } from 'vite';
import { chromium } from 'playwright';

const label = process.argv[2] || 'run';
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});
const errors = [];
try {
  const dsf = Number(process.env.BENCH_DSF || 1);
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dsf });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  const tNav = Date.now();
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.state === 'menu');
  const loadMs = Date.now() - tNav;
  const bootTrace = await page.evaluate(() => window.__game.trace?.report?.() ?? null).catch(() => null);

  // Deterministic CPU/render benches with the loop stopped (capture pattern).
  await page.evaluate(() => {
    const game = window.__game;
    game.renderer.setAnimationLoop(null);
    game.applyQuality('high', true);
    game.startRace({ trackId: 'costa-aurora', carId: 'vipr', difficulty: 'pro', laps: 2, timeTrial: false });
  });
  await page.waitForFunction(() => window.__game.state === 'countdown');
  const cpu = await page.evaluate(() => {
    const game = window.__game;
    game.countdown = 0.001;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    for (let i = 0; i < 110; i++) game.updateRace(1 / 60, 1 / 60);
    game.drawScene();
    // CPU: 600 fixed steps (AI + physics + camera + fx updates).
    let t0 = performance.now();
    for (let i = 0; i < 600; i++) game.updateRace(1 / 60, 1 / 60);
    const simMs = (performance.now() - t0) / 600;
    // Render submit breakdown at full-speed nitro telemetry (blur branch on):
    // full post chain vs bloom off vs direct render vs direct minus shadow.
    const sim = game.playerCar.sim;
    sim.telemetry.speedKmh = 320;
    sim.telemetry.boostActive = true;
    const gl = game.renderer.getContext();
    const benchDraw = (n) => {
      gl.finish();
      const s = performance.now();
      for (let i = 0; i < n; i++) game.drawScene();
      gl.finish();
      return +((performance.now() - s) / n).toFixed(3);
    };
    const full = benchDraw(240);
    game.postfx.setBloomEnabled(false);
    const noBloom = benchDraw(240);
    game.postfx.setBloomEnabled(true);
    const q = game.quality;
    game.quality = 0; // drawScene then uses the plain renderer
    const direct = benchDraw(240);
    game.renderer.shadowMap.enabled = false;
    game.scene.traverse((o) => {
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; });
    });
    game.drawScene();
    const directNoShadow = benchDraw(240);
    game.quality = q;
    game.renderer.shadowMap.enabled = true;
    game.scene.traverse((o) => {
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; });
    });
    game.drawScene();
    const info = game.renderer.info;
    return {
      simMsPerStep: +simMs.toFixed(3),
      drawMs: { full, noBloom, direct, directNoShadow },
      calls: info.render.calls, triangles: info.render.triangles,
      geometries: info.memory.geometries, textures: info.memory.textures,
      pixelRatio: game.renderer.getPixelRatio(),
      buffer: [game.renderer.domElement.width, game.renderer.domElement.height],
      quality: game.quality,
      speedKmh: Math.round(game.playerCar.telemetry.speedKmh),
    };
  });
  if (process.env.BENCH_SHOT) {
    // Telemetry is forced to 320 km/h + nitro in the bench above: this frame
    // exercises the motion-blur + aberration branch of the grade shader.
    await page.screenshot({ path: process.env.BENCH_SHOT });
  }
  await page.close();

  // Live bench: real animation loop, rAF deltas through countdown + drive.
  const live = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: dsf });
  live.on('pageerror', (e) => errors.push(e.message));
  await live.goto(url);
  await live.waitForFunction(() => window.__game?.state === 'menu');
  const liveStats = await live.evaluate(() => new Promise((resolve) => {
    const game = window.__game;
    game.applyQuality('high', true);
    game.startRace({ trackId: 'costa-aurora', carId: 'vipr', difficulty: 'pro', laps: 2, timeTrial: false });
    game.countdown = 0.001;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    const deltas = [];
    let last = performance.now();
    const t0 = last;
    const loop = (now) => {
      deltas.push(now - last);
      last = now;
      if (now - t0 < 12000) requestAnimationFrame(loop);
      else {
        const drive = deltas.slice(240); // skip countdown/compile warm-up
        drive.sort((a, b) => a - b);
        const at = (p) => drive[Math.min(drive.length - 1, Math.floor(p * drive.length))] ?? 0;
        resolve({
          frames: drive.length,
          medianMs: +at(0.5).toFixed(2), p95Ms: +at(0.95).toFixed(2),
          fpsMedian: +(1000 / Math.max(0.01, at(0.5))).toFixed(1),
          speedKmh: Math.round(game.playerCar.telemetry.speedKmh),
          quality: game.quality,
        });
      }
    };
    requestAnimationFrame(loop);
  }));
  await live.close();

  console.log(JSON.stringify({ label, loadMs, bootTrace, cpu, live: liveStats, errors: errors.slice(0, 5) }, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
