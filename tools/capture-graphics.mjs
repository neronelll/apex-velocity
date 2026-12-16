import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';

const outDir = process.argv[2] || 'docs/qa/graphics-2026-12-15';
const prefix = process.argv[3] || 'before';
const only = (process.env.SCENES || 'menu,costa,tokyo,alpine,bolide').split(',');
await mkdir(outDir, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const angle = process.env.ANGLE || (process.platform === 'darwin' ? 'metal' : 'swiftshader');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--use-angle=' + angle, ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : []), '--ignore-gpu-blocklist'],
});
const errors = [];
const url = server.resolvedUrls.local[0];
async function capture(page, name) {
  const jpg = process.env.FORMAT === 'jpg';
  const file = prefix + '-' + name + (jpg ? '.jpg' : '.png');
  await page.screenshot({ path: join(outDir, file), ...(jpg ? { quality: 92 } : {}) });
  console.log(file);
}
async function openPage(viewport = { width: 1600, height: 900 }) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(90000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.state === 'menu');
  if (only.includes('menu')) await page.waitForTimeout(1200);
  return page;
}
async function prepareRace(page, { trackId, carId, quality = 'high', ticks = 80 }) {
  await page.evaluate(({ trackId, carId, quality }) => {
    const game = window.__game;
    game.renderer.setAnimationLoop(null);
    game.applyQuality(quality, true);
    game.startRace({ trackId, carId, difficulty: 'pro', laps: 2, timeTrial: false });
  }, { trackId, carId, quality });
  await page.waitForFunction(() => window.__game.state === 'countdown');
  await page.evaluate(({ ticks }) => {
    const game = window.__game;
    // Accumulate all passes for a frame, including the scene before grading.
    game.renderer.info.autoReset = false;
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
    await capture(page, `menu`);
    await page.close();
  }
  // 2. Costa chase & cockpit
  if (only.includes('costa')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'costa-aurora', carId: 'vipr', ticks: 110 });
    await capture(page, `costa-chase`);
    await page.evaluate(() => {
      const game = window.__game;
      game.renderer.info.reset();
      game.rig.setMode('cockpit');
      game.updateRace(0.001, 0.001);
      game.drawScene();
    });
    await capture(page, `costa-cockpit`);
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
    await capture(page, `tokyo-chase`);
    await page.close();
  }
  // 3b. Neon Bay night chase
  if (only.includes('neon')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'neon-bay', carId: 'nightowl', ticks: 110 });
    await capture(page, `neon-chase`);
    await page.close();
  }
  // 4. Alpine chase
  if (only.includes('alpine')) {
    const page = await openPage();
    await prepareRace(page, { trackId: 'alpine-pass', carId: 'titan', ticks: 100 });
    await capture(page, `alpine-chase`);
    await page.close();
  }
  // 4b. Canyon & Harbor & Salt chase
  for (const [key, trackId, carId] of [['canyon', 'canyon-run', 'kodiak'], ['harbor', 'harbor-loop', 'meridian'], ['salt', 'salt-flats', 'wasp'], ['azure', 'azure-coast', 'vipr']]) {
    if (!only.includes(key)) continue;
    const page = await openPage();
    await prepareRace(page, { trackId, carId, ticks: 100 });
    await capture(page, `${key}-chase`);
    await page.close();
  }
  // Road inspection from the entry of a tight bend on each layout.
  if (only.includes('bends')) {
    const page = await openPage({ width: 1280, height: 720 });
    await page.addStyleTag({ content: '#app > :not(#scene) { display:none !important }' });
    await page.evaluate(() => {
      const game = window.__game;
      game.renderer.setAnimationLoop(null);
      game.applyQuality('high', true);
    });
    for (const id of ['costa-aurora', 'canyon-run', 'alpine-pass', 'tokyo-spiral',
      'azure-coast', 'harbor-loop', 'salt-flats', 'neon-bay']) {
      if (process.env.BENDS && !process.env.BENDS.split(',').includes(id)) continue;
      const distance = await page.evaluate((id) => {
        const game = window.__game;
        const track = game.prepareTrack(id);
        const turn = track.samples.filter(p => p.dist > 165 && p.dist < track.length - 100)
          .reduce((a, b) => Math.abs(a.curvature) > Math.abs(b.curvature) ? a : b);
        const at = turn.dist - 19;
        const camera = game.rig.camera;
        camera.position.copy(track.positionAt(at, -Math.sign(turn.curvature) * track.halfWidth * .4));
        camera.position.y += 1.24;
        camera.fov = 58;
        camera.updateProjectionMatrix();
        const target = track.positionAt(turn.dist + 4);
        target.y += .68;
        camera.lookAt(target);
        game.env.update(track.positionAt(at), camera, .016, true);
        game.renderer.shadowMap.needsUpdate = true;
        game.drawScene();
        if (game.renderer.getContext().isContextLost()) throw new Error('lost context on ' + id);
        return Math.round(at);
      }, id);
      console.log(id, distance, 'm');
      await capture(page, id + '-bend');
    }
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
          .addScaledVector(car.forward(), 6.65 * Math.cos(a))
          .addScaledVector(car.right(), 6.65 * Math.sin(a));
        camera.position.y += 1.5;
        camera.fov = 32;
        camera.updateProjectionMatrix();
        target.y += 0.55;
        camera.lookAt(target);
        game.drawScene();
      }, angle);
      await capture(page, `${carId}-${name}`);
    }
    await page.close();
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
