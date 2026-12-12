// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = (readFileSync as (p: string, e: string) => string)('src/styles/main.css', 'utf8');

describe('11.02 interface system', () => {
  it('defines the token scale: type, spacing, touch target, radius, safe areas', () => {
    for (const token of [
      '--fs-caption', '--fs-body', '--fs-title', '--fs-display',
      '--sp-1', '--sp-2', '--sp-3', '--sp-4', '--sp-5', '--sp-6',
      '--touch-min: 44px', '--radius-ui', '--icon-size',
      '--safe-top', '--safe-right', '--safe-bottom', '--safe-left',
      '--danger', '--ok',
    ]) {
      expect(css, token).toContain(token);
    }
  });

  it('buttons and chips keep a 44px touch target', () => {
    expect(css).toMatch(/\.btn \{[^}]*min-height: var\(--touch-min\)/s);
    expect(css).toMatch(/\.chip, \.upg-buy, \.lap-chip \{[^}]*min-height: var\(--touch-min\)/s);
    expect(css).toMatch(/\.stage-row, \.car-card[^}]*min-height: var\(--touch-min\)/s);
  });

  it('wide fixed widths are capped by the viewport', () => {
    expect(css).toContain('min-width: min(210px, 100%)');
    expect(css).toContain('min-width: min(340px, calc(100vw - 24px))');
    expect(css).not.toMatch(/\.modal \{[^}]*min-width: 340px;/s);
  });

  it('covers the verified size bands and rotated forms', () => {
    for (const band of [
      '@media (max-width: 420px)',
      '@media (max-width: 340px)',
      '@media (orientation: landscape) and (max-height: 620px)',
      '@media (orientation: landscape) and (max-height: 460px)',
      '@media (max-width: 900px)',
      '@media (max-height: 620px)',
      '@media (prefers-reduced-motion: reduce)',
    ]) {
      expect(css, band).toContain(band);
    }
  });

  it('narrow screens wrap instead of clipping: one-column grids, full-width primary action', () => {
    expect(css).toMatch(/@media \(max-width: 420px\) \{[^@]*\.track-grid \{ grid-template-columns: minmax\(0, 1fr\)/s);
    expect(css).toMatch(/@media \(max-width: 420px\) \{[^@]*\.track-footer \.btn-primary \{[^}]*width: 100%/s);
    expect(css).toMatch(/@media \(max-width: 340px\) \{[^@]*#screen-title \.menu-actions \{ grid-template-columns: minmax\(0, 1fr\)/s);
  });

  it('screens respect safe areas and shrink to content width', () => {
    expect(css).toContain('--safe-top: env(safe-area-inset-top, 0px)');
    expect(css).toMatch(/\.screen \{[^}]*padding: calc\(16px \+ var\(--safe-top\)\)/s);
    expect(css).toMatch(/\.modal, \.settings-card[^}]*min-width: 0/s);
  });
});
