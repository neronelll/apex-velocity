/** The APEX CUP championship: fixed stages, fixed rivals, points table. */

import type { CareerState, Difficulty } from '../types';

export interface ChampionshipStage {
  trackId: string;
  laps: number;
  difficulty: Difficulty;
  note: string;
}

export const POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4];

export const CAREER_RIVALS = ['R. VOSS', 'K. AMARI', 'D. LARSEN', 'M. OKADA', 'S. NOVAK', 'J. REYES', 'T. BLAKE'];

export const CHAMPIONSHIP = {
  id: 'apex-cup',
  name: 'APEX CUP',
  season: 'SEASON 1',
  stages: [
    { trackId: 'neon-bay', laps: 3, difficulty: 'pro', note: 'Night opener' },
    { trackId: 'salt-flats', laps: 3, difficulty: 'pro', note: 'Flat out' },
    { trackId: 'alpine-pass', laps: 3, difficulty: 'pro', note: 'Mountain climb' },
    { trackId: 'tokyo-spiral', laps: 3, difficulty: 'pro', note: 'Street fight' },
    { trackId: 'canyon-run', laps: 3, difficulty: 'elite', note: 'Title decider' },
  ] as ChampionshipStage[],
};

export const pointsForPosition = (position: number): number =>
  POINTS_TABLE[Math.min(POINTS_TABLE.length - 1, Math.max(0, position - 1))] ?? 0;

export const stageCount = (): number => CHAMPIONSHIP.stages.length;

/** A fresh season with every rival on zero points. */
export const championshipDefaults = (): CareerState => ({
  stage: 0,
  standings: [
    { name: 'YOU', isPlayer: true, points: 0 },
    ...CAREER_RIVALS.map((name) => ({ name, isPlayer: false, points: 0 })),
  ],
  results: [],
  completed: false,
  won: false,
});
