/** Entry point: boot the game and handle fatal WebGL failures. */

import './styles/main.css';
import './styles/race.css';
import './styles/trials.css';
import { Game } from './core/Game';
import { registerOfflineCore } from './core/OfflineCache';
import { preloadRealAssets, realAssetSummary } from './world/RealAssets';
import { trace } from './systems/StartupTrace';
import pkg from '../package.json';

async function boot(): Promise<void> {
  void registerOfflineCore((pkg as { version: string }).version);
  trace.bootMark('navigation');
  trace.bootMark('boot');
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas) {
    showFatal('The game canvas is missing from the page.');
    return;
  }

  try {
    if (navigator.maxTouchPoints > 0) document.documentElement.classList.add('touch-device');
    // Real HDRIs, scanned PBR textures and glTF models load once before the
    // first scene is built, so the menu already shows the True 3D world.
    await preloadRealAssets();
    new Game(canvas);
    trace.bootMark('menu-ready');
    const env = (import.meta as { env?: { DEV?: boolean } }).env;
    if (env?.DEV) {
      (window as unknown as { __apexStartup: () => unknown }).__apexStartup = () => trace.report();
      (window as unknown as { __apexRealAssets?: unknown }).__apexRealAssets = realAssetSummary();
    }
  } catch (err) {
    console.error(err);
    showFatal('WebGL could not start. Try another browser or enable hardware acceleration.');
  }
}

function showFatal(message: string): void {
  const app = document.getElementById('app');
  if (!app) return;
  const box = document.createElement('div');
  box.className = 'modal';
  box.setAttribute('role', 'alert');
  box.style.position = 'absolute';
  box.style.zIndex = '60';
  box.style.left = '50%';
  box.style.top = '50%';
  box.style.transform = 'translate(-50%, -50%)';
  const title = document.createElement('h2');
  title.textContent = 'UNABLE TO START';
  const detail = document.createElement('p');
  detail.textContent = message;
  box.append(title, detail);
  app.appendChild(box);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
