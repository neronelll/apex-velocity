/** Entry point: boot the game and handle fatal WebGL failures. */

import './styles/main.css';
import { Game } from './core/Game';

function boot(): void {
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas) {
    showFatal('The game canvas is missing from the page.');
    return;
  }

  try {
    new Game(canvas);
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
  box.style.position = 'absolute';
  box.style.left = '50%';
  box.style.top = '50%';
  box.style.transform = 'translate(-50%, -50%)';
  box.innerHTML = `<h2>UNABLE TO START</h2><p style="color:#8290a3;text-align:center">${message}</p>`;
  app.appendChild(box);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
