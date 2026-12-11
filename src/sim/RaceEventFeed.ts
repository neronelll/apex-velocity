/**
 * Translates race state into events on the bus.
 * The game loop and a headless race call the same methods, so a test that
 * drives a race exercises the real event path and not a copy of it.
 */

import type { Contact } from './Contact';
import type { RaceReward } from './RaceReward';
import type { RaceEventBus } from './RaceEvents';

export interface DriftSource {
  id: number;
  car: { telemetry: { driftBanked: number } };
}

export class RaceEventFeed {
  constructor(private readonly bus: RaceEventBus) {}

  /** One collision event per contact. */
  contacts(contacts: Contact[]): number {
    for (const contact of contacts) {
      this.bus.publish({
        type: 'collision',
        a: contact.a,
        b: contact.b,
        impact: Math.round(contact.strength * 100) / 100,
      });
    }
    return contacts.length;
  }

  /** One drift event per car that banked points this step. */
  drift(racers: Iterable<DriftSource>): number {
    let sent = 0;
    for (const racer of racers) {
      const banked = racer.car.telemetry.driftBanked;
      if (banked > 0) {
        this.bus.publish({ type: 'drift', racerId: racer.id, points: Math.round(banked) });
        sent += 1;
      }
    }
    return sent;
  }

  reward(reward: RaceReward, points: number, position: number): void {
    this.bus.publish({
      type: 'reward',
      money: reward.money,
      points,
      position,
    });
  }
}
