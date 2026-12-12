/**
 * 01.05 · Browser regression scenario for Apex Velocity.
 *
 * Two passes, both driven through the real UI and the real input path:
 *
 *  1. `openRace` + `checkShortRace` — WebGL renderer: menu → garage → circuit
 *     → race → gas → brake → pause → restart, frame and context health.
 *     Short enough for a software renderer (CI runners have no GPU).
 *  2. `finishRace` + `closeRace` — the game's own lite mode without WebGL2
 *     (same product path as low-end devices): a full two-lap race by the
 *     in-page autopilot, to the results screen and back to the menu.
 *
 * The game state is read through the debug handles the game already exposes
 * (`window.__game`, `window.__apexFrameStats`), so a check fails on state and
 * motion, not only on DOM.
 *
 * Faults prove a red run:
 *   - `button` — the START RACE button is replaced by a clone with no listener.
 *   - `render` — the WebGL context is force-lost during the race.
 */

const STATE_TIMEOUT = 90000;
export const DRIVE_WINDOW_MS = 110000;
export const DRIVE_TOTAL_MS = 420000;

const IGNORED_CONSOLE = /AudioContext|autoplay|user gesture|favicon|net::ERR_/i;

class StepFailure extends Error {}

function assert(condition, message) {
  if (!condition) throw new StepFailure(message);
}

async function step(session, name, fn, log) {
  const started = Date.now();
  const value = await fn();
  const ms = Date.now() - started;
  log(`${name} · ${ms} ms`);
  session.checks.push({ name, ms, detail: value === undefined ? '' : value });
  return value;
}

function attachIssueLog(page, issues) {
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (IGNORED_CONSOLE.test(text)) return;
    issues.push(`console: ${text}`);
  });
}

export function createSession(page, fault = 'none') {
  const session = { fault, checks: [], issues: [], results: null, frames: null, failure: null };
  attachIssueLog(page, session.issues);
  return session;
}

const gameState = (page) => page.evaluate(() => window.__game?.state ?? 'none');

async function waitState(page, expected, timeout = STATE_TIMEOUT) {
  await page.waitForFunction((want) => window.__game?.state === want, expected, {
    timeout,
    polling: 100,
  });
}

/** Wait for game time, not wall time: a software renderer runs slowly. */
async function waitGameMs(page, ms, timeout = 90000) {
  const before = await page.evaluate(() => window.__game?.race?.time ?? 0);
  await page.waitForFunction(
    ({ start, need }) => (window.__game?.race?.time ?? 0) >= start + need,
    { start: before, need: ms },
    { timeout, polling: 100 },
  );
  return before;
}

/**
 * Send a key to the game's own window listener. Headless browser sessions do
 * not always deliver OS-level keys to a background tab, so the harness
 * dispatches the same KeyboardEvent the player generates.
 */
const pressKey = (page, code, down = true) =>
  page.evaluate(
    ([c, d]) => window.dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { code: c, bubbles: true })),
    [code, down],
  );

async function snapshot(page) {
  return page.evaluate(() => {
    const game = window.__game;
    const car = game?.playerCar;
    return {
      state: game?.state ?? 'none',
      speed: car ? car.speedKmh : 0,
      x: car ? car.position.x : 0,
      z: car ? car.position.z : 0,
      along: car?.projection?.along ?? 0,
      lap: game?.race?.player?.lap ?? 0,
      laps: game?.race?.laps ?? 0,
      raceTime: game?.race?.time ?? 0,
      position: game?.race?.player?.position ?? 0,
    };
  });
}

/**
 * In-page autopilot. It sends the same keyboard events a player does, so the
 * run exercises the real input path. It survives across Playwright calls
 * because the page keeps its state.
 */
