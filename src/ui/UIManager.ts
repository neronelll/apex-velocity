/** Menu screens, garage preview renderer, circuit select and results. */

import * as THREE from 'three';
import type { CarSpec, Difficulty, RaceConfig } from '../types';
import { CARS, getCar, carScore } from '../data/cars';
import { TRACKS, getTrack } from '../data/tracks';
import type { SaveStore } from '../utils/storage';
import type { AudioEngine } from '../core/Audio';
import { Track } from '../world/Track';
import { createCarModel, type CarModel } from '../entities/CarModel';
import { Minimap, outlineCache } from './Minimap';
import { formatShortTime, ordinal } from '../utils/math';
import { describeAssistProfile } from '../core/Driving';
import { t as tr, type Lang } from './strings';
import { renderTrialResultBlock, trialResultTitle, type TrialResultSummary } from './TrialViews';

const PAINT_COLORS = [0x0085e8, 0xe30c25, 0xc6ff2e, 0xff2e63, 0x00f0ff, 0xffb02e, 0x9d6bff, 0x2ee6a8, 0xf2f5f7, 0x2f3cff];
import type { RaceManager, Racer } from '../systems/RaceManager';

export type ScreenName =
  | 'title'
  | 'garage'
  | 'tracks'
  | 'help'
  | 'career'
  | 'shop'
  | 'events'
  | 'profile'
  | 'settings'
  | 'pause'
  | 'results'
  | 'loading'
  | 'countdown';

/**
 * 11.01 navigation: a location stack. Every screen opens with
 * `navigateTo`, which remembers where the player came from;
 * `goBack` returns there without resetting the selection.
 * Transient race screens (pause/results/loading/countdown) are
 * never pushed onto the stack.
 */
export const NAV_SCREENS: ScreenName[] = [
  'title', 'garage', 'tracks', 'help', 'career', 'shop', 'events', 'profile', 'settings',
];

export type NavParent = Record<ScreenName, ScreenName | null>;

/** Default parent when the stack is empty (e.g. a fresh load). */
export const NAV_PARENT: NavParent = {
  title: null,
  garage: 'title',
  tracks: 'title',
  help: 'title',
  career: 'title',
  shop: 'career',
  events: 'title',
  profile: 'title',
  settings: 'title',
  pause: null,
  results: null,
  loading: null,
  countdown: null,
};

export interface RaceReward {
  money: number;
  points: number;
  career: boolean;
  bestLap: boolean;
  assists?: string;
  fullAssists?: boolean;
  ratedWin?: boolean;
  /** Damage/maintenance settlement for the event (31.05). */
  maintenance?: { bill: number; charged: number; carried: number; label: string };
  /** Apex Trials result summary (medal, targets, pay-out, streak). */
  trial?: TrialResultSummary;
}

export interface UIActions {
  startRace: (config: RaceConfig) => void;
  resume: () => void;
  restart: () => void;
  quit: () => void;
  toGarage: () => void;
  openCareer: () => void;
  startCareerStage: () => void;
  newCareer: () => void;
  openShop: () => void;
  closeShop: () => void;
  changeCar: () => void;
  continueCareer: () => void;
  carPicked: () => void;
  startTimeTrial: (config: RaceConfig) => void;
  openProfile: () => void;
  openSettings: () => void;
  /** Apex Trials hub (title tile). Optional so older test doubles keep working. */
  openEvents?: () => void;
}

export interface Selection {
  carId: string;
  trackId: string;
  difficulty: Difficulty;
  laps: number;
}

export class UIManager {
  private save: SaveStore;
  private audio: AudioEngine;
  private actions: UIActions;

  readonly selection: Selection;

