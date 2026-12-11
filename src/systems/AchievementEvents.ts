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
      /** Versioned catalogue the race series was started under (03.06). */
      catalogueVersion?: number;
    }
  | { type: 'purchase'; level: number }
  | { type: 'money'; total: number }
  | { type: 'record' }
  | { type: 'career-win' }
  | { type: 'tick' };
