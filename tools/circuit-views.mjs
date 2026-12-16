/** Reproduce the race views and the six-angle VIPR inspection from a production build.
 * npm run build && node tools/circuit-views.mjs [output-directory]
 */
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';

const out = process.argv[2] || 'screenshots';
await access('dist/index.html');
await mkdir(out, { recursive: true });

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const errors = [];
  for (const [trackId, carId, ticks, views] of [
    ['costa-aurora', 'vipr', 57, ['chase', 'cockpit', 0, 45, 90, 180, 225, 270]],
    ['alpine-pass', 'titan', 39, ['cockpit', 'chase']],
    ['harbor-loop', 'bolide', 93, ['chase']],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 650 } });
    page.setDefaultTimeout(90000);
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__game?.state === 'menu');
    await page.evaluate(({ trackId, carId }) => {
      const game = window.__game;
      if (!game.renderer) throw new Error('WebGL2 required for 3D captures');
      game.renderer.setAnimationLoop(null);
      game.applyQuality('high', true);
      game.startRace({ trackId, carId, difficulty: 'pro', laps: 2 });
    }, { trackId, carId });
    await page.waitForFunction(() => window.__game.state === 'countdown');
    await page.evaluate(count => {
      const game = window.__game;
      game.countdown = .001;
      game.updateRace(1 / 60, 1 / 60);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
      for (let tick = 0; tick < count; tick++) game.updateRace(1 / 60, 1 / 60);
      if (game.playerCar.speedKmh < 1 || game.cars.length !== 8) throw new Error('Expected a moving eight-car grid');
    }, ticks);

    for (const view of views) {
      await page.evaluate(view => {
        const game = window.__game;
        if (typeof view === 'string') {
          game.rig.setMode(view);
          game.updateRace(.001, .001);
        } else {
          // Inspect the same frozen pose without competitors obscuring the body.
          game.rig.setMode('chase');
          const car = game.playerCar;
          for (const rival of game.cars) if (rival !== car) rival.group.removeFromParent();
          if (game.particles) game.particles.points.visible = false;
          document.getElementById('hud').style.display = 'none';
          const a = view * Math.PI / 180;
          const camera = game.rig.camera;
          const target = car.position.clone();
          camera.position.copy(target)
            .addScaledVector(car.forward(), 6 * Math.cos(a))
            .addScaledVector(car.right(), 6 * Math.sin(a));
          camera.position.y += 1.65;
          camera.fov = 31;
          camera.updateProjectionMatrix();
          target.y += .62;
          camera.lookAt(target);
        }
        game.drawScene();
      }, view);
      const path = join(out, `${trackId}-${carId}-${view}.png`);
      await page.screenshot({ path });
      console.log(path);
    }
    await page.close();
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser?.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