  private screens: Record<ScreenName, HTMLElement> = {} as Record<ScreenName, HTMLElement>;
  /** 11.01: navigation stack of menu screens (oldest first, current last). */
  private navStack: ScreenName[] = [];
  private carList = document.getElementById('car-list') as HTMLElement;
  private trackGrid = document.getElementById('track-grid') as HTMLElement;
  private previewName = document.getElementById('preview-name') as HTMLElement;
  private previewClass = document.getElementById('preview-class') as HTMLElement;
  private previewStats = document.getElementById('preview-stats') as HTMLElement;
  private garageTrackName = document.getElementById('garage-track-name') as HTMLElement;
  private tracksCarName = document.getElementById('tracks-car-name') as HTMLElement;
  private countdownNumber = document.getElementById('countdown-number') as HTMLElement;
  private soundIcon = document.getElementById('sound-icon') as HTMLElement;
  private loadingText = document.getElementById('loading-text') as HTMLElement;
  private saveStatus = document.getElementById('save-status') as HTMLElement;
  /** 34.04 UI language; Game sets it from the save/device locale. */
  private lang: Lang = 'en';
  private saveWarnFailed = false;

  // ---- preview 3D stage ----
  private previewRenderer: THREE.WebGLRenderer | null = null;
  private previewScene = new THREE.Scene();
  private previewCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  private previewCar: CarModel | null = null;
  private previewYaw = 0.7;
  private previewTime = 0;

  private trackCache = new Map<string, Track>();

  constructor(save: SaveStore, audio: AudioEngine, actions: UIActions) {
    this.save = save;
    this.audio = audio;
    this.actions = actions;
    this.selection = {
      carId: save.data.lastCar,
      trackId: save.data.lastTrack,
      difficulty: save.data.difficulty,
      laps: save.data.laps,
    };
    if (!CARS.some((c) => c.id === this.selection.carId)) this.selection.carId = CARS[0].id;
    if (!TRACKS.some((t) => t.id === this.selection.trackId)) this.selection.trackId = TRACKS[0].id;
  }

  init(): void {
    const names: ScreenName[] = [
      'title',
      'garage',
      'tracks',
      'help',
      'career',
      'shop',
      'events',
      'profile',
      'settings',
      'pause',
      'results',
      'loading',
      'countdown',
    ];
    for (const name of names) {
      const node = document.getElementById(`screen-${name}`);
      if (node) this.screens[name] = node;
    }

    this.buildCarList();
    this.buildTrackGrid();
    this.initPreview();
    this.bindButtons();
    this.bindSettings();
    this.updateSoundIcon();
    this.refreshSaveStatus();
    this.selectCar(this.selection.carId, false);
    this.selectTrack(this.selection.trackId, false);
    this.setDifficulty(this.selection.difficulty, false);
    this.setLaps(this.selection.laps, false);
  }

  // ---------------------------------------------------------------- screens
  show(name: ScreenName): void {
    for (const key of Object.keys(this.screens)) {
      this.screens[key as ScreenName].classList.toggle('active', key === name);
    }
  }

  /** Current menu screen, or null while a race screen is shown. */
  get currentScreen(): ScreenName | null {
    for (const key of Object.keys(this.screens)) {
      if (this.screens[key as ScreenName].classList.contains('active')) return key as ScreenName;
    }
    return null;
  }

  /** Location stack copy (menu screens only). */
  get navigationStack(): ScreenName[] {
    return [...this.navStack];
  }

  /** Screen Back returns to, or null at the root. */
  get backTarget(): ScreenName | null {
    if (this.navStack.length < 2) return null;
    return this.navStack[this.navStack.length - 2];
  }

  /**
   * Navigate to a menu screen, remembering the origin. Opening a
   * screen already on the stack pops back to it (no dupes), so
   * Back always lands on the expected previous screen.
   */
  navigateTo(name: ScreenName): void {
    if (!NAV_SCREENS.includes(name)) {
      this.show(name);
      return;
    }
    const at = this.navStack.indexOf(name);
    if (at >= 0) this.navStack.length = at + 1;
    else this.navStack.push(name);
    this.show(name);
    this.onScreenShown(name);
  }

