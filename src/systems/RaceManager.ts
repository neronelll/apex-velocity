/** Race state: laps, timing, positions, wrong-way detection and finish order. */

import type { Vehicle } from '../sim/Vehicle';
import type { AIDriver } from '../entities/AIDriver';
import type { Track } from '../world/Track';
import type { Difficulty, RacerState } from '../types';
import type { RaceEventBus } from '../sim/RaceEvents';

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
}

export interface RaceOptions {
  track: Track;
  laps: number;
  difficulty: Difficulty;
  onPlayerFinish?: () => void;
  onLapComplete?: (racer: Racer) => void;
  onLapStart?: (racer: Racer) => void;
  /** Optional event stream: start, sector, lap and finish go there. */
  events?: RaceEventBus;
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
  private onLapStart?: (racer: Racer) => void;
  private events?: RaceEventBus;
  private raceOverTimer = 0;

  constructor(opts: RaceOptions) {
    this.track = opts.track;
    this.laps = opts.laps;
    this.difficulty = opts.difficulty;
    this.onPlayerFinish = opts.onPlayerFinish;
    this.onLapComplete = opts.onLapComplete;
    this.onLapStart = opts.onLapStart;
    this.events = opts.events;
  }

  addRacer(racer: Omit<Racer, 'position' | 'progress' | 'lapStarted' | 'prevAlong' | 'wrongWayTimer' | 'sectorTimes' | 'bestSectors' | 'sectorStart' | 'sector'>): Racer {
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
    };
    this.racers.push(full);
    this.updatePositions();
    return full;
  }

  get player(): Racer | undefined {
    return this.racers.find((r) => r.isPlayer);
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
      const crossed = (distance: number): boolean =>
        previousProgress < distance && r.progress >= distance;
      const crossingTime = (distance: number): number =>
        this.time - dt * 1000 * (r.progress - distance) / travel;

      if (!r.lapStarted && crossed(lapBase)) {
        r.lapStarted = true;
        r.lapStart = r.sectorStart = crossingTime(lapBase);
        this.onLapStart?.(r);
      }

      if (r.lapStarted) {
        while (r.sector < 2) {
          const boundary = lapBase + len * (r.sector + 1) / 3;
          if (!crossed(boundary)) break;
          this.recordSector(r, crossingTime(boundary));
          r.sector++;
        }
        if (r.sector === 2 && crossed(lapBase + len)) {
          const finish = crossingTime(lapBase + len);
          this.recordSector(r, finish);
          r.lastLap = finish - r.lapStart;
          r.lapTimes.push(r.lastLap);
          if (!r.bestLap || r.lastLap < r.bestLap) r.bestLap = r.lastLap;

          r.lap++;
          this.events?.publish({ type: 'lap', racerId: r.id, lap: r.lap, ms: Math.round(r.lastLap) });
          this.onLapComplete?.(r);
          if (r.lap > this.laps) {
            r.finished = true;
            r.finishTime = finish;
            r.lap = this.laps;
            r.progress = lapBase + len;
            this.events?.publish({ type: 'finish', racerId: r.id, position: r.position, ms: Math.round(r.finishTime) });
            if (r.isPlayer) this.onPlayerFinish?.();
          } else {
            r.lapStart = r.sectorStart = finish;
            r.sector = 0;
            r.sectorTimes = [];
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

    if (this.state === 'racing' && this.racers.every((r) => r.finished)) {
      this.raceOverTimer += dt;
      if (this.raceOverTimer > 1.2) this.state = 'finished';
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

  private updatePositions(): void {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) {
        // Winner first by crossing time; an exact dead heat keeps the
        // grid order, which is the racer insertion order.
        if (a.finishTime !== b.finishTime) return a.finishTime - b.finishTime;
        return this.racers.indexOf(a) - this.racers.indexOf(b);
      }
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
