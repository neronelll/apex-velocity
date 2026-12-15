/** Race state: laps, timing, positions, wrong-way detection and finish order. */

import type { Vehicle } from '../sim/Vehicle';
import type { AIDriver } from '../entities/AIDriver';
import type { Track } from '../world/Track';
import type { Difficulty, RacerState, RulesetId } from '../types';
import type { RaceEventBus } from '../sim/RaceEvents';
import {
  resolveRuleset,
  TrackLimitsTracker,
  type EventRuleset,
  type TrackLimitEvent,
} from '../sim/Ruleset';

export interface Racer {
  id: number;
  car: Vehicle;
  ai: AIDriver | null;
  name: string;
  color: number;
  isPlayer: boolean;
  lap: number;
  lapTimes: number[];
  lastLap: number;
  bestLap: number;
  lapStart: number;
  finished: boolean;
  finishTime: number;
  position: number;
  progress: number;
  lapStarted: boolean;
  prevAlong: number;
  wrongWayTimer: number;
  /** Sector times (ms) for the current lap of this racer. */
  sectorTimes: number[];
  /** Best sector times (ms) across laps. */
  bestSectors: number[];
  /** Time (ms) when the last sector boundary was crossed. */
  sectorStart: number;
  /** 0|1|2 current sector index. */
  sector: number;
  /** Accumulated time penalties in ms under the active ruleset (31.04). */
  penaltyMs: number;
  /** Track-limit warnings accumulated in this event (31.04). */
  warnings: number;
  /** Track-limit / rule violations accumulated in this event (31.04). */
  violations: number;
  /** True when the current lap is invalidated for records (circuit ruleset). */
  lapInvalidated: boolean;
}

export interface RaceOptions {
  track: Track;
  laps: number;
  difficulty: Difficulty;
  /** Event regulation set (31.04). Defaults to 'arcade'. */
  ruleset?: RulesetId;
  onPlayerFinish?: () => void;
  onLapComplete?: (racer: Racer) => void;
  onLapStart?: (racer: Racer) => void;
  onTrackLimitEvent?: (racer: Racer, event: TrackLimitEvent) => void;
  /** Optional event stream: start, sector, lap and finish go there. */
  events?: RaceEventBus;
}

export class RaceManager {
  readonly track: Track;
  readonly laps: number;
  readonly difficulty: Difficulty;
  readonly ruleset: EventRuleset;
  readonly trackLimits: TrackLimitsTracker;
  racers: Racer[] = [];
  time = 0;
  state: 'countdown' | 'racing' | 'finished' = 'countdown';
  private onPlayerFinish?: () => void;
  private onLapComplete?: (racer: Racer) => void;
  private onLapStart?: (racer: Racer) => void;
  private onTrackLimitEvent?: (racer: Racer, event: TrackLimitEvent) => void;
  private events?: RaceEventBus;
  private raceOverTimer = 0;
  private readonly sortedScratch: Racer[] = [];
  private playerRacer: Racer | undefined;

  constructor(opts: RaceOptions) {
    this.track = opts.track;
    this.laps = opts.laps;
    this.difficulty = opts.difficulty;
    this.ruleset = resolveRuleset(opts.ruleset);
    this.trackLimits = new TrackLimitsTracker(this.ruleset);
    this.onPlayerFinish = opts.onPlayerFinish;
    this.onLapComplete = opts.onLapComplete;
    this.onLapStart = opts.onLapStart;
    this.onTrackLimitEvent = opts.onTrackLimitEvent;
    this.events = opts.events;
  }

  addRacer(racer: Omit<Racer, 'position' | 'progress' | 'lapStarted' | 'prevAlong' | 'wrongWayTimer' | 'sectorTimes' | 'bestSectors' | 'sectorStart' | 'sector' | 'penaltyMs' | 'warnings' | 'violations' | 'lapInvalidated'>): Racer {
    const full: Racer = {
      ...racer,
      position: this.racers.length + 1,
      progress: this.gridProgress(racer.car.projection?.along ?? 0),
      lapStarted: false,
      prevAlong: racer.car.projection?.along ?? 0,
      wrongWayTimer: 0,
      sectorTimes: [],
      bestSectors: [],
      sectorStart: 0,
      sector: 0,
      penaltyMs: 0,
      warnings: 0,
      violations: 0,
      lapInvalidated: false,
    };
    this.racers.push(full);
    if (full.isPlayer) this.playerRacer = full;
    this.updatePositions();
    return full;
  }

