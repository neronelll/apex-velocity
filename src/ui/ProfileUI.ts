/** Profile (stats, records, achievements) and the settings screen. */

import type { AudioEngine } from '../core/Audio';
import type { Achievements } from '../systems/Achievements';
import type { Progress } from '../systems/Progress';
import type { SaveStore } from '../utils/storage';
import type { GameSettings, QualityMode } from '../types';
import { ACHIEVEMENTS } from '../systems/Achievements';
import { TRACKS } from '../data/tracks';
import { formatShortTime } from '../utils/math';
import { assistProfileFor, ASSIST_PROFILES } from '../core/Driving';
import { resolveRuleset } from '../sim/Ruleset';
import type { RulesetId } from '../types';
import type { AssistProfile } from '../types';
import { effectsBand, t as tr, type Lang } from './strings';

export interface SettingsActions {
  volumeChanged: (v: number) => void;
  qualityChanged: (q: QualityMode) => void;
  settingsChanged: (s: GameSettings) => void;
  storageWarning?: (message: string) => void;
  /** Fired after any assist-related change so pre-race screens can refresh (04.03). */
  assistsChanged?: () => void;
}

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

function capitalize(v: string): string { return v.charAt(0).toUpperCase() + v.slice(1); }

export class ProfileUI {
  private statsEl = el('profile-stats');
  private recordsEl = el('profile-records');
  private achListEl = el('profile-ach-list');
  private achCountEl = el('profile-ach-count');
  private profileMoney = el('profile-money');