export function installPilot(options) {
  const KEY = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', boost: 'ShiftLeft' };
  const held = {};
  const send = (name, on) => {
    if (!!held[name] === on) return;
    held[name] = on;
    window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: KEY[name], bubbles: true }));
  };
  const stop = () => {
    if (window.__apexPilotTimer) clearInterval(window.__apexPilotTimer);
    window.__apexPilotTimer = 0;
    for (const name of Object.keys(held)) send(name, false);
  };
  const state = { steerSign: 1, ticks: 0, maxSpeed: 0, laps: [], windowStart: Date.now(), windowAlong: null, resetAt: 0, error: null, log: [] };
  const started = Date.now();
  const tick = () => {
    try {
      const game = window.__game;
      const track = game?.track;
      const car = game?.playerCar;
      if (!game || !track || !car) return;
      if (Date.now() - started > options.budgetMs || game.state === 'menu') return stop();
      if (game.state !== 'racing') {
        for (const name of Object.keys(held)) send(name, false);
        if (game.state === 'finished') stop();
        return;
      }
      const n = track.sampleCount;
      const stepM = track.length / n;
      const speed = car.speedKmh / 3.6;
      const index = car.sampleIndex;
      const look = Math.max(3, Math.round((6 + speed * 0.6) / stepM));
      const goal = track.sampleAt(index + look).pos;
      const bearing = Math.atan2(goal.x - car.position.x, goal.z - car.position.z);
      const err = Math.atan2(Math.sin(bearing - car.yaw), Math.cos(bearing - car.yaw));
      let curvature = 0;
      const ahead = Math.max(6, Math.round((10 + speed * 1.8) / stepM));
      for (let k = 1; k <= ahead; k += 1) curvature += Math.abs(track.sampleAt(index + k).curvature);
      curvature /= ahead;
      const safeSpeed = Math.sqrt(11 / (curvature + 1e-5));

      state.ticks += 1;
      state.maxSpeed = Math.max(state.maxSpeed, speed);
      const lap = game.race?.player?.lap ?? 0;
      if (!state.laps.length || state.laps[state.laps.length - 1].lap !== lap) {
        state.laps.push({ lap, ms: Math.round(game.race?.time ?? 0) });
      }
      const along = car.projection?.along ?? 0;
      if (state.windowAlong === null) state.windowAlong = along;
      if (Date.now() - state.windowStart > 15000) {
        const moved = Math.abs(along - state.windowAlong);
        if (moved < 25 && Math.abs(err) > 0.05) {
          state.steerSign *= -1;
          state.log.push(`flipped steering after ${moved.toFixed(1)} m`);
        }
        state.windowStart = Date.now();
        state.windowAlong = along;
      }

      const correction = err * state.steerSign;
      send('left', correction > 0.045);
      send('right', correction < -0.045);
      const braking = speed > safeSpeed * 0.92;
      send('down', braking);
      send('up', !braking);
      send('boost', !braking && curvature < 0.006 && speed > 20);

      if (speed < 2 && Date.now() - state.resetAt > 8000) {
        state.resetAt = Date.now();
        document.getElementById('touch-reset')?.click();
        state.log.push('reset onto the track');
      }
    } catch (error) {
      state.error = `${error.name}: ${error.message}`;
      stop();
    }
  };
  window.__apexPilotStop = stop;
  window.__apexPilotReport = () => ({ ...state, state: window.__game?.state ?? 'none' });
  window.__apexPilotTimer = setInterval(tick, 70);
  tick();
}

const pilotReport = (page) => page.evaluate(() => window.__apexPilotReport?.() ?? null);

/* ------------------------------------------------------------------ shared */