  get player(): Racer | undefined {
    return this.playerRacer;
  }

  start(): void {
    this.state = 'racing';
    this.events?.publish({ type: 'start', trackId: this.track.spec.id, laps: this.laps });
    for (const r of this.racers) {
      r.prevAlong = r.car.projection?.along ?? 0;
      // Grid slots sit just behind the timing line.
      r.progress = this.gridProgress(r.prevAlong);
      r.lapStarted = r.progress >= 0;
      r.lapStart = 0;
      r.sectorTimes = [];
      r.bestSectors = [];
      r.sectorStart = 0;
      r.sector = 0;
      if (r.lapStarted) this.onLapStart?.(r);
    }
    this.updatePositions();
  }

  update(dt: number): void {
    if (this.state !== 'racing') {
      this.updatePositions();
      return;
    }
    this.time += dt * 1000;

    for (const r of this.racers) {
      const proj = r.car.projection;
      if (!proj) continue;
      const along = proj.along;
      const len = this.track.length;

      if (r.finished) continue;

      // Unwrap both directions so reversing across the line cannot add a lap
      // or jump a car from the back of the grid to the front.
      const delta = along - r.prevAlong;
      const travel = delta - Math.round(delta / len) * len;
      // A jump wider than half a lap in one step is not driving: the car was
      // teleported or reset onto a distant part of the track. Accept the new
      // place without moving progress, so a shortcut cannot be credited.
      if (Math.abs(travel) > len / 2) {
        r.prevAlong = along;
        continue;
      }
      const previousProgress = r.progress;
      r.progress += travel;
      r.prevAlong = along;

      const lapBase = (r.lap - 1) * len;
      // Inline crossings: this loop runs for every racer on every fixed step,
      // so per-step closures were pure garbage.
      if (!r.lapStarted && previousProgress < lapBase && r.progress >= lapBase) {
        r.lapStarted = true;
        r.lapStart = r.sectorStart = this.time - dt * 1000 * (r.progress - lapBase) / travel;
        this.onLapStart?.(r);
      }

      if (r.lapStarted) {
        const limitEv = this.trackLimits.observe(r.id, this.track, proj.lateral, r.car.speedKmh / 3.6);
        if (limitEv) {
          this.syncLimitStatus(r);
          this.onTrackLimitEvent?.(r, limitEv);
        }
        while (r.sector < 2) {
          const boundary = lapBase + len * (r.sector + 1) / 3;
          if (!(previousProgress < boundary && r.progress >= boundary)) break;
          this.recordSector(r, this.time - dt * 1000 * (r.progress - boundary) / travel);
          r.sector++;
        }
        const finishBoundary = lapBase + len;
        if (r.sector === 2 && previousProgress < finishBoundary && r.progress >= finishBoundary) {
          const finish = this.time - dt * 1000 * (r.progress - finishBoundary) / travel;
          this.recordSector(r, finish);
          r.lastLap = finish - r.lapStart;
          r.lapTimes.push(r.lastLap);
          if (!r.lapInvalidated && (!r.bestLap || r.lastLap < r.bestLap)) r.bestLap = r.lastLap;

          r.lap++;
          this.events?.publish({ type: 'lap', racerId: r.id, lap: r.lap, ms: Math.round(r.lastLap) });
          this.onLapComplete?.(r);
          if (r.lap > this.laps) {
            r.finished = true;
            r.finishTime = finish + r.penaltyMs;
            r.lap = this.laps;
            r.progress = lapBase + len;
            this.events?.publish({ type: 'finish', racerId: r.id, position: r.position, ms: Math.round(r.finishTime) });
            if (r.isPlayer) this.onPlayerFinish?.();
          } else {
            r.lapStart = r.sectorStart = finish;
            r.sector = 0;
            r.sectorTimes = [];
            this.trackLimits.onNewLap(r.id);
            this.syncLimitStatus(r);
            this.onLapStart?.(r);
          }
        }
      }

      // Wrong-way detection for the player.
      if (r.isPlayer) {
        const facing = r.car.velocity.dot(proj.tangent);
        if (facing < -3) r.wrongWayTimer += dt;
        else r.wrongWayTimer = Math.max(0, r.wrongWayTimer - dt * 2);
      }
    }

    this.updatePositions();

    if (this.state === 'racing') {
      let allFinished = true;
      for (let i = 0; i < this.racers.length; i++) {
        if (!this.racers[i].finished) { allFinished = false; break; }
      }
      if (allFinished) {
        this.raceOverTimer += dt;
        if (this.raceOverTimer > 1.2) this.state = 'finished';
      }
    }
  }

