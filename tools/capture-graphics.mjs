import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';

const outDir = process.argv[2] || 'docs/qa/graphics-2026-12-15';
const prefix = process.argv[3] || 'before';
const only = (process.env.SCENES || 'menu,costa,tokyo,alpine,bolide').split(',');
await mkdir(outDir, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--use-angle=metal', '--ignore-gpu-blocklist'],
});
const errors = [];
const url = server.resolvedUrls.local[0];
async function openPage(viewport = { width: 1600, height: 900 }) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(90000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.state === 'menu');
  await page.waitForTimeout(1200);
  return page;
}
async function prepareRace(page, { trackId, carId, quality = 'high', ticks = 80, timeTrial = false, fixedTime = null }) {
  await page.evaluate(({ trackId, carId, quality }) => {
    const game = window.__game;
    game.renderer.setAnimationLoop(null);
    game.applyQuality(quality, true);
    game.startRace({ trackId, carId, difficulty: 'pro', laps: 2, timeTrial: false });
  }, { trackId, carId, quality });
  await page.waitForFunction(() => window.__game.state === 'countdown');
  await page.evaluate(({ ticks }) => {
    const game = window.__game;
    game.countdown = 0.001;
    game.updateRace(1 / 60, 1 / 60);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    for (let i = 0; i < ticks; i++) game.updateRace(1 / 60, 1 / 60);
    game.drawScene();
  }, { ticks });
}
try {
  // 1. Menu
  if (only.includes('menu')) {
    const page = await openPage();
    await page.screenshot({ path: join(outDir, `${prefix}-menu.png`) });
    await page.close();
  }
  // 2. Costa chase & cockpit
  if (only.includes('costa')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'costa-aurora', carId: 'vipr', ticks: 110 });
    await page.screenshot({ path: join(outDir, `${prefix}-costa-chase.png`) });
    await page.evaluate(() => {
      const game = window.__game;
      game.rig.setMode('cockpit');
      game.updateRace(0.001, 0.001);
      game.drawScene();
    });
    await page.screenshot({ path: join(outDir, `${prefix}-costa-cockpit.png`) });
    const stats = await page.evaluate(() => {
      const g = window.__game;
      const info = g.renderer.info;
      return {
        calls: info.render.calls, triangles: info.render.triangles,
        geometries: info.memory.geometries, textures: info.memory.textures,
        pixelRatio: g.renderer.getPixelRatio(),
        drawingBuffer: { width: g.renderer.domElement.width, height: g.renderer.domElement.height },
        quality: g.quality,
      };
    });
    console.log('costa stats', stats);
    await page.close();
  }
  // 3. Tokyo night wet chase
  if (only.includes('tokyo')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'tokyo-spiral', carId: 'zephyr', ticks: 110 });
    await page.screenshot({ path: join(outDir, `${prefix}-tokyo-chase.png`) });
    await page.close();
  }
  // 3b. Neon Bay night chase
  if (only.includes('neon')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'neon-bay', carId: 'nightowl', ticks: 110 });
    await page.screenshot({ path: join(outDir, `${prefix}-neon-chase.png`) });
    await page.close();
  }
  // 4. Alpine chase
  if (only.includes('alpine')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'alpine-pass', carId: 'titan', ticks: 100 });
    await page.screenshot({ path: join(outDir, `${prefix}-alpine-chase.png`) });
    await page.close();
  }
  // 4b. Canyon & Harbor & Salt chase
  for (const [key, trackId, carId] of [['canyon', 'canyon-run', 'kodiak'], ['harbor', 'harbor-loop', 'meridian'], ['salt', 'salt-flats', 'wasp']]) {
    if (!only.includes(key)) continue;
    const page = await openPage();
    await prepareRace(page, { trackId, carId, ticks: 100 });
    await page.screenshot({ path: join(outDir, `${prefix}-${key}-chase.png`) });
    await page.close();
  }
  // 5. Car beauty shots (Costa, frozen)
  if (only.includes('bolide')) {
    const carId = process.env.CAR_ID || 'bolide';
    const page = await openPage({ width: 1400, height: 900 });
    await prepareRace(page, { trackId: 'costa-aurora', carId, ticks: 40 });
    for (const [name, angle] of [['front34', 35], ['rear34', 145], ['side', 90]]) {
      await page.evaluate((angle) => {
        const game = window.__game;
        game.rig.setMode('chase');
        const car = game.playerCar;
        for (const rival of game.cars) if (rival !== car) rival.group.removeFromParent();
        if (game.particles) game.particles.points.visible = false;
        document.getElementById('hud').style.display = 'none';
        const a = angle * Math.PI / 180;
        const camera = game.rig.camera;
        const target = car.position.clone();
        camera.position.copy(target)
          .addScaledVector(car.forward(), 5.5 * Math.cos(a))
          .addScaledVector(car.right(), 5.5 * Math.sin(a));
        camera.position.y += 1.5;
        camera.fov = 32;
        camera.updateProjectionMatrix();
        target.y += 0.55;
        camera.lookAt(target);
        game.drawScene();
      }, angle);
      await page.screenshot({ path: join(outDir, `${prefix}-${carId}-${name}.png`) });
    }
    await page.close();
  }
  console.log('errors', errors);
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
