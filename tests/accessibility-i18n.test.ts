/** 34.04: RU/EN shared table, effects intensity, storage and CSS. */
import { describe, expect, it } from 'vitest';
// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync } from 'node:fs';
import { resolveLang, STRINGS, t, effectsBand, clampIntensity, storedIntensity } from '../src/ui/strings';
import { TUTORIAL_STEPS, stepText, tutorialPrompt, newTutorialState } from '../src/ui/Tutorial';
import { cameraFx } from '../src/systems/CameraRig';
import { normalizeSaveForTest } from '../src/utils/storage';

const read = readFileSync as unknown as (p: URL, e: string) => string;
const css = read(new URL('../src/styles/main.css', import.meta.url), 'utf8');
const html = read(new URL('../index.html', import.meta.url), 'utf8');

describe('string table', () => {
  it('every key has both languages', () => {
    for (const [key, entry] of Object.entries(STRINGS)) {
      expect(entry.en, key).toBeTruthy();
      expect(entry.ru, key).toBeTruthy();
    }
  });
  it('substitutes vars and falls back without vars', () => {
    expect(t('en', 'driftPoints', { points: 120 })).toBe('DRIFT +120 PTS');
    expect(t('ru', 'driftPoints', { points: 120 })).toBe('ДРИФТ +120 ОЧКОВ');
    expect(t('en', 'lapOf', { lap: 2, laps: 3 })).toContain('2/3');
  });
  it('critical warnings exist in both languages', () => {
    for (const k of ['wrongWay', 'lapInvalidated', 'finalLap', 'finish'] as const) {
      expect(t('ru', k)).not.toBe(t('en', k));
    }
    expect(t('ru', 'wrongWay')).toBe('НЕ ТОЙ ДОРОГОЙ');
  });
});

describe('resolveLang', () => {
  it('stored value wins, else device, else en', () => {
    expect(resolveLang('ru', 'en-US')).toBe('ru');
    expect(resolveLang('en', 'ru-RU')).toBe('en');
    expect(resolveLang(undefined, 'ru-RU')).toBe('ru');
    expect(resolveLang('xx', 'fr-FR')).toBe('en');
    expect(resolveLang(undefined, undefined)).toBe('en');
  });
});

describe('effects intensity', () => {
  it('bands', () => {
    expect(effectsBand(0)).toBe('off');
    expect(effectsBand(0.01)).toBe('off');
    expect(effectsBand(0.3)).toBe('low');
    expect(effectsBand(0.5)).toBe('standard');
    expect(effectsBand(0.85)).toBe('full');
    expect(effectsBand(1)).toBe('full');
  });
  it('clamps and migrates comfort-off to 0', () => {
    expect(clampIntensity(-1)).toBe(0);
    expect(clampIntensity(2)).toBe(1);
    expect(clampIntensity(NaN)).toBe(1);
    expect(storedIntensity(undefined, { shake: false })).toBe(0);
    expect(storedIntensity(undefined, { flashes: false })).toBe(0);
    expect(storedIntensity(0.4, { shake: false })).toBe(0.4);
    expect(storedIntensity(undefined, {})).toBe(1);
  });
  it('scales camera effects', () => {
    expect(cameraFx(true, { shake: true, flashes: true, intensity: 0 }).intensity).toBe(0);
    expect(cameraFx(true, { shake: true, flashes: true, intensity: 0.5 }).intensity).toBe(0.5);
    expect(cameraFx(false, { shake: true, flashes: true, intensity: 1 }).intensity).toBe(0);
    expect(cameraFx(true, { shake: true, flashes: true }).intensity).toBe(1);
  });
});

describe('tutorial localisation', () => {
  it('prompt texts localise, English default kept', () => {
    expect(stepText(TUTORIAL_STEPS[0])).toContain('STEER');
    expect(stepText(TUTORIAL_STEPS[0], 'ru')).toContain('РУЛЬ');
    expect(tutorialPrompt(newTutorialState(), 'ru')).toContain('РУЛЬ');
  });
});

describe('storage sanitisation', () => {
  it('bad lang dropped, intensity clamped, comfort-off kept at 0', () => {
    const a = normalizeSaveForTest({ settings: { lang: 'xx', effectsIntensity: 5 } } as never);
    expect(a.settings.lang).toBeUndefined();
    expect(a.settings.effectsIntensity).toBe(1);
    const b = normalizeSaveForTest({ settings: { comfortFlashes: false } } as never);
    expect(b.settings.effectsIntensity).toBe(0);
    const c = normalizeSaveForTest({ settings: { lang: 'ru', effectsIntensity: 0.3 } } as never);
    expect(c.settings.lang).toBe('ru');
    expect(c.settings.effectsIntensity).toBeCloseTo(0.3);
  });
});

describe('HTML/CSS accessibility', () => {
  it('settings has language chips and intensity slider', () => {
    expect(html).toContain('data-lang="ru"');
    expect(html).toContain('id="set-effects-intensity"');
    expect(html).toContain('id="screen-settings-title"');
  });
  it('weak hint contrast raised, long strings wrap, skip is 44px', () => {
    expect(css).not.toContain('rgba(180, 194, 208, 0.55)');
    expect(css).toContain('rgba(204, 218, 232, 0.92)');
    expect(css).toContain('max-width: min(92vw, 640px)');
    expect(css).toContain('min-height: var(--touch-min)');
  });
  it('safe-area tokens preserved (11.03)', () => {
    expect(css).toContain('--safe-top: env(safe-area-inset-top');
    expect(css).toContain('--touch-min: 44px');
  });
});
