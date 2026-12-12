/**
 * Game states, allowed transitions and race session tokens.
 * Pure module: no DOM, no renderer, safe to unit-test.
 */

export type GameState = 'menu' | 'loading' | 'countdown' | 'racing' | 'paused' | 'finished';

const TRANSITIONS: Record<GameState, GameState[]> = {
  menu: ['loading'],
  loading: ['countdown', 'menu'],
  countdown: ['racing', 'paused', 'menu'],
  racing: ['paused', 'finished', 'menu'],
  paused: ['racing', 'menu', 'loading'],
  finished: ['menu', 'loading'],
};

export function canTransition(from: GameState, to: GameState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** True when the game is not in the middle of loading a race. */
export function isIdle(state: GameState): boolean {
  return state !== 'loading';
}

/**
 * A race session token is created for every accepted start. Results from an
 * older token are stale after a quit, background return or another start.
 */
export class SessionCounter {
  private currentId = 0;

  next(): number {
    this.currentId += 1;
    return this.currentId;
  }

  cancel(): void {
    this.currentId += 1;
  }

  isCurrent(id: number): boolean {
    return id > 0 && id === this.currentId;
  }

  get current(): number {
    return this.currentId;
  }
}
