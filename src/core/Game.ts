import { drawCoast } from './CoastView';

import { drawTop } from './TopView';
/** Game orchestrator: scenes, race lifecycle, effects and the main loop. */

import * as THREE from 'three';
import { Input } from './Input';
import { offlineUpdater } from './OfflineCache';
import { Driving, DriverActivity, describeAssistProfile, isFullAssist, updateDrafts } from './Driving';
import { AudioEngine, planAmbient } from './Audio';
import { SaveStore } from '../utils/storage';
import { CARS, RIVAL_COLORS, RIVAL_NAMES, getCar } from '../data/cars';
import { getTrack, TRACK_CATALOGUE_VERSION } from '../data/tracks';
import { Track } from '../world/Track';
import { buildCircuit, buildStartArch } from '../world/TrackBuilder';
import { buildTrackHints, setStartLightsGreen, setStartLightsOff, setStartLightsReds } from '../world/TrackHints';
import { circuitReflections, skyReflections } from '../world/Reflections';
import { hdriEnvironment, hdriYaw, realHdriFor } from '../world/RealAssets';
import { PostFX, gradeMoodFor } from '../world/PostFX';
import { ContactShadows } from '../world/ContactShadows';
import { updateRivalVisibility } from '../systems/RivalVisibility';
import { Environment, buildHeadlight } from '../world/Environment';
import { Cockpit } from '../entities/Cockpit';
import { Car, nextLodDetail } from '../entities/Car';
import { FixedStepClock, FIXED_STEP } from '../sim/FixedStep';
import { deriveSeed, rngFor } from '../sim/Streams';
import { RaceEventBus, type RaceEvent } from '../sim/RaceEvents';
import { RaceEventFeed } from '../sim/RaceEventFeed';
import { resolveCarContacts } from '../sim/Contact';
import { raceReward } from '../sim/RaceReward';
import { RacePayout, type PayoutSaveData } from '../sim/RacePayout';
import { buildRulesProfile, resolveRuleset, type EventRuleset } from '../sim/Ruleset';
import { settleMaintenance } from '../sim/Damage';
import { AIDriver } from '../entities/AIDriver';
import { ParticleSystem, PARTICLE_COLORS, PARTICLE_BUDGET_PER_CAR, PARTICLE_BUDGET_PLAYER, sprayActive } from '../systems/Particles';
import { CameraRig } from '../systems/CameraRig';
import { RaceManager, type Racer } from '../systems/RaceManager';
import { Progress } from '../systems/Progress';
import { Achievements } from '../systems/Achievements';
import { StartGate, trace } from '../systems/StartupTrace';
import { FrameStats } from '../systems/FrameStats';
import { SessionCounter } from './GameState';
import { SkidMarks, skidActive } from '../systems/SkidMarks';
import { GhostCar, GhostRecorder } from '../systems/Ghost';
import { HUD } from '../ui/HUD';
import { calibrateTilt, tiltSteer, type TiltCalibration } from './Tilt';
import {
  newTutorialState, skipTutorial, tickTutorial, tutorialFinished,
  type TutorialFacts, type TutorialState,
} from '../ui/Tutorial';
import { UIManager } from '../ui/UIManager';
import { resolveLang, t as tr, type Lang } from '../ui/strings';
import { CareerUI } from '../ui/CareerUI';
import { ProfileUI } from '../ui/ProfileUI';
import type { QualityMode, RaceConfig } from '../types';
import { clamp, formatShortTime, Rng } from '../utils/math';
import { CHAMPIONSHIP, CAREER_RIVALS } from '../data/championship';
import { BEST_LAP_BONUS, CAREER_STAGE_BONUS, moneyForPosition } from '../data/upgrades';
import { trialFromId, type TrialDef } from '../data/trials';
import { TrialRunner } from '../systems/TrialEngine';
import { TrialProgress } from '../systems/TrialProgress';
import { buildDailyTrial } from '../systems/DailyTrials';
import { TrialsUI } from '../ui/TrialsUI';
import { TrialHud } from '../ui/TrialHud';
import type { TrialResultSummary } from '../ui/TrialViews';

type GameState = 'menu' | 'loading' | 'countdown' | 'racing' | 'paused' | 'finished';

interface CarFx {
  smokeAccum: number;
  sparkAccum: number;
  lastImpact: number;
  /** 10.02: spray throttle, per car; wet roads only. */
  sprayAccum: number;
}

function disposeMeshes(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object instanceof THREE.InstancedMesh) object.dispose();
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
    }
  });
  geometries.forEach((geometry) => { if (!geometry.userData.sharedGeometry) geometry.dispose(); });
  materials.forEach((material) => material.dispose());
}

const LOD_DISPOSED = new WeakSet<THREE.Object3D>();

export class Game {
  private renderer?: THREE.WebGLRenderer;
  private postfx?: PostFX;
  private reflections?: THREE.WebGLRenderTarget;
  private topView?: CanvasRenderingContext2D;
  private cockpit?: Cockpit;
  private readonly contacts = new ContactShadows();
  private scene = new THREE.Scene();
  private rig: CameraRig;
  private input = new Input();
  private driving = new Driving();
  private driverActivity = new DriverActivity();
  private startGate = new StartGate();
  private frameStats = new FrameStats(240);
  private lastFrameDt = 1 / 60;
  /** Dev-only load profile: empty | solo | nohud | nofx (?profile=...). */
  private profileMode = new URLSearchParams(window.location.search).get('profile') ?? '';
  private sessions = new SessionCounter();
  private raceSession = 0;
  private dashElapsed = 0;
  private assistLabel = document.getElementById('assist-label');
  private audio = new AudioEngine();
  private save = new SaveStore();
  private progress = new Progress(this.save);
  private trialProgress = new TrialProgress(this.save);
  private ui: UIManager;
  private careerUI: CareerUI;
  private trialsUI: TrialsUI;
  private trialHud: TrialHud;
  private hud: HUD;
  private profileUI: ProfileUI;
  private achievements: Achievements;
  private raceConfig: RaceConfig | null = null;
  private returnToShop = false;
  /** Apex Trials: active definition, frame runner, lap result and settlement flag. */
  private activeTrial: TrialDef | null = null;
  private trialRunner: TrialRunner | null = null;
  private trialLapResult: boolean | null = null;
  private trialSettled = false;

  private skidMarks: SkidMarks | null = null;
  private skidState = new Map<Car, { l: THREE.Vector3; r: THREE.Vector3; has: boolean }>();
  private ghostCar: GhostCar | null = null;
  private ghostRec = new GhostRecorder();
  private speedLines: HTMLElement | null = null;
  private fpsEl: HTMLElement | null = null;
  private qualityMode: QualityMode = 'auto';
  private hudTick = 0;
  private wasBoostActive = false;

  private state: GameState = 'menu';
  private stateBeforePause: GameState = 'racing';

  private track: Track | null = null;
  private circuitGroup: THREE.Group | null = null;
  private env: Environment | null = null;
  private particles: ParticleSystem | null = null;

  private race: RaceManager | null = null;
  private racers: Racer[] = [];
  private playerCar: Car | null = null;
  private cars: Car[] = [];
  private lodTimers = new Map<Car, number>();
  private lodElapsed = 0;
  private fx = new Map<Car, CarFx>();

  private clock = new THREE.Clock();
  private fixed = new FixedStepClock();
  /** Race seed for the AI and grid streams. Fixed, so a race is repeatable. */
  private raceSeed = 20261211;
  /** Own stream for particles: never read by race logic. */
  private fxRng = rngFor(0x5eed, 'visual');
  /** Race events: queued by the sub-steps, drained once per frame. */
  private events = new RaceEventBus();
  private eventFeed = new RaceEventFeed(this.events);
  private payout = new RacePayout({
    load: () => ({
      money: this.save.data.money,
      races: this.save.data.races,
      wins: this.save.data.wins,
      earned: this.save.data.stats.earned,
      paidRaceIds: this.save.data.paidRaceIds,
      career: this.save.data.career ? structuredClone(this.save.data.career) : null,
    }),
    persist: (data: PayoutSaveData) => {
      this.save.data.money = data.money;
      this.save.data.races = data.races;
      this.save.data.wins = data.wins;
      this.save.data.stats.earned = data.earned;
      this.save.data.paidRaceIds = data.paidRaceIds;
      this.save.data.career = data.career;
      this.save.save();
    },
  });
  private eventLog: RaceEvent[] = [];
  private countdown = 0;
  private lastBeep = -1;
  private finishTimer = 0;
  private resultsShown = false;
  private bestBeforeRace = 0;
  private lapClean = true;
  private touchControls = document.getElementById('touch-controls');
  private showcaseCar: Car | null = null;
  private showcaseTrackId = '';
  private showcaseTimer = 0;
  private lastConfig: RaceConfig | null = null;
  private fxEnabled = true;
  private tmpVec = new THREE.Vector3();
  private tmpVec2 = new THREE.Vector3();
  private fxForward = new THREE.Vector3();
  private fxRight = new THREE.Vector3();
  private fxMid = new THREE.Vector3();
  /** Shadow map refresh cadence: alternate frames halves its GPU cost. */
  private shadowTick = 0;
  private photoMode = false;
  private quality = 3;
  private fpsAvg = 60;
  private qualityCooldown = 0;
  private stalledFrames = 0;
  /** First-lap tutorial (34.02): the step machine and its frame facts. */
  private tutorial: TutorialState = newTutorialState();
  private tutorialActive = false;
  private tutorialPrevPosition = 0;
  private tutorialDistanceM = 0;
  /** 34.04 UI language, resolved once from the save or the device. */
  private lang: Lang = 'en';
  /** 34.03 tilt calibration + last gamma; null gamma = no sensor yet. */
  private tiltCal: TiltCalibration = { neutralDeg: 0, fullLockDeg: 22, enabled: false };
  private tiltGamma: number | null = null;