  /** Go one step back; at the root stay on the title screen. */
  goBack(): void {
    if (this.navStack.length > 1) {
      this.navStack.pop();
      const target = this.navStack[this.navStack.length - 1];
      this.show(target);
      this.onScreenShown(target);
      return;
    }
    this.show('title');
    this.navStack = ['title'];
    this.onScreenShown('title');
  }

  /** Hook fired after a stack navigation (meta refreshes, save status). */
  private onScreenShown(name: ScreenName): void {
    if (name === 'garage' || name === 'tracks') this.updateGarageMeta();
    if (name === 'title') this.refreshSaveStatus();
  }

  /**
   * Entry points that bypass the buttons (career/shop/profile/
   * settings opened from Game) join the same stack.
   */
  syncNavigation(name: ScreenName): void {
    this.navigateTo(name);
  }

  hideAll(): void {
    for (const key of Object.keys(this.screens)) {
      this.screens[key as ScreenName].classList.remove('active');
    }
  }

  hideHudScreens(): void {
    this.screens.title.classList.remove('active');
    this.screens.garage.classList.remove('active');
    this.screens.tracks.classList.remove('active');
    this.screens.help.classList.remove('active');
    this.screens.career.classList.remove('active');
    this.screens.shop.classList.remove('active');
    this.screens.events.classList.remove('active');
    this.screens.profile.classList.remove('active');
    this.screens.settings.classList.remove('active');
    this.screens.results.classList.remove('active');
    this.screens.pause.classList.remove('active');
    this.screens.loading.classList.remove('active');
  }

  /** Update every money readout at once. */
  setMoney(amount: number): void {
    const text = String(Math.max(0, Math.round(amount)));
    for (const id of ['title-money', 'career-money', 'shop-money', 'events-money']) {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    }
  }

  get carSpec(): CarSpec {
    return getCar(this.selection.carId);
  }

  get config(): RaceConfig {
    return {
      trackId: this.selection.trackId,
      carId: this.selection.carId,
      laps: this.selection.laps,
      difficulty: this.selection.difficulty,
    };
  }

  showLoading(text?: string): void {
    const actual = text ?? tr(this.lang, 'buildingCircuit');
    this.loadingText.textContent = actual;
    this.show('loading');
  }

  hideLoading(): void {
    this.screens.loading.classList.remove('active');
  }

  // ---------------------------------------------------------------- binding
  private bindButtons(): void {
    document.querySelectorAll<HTMLElement>('[data-action]').forEach((node) => {
      node.addEventListener('click', () => {
        const action = node.dataset.action ?? '';
        this.audio.init();
        this.audio.uiClick();
        switch (action) {
          case 'coast-event':
            this.actions.startRace({ ...this.config, trackId: 'costa-aurora', laps: 2, career: false, timeTrial: false });
            break;
          case 'quick-race':
            this.actions.startRace(this.config);
            break;
          case 'start-race':
            this.actions.startRace(this.config);
            break;
          case 'go-garage':
            this.navigateTo('garage');
            break;
          case 'go-tracks':
            this.navigateTo('tracks');
            break;
          case 'go-help':
            this.navigateTo('help');
            break;
          case 'go-career':
            this.actions.openCareer();
            break;
          case 'go-events':
            this.actions.openEvents?.();
            break;
          case 'career-start':
            this.actions.startCareerStage();
            break;
          case 'career-shop':
            this.actions.openShop();
            break;
          case 'career-new':
            this.actions.newCareer();
            break;
          case 'shop-back':
            this.actions.closeShop();
            break;
          case 'shop-change-car':
            this.actions.changeCar();
            break;
          case 'results-continue':
            this.actions.continueCareer();
            break;
          case 'start-timetrial':
          case 'start-race-timetrial':
            this.actions.startTimeTrial({ ...this.config, timeTrial: true, career: false });
            break;
          case 'go-profile':
            this.actions.openProfile();
            break;
          case 'go-settings':
            this.actions.openSettings();
            break;
          case 'back-title':
            this.goBack();
            break;
          case 'resume':
            this.actions.resume();
            break;
          case 'restart':
            this.actions.restart();
            break;
          case 'quit':
            this.actions.quit();
            break;
          case 'to-garage':
            this.actions.toGarage();
            break;
          case 'toggle-sound': {
            const on = this.audio.toggleMute();
            this.updateSoundIcon(on);
            break;
          }
        }
      });
    });

    document.querySelectorAll<HTMLElement>('[data-difficulty]').forEach((node) => {
      node.addEventListener('click', () => {
        this.setDifficulty(node.dataset.difficulty as Difficulty, true);
      });
    });

    document.querySelectorAll<HTMLElement>('[data-laps]').forEach((node) => {
      node.addEventListener('click', () => {
        this.setLaps(Number(node.dataset.laps), true);
      });
    });
  }

