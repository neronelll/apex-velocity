/** Event types used by the achievement checker. */

import type { Difficulty } from '../types';

export type AchievementEvent =
  | {
      type: 'race';
      position: number;
      trackId: string;
      difficulty: Difficulty;
      topSpeed: number;
      bestDrift: number;
      stock: boolean;
      isRecord: boolean;
    }
  | { type: 'purchase'; level: number }
  | { type: 'money'; total: number }
  | { type: 'record' }
  | { type: 'career-win' }
  | { type: 'tick' };
