/** Pure prize maths for a finished race. */

import { BEST_LAP_BONUS, CAREER_STAGE_BONUS, moneyForPosition } from '../data/upgrades';

export interface RewardInput {
  /** Finishing position, 1 is the win. */
  position: number;
  newBestLap: boolean;
  careerRace: boolean;
}

export interface RaceReward {
  prize: number;
  lapBonus: number;
  stageBonus: number;
  /** What the player is paid in total. */
  money: number;
}

export function raceReward(input: RewardInput): RaceReward {
  const prize = moneyForPosition(input.position);
  const lapBonus = input.newBestLap ? BEST_LAP_BONUS : 0;
  const stageBonus = input.careerRace ? CAREER_STAGE_BONUS : 0;
  return { prize, lapBonus, stageBonus, money: prize + lapBonus + stageBonus };
}
