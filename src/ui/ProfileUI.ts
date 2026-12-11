/** Profile (stats, records, achievements) and the settings screen. */

import type { AudioEngine } from '../core/Audio';
import type { Achievements } from '../systems/Achievements';
import type { Progress } from '../systems/Progress';
import type { SaveStore } from '../utils/storage';
import type { GameSettings, QualityMode } from '../types';
import { ACHIEVEMENTS } from '../systems/Achievements';
import { TRACKS } from '../data/tracks';
import { formatShortTime } from '../utils/math';

export interface SettingsActions {
  volumeChanged: (v: number) => void;
  qualityChanged: (q: QualityMode) => void;
  settingsChanged: (s: GameSettings) => void;
}

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

export class ProfileUI {
  private statsEl = el('profile-stats');
  private recordsEl = el('profile-records');
  private achListEl = el('profile-ach-list');
  private achCountEl = el('profile-ach-count');
  private profileMoney = el('profile-money');

  private qualityChips = document.getElementById('set-quality');
  private volume = document.getElementById('set-volume') as HTMLInputElement | null;
  private volumeValue = document.getElementById('set-volume-value');
  private fxToggle = document.getElementById('set-fx') as HTMLInputElement | null;
  private ghostToggle = document.getElementById('set-ghost') as HTMLInputElement | null;
  private fpsToggle = document.getElementById('set-fps') as HTMLInputElement | null;
  private infoEl = document.getElementById('set-info');

  constructor(
    private save: SaveStore,
    private audio: AudioEngine,
    private progress: Progress,
    private achievements: Achievements,
    private actions: SettingsActions,
  ) {}

  // ------------------------------------------------------------ profile
  renderProfile(): void {
    const stats = this.save.data.stats;
    this.profileMoney.textContent = String(this.progress.money);

    const tiles: [string, string][] = [
      ['RACES', String(stats.races)],
      ['WINS', String(stats.wins)],
      ['PODIUMS', String(stats.podiums)],
      ['TOP SPEED', `${Math.round(stats.topSpeed)}`],
      ['DISTANCE', `${stats.distanceKm.toFixed(1)} KM`],
      ['PRICE MONEY', `$${Math.round(stats.earned)}`],
    ];
    this.statsEl.innerHTML = tiles
      .map(
        ([label, value]) => `<div class="stat-tile"><span class="label">${label}</span><b>${value}</b></div>`,
      )
      .join('');

    this.recordsEl.innerHTML = TRACKS.map((track) => {
      const best = this.save.getBestLap(track.id);
      const won = stats.tracksWon.includes(track.id);
      return `<div class="record-row">
        <span class="r-name">${track.name}${won ? ' ★' : ''}</span>
        <span class="r-time">${best ? formatShortTime(best) : '—'}</span>
      </div>`;
    }).join('');

    this.achListEl.innerHTML = ACHIEVEMENTS.map((def) => {
      const unlocked = this.achievements.has(def.id);
      return `<div class="ach-row${unlocked ? ' unlocked' : ''}">
        <div class="ach-icon">${unlocked ? def.icon : '?'}</div>
        <div class="ach-text">
          <div class="ach-name">${def.name}</div>
          <div class="ach-desc">${def.description}</div>
        </div>
      </div>`;
    }).join('');

    this.achCountEl.textContent = `${this.achievements.count} / ${ACHIEVEMENTS.length}`;
  }

  // ------------------------------------------------------------ settings
  bindSettings(): void {
    const settings = this.save.data.settings;
    for (const key of ['autoGas','steeringAssist'] as const) {
      const toggle = document.getElementById(key) as HTMLInputElement;
      toggle.checked = settings[key];
      toggle.onchange = () => { settings[key] = toggle.checked; this.save.save(); };
    }
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-assist]');
    const sync = () => buttons.forEach(b => {
      const active = b.dataset.assist === settings.brakeAssist;
      b.classList.toggle('active',active);
      b.setAttribute('aria-pressed',String(active));
    });
    buttons.forEach(b => b.onclick = () => {
      settings.brakeAssist = b.dataset.assist as GameSettings['brakeAssist'];
      this.save.save();
      sync();
    });
    sync();

    if (this.volume) {
      this.volume.value = String(Math.round(this.save.data.volume * 100));
      this.volume.addEventListener('input', () => {
        const v = Number(this.volume!.value) / 100;
        this.save.data.volume = v;
        this.save.save();
        this.actions.volumeChanged(v);
        if (this.volumeValue) this.volumeValue.textContent = `${Math.round(v * 100)}%`;
      });
    }

    if (this.qualityChips) {
      this.qualityChips.querySelectorAll<HTMLElement>('[data-quality]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const q = chip.dataset.quality as QualityMode;
          this.save.data.settings.quality = q;
          this.save.save();
          this.audio.uiClick();
          this.markQuality(q);
          this.actions.qualityChanged(q);
        });
      });
    }

    if (this.fxToggle) {
      this.fxToggle.addEventListener('change', () => {
        settings.speedFx = this.fxToggle!.checked;
        this.audio.uiClick();
        this.actions.settingsChanged({ ...this.save.data.settings });
        this.save.save();
      });
    }
    if (this.ghostToggle) {
      this.ghostToggle.addEventListener('change', () => {
        settings.ghost = this.ghostToggle!.checked;
        this.audio.uiClick();
        this.actions.settingsChanged({ ...this.save.data.settings });
        this.save.save();
      });
    }
    if (this.fpsToggle) {
      this.fpsToggle.addEventListener('change', () => {
        settings.showFps = this.fpsToggle!.checked;
        this.audio.uiClick();
        this.actions.settingsChanged({ ...this.save.data.settings });
        this.save.save();
      });
    }
  }

  renderSettings(): void {
    const s = this.save.data.settings;
    if (this.volume) this.volume.value = String(Math.round(this.save.data.volume * 100));
    if (this.volumeValue) this.volumeValue.textContent = `${Math.round(this.save.data.volume * 100)}%`;
    this.markQuality(s.quality);
    if (this.fxToggle) this.fxToggle.checked = s.speedFx;
    if (this.ghostToggle) this.ghostToggle.checked = s.ghost;
    if (this.fpsToggle) this.fpsToggle.checked = s.showFps;
    if (this.infoEl) {
      this.infoEl.textContent = 'AUTO drops shadows and particles when the frame rate falls.';
    }
  }

  private markQuality(q: QualityMode): void {
    this.qualityChips?.querySelectorAll<HTMLElement>('[data-quality]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.quality === q);
    });
  }
}
