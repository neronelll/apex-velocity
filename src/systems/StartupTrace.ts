/**
 * Startup timing marks: one cold-entry report and one report per race start.
 * Cheap enough to stay on: a mark writes only once and does no DOM work.
 */

export const BOOT_MARKS = ['navigation', 'boot', 'menu-ready'] as const;
export const RACE_MARKS = ['geometry', 'compiled', 'first-frame', 'go'] as const;

export type BootMark = typeof BOOT_MARKS[number];
export type RaceMark = typeof RACE_MARKS[number];

export interface StartupInterval {
  from: string;
  to: string;
  ms: number;
}

export interface StartupReport {
  /** Milliseconds from navigation start to now. */
  sinceNavigationMs: number;
  race: number;
  marks: Record<string, number>;
  /** Cold entry plus the latest race start. */
  intervals: StartupInterval[];
}

const round = (value: number): number => Math.round(value * 10) / 10;

export class StartupTrace {
  private readonly now: () => number;
  private readonly origin: number;
  private boot = new Map<string, number>();
  private race = new Map<string, number>();
  private raceCount = 0;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
    this.origin = now();
  }

  /** Mark a cold-entry phase. Repeated marks keep the first time. */
  bootMark(name: BootMark): void {
    if (!this.boot.has(name)) this.boot.set(name, this.now());
  }

  /** Start a new race report. Clears the previous race marks only. */
  beginRace(): void {
    this.raceCount += 1;
    this.race = new Map([['tap', this.now()]]);
  }

  /** Mark a race phase. Repeated marks, e.g. a double tap, keep the first. */
  raceMark(name: RaceMark): void {
    if (!this.raceCount) this.beginRace();
    if (!this.race.has(name)) this.race.set(name, this.now());
  }

  report(): StartupReport {
    const marks: Record<string, number> = {};
    for (const [k, v] of this.boot) marks[k] = round(v - this.origin);
    for (const [k, v] of this.race) marks[k] = round(v - this.origin);

    const intervals: StartupInterval[] = [];
    const add = (from: string, to: string): void => {
      const a = this.boot.get(from) ?? this.race.get(from);
      const b = this.boot.get(to) ?? this.race.get(to);
      if (a === undefined || b === undefined) return;
      intervals.push({ from, to, ms: round(Math.max(0, b - a)) });
    };
    add('navigation', 'boot');
    add('boot', 'menu-ready');
    add('tap', 'geometry');
    add('geometry', 'compiled');
    add('compiled', 'first-frame');
    add('first-frame', 'go');
    add('tap', 'go');

    return {
      sinceNavigationMs: round(this.now() - this.origin),
      race: this.raceCount,
      marks,
      intervals,
    };
  }
}

export const trace = new StartupTrace();

/** A new race may only start when the game is idle. */
export function canStartRace(state: string): boolean {
  return state !== 'loading';
}

/** One start request at a time: a double tap cannot queue two builds. */
export class StartGate {
  private busy = false;

  begin(state: string): boolean {
    if (this.busy || !canStartRace(state)) return false;
    this.busy = true;
    return true;
  }

  end(): void {
    this.busy = false;
  }

  get pending(): boolean {
    return this.busy;
  }
}
