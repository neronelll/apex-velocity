import { describe, expect, it } from 'vitest';
import { canTransition, isIdle, SessionCounter } from '../src/core/GameState';

describe('game state transitions', () => {
  it('allows the normal race path', () => {
    const path = ['menu', 'loading', 'countdown', 'racing', 'finished', 'menu'] as const;
    for (let i = 1; i < path.length; i++) {
      expect(canTransition(path[i - 1], path[i])).toBe(true);
    }
  });

  it('allows pause, resume, restart and quit', () => {
    expect(canTransition('racing', 'paused')).toBe(true);
    expect(canTransition('paused', 'racing')).toBe(true);
    expect(canTransition('paused', 'loading')).toBe(true);
    expect(canTransition('finished', 'loading')).toBe(true);
    expect(canTransition('loading', 'menu')).toBe(true);
    expect(canTransition('racing', 'menu')).toBe(true);
  });

  it('rejects impossible jumps', () => {
    expect(canTransition('menu', 'racing')).toBe(false);
    expect(canTransition('loading', 'racing')).toBe(false);
    expect(canTransition('countdown', 'finished')).toBe(false);
    expect(canTransition('finished', 'racing')).toBe(false);
    expect(canTransition('menu', 'finished')).toBe(false);
  });

  it('treats only loading as busy', () => {
    expect(isIdle('loading')).toBe(false);
    expect(isIdle('menu')).toBe(true);
    expect(isIdle('racing')).toBe(true);
  });
});

describe('session counter', () => {
  it('issues increasing ids and accepts only the latest', () => {
    const sessions = new SessionCounter();
    const first = sessions.next();
    const second = sessions.next();
    expect(second).toBeGreaterThan(first);
    expect(sessions.isCurrent(second)).toBe(true);
    expect(sessions.isCurrent(first)).toBe(false);
  });

  it('invalidates a pending session when the player quits', () => {
    const sessions = new SessionCounter();
    const id = sessions.next();
    sessions.cancel();
    expect(sessions.isCurrent(id)).toBe(false);
    expect(sessions.next()).toBeGreaterThan(id);
  });

  it('never accepts id zero', () => {
    const sessions = new SessionCounter();
    expect(sessions.isCurrent(0)).toBe(false);
  });
});