  private gridProgress(along: number): number {
    return along > this.track.length / 2 ? along - this.track.length : along;
  }

  private recordSector(racer: Racer, time: number): void {
    const elapsed = time - racer.sectorStart;
    racer.sectorTimes[racer.sector] = elapsed;
    const best = racer.bestSectors[racer.sector];
    if (!best || elapsed < best) racer.bestSectors[racer.sector] = elapsed;
    this.events?.publish({ type: 'sector', racerId: racer.id, lap: racer.lap, sector: racer.sector + 1, ms: Math.round(elapsed) });
    racer.sectorStart = time;
  }

  /** True when the racer is on the road or kerb, not on the grass verge. */
  isOnRoute(racer: Racer): boolean {
    const proj = racer.car.projection;
    return !!proj && Math.abs(proj.lateral) <= this.track.halfWidth + 1.15;
  }

  /** True when `a` must rank ahead of `b`; ties keep insertion order. */
  private ranksBefore(a: Racer, b: Racer): boolean {
    if (a.finished && b.finished) {
      // Winner first by crossing time; an exact dead heat keeps the
      // grid order, which is the racer insertion order.
      return a.finishTime !== b.finishTime && a.finishTime < b.finishTime;
    }
    if (a.finished) return true;
    if (b.finished) return false;
    return a.progress > b.progress;
  }

  private updatePositions(): void {
    // Stable insertion sort in reusable storage: 8 racers, zero per-step
    // array/closure allocations and no indexOf in the comparator.
    const sorted = this.sortedScratch;
    const racers = this.racers;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      let j = i - 1;
      while (j >= 0 && this.ranksBefore(r, sorted[j])) {
        sorted[j + 1] = sorted[j];
        j--;
      }
      sorted[j + 1] = r;
    }
    sorted.length = racers.length;
    for (let i = 0; i < sorted.length; i++) sorted[i].position = i + 1;
  }

  /** Racers in running order. */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => a.position - b.position);
  }

  /** Approximate time gap in seconds to the leader. */
  gapToLeader(racer: Racer): number {
    const leader = this.standings()[0];
    if (!leader || leader === racer) return 0;
    if (racer.finished && leader.finished) return (racer.finishTime - leader.finishTime) / 1000;
    const distance = leader.progress - racer.progress;
    const speed = Math.max(18, leader.car.telemetry.speedKmh / 3.6);
    return distance / speed;
  }

  applyRecoveryPenalty(racerId: number): TrackLimitEvent | null {
    const racer = this.racers.find((r) => r.id === racerId);
    if (!racer || racer.finished) return null;
    const ev = this.trackLimits.applyRecoveryPenalty(racerId);
    if (ev) {
      this.syncLimitStatus(racer);
      this.onTrackLimitEvent?.(racer, ev);
    }
    return ev;
  }

  applyCollisionPenalty(racerId: number): TrackLimitEvent | null {
    const racer = this.racers.find((r) => r.id === racerId);
    if (!racer || racer.finished) return null;
    const ev = this.trackLimits.applyCollisionPenalty(racerId);
    if (ev) {
      this.syncLimitStatus(racer);
      this.onTrackLimitEvent?.(racer, ev);
    }
    return ev;
  }

  private syncLimitStatus(r: Racer): void {
    const st = this.trackLimits.status(r.id);
    r.warnings = st.warnings;
    r.violations = st.violations;
    r.penaltyMs = st.penaltyMs;
    r.lapInvalidated = st.lapInvalidated;
  }

  toStates(): RacerState[] {
    return this.standings().map((r) => ({
      id: r.id,
      name: r.name,
      isPlayer: r.isPlayer,
      color: r.color,
      lap: r.lap,
      progress: r.progress,
      finished: r.finished,
      finishTime: r.finishTime,
      lastLapTime: r.lastLap,
      bestLapTime: r.bestLap,
      totalTime: r.finished ? r.finishTime : this.time + r.penaltyMs,
      position: r.position,
    }));
  }
}
