/**
 * Race event stream.
 *
 * A sub-step publishes into a queue. The frame drains the queue once, before
 * the UI updates, so a consumer sees each event exactly once even when two
 * events happen in the same frame.
 */

export type RaceEventData =
  | { type: 'start'; trackId: string; laps: number }
  | { type: 'sector'; racerId: number; lap: number; sector: number; ms: number }
  | { type: 'lap'; racerId: number; lap: number; ms: number }
  | { type: 'collision'; a: number; b: number; impact: number }
  | { type: 'drift'; racerId: number; points: number }
  | { type: 'finish'; racerId: number; position: number; ms: number }
  | { type: 'reward'; money: number; points: number; position: number };

export type RaceEvent = RaceEventData & { raceId: number; tick: number };

export type RaceEventSink = (event: RaceEvent) => void;

export class RaceEventBus {
  raceId: number;
  /** Current fixed tick. The simulation sets it before every step. */
  tick = 0;
  private queue: RaceEvent[] = [];
  private sinks = new Set<RaceEventSink>();

  constructor(raceId = 0) {
    this.raceId = raceId;
  }

  /** Start a new race: new id, tick back to zero, empty queue. */
  setRace(raceId: number): void {
    this.raceId = raceId;
    this.tick = 0;
    this.queue.length = 0;
  }

  publish(data: RaceEventData, tick = this.tick): void {
    this.queue.push({ ...data, raceId: this.raceId, tick });
  }

  /** Returns the unsubscribe function. */
  subscribe(sink: RaceEventSink): () => void {
    this.sinks.add(sink);
    return () => { this.sinks.delete(sink); };
  }

  /** Drop every subscription and queued event, e.g. on a race restart. */
  clear(): void {
    this.sinks.clear();
    this.queue.length = 0;
  }

  /** Deliver every queued event once. Returns the batch that was delivered. */
  flush(): RaceEvent[] {
    if (!this.queue.length) return [];
    const batch = this.queue;
    this.queue = [];
    for (const sink of [...this.sinks]) {
      for (const event of batch) {
        try {
          sink(event);
        } catch (err) {
          console.error('Race event sink failed', err);
        }
      }
    }
    return batch;
  }

  get pending(): number {
    return this.queue.length;
  }

  get listeners(): number {
    return this.sinks.size;
  }
}
