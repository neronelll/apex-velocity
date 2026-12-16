import { pointsForPosition } from '../data/championship';
import type { CareerState } from '../types';

/**
 * One atomic payout for a finished race. Money, race counters and the
 * championship stage are computed on a copy of the save model and then
 * persisted with a single write. The race id is recorded in the same
 * write, so a repeated settle (duplicate event, reload on the results
 * screen, re-entry) can never pay twice.
 */

export interface PayoutOutcome {
  position: number;
  points: number;
  stageIndex: number;
  completed: boolean;
  won: boolean;
  playerStanding: number;
}

export interface RacePayoutResult {
  money: number;
  position: number;
  /** True when this call applied the payout; false when it was a repeat. */
  applied: boolean;
  /** Balance after the payout (unchanged on a repeat). */
  balance: number;
  /** Championship points gained (0 outside a career stage). */
  points: number;
  /** True when the finish counted as a rated win (position 1 and the player drove at least once, 04.03). */
  ratedWin: boolean;
  outcome?: PayoutOutcome;
}

export interface PayoutCareerStage {
  trackId: string;
  order: { name: string; isPlayer: boolean }[];
  playerTime: number;
}

export interface PayoutSaveData {
  money: number;
  races: number;
  wins: number;
  earned: number;
  paidRaceIds: string[];
  career: CareerState | null;
}

export interface PayoutDeps {
  load(): PayoutSaveData | null;
  persist(data: PayoutSaveData): void;
}

function pointsForStage(stage: PayoutCareerStage): number {
  const index = stage.order.findIndex((r) => r.isPlayer);
  return index >= 0 ? pointsForPosition(index + 1) : 0;
}

export class RacePayout {
  constructor(private deps: PayoutDeps) {}

  /** True once this race id has been paid in the stored save. */
  isPaid(raceId: string): boolean {
    const data = this.deps.load();
    return !!data && data.paidRaceIds.includes(raceId);
  }

  /** Championship points for this stage, computed the same way on a repeat. */
  stagePoints(input: {
    position: number;
    stage?: PayoutCareerStage;
  }): number {
    return input.stage ? pointsForStage(input.stage) : 0;
  }

  /**
   * Apply the race result exactly once for `raceId`. A repeat call with the
   * same id returns the already-applied totals without writing anything.
   */
  settle(input: {
    raceId: string;
    position: number;
    money: number;
    trackId: string;
    stage?: PayoutCareerStage;
    stageCount?: number;
    /** Player gave at least one real command this race; idle-only finishes never count as rated wins (04.03). Defaults to true for older callers. */
    playerDrove?: boolean;
  }): RacePayoutResult {
    const data = this.deps.load();
    if (!data) throw new Error('RacePayout: no save data loaded');

    const ratedWin = input.position === 1 && input.playerDrove !== false;
    if (data.paidRaceIds.includes(input.raceId)) {
      return {
        money: input.money,
        position: input.position,
        applied: false,
        balance: data.money,
        points: input.stage ? pointsForStage(input.stage) : 0,
        ratedWin,
      };
    }

    const points = input.stage ? pointsForStage(input.stage) : 0;
    const next: PayoutSaveData = {
      ...data,
      money: Math.max(0, data.money + Math.round(input.money)),
      races: data.races + 1,
      wins: data.wins + (ratedWin ? 1 : 0),
      earned: data.earned + Math.max(0, Math.round(input.money)),
      paidRaceIds: [...data.paidRaceIds, input.raceId],
      career: data.career ? structuredClone(data.career) : null,
    };

    let outcome: PayoutOutcome | undefined;
    if (input.stage) {
      const career = next.career ?? { stage: 0, standings: [], results: [], completed: false, won: false };
      const stageIndex = career.stage;
      input.stage.order.forEach((racer, index) => {
        const gained = pointsForPosition(index + 1);
        const entry = career.standings.find((s) => s.name === racer.name);
        if (entry) entry.points += gained;
        else career.standings.push({ name: racer.name, isPlayer: racer.isPlayer, points: gained });
      });
      career.results.push({
        trackId: input.stage.trackId,
        position: input.position,
        points,
        totalTime: input.stage.playerTime,
      });
      const total = input.stageCount ?? career.results.length;
      career.stage = Math.min(total, career.stage + 1);
      career.completed = career.stage >= total;
      career.won = career.completed
        ? [...career.standings].sort((a, b) => b.points - a.points)[0]?.isPlayer ?? false
        : false;
      next.career = career;
      outcome = {
        position: input.position,
        points,
        stageIndex,
        completed: career.completed,
        won: career.won,
        playerStanding:
          [...career.standings].sort((a, b) => b.points - a.points).findIndex((s) => s.isPlayer) + 1,
      };
    }

    // Single persist: money, counters, career and the paid-id all land at once.
    this.deps.persist(next);
    return {
      money: input.money,
      position: input.position,
      applied: true,
      balance: next.money,
      points,
      ratedWin,
      outcome,
    };
  }
}
