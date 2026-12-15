/** Shared types and small interfaces used across the game. */

import type * as THREE from 'three';

export type Difficulty = 'rookie' | 'pro' | 'elite';
export type Surface = 'road' | 'kerb' | 'grass';
export type RulesetId = 'arcade' | 'circuit';

export type UpgradeType = 'engine' | 'tires' | 'brakes' | 'nitro';

export interface CarUpgrades {
  engine: number;
  tires: number;
  brakes: number;
  nitro: number;
}

export interface CareerStanding {
  name: string;
  isPlayer: boolean;
  points: number;
}

export interface CareerStageResult {
  trackId: string;
  position: number;
  points: number;
  totalTime: number;
}

export interface CareerState {
  /** Index of the next stage to race. Equals the stage count when done. */
  stage: number;
  standings: CareerStanding[];
  results: CareerStageResult[];
  completed: boolean;
  won: boolean;
}

export interface CarSpec {
  id: string;
  name: string;
  className: string;
  /** Top speed in m/s. */
  topSpeed: number;
  /** Forward acceleration in m/s^2 at low speed. */
  accel: number;
  /** Lateral grip coefficient. Higher = less sliding. */
  grip: number;
  /** Maximum yaw rate in rad/s. */
  steerRate: number;
  /** Brake deceleration in m/s^2. */
  brake: number;
  /** Mass factor, used for car-to-car pushes. */
  mass: number;
  bodyColor: number;
  accentColor: number;
  /** 0..10 display ratings. */
  rating: { speed: number; accel: number; handling: number; brakes: number };
  /** Shape recipe for the procedural model. */
  shape: CarShape;
  /** Engine tone multiplier, lower = deeper sound. */
  tone: number;
  /** Nitro push multiplier from upgrades (default 1). */
  boostPower?: number;
  /** Nitro recharge multiplier from upgrades (default 1). */
  boostRegen?: number;
}

export interface CarShape {
  /** Half length, half width, body height. */
  length: number;
  width: number;
  height: number;
  /** Cabin length ratio and offsets. */
  cabinLength: number;
  cabinHeight: number;
  cabinOffset: number;
  /** Wheel radius. */
  wheelRadius: number;
  hasSpoiler: boolean;
  spoilerHeight: number;
  /** 0 = wedge, 1 = boxy. */
  blockiness: number;
  /** Wheelbase in metres, front axle to rear axle (bicycle model). */
  wheelbase?: number;
}

export interface TrackTheme {
  sky: number;
  skyLow: number;
  fog: number;
  fogDensity: number;
  ground: number;
  groundAlt: number;
  road: number;
  kerbA: number;
  kerbB: number;
  rail: number;
  decor: 'city' | 'canyon' | 'forest' | 'harbor' | 'salt' | 'coast';
  accentLight: number;
  sunElevation: number;
  sunAzimuth: number;
  night: boolean;
  wet?: boolean;
  grandstand: number;
}

/** Versioned catalogue snapshot: a started series keeps its own track list. */
export interface TrackCatalogue {
  version: number;
  trackIds: string[];
}

export interface TrackSpec {
  id: string;
  name: string;
  location: string;
  width: number;
  laps: number;
  /** Closed loop control points: [x, y, z]. */
  points: [number, number, number][];
  theme: TrackTheme;
  /** Difficulty description. */
  flavor: string;
}

export interface CarInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  boost: boolean;
}

export interface Projection {
  index: number;
  along: number;
  lateral: number;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  center: THREE.Vector3;
  surfaceY: number;
}

export interface RacerState {
  id: number;
  name: string;
  isPlayer: boolean;
  color: number;
  lap: number;
  progress: number;
  finished: boolean;
  finishTime: number;
  lastLapTime: number;
  bestLapTime: number;
  totalTime: number;
  position: number;
}

export interface RaceConfig {
  trackId: string;
  carId: string;
  laps: number;
  difficulty: Difficulty;
  /** True when this race is a championship stage. */
  career?: boolean;
  /** True for a solo time attack with a ghost car. */
  timeTrial?: boolean;
  /** Catalogue version this race/series was started under (03.06). */
  catalogueVersion?: number;
  /** Rules profile for records: assists/difficulty bucket. */
  rulesProfile?: string;
  /** Event regulation set (31.04): 'arcade' (default) or 'circuit'. */
  ruleset?: RulesetId;
  /** Apex Trials event id (regular or generated daily trial). */
  trialId?: string;
}

export type QualityMode = 'auto' | 'low' | 'medium' | 'high';

export type AssistProfile = 'comfort' | 'sport' | 'pure';

export interface GameSettings {
  autoGas: boolean;
  steeringAssist: boolean;
  brakeAssist: 'off' | 'low' | 'high';
  /** Assist profile preset applied on top of the toggles (04.03). */
  assistProfile?: AssistProfile;
  /** Preferred event ruleset (31.04): 'arcade' or 'circuit'. */
  ruleset?: RulesetId;
  quality: QualityMode;
  ghost: boolean;
  speedFx: boolean;
  showFps: boolean;
  /** Selected driving camera view (10.01); survives restarts. */
  cameraMode?: import('./systems/CameraRig').CameraMode;
  expertHud?: boolean;
  /** 10.05 comfort: separate channel volumes 0..1. */
  volumeEngine?: number;
  volumeEnvironment?: number;
  volumeUi?: number;
  /** 10.05 comfort: camera micro-shake (speedFx still gates the rest). */
  comfortShake?: boolean;
  /** 10.05 comfort: short nitro/screen flashes. */
  comfortFlashes?: boolean;
  /** 10.05 comfort: haptic vibration where the device supports it. */
  comfortVibration?: boolean;
  /** 34.03 tilt steering: on/off, neutral angle and full-lock angle (deg). */
  tiltEnabled?: boolean;
  tiltNeutralDeg?: number;
  tiltFullLockDeg?: number;
  /** 34.03 touch layout for both hands: standard or mirrored clusters. */
  touchLayout?: 'standard' | 'mirrored';
  /** 34.04 UI language; undefined follows the device locale once. */
  lang?: 'en' | 'ru';
  /** 34.04 effects intensity 0..1 (streaks, flashes, camera shake). */
  effectsIntensity?: number;
}

export interface PlayerStats {
  races: number;
  wins: number;
  podiums: number;
  driftPoints: number;
  distanceKm: number;
  topSpeed: number;
  earned: number;
  tracksWon: string[];
}