  private bindSettings(): void {
    const volume = document.getElementById('volume-slider') as HTMLInputElement | null;
    if (volume) {
      volume.value = String(Math.round(this.save.data.volume * 100));
      volume.addEventListener('input', () => {
        const v = Number(volume.value) / 100;
        this.save.data.volume = v;
        this.audio.setVolume(v);
        this.save.save();
      });
    }
    const fx = document.getElementById('fx-toggle') as HTMLInputElement | null;
    if (fx) {
      fx.checked = this.save.data.fxEnabled;
      fx.addEventListener('change', () => {
        this.save.data.fxEnabled = fx.checked;
        this.save.save();
      });
    }
  }

  updateSoundIcon(on = this.audio.enabled): void {
    this.soundIcon.textContent = tr(this.lang, on ? 'soundOn' : 'soundOff');
  }

  /** 34.04: document language, settings/menu/play captions, paint label. */
  applyLang(lang: Lang): void {
    this.lang = lang;
    document.documentElement.lang = lang;
    const setText = (id: string, key: Parameters<typeof tr>[1]) => {
      const node = document.getElementById(id);
      if (node) node.textContent = tr(lang, key);
    };
    setText('set-lang-title', 'language');
    setText('set-lang-sub', 'languageSub');
    setText('set-effects-title', 'effectsIntensity');
    setText('set-effects-sub', 'effectsIntensitySub');
    setText('screen-settings-title', 'settings');
    setText('screen-events-title', 'trials');
    setText('trials-sub', 'trialsSub');
    setText('trials-history-title', 'trialsHistory');
    // Header back buttons: keep the arrow, swap the word.
    document.querySelectorAll<HTMLElement>('[data-action="back-title"]').forEach((n) => {
      n.textContent = n.textContent.includes('MENU') || n.textContent.includes('МЕНЮ')
        ? `\u25C0 ${tr(lang, 'menu')}` : `\u25C0 ${tr(lang, 'back')}`;
    });
    if (this.saveWarnFailed) this.storageWarning('', true);
    else this.refreshSaveStatus();
    this.updateSoundIcon();
    this.renderPaints(getCar(this.selection.carId));
  }

  private refreshSaveStatus(): void {
    this.setMoney(this.save.data.money);
    const entries = Object.entries(this.save.data.bestLaps);
    if (entries.length === 0) {
      this.saveStatus.textContent = this.lang === 'ru' ? 'ЛУЧШИЙ КРУГ — пока нет' : 'BEST LAP — none yet';
      return;
    }
    entries.sort((a, b) => a[1] - b[1]);
    const [trackId, time] = entries[0];
    const track = getTrack(trackId);
    this.saveStatus.textContent = `BEST LAP — ${formatShortTime(time)} @ ${track.name}`;
  }