export async function bootAndStartRace(page, session, { fault = 'none', log = () => {} } = {}) {
  const url = session.url;
  try {
    await bootSteps(page, session, { fault, log });
    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

async function bootSteps(page, session, { fault, log }) {
  const url = session.url;

  await step(session, 'menu boots with a live game', async () => {
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction(() => !!window.__game && window.__game.state === 'menu', null, {
      timeout: 90000,
      polling: 100,
    });
    await page.waitForSelector('#screen-title.active');
    assert(await page.isVisible('#scene'), 'the scene canvas is missing');
    return await gameState(page);
  }, log);

  await step(session, 'garage opens and selects a car', async () => {
    await page.click('#screen-title [data-action="go-garage"]');
    await page.waitForSelector('#screen-garage.active');
    const cars = await page.locator('#car-list [data-car-id]').count();
    assert(cars >= 2, `expected at least 2 cars in the garage, found ${cars}`);
    const second = page.locator('#car-list [data-car-id]').nth(1);
    const carId = await second.getAttribute('data-car-id');
    await second.click();
    assert(await second.evaluate((node) => node.classList.contains('selected')), 'the clicked car is not selected');
    const name = (await page.textContent('#preview-name'))?.trim() ?? '';
    assert(name.length > 0, 'the preview name is empty');
    return `${carId} → ${name}`;
  }, log);

  await step(session, 'circuit list selects Costa Aurora and 2 laps', async () => {
    await page.click('#screen-garage [data-action="back-title"]');
    await page.waitForSelector('#screen-title.active');
    await page.click('#screen-title [data-action="go-tracks"]');
    await page.waitForSelector('#screen-tracks.active');
    const tracks = await page.locator('#track-grid [data-track-id]').count();
    assert(tracks >= 7, `expected 7 circuits, found ${tracks}`);
    await page.click('#track-grid [data-track-id="costa-aurora"]');
    assert(
      await page.locator('#track-grid [data-track-id="costa-aurora"]').evaluate((n) => n.classList.contains('selected')),
      'Costa Aurora is not selected',
    );
    await page.click('[data-laps="2"]');
    assert(await page.locator('[data-laps="2"]').evaluate((n) => n.classList.contains('active')), 'the 2-lap chip is not active');
    return `costa-aurora · ${tracks} circuits`;
  }, log);

  await step(session, 'deliberate button fault is applied', async () => {
    if (fault !== 'button') return 'no fault';
    const replaced = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-action="start-race"]')];
      for (const node of nodes) node.replaceWith(node.cloneNode(true));
      return nodes.length;
    });
    assert(replaced > 0, 'no start button to break');
    return `replaced ${replaced} start button clones without listeners`;
  }, log);

  await step(session, 'race starts from the circuit screen', async () => {
    await page.click('#screen-tracks [data-action="start-race"]');
    // A live button leaves the menu at once; a broken one never does. The
    // loading stage is short, so any post-menu state counts as started.
    let early = 'menu';
    try {
      await page.waitForFunction(
        () => window.__game?.state !== 'menu',
        null,
        { timeout: 15000, polling: 100 },
      );
      early = await gameState(page);
    } catch {
      throw new StepFailure('START RACE did not start the race: the button did nothing');
    }
    assert(['loading', 'countdown', 'racing'].includes(early), `unexpected state after start: ${early}`);
    await waitState(page, 'racing', 90000);
    assert(await page.isVisible('#hud'), 'the race HUD is hidden');
    const countdown = (await page.textContent('#countdown-number'))?.trim() ?? '';
    assert(countdown.length > 0, 'the countdown number is empty');
    return `menu → ${early} → racing`;
  }, log);
}

/* ------------------------------------------------------------- WebGL pass */