  private qualityChips = document.getElementById('set-quality');
  private volume = document.getElementById('set-volume') as HTMLInputElement | null;
  private volumeValue = document.getElementById('set-volume-value');
  private volumeEngine = document.getElementById('set-volume-engine') as HTMLInputElement | null;
  private volumeEngineValue = document.getElementById('set-volume-engine-value');
  private volumeAmbient = document.getElementById('set-volume-ambient') as HTMLInputElement | null;
  private volumeAmbientValue = document.getElementById('set-volume-ambient-value');
  private volumeUi = document.getElementById('set-volume-ui') as HTMLInputElement | null;
  private volumeUiValue = document.getElementById('set-volume-ui-value');
  private shakeToggle = document.getElementById('set-shake') as HTMLInputElement | null;
  private flashesToggle = document.getElementById('set-flashes') as HTMLInputElement | null;
  private vibrationToggle = document.getElementById('set-vibration') as HTMLInputElement | null;
  private fxToggle = document.getElementById('set-fx') as HTMLInputElement | null;
  private ghostToggle = document.getElementById('set-ghost') as HTMLInputElement | null;
  private fpsToggle = document.getElementById('set-fps') as HTMLInputElement | null;
  private infoEl = document.getElementById('set-info');
  private exportBtn = document.getElementById('profile-export') as HTMLButtonElement | null;
  private importInput = document.getElementById('profile-import') as HTMLInputElement | null;
  private backupNoteEl = document.getElementById('profile-backup-note');
  private langEl = document.getElementById('set-lang');
  private effectsSlider = document.getElementById('set-effects-intensity') as HTMLInputElement | null;
  private effectsValue = document.getElementById('set-effects-intensity-value');
  private lang: Lang = 'en';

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
    this.bindProfileBackup();
    const settings = this.save.data.settings;
    for (const key of ['autoGas','steeringAssist'] as const) {
      const toggle = document.getElementById(key) as HTMLInputElement;
      toggle.checked = settings[key];
      toggle.onchange = () => { settings[key] = toggle.checked; this.save.save(); this.actions.assistsChanged?.(); };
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
      this.actions.assistsChanged?.();
    });
    sync();

    // Assist profile preset (04.03): comfort / sport / pure limit the
    // correction and braking horizon; the individual toggles above stay
    // the source of truth for on/off and can be overridden by the preset.
    document.querySelectorAll<HTMLButtonElement>('[data-assist-profile]').forEach((chip) => {
      chip.onclick = () => {
        settings.assistProfile = chip.dataset.assistProfile as AssistProfile;
        this.save.save();
        this.syncAssistProfileChips();
        this.actions.assistsChanged?.();
      };
    });
    this.syncAssistProfileChips();

    // Event ruleset (31.04): arcade (drift/nitro/relaxed limits) vs circuit (strict limits/penalties).
    document.querySelectorAll<HTMLButtonElement>('[data-ruleset]').forEach((chip) => {
      chip.onclick = () => {
        settings.ruleset = chip.dataset.ruleset as RulesetId;
        this.save.save();
        this.syncRulesetChips();
        this.actions.settingsChanged({ ...this.save.data.settings });
      };
    });
    this.syncRulesetChips();

    // 34.04 language chips + effects intensity slider.
    this.syncLangChips();
    document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((chip) => {
      chip.onclick = () => {
        this.lang = chip.dataset.lang as Lang;
        settings.lang = this.lang;
        this.save.save();
        this.audio.uiClick();
        this.syncLangChips();
        this.actions.settingsChanged({ ...this.save.data.settings });
      };
    });
    if (this.effectsSlider) {
      this.effectsSlider.value = String(Math.round((settings.effectsIntensity ?? 1) * 100));
      this.syncEffectsLabel(settings.effectsIntensity ?? 1);
      this.effectsSlider.addEventListener('input', () => {
        const v = Number(this.effectsSlider!.value) / 100;
        settings.effectsIntensity = v;
        this.save.save();
        this.syncEffectsLabel(v);
        this.actions.settingsChanged({ ...this.save.data.settings });
      });
    }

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
    const bindChannel = (slider: HTMLInputElement | null, label: HTMLElement | null, key: 'volumeEngine' | 'volumeEnvironment' | 'volumeUi') => {
      if (!slider) return;
      slider.value = String(Math.round((settings[key] ?? 1) * 100));
      if (label) label.textContent = `${Math.round((settings[key] ?? 1) * 100)}%`;
      slider.addEventListener('input', () => {
        const v = Number(slider.value) / 100;
        settings[key] = v;
        this.save.save();
        this.actions.settingsChanged({ ...this.save.data.settings });
        if (label) label.textContent = `${Math.round(v * 100)}%`;
      });
    };
    bindChannel(this.volumeEngine, this.volumeEngineValue, 'volumeEngine');
    bindChannel(this.volumeAmbient, this.volumeAmbientValue, 'volumeEnvironment');
    bindChannel(this.volumeUi, this.volumeUiValue, 'volumeUi');
    const bindComfort = (toggle: HTMLInputElement | null, key: 'comfortShake' | 'comfortFlashes' | 'comfortVibration') => {
      if (!toggle) return;
      toggle.checked = settings[key] ?? true;
      toggle.addEventListener('change', () => {
        settings[key] = toggle.checked;
        this.audio.uiClick();
        this.actions.settingsChanged({ ...this.save.data.settings });
        this.save.save();
      });
    };
    bindComfort(this.shakeToggle, 'comfortShake');
    bindComfort(this.flashesToggle, 'comfortFlashes');
    bindComfort(this.vibrationToggle, 'comfortVibration');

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

  private bindProfileBackup(): void {
    if (this.exportBtn) {
      this.exportBtn.onclick = () => {
        try {
          const text = JSON.stringify(this.save.exportProfile(), null, 2);
          const blob = new Blob([text], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'apex-velocity-profile.json';
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(url);
          this.setBackupNote(tr(this.lang, 'profileExported'));
        } catch {
          this.setBackupNote(tr(this.lang, 'profileExportFailed'));
          this.actions.storageWarning?.('Profile export failed.');
        }
      };
    }
    if (this.importInput) {
      this.importInput.addEventListener('change', () => {
        const file = this.importInput?.files?.[0];
        if (!file) return;
        void file.text().then((text) => {
          try {
            const persisted = this.save.importProfile(text);
            this.setBackupNote(tr(this.lang, persisted ? 'profileImported' : 'profileImportedSession'));
          } catch {
            this.setBackupNote(tr(this.lang, 'profileImportInvalid'));
          }
        }).catch(() => this.setBackupNote('That file could not be read. Your current save was not changed.'));
        this.importInput!.value = '';
      });
    }
  }

  private setBackupNote(text: string): void {
    if (this.backupNoteEl) this.backupNoteEl.textContent = text;
  }

  renderSettings(): void {
    const s = this.save.data.settings;
    if (this.volume) this.volume.value = String(Math.round(this.save.data.volume * 100));
    if (this.volumeValue) this.volumeValue.textContent = `${Math.round(this.save.data.volume * 100)}%`;
    if (this.volumeEngine) { this.volumeEngine.value = String(Math.round((s.volumeEngine ?? 1) * 100)); if (this.volumeEngineValue) this.volumeEngineValue.textContent = `${Math.round((s.volumeEngine ?? 1) * 100)}%`; }
    if (this.volumeAmbient) { this.volumeAmbient.value = String(Math.round((s.volumeEnvironment ?? 1) * 100)); if (this.volumeAmbientValue) this.volumeAmbientValue.textContent = `${Math.round((s.volumeEnvironment ?? 1) * 100)}%`; }
    if (this.volumeUi) { this.volumeUi.value = String(Math.round((s.volumeUi ?? 1) * 100)); if (this.volumeUiValue) this.volumeUiValue.textContent = `${Math.round((s.volumeUi ?? 1) * 100)}%`; }
    if (this.shakeToggle) this.shakeToggle.checked = s.comfortShake ?? true;
    if (this.flashesToggle) this.flashesToggle.checked = s.comfortFlashes ?? true;
    if (this.vibrationToggle) this.vibrationToggle.checked = s.comfortVibration ?? true;
    this.markQuality(s.quality);
    if (this.fxToggle) this.fxToggle.checked = s.speedFx;
    if (this.ghostToggle) this.ghostToggle.checked = s.ghost;
    if (this.fpsToggle) this.fpsToggle.checked = s.showFps;
    if (this.infoEl) {
      this.infoEl.textContent = tr(this.lang, 'autoInfo');
    }
    this.syncLangChips();
    if (this.effectsSlider) this.effectsSlider.value = String(Math.round((s.effectsIntensity ?? 1) * 100));
    this.syncEffectsLabel(s.effectsIntensity ?? 1);
    this.syncAssistProfileChips();
    this.syncRulesetChips();
    const note = document.getElementById('set-assist-profile-note');
    if (note) {
      const p = assistProfileFor(s);
      const limits = ASSIST_PROFILES[p];
      note.textContent = `${p.toUpperCase()} · steering ${Math.round(limits.steeringCorrection * 100)}% · brake ${limits.brakeLateral}m/s²`;
    }
  }

  /** 34.04: reflect a language chosen elsewhere (Game owns apply). */
  setLang(lang: Lang): void {
    this.lang = lang;
    this.syncLangChips();
  }

  private syncLangChips(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((chip) => {
      const on = chip.dataset.lang === this.lang;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    });
  }

  private syncEffectsLabel(v: number): void {
    if (this.effectsValue) this.effectsValue.textContent = tr(this.lang, `effects${capitalize(effectsBand(v))}` as never);
  }

  private syncRulesetChips(): void {
    const active = resolveRuleset(this.save.data.settings.ruleset);
    document.querySelectorAll<HTMLButtonElement>('[data-ruleset]').forEach((chip) => {
      const on = chip.dataset.ruleset === active.id;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    });
    const note = document.getElementById('set-ruleset-note');
    if (note) {
      note.textContent = active.id === 'circuit'
        ? 'CIRCUIT · no nitro/handbrake, strict track limits, penalties & separate records.'
        : 'ARCADE · drift, nitro, all assists & relaxed limits.';
    }
  }

  private syncAssistProfileChips(): void {
    const active = assistProfileFor(this.save.data.settings);
    document.querySelectorAll<HTMLButtonElement>('[data-assist-profile]').forEach((chip) => {
      const on = chip.dataset.assistProfile === active;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', String(on));
    });
  }

  private markQuality(q: QualityMode): void {
    this.qualityChips?.querySelectorAll<HTMLElement>('[data-quality]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.quality === q);
    });
  }
}