  // ---------------------------------------------------------------- garage
  private buildCarList(): void {
    const sorted = [...CARS].sort((a, b) => carScore(b) - carScore(a));
    this.carList.innerHTML = sorted
      .map((car) => {
        const color = `#${car.bodyColor.toString(16).padStart(6, '0')}`;
        return `<div class="car-card" data-car-id="${car.id}">
          <div class="car-swatch" style="background:${color}"></div>
          <div class="car-card-info">
            <div class="car-card-name">${car.name}</div>
            <div class="car-card-class">${car.className.toUpperCase()}</div>
          </div>
          <div class="car-card-score">${carScore(car)}</div>
        </div>`;
      })
      .join('');

    this.carList.querySelectorAll<HTMLElement>('[data-car-id]').forEach((node) => {
      node.addEventListener('click', () => {
        this.audio.init();
        this.audio.uiClick();
        this.selectCar(node.dataset.carId as string, true);
      });
    });
  }

  selectCar(id: string, saveIt = true): void {
    this.selection.carId = id;
    const base = getCar(id);
    const spec = this.paintedSpec(base);
    this.carList.querySelectorAll<HTMLElement>('[data-car-id]').forEach((node) => {
      node.classList.toggle('selected', node.dataset.carId === id);
    });
    this.previewName.textContent = base.name;
    this.previewClass.textContent = `${base.className} class`;
    this.renderStats(base);
    this.renderPaints(base);
    this.updatePreviewCar(spec);
    if (saveIt) {
      this.save.data.lastCar = id;
      this.save.save();
      this.actions.carPicked();
    }
    this.updateGarageMeta();
  }

  private renderStats(spec: CarSpec): void {
    const rows: [string, number][] = [
      ['SPEED', spec.rating.speed],
      ['ACCEL', spec.rating.accel],
      ['HANDLING', spec.rating.handling],
      ['BRAKES', spec.rating.brakes],
    ];
    this.previewStats.innerHTML = rows
      .map(
        ([label, value]) => `<div class="stat">
          <div class="stat-head"><span>${label}</span><b>${value.toFixed(1)}</b></div>
          <div class="stat-track"><div class="stat-fill" style="width:${value * 10}%"></div></div>
        </div>`,
      )
      .join('');
  }

  /** Car spec with the player's chosen paint colour. */
  paintedSpec(car: CarSpec): CarSpec {
    return { ...car, bodyColor: this.save.paintFor(car.id, car.bodyColor) };
  }

