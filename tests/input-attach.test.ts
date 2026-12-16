import { describe, expect, it } from 'vitest';
import source from '../src/core/Game.ts?raw';

/**
 * Regression guard for 10.05: the player input (keyboard, gamepad, touch
 * buttons) is only live after `Input.attach`. A refactor dropped the call, so
 * the car moved on assists alone and no key or touch reached the car.
 */
describe('player input wiring', () => {
  it('attaches the input layer while the game boots', () => {
    expect(source).toMatch(/this\.input\.attach\(document\.body\)/);
  });

  it('does not attach twice', () => {
    expect(source.match(/this\.input\.attach\(/g)).toHaveLength(1);
  });
});