/** Movement while the WebGL renderer runs. */
export async function driveChecks(page, session, options = {}) {
  const { log = () => {} } = options;
  try {
    session.move = await step(session, 'gas changes speed and position', async () => {
      const before = await snapshot(page);
      await pressKey(page, 'ArrowUp');
      await page.waitForFunction(() => (window.__game?.playerCar?.speedKmh ?? 0) > 30, null, {
        timeout: 90000,
        polling: 100,
      });
      session.gasStart = await waitGameMs(page, 2500);
      await pressKey(page, 'ArrowUp', false);
      const after = await snapshot(page);
      const moved = Math.hypot(after.x - before.x, after.z - before.z);
      assert(after.speed > 30, `speed after gas is ${after.speed.toFixed(1)} km/h`);
      assert(moved > 15, `the car moved only ${moved.toFixed(1)} m`);
      assert(after.raceTime > before.raceTime, 'the race clock did not advance');
      return `${after.speed.toFixed(0)} km/h · ${moved.toFixed(1)} m`;
    }, log);

    await step(session, 'brake reduces speed', async () => {
      await pressKey(page, 'ArrowDown');
      const before = await snapshot(page);
      await waitGameMs(page, 2000);
      const held = await page.evaluate(() => window.__game?.input?.isDown?.('down') ?? null);
      await pressKey(page, 'ArrowDown', false);
      const after = await snapshot(page);
      assert(held === true, 'the brake key did not reach the input handler');
      assert(after.speed < before.speed - 6, `speed ${before.speed.toFixed(0)} → ${after.speed.toFixed(0)} km/h`);
      return `${before.speed.toFixed(0)} → ${after.speed.toFixed(0)} km/h`;
    }, log);
    session.ok = true;
    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

/** Pause, restart, and the optional render fault. */
export async function pauseRestartChecks(page, session, options = {}) {
  const { fault = 'none', log = () => {} } = options;
  try {
    await step(session, 'pause holds state and resume continues', async () => {
      await pressKey(page, 'Escape');
      await pressKey(page, 'Escape', false);
      await waitState(page, 'paused', 30000);
      await page.waitForSelector('#screen-pause.active');
      await page.click('#screen-pause [data-action="resume"]');
      await waitState(page, 'racing', 30000);
      return 'paused → racing';
    }, log);

    await step(session, 'restart starts a fresh race', async () => {
      await pressKey(page, 'Escape');
      await pressKey(page, 'Escape', false);
      await waitState(page, 'paused', 30000);
      await page.click('#screen-pause [data-action="restart"]');
      await waitState(page, 'countdown', 90000);
      await waitState(page, 'racing', 90000);
      const after = await snapshot(page);
      assert(after.raceTime < 10000, `race clock after restart is ${Math.round(after.raceTime)} ms`);
      assert(after.lap === 1, `lap after restart is ${after.lap}`);
      return `clock ${Math.round(after.raceTime)} ms · lap ${after.lap}`;
    }, log);

    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

/** Short WebGL pass in one call: boot, drive, pause, restart. */
export async function openRace(page, session, options = {}) {
  session.url = options.url ?? session.url;
  const first = await bootAndStartRace(page, session, options);
  if (!first.ok) return first;
  const loss = await renderFaultCheck(page, session, options);
  if (!loss.ok) return loss;
  const second = await driveChecks(page, session, options);
  if (!second.ok) return second;
  return pauseRestartChecks(page, session, options);
}

/** Render fault: force the WebGL context loss and confirm the report. */
export async function renderFaultCheck(page, session, options = {}) {
  const { fault = 'none', log = () => {} } = options;
  try {
    await step(session, 'deliberate render fault is applied', async () => {
      if (fault !== 'render') return 'no fault';
      const lost = await page.evaluate(() => {
        const canvas = document.getElementById('scene');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        const ext = gl?.getExtension('WEBGL_lose_context');
        if (!ext) return 'missing WEBGL_lose_context';
        ext.loseContext();
        return gl.isContextLost();
      });
      assert(lost === true, `the WebGL context did not report loss (${lost})`);
      return 'WebGL context forced lost';
    }, log);
    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

/** Frame health on the WebGL page, then quit to the menu. */
export async function checkShortRace(page, session, options = {}) {
  const { log = () => {} } = options;
  try {
    await step(session, 'frames and WebGL render without errors', async () => {
      const data = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const deltas = [];
            let last = performance.now();
            const canvas = document.getElementById('scene');
            const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
            const finish = () => {
              const sorted = [...deltas].sort((a, b) => a - b);
              resolve({
                count: deltas.length,
                median: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]) : 0,
                lost: gl ? gl.isContextLost() : null,
                mode: window.__apexFrameStats?.()?.rendererMode ?? 'none',
              });
            };
            const loop = () => {
              const now = performance.now();
              deltas.push(now - last);
              last = now;
              if (deltas.length < 12) requestAnimationFrame(loop);
              else finish();
            };
            requestAnimationFrame(loop);
            setTimeout(finish, 20000);
          }),
      );
      session.frames = data;
      assert(data.lost === false, 'the WebGL context is lost');
      assert(data.mode === 'webgl', `renderer mode is ${data.mode}`);
      assert(data.count >= 8, `only ${data.count} rendered frames in 20 s`);
      assert(data.median > 0 && data.median < 5000, `median frame is ${data.median} ms`);
      return `${data.mode} · ${data.count} frames · median ${data.median} ms`;
    }, log);

    await step(session, 'quit returns to the menu', async () => {
      await pressKey(page, 'Escape');
      await pressKey(page, 'Escape', false);
      await waitState(page, 'paused', 30000);
      await page.click('#screen-pause [data-action="quit"]');
      await waitState(page, 'menu', 30000);
      await page.waitForSelector('#screen-title.active');
      return 'menu';
    }, log);

    assert(session.issues.length === 0, `page errors: ${session.issues.slice(0, 3).join(' | ')}`);
    session.ok = true;
    session.failure = null;
    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

/* --------------------------------------------------------- full race pass */

/** Lite mode (no WebGL2): full two-lap race by the autopilot, in windows. */
export async function finishRace(page, session, options = {}) {
  const { url = 'about:blank', log = () => {} } = options;
  session.url = url;
  try {
    if (!session.raceStarted) {
      await bootSteps(page, session, { fault: 'none', log });
      session.move = await step(session, 'gas changes speed and position', async () => {
        const before = await snapshot(page);
        await pressKey(page, 'ArrowUp');
        await waitGameMs(page, 1500);
        await pressKey(page, 'ArrowUp', false);
        const after = await snapshot(page);
        const moved = Math.hypot(after.x - before.x, after.z - before.z);
        assert(after.speed > 20, `speed after gas is ${after.speed.toFixed(1)} km/h`);
        assert(moved > 10, `the car moved only ${moved.toFixed(1)} m`);
        return `${after.speed.toFixed(0)} km/h · ${moved.toFixed(1)} m`;
      }, log);
      await page.evaluate(installPilot, { budgetMs: DRIVE_TOTAL_MS });
      session.raceStarted = true;
    }

    const deadline = Date.now() + (options.budgetMs ?? DRIVE_WINDOW_MS);
    while (Date.now() < deadline) {
      const s = await pilotReport(page);
      if (!s) throw new StepFailure('the autopilot is not running');
      if (s.error) throw new StepFailure(`autopilot error: ${s.error}`);
      session.drive = s;
      if (s.state === 'finished') return { ok: true, done: true };
      if (s.state === 'menu') throw new StepFailure('the race left to the menu before the finish');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    session.ok = true;
    return { ok: true, done: false };
  } catch (error) {
    return { ...fail(session, error), done: false };
  }
}

/** Finish checks: results screen, race again, quit, lite-render health. */
export async function closeRace(page, session, options = {}) {
  const { log = () => {} } = options;
  try {
    await step(session, 'autopilot completes two laps', async () => {
      const s = session.drive ?? (await pilotReport(page));
      assert(s, 'no autopilot report');
      assert(s.state === 'finished', `race ended in state "${s.state}" (lap ${s.laps?.length ?? 0})`);
      assert(s.laps.length === 2, `expected 2 timed laps, found ${s.laps.length}`);
      return `${s.laps.length} laps · ${Math.round(s.maxSpeed * 3.6)} km/h max`;
    }, log);

    await step(session, 'results screen shows the race', async () => {
      await page.waitForSelector('#screen-results.active', { timeout: 30000 });
      const data = await page.evaluate(() => ({
        place: document.getElementById('result-place')?.textContent?.trim() ?? '',
        title: document.getElementById('result-title')?.textContent?.trim() ?? '',
        total: document.getElementById('result-total')?.textContent?.trim() ?? '',
        track: document.getElementById('result-track')?.textContent?.trim() ?? '',
        laps: document.querySelectorAll('#result-laps .lap-chip').length,
        rows: document.querySelectorAll('#result-table .result-row').length,
      }));
      assert(data.place.length > 0, 'the result place is empty');
      assert(/^\d+:\d\d\.\d\d?$/.test(data.total), `the total time is "${data.total}"`);
      assert(data.laps === 2, `expected 2 lap chips, found ${data.laps}`);
      assert(data.rows === 8, `expected 8 standings rows, found ${data.rows}`);
      session.results = data;
      return `${data.place} · ${data.total} · ${data.laps} laps`;
    }, log);

    await step(session, 'race again re-enters, then quit returns to the menu', async () => {
      await page.click('#results-again');
      await waitState(page, 'countdown', 90000);
      await waitState(page, 'racing', 90000);
      await pressKey(page, 'Escape');
      await pressKey(page, 'Escape', false);
      await waitState(page, 'paused', 30000);
      await page.click('#screen-pause [data-action="quit"]');
      await waitState(page, 'menu', 30000);
      await page.waitForSelector('#screen-title.active');
      assert((await gameState(page)) === 'menu', 'state after quit is not menu');
      return 'race again → racing → menu';
    }, log);

    await step(session, 'lite renderer keeps running', async () => {
      const data = await page.evaluate(() => ({
        mode: window.__apexFrameStats?.()?.rendererMode ?? 'none',
        state: window.__game?.state ?? 'none',
      }));
      session.frames = data;
      assert(data.mode === 'fallback-2d', `renderer mode is ${data.mode}`);
      return `${data.mode} · ${data.state}`;
    }, log);

    assert(session.issues.length === 0, `page errors: ${session.issues.slice(0, 3).join(' | ')}`);
    session.ok = true;
    session.failure = null;
    return { ok: true };
  } catch (error) {
    return fail(session, error);
  }
}

function fail(session, error) {
  session.ok = false;
  session.failure = error instanceof StepFailure ? error.message : `${error.name}: ${error.message}`;
  if (session.issues.length) session.failure += ` | ${session.issues.slice(0, 3).join(' | ')}`;
  return { ok: false, failure: session.failure };
}

export function finishReport(session, options = {}) {
  return {
    mode: options.mode ?? 'webgl',
    fault: options.fault ?? session.fault,
    url: session.url ?? options.url ?? '',
    ok: !!session.ok && !session.failure,
    failure: session.failure,
    checks: session.checks,
    issues: session.issues,
    results: session.results,
    frames: session.frames,
    drive: session.drive
      ? { ticks: session.drive.ticks, laps: session.drive.laps, maxSpeed: session.drive.maxSpeed, log: session.drive.log }
      : null,
  };
}

/** Whole WebGL pass in one call (CI). */
export async function runScenario(page, options = {}) {
  const session = createSession(page, options.fault ?? 'none');
  const first = await openRace(page, session, options);
  if (first.ok) await checkShortRace(page, session, options);
  return finishReport(session, { ...options, mode: 'webgl' });
}

/** Whole lite-mode race pass in one call (CI). */
export async function runRaceScenario(page, options = {}) {
  const session = createSession(page, 'none');
  const deadline = Date.now() + DRIVE_TOTAL_MS;
  let done = false;
  while (!done && Date.now() < deadline) {
    const outcome = await finishRace(page, session, { ...options, budgetMs: DRIVE_WINDOW_MS });
    if (outcome.failure) break;
    done = outcome.done;
  }
  if (done) await closeRace(page, session, options);
  else if (!session.failure) session.failure = 'race did not finish inside the drive budget';
  return finishReport(session, { ...options, mode: 'fallback' });
}

/** Mobile emulation pass: touch controls drive the car and pause works. */
export async function runMobileScenario(page, options = {}) {
  const { url = 'about:blank', log = () => {} } = options;
  const session = createSession(page, 'mobile');
  session.url = url;
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await step(session, 'touch device boots', async () => {
      await page.waitForFunction(() => !!window.__game && window.__game.state === 'menu', null, {
        timeout: 90000,
        polling: 100,
      });
      const touch = await page.evaluate(() => ({
        cls: document.documentElement.classList.contains('touch-device'),
        maxPoints: navigator.maxTouchPoints,
      }));
      assert(touch.maxPoints > 0, 'the emulated context has no touch points');
      assert(touch.cls, 'the touch-device class is missing');
      return `${touch.maxPoints} points`;
    }, log);

    await step(session, 'touch gas starts and moves the car', async () => {
      await page.click('[data-action="coast-event"]');
      await waitState(page, 'racing', 90000);
      await page.waitForSelector('#touch-controls:not(.hidden)');
      // Auto-gas hides the GAS button; every visible touch button must still
      // meet the 44 px target.
      const sizes = await page.evaluate(() =>
        [...document.querySelectorAll('#touch-controls [data-touch]')]
          .map((node) => {
            const box = node.getBoundingClientRect();
            return { touch: node.dataset.touch, w: box.width, h: box.height };
          })
          .filter((size) => size.w > 0),
      );
      assert(sizes.length >= 4, `expected visible touch buttons, found ${sizes.length}`);
      for (const size of sizes) {
        assert(Math.min(size.w, size.h) >= 44, `${size.touch} is ${Math.round(size.w)}x${Math.round(size.h)} px`);
      }
      const autoGas = await page.evaluate(() =>
        document.getElementById('touch-controls').classList.contains('automatic'),
      );
      const before = await snapshot(page);
      if (!autoGas) {
        await page.dispatchEvent('[data-touch="up"]', 'pointerdown', { pointerId: 1, pointerType: 'touch' });
        await waitGameMs(page, 1500);
        await page.dispatchEvent('[data-touch="up"]', 'pointerup', { pointerId: 1, pointerType: 'touch' });
      } else {
        await waitGameMs(page, 1500);
      }
      const after = await snapshot(page);
      const moved = Math.hypot(after.x - before.x, after.z - before.z);
      assert(after.speed > 10, `speed after touch gas is ${after.speed.toFixed(1)} km/h`);
      assert(moved > 5, `the car moved only ${moved.toFixed(1)} m`);

      // The brake touch proves the pointer path reaches the input handler.
      await page.dispatchEvent('[data-touch="down"]', 'pointerdown', { pointerId: 2, pointerType: 'touch' });
      const held = await page.evaluate(() => window.__game?.input?.isTouchDown?.('down') ?? null);
      await waitGameMs(page, 1500);
      await page.dispatchEvent('[data-touch="down"]', 'pointerup', { pointerId: 2, pointerType: 'touch' });
      const braked = await snapshot(page);
      assert(held === true, 'the touch brake did not reach the input handler');
      assert(braked.speed < after.speed - 3, `touch brake: ${after.speed.toFixed(0)} → ${braked.speed.toFixed(0)} km/h`);
      return `${after.speed.toFixed(0)} km/h · ${moved.toFixed(1)} m · brake → ${braked.speed.toFixed(0)}`;
    }, log);

    await step(session, 'touch pause and resume', async () => {
      await page.click('#touch-pause');
      await waitState(page, 'paused', 30000);
      await page.waitForSelector('#screen-pause.active');
      await page.click('#screen-pause [data-action="resume"]');
      await waitState(page, 'racing', 30000);
      return 'paused → racing';
    }, log);

    await step(session, 'quit returns to the menu', async () => {
      await page.click('#touch-pause');
      await waitState(page, 'paused', 30000);
      await page.click('#screen-pause [data-action="quit"]');
      await waitState(page, 'menu', 30000);
      await page.waitForSelector('#screen-title.active');
      return 'menu';
    }, log);

    assert(session.issues.length === 0, `page errors: ${session.issues.slice(0, 3).join(' | ')}`);
    session.ok = true;
    return finishReport(session, { ...options, mode: 'mobile' });
  } catch (error) {
    fail(session, error);
    return finishReport(session, { ...options, mode: 'mobile' });
  }
}