  constructor(private canvas: HTMLCanvasElement) {
    if (canvas.getContext('webgl2', {antialias:true,powerPreference:'high-performance',alpha:true})) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Start at native resolution capped at 2: the quality ladder and the
    // frame-time watchdog lower it on weaker devices.
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The sun follows the car, but a one-frame shadow lag is invisible at
    // race speed. Update the shadow map every other frame (see drawScene).
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    // HDR post chain (Real Racing 3 look): bloom + grade + motion blur.
    // Created lazily after the scene/camera/rig exist; see ensurePostFX().
    this.postfx = undefined;

    } else {
      this.topView = canvas.getContext('2d') ?? undefined;
      if (!this.topView) throw new Error('Canvas unavailable');
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    this.rig = new CameraRig(window.innerWidth / window.innerHeight);
    // Restore the player's chosen view (10.01).
    if (this.save.data.settings.cameraMode) this.rig.setMode(this.save.data.settings.cameraMode);
    this.scene.add(this.rig.camera, this.contacts.mesh);
    if (this.renderer) {
      try {
        this.postfx = new PostFX(this.renderer, this.scene, this.rig.camera);
      } catch (err) {
        console.warn('PostFX unavailable, direct render:', err);
        this.postfx = undefined;
      }
    }

    this.ui = new UIManager(this.save, this.audio, {
      startRace: (config) => this.startRace(config),
      resume: () => this.resume(),
      restart: () => this.restart(),
      quit: () => this.quitToMenu(),
      toGarage: () => this.toGarage(),
      openCareer: () => this.openCareer(),
      startCareerStage: () => this.startCareerStage(),
      newCareer: () => this.careerUI.onNewCareerClick(),
      openShop: () => this.openShop(),
      closeShop: () => this.closeShop(),
      changeCar: () => this.changeCarFromShop(),
      continueCareer: () => this.continueCareer(),
      carPicked: () => this.onCarPicked(),
      startTimeTrial: (config) => this.startRace(config),
      openProfile: () => this.openProfile(),
      openSettings: () => this.openSettings(),
      openEvents: () => this.openTrials(),
    });
    this.ui.init();

    this.careerUI = new CareerUI(this.save, this.audio, this.progress, {
      startStage: () => this.startCareerStage(),
      newCareer: () => this.resetCareer(),
      openShop: () => this.openShop(),
      changeCar: () => this.changeCarFromShop(),
      closeShop: () => this.closeShop(),
      moneyChanged: (amount) => this.ui.setMoney(amount),
      startFirstCareer: () => this.startCareerStage(),
      purchase: (level: number) => this.achievements.check({ type: 'purchase', level }),
    });

    this.achievements = new Achievements(this.save, (def) => {
      this.ui.toast(tr(this.lang, 'achievement'), def.name, def.icon);
      this.audio.achievement();
    });

    this.profileUI = new ProfileUI(this.save, this.audio, this.progress, this.achievements, {
      volumeChanged: (v) => this.audio.setVolume(v),
      qualityChanged: (q) => this.applyQuality(q, true),
      settingsChanged: (s) => {
        this.fxEnabled = s.speedFx;
        this.syncFpsVisibility();
        this.applyLang(resolveLang(s.lang, navigator.language));
        // 10.05: comfort channels apply immediately.
        this.audio.setChannelVolumes(s.volumeEngine ?? 1, s.volumeEnvironment ?? 1, s.volumeUi ?? 1);
      },
      storageWarning: (message) => this.ui.storageWarning(message),
      assistsChanged: () => this.ui.refreshAssistProfile(),
    });
    this.save.onStorageWarning((warning) => this.ui.storageWarning(warning.message));
    this.profileUI.bindSettings();

    this.hud = new HUD();
    this.trialsUI = new TrialsUI(this.save, this.audio, this.trialProgress, {
      startTrial: (trial) => this.startTrial(trial),
      moneyChanged: (amount) => this.ui.setMoney(amount),
    });
    this.trialHud = new TrialHud();

    // Player input: keyboard, gamepad and the touch buttons. Without this
    // call the car only moves on assists (10.05 dropped it).
    this.input.attach(document.body);

    this.speedLines = document.getElementById('speed-lines');
    this.fpsEl = document.getElementById('hud-fps');
    this.ui.setMoney(this.progress.money);
    this.applySettings();

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('visibilitychange', () => {
      // 10.04: duck the audio when the tab hides; the game pauses
      // through the existing path (single pause, no double sound).
      this.audio.setHidden(document.hidden);
      if (document.hidden) this.pause();
    });
    const expert = document.querySelector<HTMLInputElement>('#expert-hud');
    if (expert) {
      expert.checked = !!this.save.data.settings.expertHud;
      expert.onchange = () => {
        this.save.data.settings.expertHud = expert.checked;
        this.hud.setExpert(expert.checked);
        this.save.save();
      };
    }
    document.getElementById('touch-pause')?.addEventListener('click', () => this.pause());
    document.getElementById('touch-camera')?.addEventListener('click', () => {
      if (this.state !== 'racing' && this.state !== 'countdown' && this.state !== 'finished') return;
      const mode = this.rig.cycle();
      this.save.data.settings.cameraMode = mode;
      this.save.save();
      this.hud.flash(mode.toUpperCase());
    });
    document.getElementById('touch-reset')?.addEventListener('click', () => {
      if (!this.playerCar || !this.track) return;
      if (this.state !== 'racing' && this.state !== 'finished') return;
      this.playerCar.resetToTrack(this.track);
      this.race?.applyRecoveryPenalty(0);
      this.lapClean = false;
      this.audio.click(400, 0.18, 0.14);
    });
    document.getElementById('touch-flip')?.addEventListener('click', () => {
      const layout = this.input.toggleTouchLayout();
      this.save.data.settings.touchLayout = layout;
      this.save.save();
      this.hud.flash(tr(this.lang, layout === 'mirrored' ? 'controlsMirrored' : 'controlsStandard'));
    });
    this.input.onTouchLayoutChange((layout) => {
      this.touchControls?.classList.toggle('mirrored', layout === 'mirrored');
    });
    // 34.03: restore the saved hand layout and tilt calibration.
    // Tilt is opt-in (sensor permission where required) and only
    // fills a neutral stick; buttons stay the main control.
    const savedLayout = this.save.data.settings.touchLayout;
    if (savedLayout === 'mirrored') this.input.setTouchLayout('mirrored');
    this.tiltCal = {
      neutralDeg: this.save.data.settings.tiltNeutralDeg ?? 0,
      fullLockDeg: this.save.data.settings.tiltFullLockDeg ?? 22,
      enabled: this.save.data.settings.tiltEnabled === true,
    };
    if (this.tiltCal.enabled && typeof window !== 'undefined' && 'addEventListener' in window) {
      window.addEventListener('deviceorientation', this.onTiltEvent);
    }

    this.buildShowcase(this.ui.selection.trackId);
    this.ui.navigateTo('title');

    // Debug handles for development builds.
    (window as unknown as { __game?: Game }).__game = this;
    (window as unknown as { __apexFrameStats?: () => unknown }).__apexFrameStats = () =>
      this.frameStats.summary(this.renderer ? 'webgl' : 'fallback-2d');
    (window as unknown as { __apexFixedStep?: () => unknown }).__apexFixedStep = () =>
      this.fixed.summary();
    (window as unknown as { __apexEvents?: () => unknown }).__apexEvents = () => this.eventLog.slice(-20);

    if (this.renderer) this.renderer.setAnimationLoop(() => this.frame());
    else {
      const loop = () => { this.frame(); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }
  }

  /** True when effects are allowed by the user setting and the quality level. */
  private get effectsOn(): boolean {
    return this.fxEnabled && this.quality > 0;
  }

  private adaptQuality(rawDt: number): void {
    if (rawDt <= 0) return;
    this.fpsAvg += (Math.min(1 / rawDt, 240) - this.fpsAvg) * Math.min(rawDt * 2, 1);
    if (this.state === 'paused' || this.state === 'loading' || document.hidden) {
      this.stalledFrames = 0;
      return;
    }
    // A software renderer can spend seconds per frame on the HDR passes.
    // Keep High for slow but interactive play. Only rescue repeated stalls,
    // leaving the saved preset intact so a new session can retry it.
    if (this.qualityMode !== 'auto') {
      if (this.quality >= 2 && this.renderer) {
        this.stalledFrames = rawDt > .5 ? this.stalledFrames + 1 : 0;
        if (this.stalledFrames >= 4) this.setQuality(1);
      }
      return;
    }
    this.qualityCooldown -= rawDt;
    if (this.fpsAvg >= 34 || this.qualityCooldown > 0 || this.quality === 0) return;
    this.setQuality(this.quality - 1);
    this.qualityCooldown = 3;
  }

  private setQuality(level: number): void {
    this.quality = level;
    document.documentElement.classList.toggle('lite', !this.renderer || level < 2);
    if (!this.renderer) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, [0.78, 1.05, 1.5, 2][level]);
    this.renderer.setPixelRatio(pixelRatio);
    // Post chain follows the ladder: 3 = bloom+grade, 2 = grade only, <2 = direct.
    if (this.postfx) {
      this.postfx.setBloomEnabled(level >= 3);
      this.postfx.setSize(window.innerWidth, window.innerHeight, pixelRatio);
    }
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    const shadows = level >= 2;
    this.configureSunShadows();
    if (this.renderer.shadowMap.enabled === shadows) return;
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.needsUpdate = shadows;
    this.shadowTick = 0;
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        material.needsUpdate = true;
      }
    });
  }

  /** Apply the same shadow preset after a track switch as in Settings. */
  private configureSunShadows(): void {
    if (!this.renderer || !this.env) return;
    const shadow = this.env.sun.shadow;
    if (this.quality < 2) {
      shadow.map?.dispose();
      shadow.map = null;
      return;
    }
    const limit = this.renderer.capabilities.maxTextureSize;
    const size = Math.min(limit, this.quality === 3 ? 4096 : 1024);
    if (shadow.mapSize.x === size && shadow.map) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
    this.renderer.shadowMap.needsUpdate = true;
    this.shadowTick = 0;
  }

  // ================================================================ lifecycle
  private prepareTrack(trackId: string): Track {
    const cached = this.track?.spec.id === trackId ? this.track : null;
    this.clearWorld(!!cached);
    if (cached) return cached;
    const track = new Track(getTrack(trackId));
    this.track = track;
    if (this.renderer) {
      this.scene.fog = null;
      this.scene.environment = null;
      this.reflections?.dispose();
      this.reflections = undefined;
      this.scene.background = null;
      const hdri = realHdriFor(track.spec.theme);
      if (hdri) {
        // True 3D sky: a CC0 photographic HDRI fills the background and,
        // filtered through PMREM, lights and reflects in every PBR surface.
        try {
          this.reflections = hdriEnvironment(this.renderer, hdri);
          this.scene.environment = this.reflections.texture;
          this.scene.background = hdri;
          // The night HDRI is a moonlit panorama; keep it dark behind the
          // neon city while the IBL still lights the scene at full strength.
          this.scene.backgroundIntensity = track.spec.theme.night ? 0.085 : 0.92;
          this.scene.backgroundBlurriness = 0;
          this.scene.backgroundRotation.set(0, hdriYaw(track.spec.theme), 0);
        } catch {
          this.scene.background = null;
          this.reflections = undefined;
        }
      }
      if (!this.reflections) {
        try {
          this.reflections = skyReflections(this.renderer, track.spec.theme);
          this.scene.environment = this.reflections.texture;
        } catch {
          // Older devices may fail on the filtered sky; the drawn panorama still
          // gives the same sun direction, and direct lighting always remains.
          try {
            this.reflections = circuitReflections(this.renderer, track.spec.theme);
            this.scene.environment = this.reflections.texture;
          } catch {
            this.scene.environment = null;
          }
        }
      }
      this.scene.environmentIntensity = hdri ? (track.spec.theme.night ? 0.92 : 1.0) : (track.spec.theme.night ? 1.12 : 1.22);
      const circuit = buildCircuit(track);
      this.scene.add(circuit);
      this.circuitGroup = circuit;
      circuit.add(buildStartArch(track));
      circuit.add(buildTrackHints(track));
      this.env = new Environment(track, this.scene);
      this.scene.add(this.env.group);
      this.configureSunShadows();
    }
    return track;
  }

  private buildShowcase(trackId: string): void {
    const track = this.prepareTrack(trackId);
    this.updateShowcaseCar(track);
    this.showcaseTrackId = trackId;
    this.showcaseTimer = 0;

    // A few parked rivals make the menu feel alive.
    if (!this.renderer) return;
    const rng = new Rng(99);
    for (let i = 0; i < 3; i++) {
      const rivalSpec = CARS[(i + 3) % CARS.length];
      const rival = new Car({ ...rivalSpec, bodyColor: RIVAL_COLORS[i] }, 'low');
      rival.placeAt(track, track.length * 0.06 + 6 + i * 6, track.halfWidth * (0.3 + i * 0.12));
      (rival.group.position.x += rng.range(-1, 1));
      this.scene.add(rival.group);
      this.cars.push(rival);
    }

    this.rig.camera.position.set(0, 3, -8);
  }

  private updateShowcaseCar(track: Track): void {
    const spec = this.ui.paintedSpec(getCar(this.ui.selection.carId));
    if (this.showcaseCar?.spec.id === spec.id && this.showcaseCar.spec.bodyColor === spec.bodyColor) return;
    if (this.showcaseCar) {
      this.scene.remove(this.showcaseCar.group);
      disposeMeshes(this.showcaseCar.group);
    }
    const car = new Car(spec, this.renderer ? 'high' : 'flat');
    car.placeAt(track, track.length * 0.06, -track.halfWidth * 0.2);
    this.scene.add(car.group);
    this.showcaseCar = car;
  }

  // ================================================================ settings
  private applySettings(): void {
    const s = this.save.data.settings;
    this.audio.setVolume(this.save.data.volume);
    this.audio.setChannelVolumes(s.volumeEngine ?? 1, s.volumeEnvironment ?? 1, s.volumeUi ?? 1);
    this.fxEnabled = s.speedFx;
    this.applyQuality(s.quality, false);
    this.syncFpsVisibility();
    this.applyLang(resolveLang(s.lang, navigator.language));
  }

  /** 34.04: one language for HUD, menus and prompts; saved on change. */
  private applyLang(lang: Lang): void {
    this.lang = lang;
    this.save.data.settings.lang = lang;
    this.hud?.setLang(lang);
    this.ui.applyLang(lang);
    this.profileUI.setLang(lang);
    this.trialsUI?.setLang(lang);
  }

  private syncFpsVisibility(): void {
    this.fpsEl?.classList.toggle('hidden', !this.save.data.settings.showFps);
  }

  /** Apply a quality preset. 'auto' hands control back to the FPS watchdog. */
  private applyQuality(mode: QualityMode, atRuntime: boolean): void {
    this.qualityMode = mode;
    this.stalledFrames = 0;
    this.qualityCooldown = 3;
    // Small landscape screens can start with shadow maps. The frame-time
    // watchdog still steps down and large touch displays keep their pixel cap.
    const strongGpu = !navigator.maxTouchPoints
      || Math.min(navigator.hardwareConcurrency || 4, 16) >= 8
      || window.innerWidth * window.innerHeight > 650_000;
    this.setQuality(mode === 'auto' ? (strongGpu ? 3 : 2) : mode === 'low' ? 1 : mode === 'medium' ? 2 : 3);

    if (atRuntime) {
      this.renderer?.setSize(window.innerWidth, window.innerHeight, false);
    }
  }

  openProfile(): void {
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    this.profileUI.renderProfile();
    this.ui.setMoney(this.progress.money);
    this.ui.navigateTo('profile');
  }

  openSettings(): void {
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    this.profileUI.renderSettings();
    this.ui.navigateTo('settings');
  }

  // ================================================================ career
  openCareer(): void {
    if (!this.progress.hasCareer) this.progress.startCareer();
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    if (!this.showcaseCar) this.buildShowcase(this.ui.selection.trackId);
    this.careerUI.renderHub();
    this.ui.setMoney(this.progress.money);
    this.ui.navigateTo('career');
  }

  openShop(): void {
    this.audio.uiClick();
    this.ui.hideAll();
    this.ui.navigateTo('shop');
    this.careerUI.renderShop();
    this.ui.setMoney(this.progress.money);
  }

  closeShop(): void {
    if (this.progress.hasCareer) {
      this.careerUI.renderHub();
      this.ui.goBack();
    } else {
      this.ui.navigateTo('title');
    }
  }

  changeCarFromShop(): void {
    this.returnToShop = true;
    this.ui.navigateTo('garage');
    this.ui.setMoney(this.progress.money);
  }

  private onCarPicked(): void {
    if (!this.returnToShop) return;
    this.returnToShop = false;
    this.ui.navigateTo('shop');
    this.careerUI.renderShop();
  }

  startCareerStage(): void {
    const career = this.progress.career ?? this.progress.startCareer();
    const stage = CHAMPIONSHIP.stages[career.stage];
    if (!stage) {
      this.openCareer();
      return;
    }
    this.startRace({
      trackId: stage.trackId,
      carId: this.ui.selection.carId,
      laps: stage.laps,
      difficulty: stage.difficulty,
      career: true,
    });
  }

  private resetCareer(): void {
    this.progress.resetCareer();
    this.progress.startCareer();
    this.careerUI.renderHub();
    this.ui.setMoney(this.progress.money);
    this.ui.navigateTo('career');
  }

  continueCareer(): void {
    this.ui.hideResults();
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.careerUI.renderHub();
    this.ui.setMoney(this.progress.money);
    this.ui.navigateTo('career');
  }

  /** Apex Trials hub: open the events screen with fresh records. */
  openTrials(): void {
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    if (!this.showcaseCar) this.buildShowcase(this.ui.selection.trackId);
    this.trialsUI.render();
    this.ui.setMoney(this.progress.money);
    this.ui.navigateTo('events');
  }

  /** Launch a regular or daily trial with its fixed circuit, car and laps. */
  startTrial(trial: TrialDef): void {
    this.startRace({
      trackId: trial.trackId,
      carId: trial.carId,
      laps: trial.laps,
      difficulty: 'pro',
      career: false,
      timeTrial: false,
      ruleset: 'arcade',
      trialId: trial.id,
    });
  }

  startRace(config: RaceConfig): void {
    if (!this.startGate.begin(this.state)) return;
    this.raceSession = this.sessions.next();
    this.activeTrial = config.trialId
      ? trialFromId(config.trialId, (key) => buildDailyTrial(key))
      : null;
    this.trialRunner = null;
    this.trialLapResult = null;
    this.trialSettled = false;
    this.events.clear();
    this.events.setRace(this.raceSession);
    this.events.subscribe((event) => {
      this.eventLog.push(event);
      if (this.eventLog.length > 40) this.eventLog.shift();
    });
    trace.beginRace();
    this.state = 'loading';
    this.photoMode = false;
    this.input.reset();
    this.setRaceControls(false);
    this.audio.idle();
    this.lastConfig = config;
    this.raceConfig = config;
    this.audio.init();
    this.audio.setPaused(false);
    this.audio.resume();
    this.ui.hideResults();
    this.hud.hide();
    this.ui.showLoading(tr(this.lang, 'preparingGrid'));

    // Two frames so the loading screen is visible before the heavy build.
    requestAnimationFrame(() => {
      requestAnimationFrame(async () => {
        try {
          await this.buildRace(config);
          // The player may have left the menu while the track was building.
          if (!this.sessions.isCurrent(this.raceSession)) {
            this.startGate.end();
            return;
          }
          if (this.renderer) {
            if (this.playerCar && this.track) this.rig.update(.05,this.playerCar,this.track,false);
            await this.renderer.compileAsync(this.scene,this.rig.camera);
            if (this.postfx) await this.postfx.compileAsync(this.renderer, this.scene, this.rig.camera);
            trace.raceMark('compiled');
            this.drawScene();
          }
          trace.raceMark('first-frame');
          this.clock.getDelta();
          this.fixed.reset();
          this.state = 'countdown';
          this.countdown = 3;
          this.lastBeep = 3;
          this.wasBoostActive = false;
          this.finishTimer = 0;
          this.resultsShown = false;
          this.bestBeforeRace = this.save.getBestLap(config.trackId, getCar(config.carId).className, this.rulesProfileFor(config));
          this.driverActivity.reset();
          // 31.05: a Circuit event starts with the damage left on this car.
          if (this.playerCar) {
            const carried = this.activeRuleset(config).id === 'circuit' ? this.save.getDamage(config.carId) : 0;
            this.playerCar.damage = carried;
          }
          this.hud.setExpert(!!this.save.data.settings.expertHud);
          this.hud.show();
          // 34.02: a first-ever race (and the first lap) runs the tutorial.
          // A finished/skipped save never starts it again; skipping and
          // finishing are saved so the prompts stay off on later races.
          this.tutorial = newTutorialState();
          this.tutorialActive = !tutorialFinished(this.save.getTutorial()) && !config.timeTrial && !this.activeTrial;
          if (this.activeTrial) this.trialHud.show(this.activeTrial, this.lang);
          else this.trialHud.hide();
          this.tutorialPrevPosition = 0;
          this.tutorialDistanceM = 0;
          if (this.profileMode === 'nohud') document.getElementById('hud')?.classList.add('hidden');
          if (this.profileMode === 'nofx') { this.fxEnabled = false; this.setQuality(0); }
          this.hud.resetTransient();
          this.ui.hideLoading();
          this.startGate.end();
          if (this.photoMode) {
            this.state = 'paused';
            this.ui.hideAll();
          } else {
            this.ui.showCountdown();
            this.ui.setCountdown('3');
            this.audio.countdownBeep(false);
          }
        } catch (err) {
          console.error('Failed to build race', err);
          this.startGate.end();
          this.ui.hideLoading();
          this.quitToMenu();
          this.ui.toast(tr(this.lang, 'raceUnavailableTitle'), tr(this.lang, 'raceUnavailable'));
        }
      });
    });
  }

  private async buildRace(config: RaceConfig): Promise<void> {
    this.driving.reset();
    this.rig.camera.clearViewOffset();
    this.rig.setMode(this.rig.mode);
    const track = this.prepareTrack(config.trackId);
    trace.raceMark('geometry');
    const trackSpec = track.spec;
    if (this.renderer) {
      this.particles = new ParticleSystem();
      this.scene.add(this.particles.points);
      this.skidMarks = new SkidMarks();
      this.scene.add(this.skidMarks.mesh);
    }
    this.skidState.clear();

    this.fx.clear();
    this.cars = [];
    this.lodTimers.clear();
    this.lodElapsed = 0;

    // Trials use the stock car so every medal target means the same thing.
    const baseCar = getCar(config.carId);
    const carSpec = this.activeTrial
      ? { ...baseCar, shape: { ...baseCar.shape } }
      : this.progress.tuneCar(baseCar);
    const playerSpec = this.ui.paintedSpec(carSpec);
    this.trialRunner = this.activeTrial ? new TrialRunner(this.activeTrial) : null;
    this.trialLapResult = null;
    const soloRace = config.timeTrial || !!this.activeTrial;
    const player = new Car(playerSpec, this.renderer ? 'high' : 'flat');
    const playerSlot = soloRace ? 0 : 3;
    const grid = track.gridSlot(playerSlot);
    player.position.copy(grid.position);
    player.yaw = grid.yaw;
    player.sampleIndex = grid.sampleIndex;
    player.projection = track.project(player.position, grid.sampleIndex);
    player.position.y = player.projection.surfaceY;
    player.alignToGrid(track);
    this.scene.add(player.group);
    if (this.profileMode === 'empty') this.scene.remove(player.group);
    this.playerCar = player;
    this.cars.push(player);
    this.fx.set(player, { smokeAccum: 0, sparkAccum: 0, lastImpact: 0, sprayAccum: 0 });

    if (config.timeTrial && !this.activeTrial) this.setupGhost();

    // Headlights make night circuits readable and look good on the road.
    // Kept on level 1 too: the auto watchdog drops to 1 on weak GPUs, and a
    // night race without a cone is unreadable.
    if (this.renderer && this.quality >= 1 && trackSpec.theme.night) {
      const head = buildHeadlight();
      player.group.add(head);
      player.group.add(head.target);
    }

    const ruleset = this.activeRuleset(config);
    this.race = new RaceManager({
      track,
      laps: config.laps,
      difficulty: config.difficulty,
      ruleset: ruleset.id,
      events: this.events,
      onTrackLimitEvent: (racer, ev) => {
        if (!racer.isPlayer) return;
        if (ev.kind === 'warning') {
          this.hud.feed(tr(this.lang, 'trackLimitsWarning', { warnings: ev.warnings, max: ruleset.trackLimits.warningsBeforePenalty }), 'warn');
        } else if (ev.penaltyMs > 0) {
          this.hud.feed(tr(this.lang, 'penalty', { sec: (ev.penaltyMs / 1000).toFixed(1) }), 'warn');
        }
      },
      onPlayerFinish: () => {
        this.state = 'finished';
        this.setRaceControls(false);
        this.finishTimer = 0;
        this.hud.flash(tr(this.lang, 'finish'));
        this.audio.fanfare();
      },
      onLapStart: (racer) => {
        if (!racer.isPlayer) return;
        this.lapClean = true;
        this.ghostRec.start();
        this.ghostCar?.reset();
      },
      onLapComplete: (racer) => {
        if (!racer.isPlayer) return;
        if (racer.lastLap > 0) {
          if (racer.lapInvalidated) {
            this.hud.feed(tr(this.lang, 'lapInvalidated'), 'warn');
          } else {
            const isBest = this.save.setBestLap(config.trackId, racer.lastLap, getCar(config.carId).className, this.rulesProfileFor(config));
            if (isBest) {
              const ghost = this.ghostRec.finish(racer.lastLap, config.carId);
              if (ghost) this.save.setGhost(config.trackId, ghost, getCar(config.carId).className, this.rulesProfileFor(config));
              this.audio.record();
              this.ui.toast(tr(this.lang, 'newBestLap'), formatShortTime(racer.lastLap), '⏱');
              this.hud.feed(`${tr(this.lang, 'newBestLap')}  ${formatShortTime(racer.lastLap)}`, 'good');
            } else if (this.lapClean) {
              this.hud.feed(tr(this.lang, 'cleanLap'), 'info');
            }
          }
        }
        if (racer.lap <= config.laps) {
          const final = racer.lap === config.laps;
          this.hud.flash(final ? tr(this.lang, 'finalLap') : tr(this.lang, 'lapOf', { lap: racer.lap, laps: config.laps }));
          this.audio.lapChime();
        }
        if (this.trialRunner) {
          // racer.lapInvalidated still describes the lap that just ended.
          this.trialLapResult = this.lapClean && !racer.lapInvalidated;
        }
      },
    });

    this.race.addRacer({
      id: 0,
      car: player,
      ai: null,
      name: 'YOU',
      color: playerSpec.bodyColor,
      isPlayer: true,
      lap: 1,
      lapTimes: [],
      lastLap: 0,
      bestLap: 0,
      lapStart: 0,
      finished: false,
      finishTime: 0,
    });

    if (soloRace) {
      this.racers = this.race.racers;
      this.hud.setTrack(this.race);
      this.hud.setTrackForMinimap(this.race);
      return;
    }

    const rng = new Rng(Date.now() % 100000);
    const pool = CARS.filter((c) => c.id !== playerSpec.id);
    const names = config.career ? [...CAREER_RIVALS] : [...RIVAL_NAMES].sort(() => rng.next() - 0.5);
    // Championship rivals get stronger as the season goes on, like the player.
    const rivalTune = config.career ? (this.progress.career?.stage ?? 0) * 0.025 : 0;

    let sliceStart = performance.now();
    let slot = 0;
    const rivalCount = this.profileMode === 'solo' || this.profileMode === 'empty' ? 0 : 7;
    for (let i = 0; i < rivalCount; i++) {
      if (performance.now()-sliceStart > 7) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        sliceStart = performance.now();
      }
      if (slot === playerSlot) slot++;
      const spec = { ...pool[i % pool.length], bodyColor: RIVAL_COLORS[i % RIVAL_COLORS.length] };
      if (rivalTune > 0) {
        spec.topSpeed *= 1 + rivalTune;
        spec.accel *= 1 + rivalTune * 1.2;
        spec.grip *= 1 + rivalTune * 0.8;
      }
      const car = new Car(spec, this.renderer ? 'low' : 'flat');
      const g = track.gridSlot(slot);
      car.position.copy(g.position);
      car.yaw = g.yaw;
      car.sampleIndex = g.sampleIndex;
      car.projection = track.project(car.position, g.sampleIndex);
      car.position.y = car.projection.surfaceY;
      car.alignToGrid(track);
      this.scene.add(car.group);
      this.cars.push(car);
      slot++;

      const ai = new AIDriver(car, track, config.difficulty, deriveSeed(this.raceSeed, 'ai') + i + 1, {
        gridSlot: slot - 1,
        gridSize: 8,
      });
      this.fx.set(car, { smokeAccum: 0, sparkAccum: 0, lastImpact: 0, sprayAccum: 0 });
      this.race.addRacer({
        id: i + 1,
        car,
        ai,
        name: names[i] ?? `RIVAL ${i + 1}`,
        color: car.spec.bodyColor,
        isPlayer: false,
        lap: 1,
        lapTimes: [],
        lastLap: 0,
        bestLap: 0,
        lapStart: 0,
        finished: false,
        finishTime: 0,
      });
    }

    this.racers = this.race.racers;
    this.hud.setTrack(this.race);
    this.hud.setTrackForMinimap(this.race);
    // Dev-only photo helper: ?photo=1 parks the pack side-by-side on the
    // start straight and aims the camera for a legible screenshot.
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('photo') === '1') {
        const t = this.track;
        if (t && this.playerCar) {
          const base = t.length * 0.045;
          const lanes = [-t.halfWidth * 0.48, t.halfWidth * 0.05, t.halfWidth * 0.48];
          const carsSorted = [...this.cars].sort((a, b) => Number(a === this.playerCar) - Number(b === this.playerCar));
          carsSorted.forEach((car, i) => {
            const lane = lanes[i % lanes.length];
            const rowBack = Math.floor(i / lanes.length) * 7;
            car.placeAt(t, base - rowBack, lane);
            car.velocity.set(0, 0, 0);
          });
          this.photoMode = true;
          this.state = 'paused';
          const focus = this.playerCar.position.clone();
          const fwd = this.playerCar.forward();
          this.rig.camera.position.copy(focus).addScaledVector(fwd, -12).add(new THREE.Vector3(0, 3.4, 0));
          this.rig.camera.lookAt(focus.clone().addScaledVector(fwd, 10).add(new THREE.Vector3(0, 1.2, 0)));
          const cam = this.rig.camera;
          cam.fov = 55;
          cam.updateProjectionMatrix();
        }
      }
    } catch {
      // Photo mode is optional; ignore any helper failure.
    }
  }

  private activeRuleset(config: RaceConfig | null | undefined): EventRuleset {
    return resolveRuleset(config?.ruleset ?? this.save.data.settings.ruleset);
  }

  /** Load the stored best-lap ghost for the current circuit. */
  private rulesProfileFor(config: RaceConfig | null | undefined): string {
    if (!config) return 'arcade';
    const ruleset = this.activeRuleset(config);
    return buildRulesProfile(ruleset.id, {
      difficulty: config.difficulty,
      career: config.career,
      timeTrial: config.timeTrial,
      settings: this.save.data.settings,
    });
  }

  private setupGhost(): void {
    if (this.ghostCar) {
      this.scene.remove(this.ghostCar.car.group);
      this.ghostCar.dispose();
      this.ghostCar = null;
    }
    if (!this.save.data.settings.ghost) return;
    const trackId = this.raceConfig?.trackId ?? this.ui.selection.trackId;
    const data = this.save.getGhost(trackId, getCar(this.raceConfig?.carId ?? this.ui.selection.carId).className, this.rulesProfileFor(this.raceConfig));
    if (!data) return;
    this.ghostCar = new GhostCar(getCar(data.carId), data);
    this.scene.add(this.ghostCar.car.group);
  }

  private clearWorld(keepTrack = false): void {
    if (this.skidMarks) {
      this.scene.remove(this.skidMarks.mesh);
      this.skidMarks.dispose();
      this.skidMarks = null;
    }
    if (this.ghostCar) {
      this.scene.remove(this.ghostCar.car.group);
      this.ghostCar.dispose();
      this.ghostCar = null;
    }
    this.skidState.clear();
    if (this.particles) {
      this.scene.remove(this.particles.points);
      this.particles.dispose();
      this.particles = null;
    }
    for (const car of this.cars) {
      this.scene.remove(car.group);
      disposeMeshes(car.group);
    }
    this.cars = [];
    this.lodTimers.clear();
    this.lodElapsed = 0;
    if (this.showcaseCar) {
      this.scene.remove(this.showcaseCar.group);
      disposeMeshes(this.showcaseCar.group);
      this.showcaseCar = null;
    }
    if (!keepTrack && this.circuitGroup) {
      this.scene.remove(this.circuitGroup);
      disposeMeshes(this.circuitGroup);
      this.circuitGroup = null;
    }
    if (!keepTrack && this.env) {
      this.env.dispose(this.scene);
      this.env = null;
    }
    this.race = null;
    if (!keepTrack) this.track = null;
    this.racers = [];
    this.playerCar = null;
    this.fx.clear();
  }

  private setRaceControls(active: boolean): void {
    this.input.keyboardActive = active;
    this.touchControls?.classList.toggle('automatic',this.save.data.settings.autoGas);
    this.touchControls?.classList.toggle('hidden', !active);
    this.canvas.parentElement?.classList.toggle('race-active', active);
  }

  // ================================================================ state
  pause(): void {
    if (this.state !== 'racing' && this.state !== 'countdown') return;
    this.stateBeforePause = this.state;
    this.state = 'paused';
    this.audio.setPaused(true);
    this.input.reset();
    this.setRaceControls(false);
    this.ui.show('pause');
    this.audio.idle();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.clock.getDelta();
    this.fixed.reset();
    this.state = this.stateBeforePause;
    this.ui.hideAll();
    if (this.state === 'countdown') this.ui.showCountdown();
    else this.setRaceControls(true);
    this.audio.setPaused(false);
    this.audio.resume();
  }

  restart(): void {
    this.ui.hideResults();
    const config = this.lastConfig ?? this.ui.config;
    this.startRace(config);
  }

  /** 34.02: skip the first-lap tutorial; the choice is saved once. */
  private skipTutorial(): void {
    if (!this.tutorialActive || this.tutorial.skipped) return;
    skipTutorial(this.tutorial);
    this.tutorialActive = false;
    this.hud.showTutorialPrompt(null);
    this.save.setTutorial({ skipped: true });
  }

  // ================================================================ tilt (34.03)
  /** Feed the lean into Input; buttons still win when held. */
  private onTiltEvent = (event: DeviceOrientationEvent): void => {
    this.tiltGamma = typeof event.gamma === 'number' && Number.isFinite(event.gamma) ? event.gamma : null;
    const steer = tiltSteer(this.tiltGamma, this.tiltCal);
    this.input.tiltValue = steer;
    this.input.tiltActive = this.tiltCal.enabled && this.tiltGamma !== null;
  };

  /** Enable/disable tilt and persist it. Returns false when no sensor path exists. */
  setTiltEnabled(enabled: boolean): boolean {
    this.tiltCal.enabled = enabled;
    if (enabled && typeof window !== 'undefined' && 'addEventListener' in window) {
      window.addEventListener('deviceorientation', this.onTiltEvent);
    }
    this.save.data.settings.tiltEnabled = enabled;
    this.save.save();
    if (!enabled) {
      this.input.tiltValue = 0;
      this.input.tiltActive = false;
    }
    return enabled;
  }

  /** Capture the current lean as neutral and persist it. */
  calibrateTiltHere(): boolean {
    if (this.tiltGamma === null) return false;
    this.tiltCal = calibrateTilt(this.tiltGamma, this.tiltCal);
    this.save.data.settings.tiltNeutralDeg = this.tiltCal.neutralDeg;
    this.save.data.settings.tiltFullLockDeg = this.tiltCal.fullLockDeg;
    this.save.save();
    return true;
  }

  quitToMenu(): void {
    this.sessions.cancel();
    this.activeTrial = null;
    this.trialRunner = null;
    this.trialHud.hide();
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    this.buildShowcase(this.ui.selection.trackId);
    this.ui.navigateTo('title');
  }

  toGarage(): void {
    this.state = 'menu';
    this.setRaceControls(false);
    this.hud.hide();
    this.audio.idle();
    this.ui.hideAll();
    if (!this.showcaseCar) this.buildShowcase(this.ui.selection.trackId);
    this.ui.navigateTo('garage');
  }

  // ================================================================ input
  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.state === 'racing' || this.state === 'countdown') this.pause();
      else if (this.state === 'paused') this.resume();
      return;
    }
    if (this.state !== 'racing' && this.state !== 'finished') return;
    if (e.code === 'KeyC') {
      const mode = this.rig.cycle();
      this.save.data.settings.cameraMode = mode;
      this.save.save();
      this.hud.flash(mode.toUpperCase());
    } else if (e.code === 'KeyR' && this.playerCar && this.track) {
      this.playerCar.resetToTrack(this.track);
      this.race?.applyRecoveryPenalty(0);
      this.lapClean = false;
      this.audio.click(400, 0.18, 0.14);
    } else if (e.code === 'KeyM') {
      const muted = this.audio.isMuted;
      this.audio.setMuted(!muted);
      this.ui.updateSoundIcon();
      this.hud.flash(tr(this.lang, muted ? 'soundOn' : 'soundOff'));
    }
  };

  private onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer?.setSize(w, h, false);
    this.postfx?.setSize(w, h, this.renderer?.getPixelRatio() ?? 1);
    if(this.topView){ this.canvas.width=w; this.canvas.height=h; }
    this.rig.resize(w / h);
    this.hud.resize();
  };

  // ================================================================ loop
  private drawScene(): void {
    if (this.renderer) {
      if (this.renderer.shadowMap.enabled) {
        if (this.shadowTick === 0) this.renderer.shadowMap.needsUpdate = true;
        this.shadowTick ^= 1;
      }
      const inside = !!this.playerCar && this.rig.mode === 'cockpit' && this.state !== 'menu';
      if (inside && !this.cockpit) {
        this.cockpit = new Cockpit();
        this.rig.camera.add(this.cockpit.root);
      }
      if (this.cockpit) {
        this.cockpit.root.visible = inside;
        if (inside && this.playerCar) this.cockpit.update(this.playerCar, this.rig.camera.fov);
      }
      if (this.playerCar) {
        updateRivalVisibility(this.rig, this.playerCar, this.cars);
        // Keep the headlamps alive at night even with the exterior hidden.
        const group = this.playerCar.group;
        if (!!group.userData.interior !== inside) {
          group.userData.interior = inside;
          for (const node of group.children) if (!(node instanceof THREE.Light)) node.visible = !inside;
        }
      }
      this.skidMarks?.flush();
      if (this.track) this.contacts.update(this.track, this.cars, this.showcaseCar);
      if (inside) this.cockpit?.renderMirrors(this.renderer, this.scene, this.rig.camera, this.quality >= 2);
      // Mirror passes render directly to screen targets; keep them out of
      // the composer (they already ran above with the plain renderer).
      if (this.postfx && this.quality >= 2) {
        const car = this.playerCar ?? this.showcaseCar;
        const tel = car?.telemetry;
        const speedRatio = tel ? clamp(tel.speedKmh / 320, 0, 1) : 0;
        // Cockpit/hood: no radial blur (the dash would smear).
        const inCar = this.rig.mode === 'cockpit' || this.rig.mode === 'hood';
        if (this.track) {
          const th = this.track.spec.theme;
          const sunset = !th.night && th.sunElevation < 32;
          this.postfx.setMood(gradeMoodFor(!!th.night, !!th.wet, sunset));
        }
        this.postfx.update(this.lastFrameDt, inCar ? 0 : speedRatio, !!tel?.boostActive, this.effectsOn);
        this.postfx.render();
      } else {
        this.renderer.render(this.scene, this.rig.camera);
      }
    }
    else if(this.topView) {
      const menu = this.state === 'menu';
      if (!menu && this.track?.spec.theme.decor === 'coast') {
        drawCoast(this.topView,this.track,this.rig.camera,this.cars);
        return;
      }
      drawTop(this.topView,this.track,menu ? this.showcaseCar : this.playerCar,this.cars,menu);
    }
  }

  private frame(): void {
    const rawDt = this.clock.getDelta();
    this.lastFrameDt = Math.min(rawDt, 0.1) || 1 / 60;
    const dt = Math.min(rawDt, 0.2);
    this.adaptQuality(rawDt);

    // The render callback must never throw, or the loop stops for good.
    try {
      if (this.state === 'menu') {
        this.updateMenu(dt);
      } else if (this.state === 'paused' || this.state === 'loading') {
        return;
      } else {
        this.updateRace(dt, rawDt);
      }
      this.drawScene();
      if (this.save.data.settings.showFps) {
        const info = this.renderer?.info.render;
        this.frameStats.record(rawDt * 1000, info?.calls ?? 0, info?.triangles ?? 0);
      }
    } catch (err) {
      console.error('Frame error', err);
    }
  }

  private updateMenu(dt: number): void {
    this.ui.updatePreview(dt);

    // Rebuild the showcase when the player picks another circuit.
    this.showcaseTimer += dt;
    if (this.ui.selection.trackId !== this.showcaseTrackId && this.showcaseTimer > 0.35) {
      this.buildShowcase(this.ui.selection.trackId);
    }

    if (this.track) this.updateShowcaseCar(this.track);
    const car = this.showcaseCar;
    if (car && this.track) {
      const t = this.clock.elapsedTime;
      // Slow dolly around the parked car.
      const sy = Math.sin(car.yaw), cy = Math.cos(car.yaw);
      const target = this.tmpVec.copy(car.position); target.x += sy * 0.9; target.z += cy * 0.9; target.y += 0.9;
      const angle = car.yaw + Math.PI * 0.75 + Math.sin(t * 0.26) * 0.35;
      const radius = 7.8;
      const camPos = this.tmpVec2.copy(car.position); camPos.x += Math.sin(angle) * radius; camPos.y += 2.6; camPos.z += Math.cos(angle) * radius;
      this.rig.camera.position.lerp(camPos, clamp(dt * 1.2, 0, 1));
      this.rig.camera.lookAt(target);
      const camera = this.rig.camera;
      camera.fov += (48 - camera.fov) * clamp(dt * 3, 0, 1);
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (width > 760 && height > 460) camera.setViewOffset(width, height, -width * 0.17, 0, width, height);
      else camera.setViewOffset(width, height, 0, height * 0.18, width, height);
      if (this.env) this.env.update(car.position, this.rig.camera, dt, this.effectsOn);
    }
  }

  private updateRivalLods(dt: number): void {
    if (!this.renderer || !this.playerCar) return;
    this.lodElapsed += dt;
    if (this.lodElapsed < 0.08) return;
    this.lodElapsed = 0;
    const cameraPos = this.rig.camera.position;
    for (const car of this.cars) {
      if (car === this.playerCar || car.lodDetail === 'flat' || car.lodDetail === 'high') continue;
      const current = car.lodDetail;
      const distance = cameraPos.distanceTo(car.position);
      const next = nextLodDetail(current, distance);
      if (next === current) {
        this.lodTimers.delete(car);
        continue;
      }
      const held = (this.lodTimers.get(car) ?? 0) + 0.08;
      this.lodTimers.set(car, held);
      if (held < 0.16) continue;
      this.lodTimers.delete(car);
      const oldModel = car.model;
      if (car.setDetail(next)) {
        if (!LOD_DISPOSED.has(oldModel.group)) {
          LOD_DISPOSED.add(oldModel.group);
          disposeMeshes(oldModel.group);
        }
      }
    }
  }

  private updateRace(dt: number, rawDt: number): void {
    const race = this.race;
    const track = this.track;
    const player = this.playerCar;
    if (!race || !track || !player) return;

    // ---------------- countdown ----------------
    if (this.state === 'countdown') {
      // The countdown follows real time, not the clamped physics step.
      this.countdown -= rawDt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastBeep) {
        this.lastBeep = n;
        if (n > 0 && n <= 3) {
          this.ui.setCountdown(String(n));
          this.audio.countdownBeep(false);
        }
      }
      // Gantry start lights follow the same 3-2-1 (09.03).
      setStartLightsReds(Math.max(0, Math.min(5, Math.ceil(this.countdown))));
      if (this.countdown <= 0) {
        this.state = 'racing';
        trace.raceMark('go');
        this.setRaceControls(true);
        this.ui.hideAll();
        this.ui.setCountdown(tr(this.lang, 'goShort'), true);
        this.audio.countdownBeep(true);
        setStartLightsGreen();
        setTimeout(() => setStartLightsOff(), 900);
        this.hud.flash(tr(this.lang, 'go'));
        race.start();
      }
    }

    // ---------------- inputs ----------------
    // During countdown the car is held: no throttle, no steering creep.
    // (Previously rivals drove off during countdown and the pack looked dead.)
    const racing = this.state === 'racing';
    let playerInput = Car.idle;
    // One tick of 1/60 s. Slow frames add steps up to a cap; what is left of
    // a very long frame is dropped and counted, never replayed.
    const steps = this.fixed.advance(dt);
    const step = FIXED_STEP;
    for (let n = 0; n < steps && this.state !== 'countdown'; n++) {
      this.events.tick += 1;
      if (racing) {
        const rawInput = this.input.sample(step);
        this.driverActivity.observe(rawInput, step);
        playerInput = this.driving.sample(rawInput, player, track, this.save.data.settings, step, race.ruleset);
        updateDrafts(this.cars, step);
      }
      for (const racer of this.racers) {
        const input = racer.isPlayer ? playerInput : racer.ai?.think(step, this.cars) ?? Car.idle;
        const carInput = racer.finished ? Car.idle : input;
        // Multi-substep frames step the simulation now and update the scene
        // model once after the loop (instead of once per substep).
        if (racer.car instanceof Car) racer.car.stepSimulation(step, carInput, track, racing && !racer.finished);
        else racer.car.update(step, carInput, track, racing && !racer.finished);
      }
      if (!racing) continue;
      this.resolveCarCollisions();
      if (player.telemetry.impact > 0.08 || player.telemetry.surface === 'grass') this.lapClean = false;
      if (race.player?.lapStarted) {
        this.ghostCar?.update(step);
        this.ghostRec.update(step, player.position.x, player.position.y, player.position.z, player.yaw);
      }
      race.update(step);
      this.eventFeed.drift(this.racers);
      if (this.state !== 'racing') break;
    }

    // All sub-step events reach their consumers once, before the UI updates.
    this.events.flush();

    // Blend the drawn pose between the last two fixed steps.
    // Until the first physics tick prevPosition is still the origin.
    const alpha = this.events.tick === 0 || this.state === 'countdown' ? 1 : this.fixed.alpha;
    for (const car of this.cars) car.syncVisuals(alpha);

    if (racing) this.updateRivalLods(dt);

    // Gear-shift click is fired inside the engine plan (10.03),
    // so it lands exactly once per change.
    // Nitro whoosh on the rising edge only.
    if (this.state === 'racing' && player.telemetry.boostActive && !this.wasBoostActive) {
      this.audio.boostSound();
      this.hud.feed(tr(this.lang, 'nitro'), 'info');
    }
    this.wasBoostActive = player.telemetry.boostActive;

    // ---------------- effects ----------------
    if (this.renderer) {
      // 10.02: only the decorative emit is gated by the fx setting.
      // The skid trail keeps writing while fx is off — it is a tyre
      // mark cue, not a decoration.
      if (racing && this.effectsOn) this.spawnEffects(Math.min(dt,.05));
      if (racing) this.updateSkids();
    }

    // ---------------- audio ----------------
    const t = player.telemetry;
    const s = this.save.data.settings;
    // 10.03: electric cars get the whine layer.
    this.audio.setPowertrain(player.spec.className === 'Electric' ? 'electric' : 'combustion');
    this.audio.setEngineClass(player.spec.className);
    this.audio.updateEngine(t.speedRatio, t.rpm01, playerInput.throttle, player.spec.tone, t.gear);
    // 10.04: one ambient plan per frame — tyres, kerb, wind and
    // rival approach stay separated; contact already handled above.
    this.audio.updateAmbient(planAmbient({
      slip: clamp(t.slip * 1.4, 0, 1),
      surface: t.surface,
      speedRatio: t.speedRatio,
      rivalProximity: clamp(player.draft, 0, 1),
      impact: t.impact,
      brake: playerInput.brake,
    }));
    if (t.impact > 0.08) {
      this.audio.crash(t.impact);
      this.rig.addShake(t.impact * 0.7);
      // 10.05: haptic tap on a hard hit, only when enabled and the
      // device supports it; absence is never an error.
      if ((s.comfortVibration ?? true) && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(Math.min(120, Math.round(t.impact * 120)));
      }
    }

    // ---------------- camera ----------------
    this.rig.update(dt, player, track, this.effectsOn, {
      shake: s.comfortShake ?? true,
      flashes: s.comfortFlashes ?? true,
      intensity: s.effectsIntensity ?? 1,
    });
    if (this.env) this.env.update(player.position, this.rig.camera, dt, this.effectsOn);
    if (this.particles) this.particles.update(dt);

    // ---------------- hud + speed effects ----------------
    const playerRacer = race.player;
    // Apex Trials: feed the runner with this frame's facts and refresh the
    // trial overlay. The lap result is captured in onLapComplete, so a cut
    // or contact on the final corner still counts against the finished lap.
    if (this.activeTrial && this.trialRunner && racing && playerRacer) {
      const lapResult = this.trialLapResult;
      this.trialLapResult = null;
      const driftDisplay = Math.floor(
        playerRacer.car.driftScore * race.ruleset.drift.scoreMultiplier * 10,
      );
      const live = this.trialRunner.update({
        elapsedMs: race.time,
        topSpeedKmh: playerRacer.car.topSpeedReached,
        driftPoints: driftDisplay,
        warnings: playerRacer.warnings,
        onGrass: t.surface === 'grass',
        hardImpact: t.impact > 0.08,
        lapInvalidated: playerRacer.lapInvalidated,
        lapJustCompleted: lapResult,
      });
      this.trialHud.update(live, this.activeTrial, this.lang);
    }
    // 34.02: first-lap tutorial ticks on real driving facts only while
    // racing. A pause stops the ticks, so the step and its partial hold
    // survive the pause and the prompt returns on resume. Gaining a
    // place closes the overtake step; finishing saves the outcome once.
    if (racing && playerRacer) {
      const position = playerRacer.position;
      this.tutorialDistanceM += Math.hypot(player.velocity.x, player.velocity.z) * dt;
      if (this.tutorialActive && !this.tutorial.done && !this.tutorial.skipped) {
        const facts: TutorialFacts = {
          input: playerInput,
          speedKmh: t.speedKmh,
          slip: clamp(t.slip, 0, 1),
          draft: clamp(player.draft, 0, 1),
          gainedPlace:
            this.tutorialPrevPosition > 0 && position < this.tutorialPrevPosition,
          nitroActive: t.boostActive,
          distanceM: this.tutorialDistanceM,
        };
        const prompt = tickTutorial(this.tutorial, facts, dt, this.lang);
        this.hud.showTutorialPrompt(prompt, () => this.skipTutorial());
        if (this.tutorial.done) {
          this.tutorialActive = false;
          this.save.setTutorial({ done: true });
        }
      } else if (this.tutorialActive) {
        this.hud.showTutorialPrompt(null);
      }
      this.tutorialPrevPosition = position;
    } else if (!racing) {
      this.hud.showTutorialPrompt(null);
    }
    this.dashElapsed += dt;
    if (playerRacer && (this.dashElapsed >= 1/30 || t.driftBanked || t.driftLost)) {
      this.hud.update(this.dashElapsed, race, playerRacer);
      if (this.renderer) this.hud.trackOpponent(race, this.rig.camera);
      if (this.assistLabel) {
        const label = !racing ? '' : t.boostActive ? 'NITRO'
          : t.drifting && t.surface !== 'grass' && t.impact < .1 ? 'NITRO +'
          : playerInput.brake > .05 ? 'BRAKE'
          : player.draft > .08 ? 'SLIPSTREAM ' + Math.round(player.draft*100) + '%'
          : this.save.data.settings.autoGas && playerInput.throttle > .05 ? 'AUTO GAS' : '';
        if (this.assistLabel.textContent !== label) this.assistLabel.textContent = label;
      }
      this.dashElapsed = 0;
    }

    this.hudTick += dt;
    if (this.hudTick > 0.18) {
      this.hudTick = 0;
      if (this.speedLines) {
        const ratio = clamp(t.speedRatio, 0, 1.2);
        const opacity =
          this.effectsOn && this.quality > 1
            ? clamp((ratio - 0.55) * 0.7, 0, 0.3) * (this.save.data.settings.effectsIntensity ?? 1)
            : 0;
        this.speedLines.style.opacity = opacity.toFixed(2);
      }
      if (this.fpsEl && this.save.data.settings.showFps) {
        this.fpsEl.textContent = `${Math.round(this.fpsAvg)} FPS`;
      }
    }

    // ---------------- finish handling ----------------
    if (this.state === 'finished') {
      this.finishTimer += dt;
      if (this.finishTimer > 1.6 && !this.resultsShown) {
        this.resultsShown = true;
        // A stale session cannot pay out or show results twice.
        if (!this.sessions.isCurrent(this.raceSession)) return;
        const playerRacerState = race.player;
        if (playerRacerState) {
          const newBest =
            playerRacerState.bestLap > 0 &&
            (this.bestBeforeRace === 0 || playerRacerState.bestLap < this.bestBeforeRace);
          const trackId = this.raceConfig?.trackId ?? this.ui.selection.trackId;
          const careerRace = !!this.raceConfig?.career;
          if (this.activeTrial && this.trialRunner) {
            const trial = this.activeTrial;
            const outcome = this.trialRunner.outcome();
            const applied = this.trialSettled
              ? null
              : this.trialProgress.applyOutcome(trial, outcome, { now: new Date() });
            this.trialSettled = true;
            this.ui.setMoney(this.progress.money);
            if (applied && applied.paid > 0) this.audio.record();
            const summary: TrialResultSummary = {
              trialId: trial.id,
              name: trial.name,
              category: trial.category,
              metric: trial.metric,
              metricText: outcome.metricText,
              medal: outcome.medal,
              valid: outcome.valid,
              reason: outcome.reason,
              reward: outcome.reward,
              paid: applied?.paid ?? 0,
              improvedMedal: applied?.improvedMedal ?? false,
              medalBefore: applied?.medalBefore ?? outcome.medal,
              daily: !!trial.daily,
              streak: applied?.streak ?? this.trialProgress.data.daily.streak,
              streakCounted: applied?.streakCounted ?? false,
              modifiers: trial.modifiers,
              medals: trial.medals,
              cleanLaps: outcome.cleanLaps,
              dirtyLaps: outcome.dirtyLaps,
              totalLaps: outcome.totalLaps,
              requireClean: trial.requireClean,
              requireNoPenalty: trial.requireNoPenalty,
            };
            this.ui.showResults(race, playerRacerState, false, {
              money: summary.paid,
              points: 0,
              career: false,
              bestLap: false,
              trial: summary,
            });
            this.hud.hide();
            this.trialHud.hide();
            this.maybeApplyUpdate();
            return;
          }
          if (this.raceConfig?.timeTrial) {
            if (newBest) this.achievements.check({ type: 'record' });
            this.ui.showResults(race, playerRacerState, newBest);
            this.hud.hide();
            this.maybeApplyUpdate(); // 35.04: race over, update may take over
            return;
          }

          const playerDrove = this.driverActivity.hasDriven();
          const idleWin = playerRacerState.position === 1 && !playerDrove;
          if (!idleWin) this.save.setBestPosition(trackId, playerRacerState.position);

          const reward = raceReward({
            position: playerRacerState.position,
            newBestLap: newBest,
            careerRace,
          });
          const earned = reward.money;
          const stageCountAll = careerRace ? CHAMPIONSHIP.stages.length : undefined;
          const orderForCareer = careerRace
            ? race.standings().map((r) => ({ name: r.name, isPlayer: r.isPlayer }))
            : undefined;
          const payout = this.payout.settle({
            raceId: `race:${this.raceSession}`,
            position: playerRacerState.position,
            money: earned,
            trackId,
            stage: careerRace && orderForCareer
              ? { trackId, order: orderForCareer, playerTime: playerRacerState.finishTime }
              : undefined,
            stageCount: stageCountAll,
            playerDrove,
          });
          // A repeat (results re-entered) still shows the same earned text,
          // but the money and the counters are only applied once.
          this.eventFeed.reward(reward, 0, playerRacerState.position);

          const cfg = this.raceConfig;
          if (cfg && payout.applied) {
            const up = this.progress.upgradesFor(cfg.carId);
            const stock = up.engine + up.tires + up.brakes + up.nitro === 0;
            this.achievements.recordRaceResult({
              position: playerRacerState.position,
              trackId,
              topSpeed: playerRacerState.car.topSpeedReached,
              distanceKm: (cfg.laps * track.length) / 1000,
              driftPoints: Math.round(playerRacerState.car.driftScore * race.ruleset.drift.scoreMultiplier),
              bestDrift: Math.round(playerRacerState.car.bestDrift * race.ruleset.drift.scoreMultiplier),
              earned,
              earnedTotal: earned,
              difficulty: cfg.difficulty,
              stock,
              isRecord: newBest,
              catalogueVersion: cfg.catalogueVersion ?? TRACK_CATALOGUE_VERSION,
              ratedWin: payout.ratedWin,
            });
          }
          let points = payout.points;
          if (careerRace && payout.applied && payout.outcome?.won && payout.ratedWin) {
            this.achievements.check({ type: 'career-win' });
          }

          // 31.05: damage and maintenance follow the event regulation.
          // Arcade leaves no bill and no stored damage; Circuit repairs the
          // car from the balance and keeps unpaid damage for the next event.
          const maintenance = settleMaintenance({
            className: playerRacerState.car.spec.className,
            raceDamage: playerRacerState.car.damage,
            carriedDamage: race.ruleset.id === 'circuit'
              ? this.save.getDamage(playerRacerState.car.spec.id)
              : 0,
            ruleset: race.ruleset.id,
            money: payout.balance,
          });
          if (payout.applied && race.ruleset.id === 'circuit') {
            this.save.setDamage(playerRacerState.car.spec.id, maintenance.carried);
            if (maintenance.charged > 0) this.save.data.money = maintenance.money;
            this.save.save();
          }

          this.ui.setMoney(this.progress.money);
          const assistSettings = this.save.data.settings;
          this.ui.showResults(race, playerRacerState, newBest, {
            money: earned,
            points,
            career: careerRace,
            bestLap: newBest,
            assists: describeAssistProfile(assistSettings),
            fullAssists: isFullAssist(assistSettings),
            ratedWin: payout.ratedWin,
            maintenance: {
              bill: maintenance.bill,
              charged: maintenance.charged,
              carried: maintenance.carried,
              label: maintenance.label,
            },
          });
          this.hud.hide();
          this.maybeApplyUpdate(); // 35.04: race over, update may take over
        }
      }
    }
  }

  /**
   * 35.04: apply a waiting service-worker update only once the
   * race is finished and results are on screen — never mid-race.
   * The worker activates on the SKIP_WAITING message and the page
   * reloads into the new build (see OfflineCache.OfflineUpdater).
   */
  private maybeApplyUpdate(): void {
    if (this.state !== 'finished') return;
    offlineUpdater.applyUpdate();
  }

  private updateSkids(): void {
    const skids = this.skidMarks;
    if (!skids) return;
    // 10.02: skid marks are a driving cue (they show the slide line),
    // so they persist with speed effects off; the call site keeps
    // them running. Mesh visibility mirrors the fx setting so an
    // already-built race toggles instantly.
    for (const car of this.cars) {
      let st = this.skidState.get(car);
      if (!st) {
        st = { l: new THREE.Vector3(), r: new THREE.Vector3(), has: false };
        this.skidState.set(car, st);
      }

      const fwd = car.forward(this.fxForward);
      const right = car.right(this.fxRight);
      const rear = car.spec.shape.length * 0.68;
      const backX = car.position.x - fwd.x * rear;
      const backY = car.position.y + 0.02;
      const backZ = car.position.z - fwd.z * rear;
      const halfTrack = car.spec.shape.width * 0.95;
      const leftX = backX - right.x * halfTrack, leftZ = backZ - right.z * halfTrack;
      const rightX = backX + right.x * halfTrack, rightZ = backZ + right.z * halfTrack;

      if (!st.has) {
        st.l.set(leftX, backY, leftZ);
        st.r.set(rightX, backY, rightZ);
        st.has = true;
        continue;
      }

      if (skidActive(car.telemetry.slip, car.velocity.length())) {
        // addSegment only reads x/y/z; reuse per-state scratch points.
        this.tmpVec.set(leftX, backY, leftZ);
        this.tmpVec2.copy(st.l);
        skids.addSegment(this.tmpVec2, this.tmpVec, 0.24);
        this.tmpVec.set(rightX, backY, rightZ);
        this.tmpVec2.copy(st.r);
        skids.addSegment(this.tmpVec2, this.tmpVec, 0.24);
      }
      st.l.set(leftX, backY, leftZ);
      st.r.set(rightX, backY, rightZ);
    }
  }

  private resolveCarCollisions(): void {
    const contacts = resolveCarContacts(this.cars, this.playerCar);
    if (!contacts.length) return;
    this.eventFeed.contacts(contacts);
    for (const contact of contacts) {
      this.lapClean = false;
      this.rig.addShake(contact.strength * 0.5);
      this.audio.crash(contact.strength);
      if (!this.particles || !this.effectsOn) continue;
      const a = this.cars[contact.a - 1];
      const b = this.cars[contact.b - 1];
      const mid = this.fxMid.copy(a.position).add(b.position).multiplyScalar(0.5);
      for (let k = 0; k < 6; k++) {
        this.particles.emit({
          x: mid.x,
          y: mid.y + 0.6,
          z: mid.z,
          vx: this.fxRng.range(-4.5, 4.5),
          vy: this.fxRng.range(0, 5),
          vz: this.fxRng.range(-4.5, 4.5),
          size: .055,
          life: .28,
          alpha: .8,
          color: PARTICLE_COLORS.spark,
          gravity: 14,
          drag: 1.2,
          // 10.02: unbudgeted emitter (-1), but the pool ring caps it.
          emitter: -1,
        });
      }
    }
  }

  private spawnEffects(dt: number): void {
    const particles = this.particles;
    if (!particles) return;

    // The track weather is the "spray" switch (10.02).
    const wet = !!this.track?.spec.theme.wet;

    // Index loop: the car's grid index is its emitter id, no Map rebuild.
    for (let ci = 0; ci < this.cars.length; ci++) {
      const car = this.cars[ci];
      const state = this.fx.get(car);
      if (!state) continue;
      // On the lowest quality level only the player car emits particles.
      if (this.quality === 0 && car !== this.playerCar) continue;
      const t = car.telemetry;
      const speed = car.velocity.length();
      // 10.02: per-car budget. The emitter id is the car's grid
      // index; the player gets the bigger share. The pool itself
      // is a hard ring, so eight cars can never flood it.
      const emitter = ci;
      const budget = car === this.playerCar ? PARTICLE_BUDGET_PLAYER : PARTICLE_BUDGET_PER_CAR;

      // Rear wheel world positions — scratch vectors, no per-car clones.
      const forward = car.forward(this.fxForward);
      const right = car.right(this.fxRight);
      const halfW = car.spec.shape.width * 0.98;
      const rearOffset = car.spec.shape.length * 0.92;

      state.smokeAccum += dt;
      state.sparkAccum += dt;
      state.sprayAccum += dt;

      const slipping = t.slip > 0.22 && speed > 9;
      const onGrass = t.surface === 'grass' && speed > 8;
      if ((slipping || onGrass) && state.smokeAccum > 0.028 && particles.canEmit(emitter, budget)) {
        state.smokeAccum = 0;
        const intensity = clamp(t.slip * 1.8, 0.25, 1);
        const baseX = car.position.x - forward.x * rearOffset;
        const baseY = car.position.y;
        const baseZ = car.position.z - forward.z * rearOffset;
        for (let side = -1; side <= 1; side += 2) {
          const pX = baseX + right.x * side * halfW;
          const pZ = baseZ + right.z * side * halfW;
          const color = onGrass ? PARTICLE_COLORS.grass : PARTICLE_COLORS.smoke;
          particles.emit({
            x: pX + this.fxRng.range(-0.2, 0.2),
            y: baseY + 0.18,
            z: pZ + this.fxRng.range(-0.2, 0.2),
            vx: -forward.x * 3 + this.fxRng.range(-1.2, 1.2),
            vy: this.fxRng.range(0.9, 2.1),
            vz: -forward.z * 3 + this.fxRng.range(-1.2, 1.2),
            size: 0.7 + intensity * 1.5,
            grow: 2.4,
            life: this.fxRng.range(0.9, 1.7),
            color,
            alpha: 0.5 * intensity,
            gravity: -0.4,
            drag: 1.5,
            emitter,
          });
        }
      }

      // Nitro flames.
      if (t.boostActive && state.sparkAccum > 0.016 && particles.canEmit(emitter, budget)) {
        state.sparkAccum = 0;
        const tail = car.spec.shape.length + .112;
        const spacing = car.spec.shape.width * (car.spec.id === 'vipr' ? .084 : .425);
        const baseX = car.position.x - forward.x * tail;
        const baseY = car.position.y + car.spec.shape.wheelRadius * .35 + .103;
        const baseZ = car.position.z - forward.z * tail;
        for (let side = -1; side <= 1; side += 2) {
          const pX = baseX + right.x * side * spacing;
          const pZ = baseZ + right.z * side * spacing;
          particles.emit({
            x: pX,
            y: baseY,
            z: pZ,
            vx: -forward.x * 6 + this.fxRng.range(-1, 1),
            vy: 0.3,
            vz: -forward.z * 6 + this.fxRng.range(-1, 1),
            size: .255,
            grow: -1.6,
            life: .095,
            color: PARTICLE_COLORS.nitro,
            alpha: .73,
            drag: 2,
            emitter,
          });
        }
      }

      // Wet-road spray behind the rear wheels (10.02):
      // tied to speed on a wet track.
      if (sprayActive(wet, speed) && state.sprayAccum > 0.02 && particles.canEmit(emitter, budget)) {
        state.sprayAccum = 0;
        const baseX = car.position.x - forward.x * rearOffset;
        const baseY = car.position.y;
        const baseZ = car.position.z - forward.z * rearOffset;
        for (let side = -1; side <= 1; side += 2) {
          const pX = baseX + right.x * side * halfW;
          const pZ = baseZ + right.z * side * halfW;
          particles.emit({
            x: pX + this.fxRng.range(-0.25, 0.25),
            y: baseY + 0.12,
            z: pZ + this.fxRng.range(-0.25, 0.25),
            vx: -forward.x * (2 + speed * 0.14) + this.fxRng.range(-1.4, 1.4),
            vy: this.fxRng.range(1.2, 3.2),
            vz: -forward.z * (2 + speed * 0.14) + this.fxRng.range(-1.4, 1.4),
            size: .53,
            grow: 1.48,
            life: this.fxRng.range(0.3, 0.5),
            color: PARTICLE_COLORS.spray,
            alpha: .14,
            gravity: 5.5,
            drag: 1.1,
            emitter,
          });
        }
      }

      // Dust / sparks on impact.
      if (t.impact > 0.1 && state.sparkAccum > 0.05 && particles.canEmit(emitter, budget)) {
        state.sparkAccum = 0;
        for (let k = 0; k < 5; k++) {
          particles.emit({
            x: car.position.x + this.fxRng.range(-0.8, 0.8),
            y: car.position.y + 0.5,
            z: car.position.z + this.fxRng.range(-0.8, 0.8),
            vx: this.fxRng.range(-5, 5),
            vy: this.fxRng.range(0, 6),
            vz: this.fxRng.range(-5, 5),
            size: .05,
            life: .26,
            alpha: .8,
            color: PARTICLE_COLORS.spark,
            gravity: 16,
            drag: 1,
            emitter,
          });
        }
      }
    }

  }
}