  private renderPaints(car: CarSpec): void {
    const host = document.getElementById('paint-swatches');
    if (!host) return;
    const current = this.save.paintFor(car.id, car.bodyColor);
    host.innerHTML = PAINT_COLORS.map((color) => {
      const hex = `#${color.toString(16).padStart(6, '0')}`;
      return `<button class="swatch${color === current ? ' selected' : ''}" data-paint="${color}" style="background:${hex}" aria-label="${tr(this.lang, 'paintLabel')}"></button>`;
    }).join('');

    host.querySelectorAll<HTMLElement>('[data-paint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const color = Number(btn.dataset.paint);
        this.save.setPaint(car.id, color);
        this.audio.init();
        this.audio.uiClick();
        this.selectCar(car.id, false);
        const swatch = document.querySelector<HTMLElement>(`[data-car-id="${car.id}"] .car-swatch`);
        if (swatch) swatch.style.background = `#${color.toString(16).padStart(6, '0')}`;
      });
    });
  }

  /** One-line storage warning: the game continues locally, data at risk. */
  storageWarning(message: string, silent = false): void {
    this.saveWarnFailed = true;
    if (!silent && message) this.toast(tr(this.lang, 'saveWarning'), message, '⚠');
    const status = document.getElementById('save-status');
    if (status) status.textContent = tr(this.lang, 'saveUnavailable');
  }

  /** Short popup used for achievements and records. */
  toast(title: string, text: string, icon = '✓'): void {
    const host = document.getElementById('toasts');
    if (!host) return;
    const node = document.createElement('div');
    node.className = 'toast';
    node.innerHTML = `<div class="toast-icon">${icon}</div><div><div class="toast-title">${title}</div><div class="toast-text">${text}</div></div>`;
    host.appendChild(node);
    window.setTimeout(() => {
      node.classList.add('out');
      window.setTimeout(() => node.remove(), 380);
    }, 3200);
  }

  private updateGarageMeta(): void {
    const track = getTrack(this.selection.trackId);
    const car = getCar(this.selection.carId);
    this.garageTrackName.textContent = track.name;
    this.tracksCarName.textContent = car.name;
    const titleCar = document.getElementById('title-car');
    if (titleCar) titleCar.textContent = car.name;
    const titleTrack = document.getElementById('title-track');
    if (titleTrack) titleTrack.textContent = track.name;
    this.refreshAssistProfile();
  }

  /** Show the active assist profile on the pre-race screens (04.03). */
  refreshAssistProfile(): void {
    const text = describeAssistProfile(this.save.data.settings);
    for (const id of ['garage-assist-profile', 'tracks-assist-profile']) {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    }
  }

  private getTrackModel(id: string): Track {
    const cached = this.trackCache.get(id);
    if (cached) return cached;
    const track = new Track(getTrack(id));
    this.trackCache.set(id, track);
    return track;
  }

  // ---------------------------------------------------------------- tracks
  private buildTrackGrid(): void {
    this.trackGrid.innerHTML = TRACKS.map((spec) => {
      const track = this.getTrackModel(spec.id);
      const best = this.save.getBestLap(spec.id);
      const lengthKm = (track.length / 1000).toFixed(2);
      return `<div class="track-card" data-track-id="${spec.id}">
        <div class="track-thumb"><canvas data-thumb="${spec.id}"></canvas></div>
        <div class="track-info">
          <div class="track-name">${spec.name}</div>
          <div class="track-meta">
            <span>${lengthKm} KM</span>
            <span>${spec.width}M WIDE</span>
            <span class="best">${best ? formatShortTime(best) : '—'}</span>
          </div>
        </div>
      </div>`;
    }).join('');

    // Draw the outline thumbnails once layout is known.
    requestAnimationFrame(() => {
      const minimap = new Minimap(document.createElement('canvas'));
      for (const spec of TRACKS) {
        const canvas = this.trackGrid.querySelector<HTMLCanvasElement>(`[data-thumb="${spec.id}"]`);
        if (!canvas) continue;
        const track = this.getTrackModel(spec.id);
        const accent = `#${spec.theme.accentLight.toString(16).padStart(6, '0')}`;
        minimap.drawPreview(canvas, outlineCache(track), accent);
      }
    });

    this.trackGrid.querySelectorAll<HTMLElement>('[data-track-id]').forEach((node) => {
      node.addEventListener('click', () => {
        this.audio.init();
        this.audio.uiClick();
        this.selectTrack(node.dataset.trackId as string, true);
      });
    });
  }

  selectTrack(id: string, saveIt = true): void {
    this.selection.trackId = id;
    this.trackGrid.querySelectorAll<HTMLElement>('[data-track-id]').forEach((node) => {
      node.classList.toggle('selected', node.dataset.trackId === id);
    });
    if (saveIt) {
      this.save.data.lastTrack = id;
      this.save.save();
    }
    this.updateGarageMeta();
  }

  setDifficulty(diff: Difficulty, saveIt = true): void {
    this.selection.difficulty = diff;
    document.querySelectorAll<HTMLElement>('[data-difficulty]').forEach((node) => {
      node.classList.toggle('active', node.dataset.difficulty === diff);
    });
    if (saveIt) {
      this.save.data.difficulty = diff;
      this.save.save();
    }
  }

  setLaps(laps: number, saveIt = true): void {
    this.selection.laps = laps;
    document.querySelectorAll<HTMLElement>('[data-laps]').forEach((node) => {
      node.classList.toggle('active', Number(node.dataset.laps) === laps);
    });
    if (saveIt) {
      this.save.data.laps = laps;
      this.save.save();
    }
  }

  // ---------------------------------------------------------------- preview
  private initPreview(): void {
    const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    try {
      // A software-only race can still use the garage without a 3D preview.
      const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' });
      if (!context) return;
      this.previewRenderer = new THREE.WebGLRenderer({ canvas, context });
      this.previewRenderer.setClearColor(0x101b2c, 1);
      this.previewRenderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.previewRenderer.outputColorSpace = THREE.SRGBColorSpace;
      this.previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.previewRenderer.toneMappingExposure = 1.05;
    } catch {
      this.previewRenderer = null;
      return;
    }

    const scene = this.previewScene;
    scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x101820, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(4, 8, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x7ab8ff, 3.0);
    rim.position.set(-6, 3, -6);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffa761, 1.65);
    fill.position.set(3, 2, -8);
    scene.add(fill);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(11, 48),
      new THREE.MeshStandardMaterial({ color: 0x0a0e16, roughness: 0.38, metalness: 0.7 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    scene.add(floor);

    // Soft glow behind the car so the panel reads as a studio.

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 2.75, 64),
      new THREE.MeshBasicMaterial({ color: 0x7bd8ff, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    const grid = new THREE.GridHelper(18, 18, 0x1c2634, 0x121a24);
    grid.position.y = -0.01;
    scene.add(grid);

    this.previewCamera.position.set(4.6, 2.3, 5.2);
    this.previewCamera.lookAt(0, 0.7, 0);
  }

  private updatePreviewCar(spec: CarSpec): void {
    if (!this.previewRenderer) return;
    if (this.previewCar) {
      this.previewScene.remove(this.previewCar.group);
      this.previewCar.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    }
    const model = createCarModel(spec, { detail: 'high' });
    this.previewScene.add(model.group);
    this.previewCar = model;
    this.previewYaw = 0.7;
  }

  updatePreview(dt: number): void {
    if (!this.previewRenderer || !this.previewCar) return;
    if (!this.screens.garage.classList.contains('active')) return;

    const canvas = this.previewRenderer.domElement;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (canvas.width !== w * this.previewRenderer.getPixelRatio() || canvas.height !== h * this.previewRenderer.getPixelRatio()) {
      this.previewRenderer.setSize(w, h, false);
      this.previewCamera.aspect = w / h;
      this.previewCamera.updateProjectionMatrix();
    }

    this.previewTime += dt;
    this.previewYaw += dt * 0.28;
    const car = this.previewCar;
    car.group.rotation.y = this.previewYaw;
    const bob = Math.sin(this.previewTime * 1.4) * 0.012;
    car.group.position.y = bob;
    for (const ww of car.wheels) ww.rotation.x = this.previewTime * 0.6;

    const radius = 9.2;
    this.previewCamera.position.set(Math.sin(0.9) * radius, 2.85, Math.cos(0.9) * radius);
    this.previewCamera.lookAt(0, 0.55, 0);
    this.previewRenderer.render(this.previewScene, this.previewCamera);
  }

  // ---------------------------------------------------------------- countdown
  setCountdown(text: string, isGo = false): void {
    this.countdownNumber.textContent = text;
    this.countdownNumber.classList.toggle('go', isGo);
    this.countdownNumber.classList.remove('pulse');
    void this.countdownNumber.offsetWidth;
    this.countdownNumber.classList.add('pulse');
  }

  showCountdown(): void {
    this.show('countdown');
  }

  // ---------------------------------------------------------------- results
  showResults(race: RaceManager, player: Racer, newBest: boolean, reward?: RaceReward): void {
    const place = document.getElementById('result-place') as HTMLElement;
    const title = document.getElementById('result-title') as HTMLElement;
    const trackName = document.getElementById('result-track') as HTMLElement;
    const total = document.getElementById('result-total') as HTMLElement;
    const best = document.getElementById('result-best') as HTMLElement;
    const top = document.getElementById('result-top') as HTMLElement;
    const drift = document.getElementById('result-drift') as HTMLElement;
    const table = document.getElementById('result-table') as HTMLElement;
    const rewardBox = document.getElementById('result-reward') as HTMLElement;
    const trialBox = document.getElementById('result-trial') as HTMLElement | null;
    const continueBtn = document.getElementById('results-continue') as HTMLElement;
    const againBtn = document.getElementById('results-again') as HTMLElement;

    const solo = race.racers.length === 1;
    const trial = reward?.trial;
    if (trial) {
      place.textContent = trial.medal === 'none' ? '—' : trial.medal.toUpperCase();
      title.textContent = trialResultTitle(trial, this.lang);
      trackName.textContent = `${trial.name}${trial.daily ? ' · DAILY CHALLENGE' : ''}`;
    } else {
      place.textContent = solo ? 'TT' : ordinal(player.position);
      title.textContent = solo
        ? 'TIME ATTACK'
        : player.position === 1
          ? 'VICTORY'
          : player.position <= 3
            ? 'PODIUM FINISH'
            : 'RACE COMPLETE';
      trackName.textContent = `${race.track.spec.name} · ${race.laps} ${race.laps === 1 ? 'LAP' : 'LAPS'}${solo ? '' : ` · ${race.difficulty.toUpperCase()}`}`;
    }
    total.textContent = formatShortTime(player.finishTime);
    best.textContent = player.bestLap ? formatShortTime(player.bestLap) + (newBest ? ' ★' : '') : '—';
    top.textContent = `${Math.round(player.car.topSpeedReached)} KM/H`;
    drift.textContent = player.car.bestDrift > 0 ? String(player.car.bestDrift) : '—';

    table.innerHTML = trial
      ? ''
      : race
          .standings()
          .map((r) => {
            const color = `#${r.color.toString(16).padStart(6, '0')}`;
            const time = r.finished ? formatShortTime(r.finishTime) : `+${race.gapToLeader(r).toFixed(1)}s`;
            return `<div class="result-row${r.isPlayer ? ' is-player' : ''}">
              <span class="r-pos">${r.position}</span>
              <span class="r-dot" style="background:${color};color:${color}"></span>
              <span class="r-name">${r.name}</span>
              <span class="r-time">${time}</span>
            </div>`;
          })
          .join('');
    table.style.display = trial ? 'none' : '';
    if (trialBox) trialBox.innerHTML = trial ? renderTrialResultBlock(trial, this.lang) : '';

    const lapsBox = document.getElementById('result-laps');
    if (lapsBox) {
      const best = player.bestLap;
      lapsBox.innerHTML = player.lapTimes
        .map(
          (t, i) =>
            `<span class="lap-chip${t === best ? ' best' : ''}">L${i + 1} ${formatShortTime(t)}</span>`,
        )
        .join('');
    }

    if (reward) {
      const maintenance = reward.maintenance;
      const maintenanceChip = maintenance && maintenance.bill > 0
        ? maintenance.charged > 0
          ? `<span class="partner-chip">${maintenance.label} −$${maintenance.charged}</span>`
          : `<span class="partner-chip">${maintenance.label} $${maintenance.bill} DUE</span>`
        : '';
      // Trial pay-out chips live inside the trial result block.
      rewardBox.innerHTML = trial ? '' : [
        `<span class="reward-chip">+$${reward.money}</span>`,
        reward.bestLap ? '<span class="reward-chip alt">BEST LAP +$150</span>' : '',
        reward.career ? `<span class="reward-chip alt">+${reward.points} PTS</span>` : '',
        reward.fullAssists ? '<span class="reward-chip alt">FULL ASSISTS</span>' : '',
        reward.ratedWin === false ? '<span class="partner-chip">UNRANKED FINISH</span>' : '',
        maintenanceChip,
        reward.assists ? `<span class="partner-chip">${reward.assists}</span>` : '',
      ]
        .filter(Boolean)
        .join('');
    } else {
      rewardBox.innerHTML = '';
    }

    continueBtn.classList.toggle('hidden', !reward?.career);
    againBtn.classList.toggle('hidden', !!reward?.career);

    this.show('results');
  }

  hideResults(): void {
    this.screens.results.classList.remove('active');
  }
}
