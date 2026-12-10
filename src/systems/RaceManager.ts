/** Race state: laps, timing, positions, wrong-way detection and finish order. */

import type { Car } from '../entities/Car';
import type { AIDriver } from '../entities/AIDriver';
import type { Track } from '../world/Track';
import type { Difficulty, RacerState } from '../types';

export interface Racer {
  id: number;
  car: Car;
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
  passedHalf: boolean;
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
}

export interface RaceOptions {
  track: Track;
  laps: number;
  difficulty: Difficulty;
  onPlayerFinish?: () => void;
  onLapComplete?: (racer: Racer) => void;
}

export class RaceManager {
  readonly track: Track;
  readonly laps: number;
  readonly difficulty: Difficulty;
  racers: Racer[] = [];
  time = 0;
  state: 'countdown' | 'racing' | 'finished' = 'countdown';
  private onPlayerFinish?: () => void;
  private onLapComplete?: (racer: Racer) => void;
  private raceOverTimer = 0;

  constructor(opts: RaceOptions) {
    this.track = opts.track;
    this.laps = opts.laps;
    this.difficulty = opts.difficulty;
    this.onPlayerFinish = opts.onPlayerFinish;
    this.onLapComplete = opts.onLapComplete;
  }

  addRacer(racer: Omit<Racer, 'position' | 'progress' | 'passedHalf' | 'prevAlong' | 'wrongWayTimer' | 'sectorTimes' | 'bestSectors' | 'sectorStart' | 'sector'>): Racer {
    const full: Racer = {
      ...racer,
      position: this.racers.length + 1,
      progress: 0,
      passedHalf: false,
      prevAlong: 0,
      wrongWayTimer: 0,
      sectorTimes: [],
      bestSectors: [],
      sectorStart: 0,
      sector: 0,
    };
    this.racers.push(full);
    return full;
  }

  get player(): Racer | undefined {
    return this.racers.find((r) => r.isPlayer);
  }

  start(): void {
    this.state = 'racing';
    for (const r of this.racers) {
      r.prevAlong = r.car.projection?.along ?? 0;
      r.progress = (r.lap - 1) * this.track.length + r.prevAlong;
      r.lapStart = 0;
      r.sectorTimes = [];
      r.bestSectors = [];
      r.sectorStart = 0;
      r.sector = 0;
    }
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

      if (!r.finished) {
        // Mark the halfway point so reversing over the line cannot count.
        if (along > len * 0.45 && along < len * 0.8) r.passedHalf = true;
        if (along < len * 0.2) {
          // Keep the flag only until the next crossing is handled.
        }

        // Sector boundaries at 1/3 and 2/3 of the lap.
        const frac = len > 0 ? along / len : 0;
        const sec = frac < 1 / 3 ? 0 : frac < 2 / 3 ? 1 : 2;
        if (sec > r.sector && !r.finished) {
          const sectorTime = this.time - r.sectorStart;
          r.sectorTimes[r.sector] = sectorTime;
          const prevBest = r.bestSectors[r.sector];
          if (!prevBest || sectorTime < prevBest) r.bestSectors[r.sector] = sectorTime;
          r.sectorStart = this.time;
          r.sector = sec;
        } else if (sec < r.sector) {
          r.sector = sec;
        }

        const crossed = r.prevAlong > len * 0.7 && along < len * 0.3;
        const wentBack = r.prevAlong < len * 0.3 && along > len * 0.7;

        if (crossed && r.passedHalf) {
          const lapTime = this.time - r.lapStart;
          r.lapTimes.push(lapTime);
          r.lastLap = lapTime;
          if (r.bestLap === 0 || lapTime < r.bestLap) r.bestLap = lapTime;
          r.lapStart = this.time;
          r.lap += 1;
          r.passedHalf = false;
          if (this.onLapComplete) this.onLapComplete(r);

          {
            const finalSector = this.time - r.sectorStart;
            r.sectorTimes[2] = finalSector;
            const prevBest = r.bestSectors[2];
            if (!prevBest || finalSector < prevBest) r.bestSectors[2] = finalSector;
            r.sectorTimes = [];
            r.sector = 0;
            r.sectorStart = this.time;
          }
          if (r.lap > this.laps) {
            r.finished = true;
            r.finishTime = this.time;
            r.lap = this.laps;
            if (r.isPlayer && this.onPlayerFinish) this.onPlayerFinish();
          }
        } else if (wentBack && !r.passedHalf) {
          r.passedHalf = false;
        }
      }

      // Wrong-way detection for the player.
      if (r.isPlayer) {
        const facing = r.car.velocity.dot(proj.tangent);
        if (facing < -3) r.wrongWayTimer += dt;
        else r.wrongWayTimer = Math.max(0, r.wrongWayTimer - dt * 2);
      }

      r.progress = (r.lap - 1) * len + along;
      r.prevAlong = along;
    }

    this.updatePositions();

    if (this.state === 'racing' && this.racers.every((r) => r.finished)) {
      this.raceOverTimer += dt;
      if (this.raceOverTimer > 1.2) this.state = 'finished';
    }
  }

  private updatePositions(): void {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    sorted.forEach((r, i) => {
      r.position = i + 1;
    });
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
      totalTime: r.finished ? r.finishTime : this.time,
      position: r.position,
    }));
  }
}
