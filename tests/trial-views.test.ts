// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  formatHistoryDate,
  formatTrialBest,
  medalName,
  medalPips,
  moneyText,
  renderDailyCard,
  renderStreakWeek,
  renderTrialCard,
  renderTrialDetail,
  renderTrialDetailEmpty,
  renderTrialFilters,
  renderTrialHistory,
  renderTrialResultBlock,
  renderTrialSummary,
  trialNameForId,
  trialResultTitle,
  TRIAL_FILTERS,
  type TrialFilter,
  type TrialResultSummary,
} from '../src/ui/TrialViews';
import { CATEGORY_META, TRIALS, type TrialDef } from '../src/data/trials';
import type { DailyView, TrialStats } from '../src/systems/TrialProgress';
import type { TrialHistoryEntry, TrialRecord } from '../src/systems/TrialSave';
import { buildDailyTrial as dailyFor, getDailyModifier } from '../src/systems/DailyTrials';

const read = readFileSync as (path: string, enc: string) => string;
const html = read('index.html', 'utf8');
const css = read('src/styles/trials.css', 'utf8');
const main = read('src/main.ts', 'utf8');

const drift = TRIALS.find((t) => t.category === 'drift')!;
const time = TRIALS.find((t) => t.category === 'time')!;
const speed = TRIALS.find((t) => t.category === 'speed')!;
const clean = TRIALS.find((t) => t.category === 'clean')!;

const at = (dateKey: string): Date => {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
};

const record = (overrides: Partial<TrialRecord> = {}): TrialRecord => ({
  medal: 'silver', metric: 4200, paid: 630, attempts: 3, ...overrides,
});

const stats: TrialStats = {
  completed: 12, gold: 4, silver: 5, bronze: 3, untouched: 20, total: 32,
  paidTotal: 9870, dailyStreak: 2, bestDailyStreak: 5, dailiesCompleted: 6, dailyDoneToday: false,
};

describe('trial view helpers', () => {
  it('escapes markup', () => {
    expect(escapeHtml('<b>&"\'</b>')).toBe('&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;');
    expect(escapeHtml('plain')).toBe('plain');
  });

  it('formats money and labels', () => {
    expect(moneyText(900)).toBe('$900');
    expect(moneyText(0)).toBe('$0');
    expect(moneyText(-40)).toBe('$0');
    expect(medalName('gold', 'en')).toBe('GOLD');
    expect(medalName('gold', 'ru')).toBe('ЗОЛОТО');
    expect(medalName('none', 'en')).toBe('NO MEDAL');
  });

  it('renders medal pips for each tier', () => {
    expect(medalPips('none')).toContain('data-medal="none"');
    expect(medalPips('none')).not.toContain('pip-gold on');
    expect(medalPips('bronze')).toContain('pip-bronze on');
    expect(medalPips('bronze')).not.toContain('pip-silver on');
    expect(medalPips('silver')).toContain('pip-bronze on');
    expect(medalPips('silver')).toContain('pip-silver on');
    expect(medalPips('silver')).not.toContain('pip-gold on');
    expect(medalPips('gold')).toContain('pip-gold on');
    expect(medalPips('gold', 'large')).toContain('medal-pips large');
  });

  it('formats best values', () => {
    expect(formatTrialBest('time', 61234)).toBe('1:01.23');
    expect(formatTrialBest('time', 0)).toBe('—');
    expect(formatTrialBest('drift', 4200)).toBe('4 200 PTS');
    expect(formatTrialBest('speed', 0)).toBe('—');
  });

  it('formats history dates', () => {
    const date = new Date(2026, 11, 15, 9, 5);
    expect(formatHistoryDate(date.getTime())).toBe('DEC 15 · 09:05');
    expect(formatHistoryDate(0)).toBe('—');
    expect(formatHistoryDate(Number.NaN)).toBe('—');
  });

  it('names trials in history', () => {
    const now = at('2026-12-15');
    expect(trialNameForId(drift.id, now)).toBe(drift.name);
    expect(trialNameForId('daily-2026-12-15', now)).toBe('DAILY CHALLENGE');
    expect(trialNameForId('daily-2026-12-01', now)).toBe('DAILY · 2026-12-01');
    expect(trialNameForId('something-else', now)).toBe('TRIAL');
  });
});

describe('trial hub renderers', () => {
  it('renders an event card with id, medal pips and best value', () => {
    const htmlCard = renderTrialCard(drift, record({ medal: 'silver', metric: 4200 }), { selected: true, lang: 'en' });
    expect(htmlCard).toContain(`data-trial-id="${drift.id}"`);
    expect(htmlCard).toContain('selected');
    expect(htmlCard).toContain('aria-pressed="true"');
    expect(htmlCard).toContain('pip-silver on');
    expect(htmlCard).not.toContain('pip-gold on');
    expect(htmlCard).toContain('4 200 PTS');
    expect(htmlCard).toContain(`$${drift.reward.gold}`);
    expect(htmlCard).toContain('COSTA AURORA');
    expect(htmlCard).toContain('LIGHTHOUSE SIDEWAYS');
    expect(htmlCard).not.toContain('trial-daily-tag');
  });

  it('renders an untouched card and a daily card', () => {
    const fresh = renderTrialCard(time, undefined, { lang: 'en' });
    expect(fresh).not.toContain('selected');
    expect(fresh).toContain('NOT SET');
    const daily = renderTrialCard({ ...time, id: 'daily-2026-12-15', daily: true }, undefined, { lang: 'en' });
    expect(daily).toContain('trial-daily-tag');
    expect(daily).toContain('DAILY');
  });

  it('renders category filters with counts and the active one', () => {
    const counts: Record<TrialFilter, { done: number; total: number }> = {
      all: { done: 12, total: 32 },
      drift: { done: 2, total: 8 },
      time: { done: 4, total: 8 },
      speed: { done: 3, total: 8 },
      clean: { done: 3, total: 8 },
    };
    const markup = renderTrialFilters('time', counts, 'en');
    expect(TRIAL_FILTERS).toEqual(['all', 'drift', 'time', 'speed', 'clean']);
    for (const filter of TRIAL_FILTERS) expect(markup).toContain(`data-trial-filter="${filter}"`);
    expect(markup).toContain('class="trial-filter active cat-time"');
    expect(markup).toContain('4/8');
    expect(markup).toContain('12/32');
    expect(markup).toContain('ALL');
    expect(markup).toContain('TIME ATTACK');
  });

  it('renders the summary strip', () => {
    const markup = renderTrialSummary(stats, 'en');
    expect(markup).toContain('12');
    expect(markup).toContain('/32');
    expect(markup).toContain('38%');
    expect(markup).toContain('$9870');
    expect(markup).toContain('STREAK');
    expect(markup).toContain('BEST STREAK 5');
    for (const cls of ['t-medal gold', 't-medal silver', 't-medal bronze']) expect(markup).toContain(cls);
  });

  it('renders the daily card with modifiers, streak and button', () => {
    const now = at('2026-12-15');
    const trial = dailyFor('2026-12-15')!;
    const view: DailyView = {
      dateKey: '2026-12-15', trial, record: record({ medal: 'bronze', metric: trial.medals.bronze }),
      resultToday: false, streak: 2, bestStreak: 5, streakAlive: true, nextStreakTarget: 3, paidTotal: 400,
    };
    const results = {
      '2026-12-13': { medal: 'bronze' as const, paid: 100 },
      '2026-12-14': { medal: 'gold' as const, paid: 500 },
    };
    const markup = renderDailyCard(view, results, 'en', now);
    expect(markup).toContain('DAILY CHALLENGE');
    expect(markup).toContain(trial.name);
    expect(markup).toContain(`data-trial-id="${trial.id}"`);
    expect(markup).toContain('data-action="trial-start"');
    expect(markup).toContain('RESETS IN');
    expect(markup).toContain('START DAILY');
    expect(markup).toContain('DAILY BONUS INCLUDED');
    expect(markup).toContain('STREAK 2');
    expect(markup).toContain('BEST STREAK 5');
    expect(markup).toContain('on medal-gold');
    for (const id of trial.modifiers ?? []) {
      expect(markup).toContain(getDailyModifier(id)!.name);
    }
  });

  it('shows the done state on the daily card and hides modifiers when none', () => {
    const now = at('2026-12-15');
    const trial: TrialDef = { ...time, id: 'daily-2026-12-15', daily: true, modifiers: [] };
    const view: DailyView = {
      dateKey: '2026-12-15', trial, record: record({ medal: 'gold', metric: time.medals.gold }),
      resultToday: true, streak: 4, bestStreak: 4, streakAlive: true, nextStreakTarget: 7, paidTotal: 100,
    };
    const markup = renderDailyCard(view, {}, 'en', now);
    expect(markup).toContain('done');
    expect(markup).toContain('PLAY DAILY AGAIN');
    expect(markup).toContain('DONE TODAY');
    expect(renderDailyCard({ ...view, trial: null }, {}, 'en', now)).toBe('');
  });

  it('renders seven streak dots with earned days lit', () => {
    const results = {
      '2026-12-15': { medal: 'gold' as const, paid: 600 },
      '2026-12-14': { medal: 'bronze' as const, paid: 100 },
      '2026-12-10': { medal: 'silver' as const, paid: 300 },
    };
    const markup = renderStreakWeek(results, at('2026-12-15'));
    expect((markup.match(/class="streak-dot/g) ?? []).length).toBe(7);
    expect(markup).toContain('day-0 on medal-gold today');
    expect(markup).toContain('day-1 on medal-bronze');
    expect(markup).toContain('day-5 on medal-silver');
    expect(markup).toContain('today');
  });

  it('renders the detail panel with medals, record and start button', () => {
    const markup = renderTrialDetail(drift, record({ medal: 'silver', metric: 4200, attempts: 3 }), 'en');
    expect(markup).toContain('LIGHTHOUSE SIDEWAYS');
    expect(markup).toContain(drift.brief);
    expect(markup).toContain(drift.tip);
    expect(markup).toContain('COSTA AURORA');
    expect(markup).toContain('NIGHT OWL');
    expect(markup).toContain('4 200 PTS');
    expect(markup).toContain('data-action="trial-start"');
    expect(markup).toContain(`data-trial-id="${drift.id}"`);
    expect(markup).toContain('START TRIAL');
    expect(markup).toContain('ATTEMPTS');
    expect(markup).toContain('NEXT MEDAL');
    expect(markup).toContain('GOLD');
    // Two earned rows for a silver medal (bronze and silver) and one open row.
    expect((markup.match(/trial-medal-row[^"]*earned/g) ?? []).length).toBe(2);
    expect(markup).not.toContain('trial-requirements');
  });

  it('shows requirements for clean and strict trials', () => {
    const markup = renderTrialDetail(clean, undefined, 'en');
    expect(markup).toContain('trial-requirements');
    expect(markup).toContain('Every counted lap must be clean');
    expect(markup).toContain('NOT SET');
    expect(markup).not.toContain('NEXT MEDAL');
    const strict = renderTrialDetail({ ...time, requireNoPenalty: true }, undefined, 'en');
    expect(strict).toContain('Any track-limit warning voids the medal.');
  });

  it('shows gold-secured state and daily modifiers in the detail panel', () => {
    const secured = renderTrialDetail(time, record({ medal: 'gold', metric: time.medals.gold }), 'en');
    expect(secured).toContain('GOLD SECURED');
    expect(secured).not.toContain('NEXT MEDAL');
    const dailyTrial: TrialDef = { ...time, id: 'daily-2026-12-15', daily: true, modifiers: ['pressure', 'clean-sweep'], requireClean: true };
    const markup = renderTrialDetail(dailyTrial, undefined, 'ru');
    expect(markup).toContain('PRESSURE');
    expect(markup).toContain('CLEAN SWEEP');
    expect(markup).toContain('НАЧАТЬ ИСПЫТАНИЕ');
    expect(markup).toContain('МОДИФИКАТОРЫ');
    expect(markup).toContain('DAILY');
  });

  it('renders an empty detail placeholder', () => {
    expect(renderTrialDetailEmpty('en')).toContain('No trial runs yet');
  });
});

describe('history and results renderers', () => {
  const now = at('2026-12-15');

  it('shows the empty state for no history', () => {
    expect(renderTrialHistory([], 'en', now)).toContain('No trial runs yet');
  });

  it('renders history rows newest first with medals and metrics', () => {
    const entries: TrialHistoryEntry[] = [
      { trialId: drift.id, medal: 'gold', metric: 5100, at: new Date(2026, 11, 15, 10, 30).getTime(), daily: false },
      { trialId: 'daily-2026-12-15', medal: 'silver', metric: 61000, at: new Date(2026, 11, 15, 9, 5).getTime(), daily: true },
      { trialId: time.id, medal: 'none', metric: 90000, at: new Date(2026, 11, 14, 18, 0).getTime(), daily: false },
    ];
    const markup = renderTrialHistory(entries, 'en', now);
    expect(markup).toContain('LIGHTHOUSE SIDEWAYS');
    expect(markup).toContain('DAILY CHALLENGE');
    expect(markup).toContain('<em>DAILY</em>');
    expect(markup).toContain('5 100 PTS');
    expect(markup).toContain('1:30.00');
    expect(markup).toContain('DEC 15 · 10:30');
    expect(markup).toContain('medal-none');
    expect((markup.match(/trial-history-row/g) ?? []).length).toBe(3);
    expect(markup.indexOf('LIGHTHOUSE')).toBeLessThan(markup.indexOf('DAILY CHALLENGE'));
  });

  const summary = (overrides: Partial<TrialResultSummary> = {}): TrialResultSummary => ({
    trialId: drift.id,
    name: drift.name,
    category: drift.category,
    metric: drift.metric,
    metricText: '5 100 PTS',
    medal: 'gold',
    valid: true,
    reward: drift.reward.gold,
    paid: 0,
    improvedMedal: true,
    medalBefore: 'silver',
    daily: false,
    streak: 0,
    medals: drift.medals,
    cleanLaps: drift.laps,
    dirtyLaps: 0,
    totalLaps: drift.laps,
    ...overrides,
  });

  it('renders the gold result block with new medal and paid chips', () => {
    const markup = renderTrialResultBlock(summary({ paid: 210 }), 'en');
    expect(markup).toContain(`data-trial-result="${drift.id}"`);
    expect(markup).toContain('LIGHTHOUSE SIDEWAYS');
    expect(markup).toContain('5 100 PTS');
    expect(markup).toContain('NEW MEDAL');
    expect(markup).toContain('PAID NOW +$210');
    expect(markup).toContain('2/2');
    expect((markup.match(/trial-result-medal[^"]*earned/g) ?? []).length).toBe(3);
    expect(markup).not.toContain('trial-result-reason');
    expect(markup).not.toContain('void');
  });

  it('renders a repeat medal with the reward line instead of a new pay-out', () => {
    const markup = renderTrialResultBlock(
      summary({ paid: 0, improvedMedal: false, medalBefore: 'gold', medal: 'gold' }),
      'en',
    );
    expect(markup).not.toContain('NEW MEDAL');
    expect(markup).not.toContain('PAID NOW');
    expect(markup).toContain('EARNED');
    expect(markup).toContain(`$${drift.reward.gold}`);
  });

  it('renders a daily streak chip for daily runs', () => {
    const markup = renderTrialResultBlock(
      summary({ daily: true, streak: 3, streakCounted: true }),
      'en',
    );
    expect(markup).toContain('DAILY');
    expect(markup).toContain('DAY 3 STREAK');
  });

  it('renders void runs with the reason and no earned rows', () => {
    const markup = renderTrialResultBlock(
      {
        ...summary(),
        medal: 'none',
        valid: false,
        reason: 'dirty-laps',
        reward: 0,
        paid: 0,
        improvedMedal: false,
        cleanLaps: 1,
        dirtyLaps: 1,
      },
      'en',
    );
    expect(markup).toContain('trial-result void');
    expect(markup).toContain('A lap was not clean');
    expect(markup).not.toContain('earned');
    expect(markup).toContain('1/2');
  });

  it('handles daily modifiers, clean requirement and Russian labels', () => {
    const markup = renderTrialResultBlock(
      summary({
        daily: true, modifiers: ['pressure', 'long-haul'], requireClean: true, requireNoPenalty: true, medal: 'silver', improvedMedal: false, paid: 0,
      }),
      'ru',
    );
    expect(markup).toContain('PRESSURE');
    expect(markup).toContain('LONG HAUL');
    expect(markup).toContain('НАГРАДА');
  });

  it('builds results titles', () => {
    expect(trialResultTitle(summary({ medal: 'gold' }), 'en')).toBe('GOLD MEDAL');
    expect(trialResultTitle(summary({ medal: 'silver' }), 'en')).toBe('SILVER MEDAL');
    expect(trialResultTitle(summary({ medal: 'bronze' }), 'en')).toBe('BRONZE MEDAL');
    expect(trialResultTitle(summary({ medal: 'none' }), 'en')).toBe('NO MEDAL');
    expect(trialResultTitle(summary({ medal: 'gold' }), 'ru')).toBe('ЗОЛОТО МЕДАЛЬ');
  });
});

describe('trials shell wiring', () => {
  it('has the events screen, daily card, filters, grid, detail, history and HUD elements', () => {
    for (const id of [
      'screen-events', 'screen-events-title', 'events-money', 'trials-sub', 'trials-summary',
      'daily-card', 'trial-filters', 'trial-grid', 'trial-detail', 'trials-history',
      'trials-history-title', 'result-trial', 'trial-hud', 'trial-hud-badge', 'trial-hud-name',
      'trial-hud-label', 'trial-hud-value', 'trial-hud-fill', 'trial-hud-target', 'trial-hud-laps',
      'trial-hud-medal',
    ]) {
      expect(html, id).toContain(`id="${id}"`);
    }
    expect(html).toContain('data-action="go-events"');
    expect(html).toContain('tile-events');
    expect(html).toContain('TRIALS');
  });

  it('keeps every title action and tile number unique', () => {
    const tileNums = [...html.matchAll(/class="tile-num">(\d+)</g)].map((m) => m[1]);
    expect(new Set(tileNums).size).toBe(tileNums.length);
    expect(tileNums).toHaveLength(7);
    for (const action of ['go-career', 'quick-race', 'start-timetrial', 'go-events', 'go-garage', 'go-tracks', 'go-help']) {
      expect(html).toContain(`data-action="${action}"`);
    }
  });

  it('loads the trials stylesheet and defines the main blocks', () => {
    expect(main).toContain("import './styles/trials.css';");
    for (const selector of [
      '.daily-card', '.trial-card', '.trial-detail', '.trial-filters', '.trial-hud',
      '.trial-result', '.trial-history-row', '.trial-summary-tile', '.medal-pip',
    ]) {
      expect(css, selector).toContain(selector);
    }
  });

  it('covers mobile, landscape and reduced-motion layouts', () => {
    for (const query of [
      '@media (max-width: 1060px)',
      '@media (max-width: 760px)',
      '@media (max-width: 420px)',
      '@media (max-width: 340px)',
      '@media (orientation: landscape) and (max-height: 620px)',
      '@media (orientation: landscape) and (max-height: 460px)',
      '@media (prefers-reduced-motion: reduce)',
    ]) {
      expect(css, query).toContain(query);
    }
  });

  it('keeps trial categories consistent with the data module', () => {
    for (const category of ['drift', 'time', 'speed', 'clean'] as const) {
      expect(CATEGORY_META[category].label.length).toBeGreaterThan(0);
      expect(drift.category).toBe('drift');
      expect(time.category).toBe('time');
      expect(speed.category).toBe('speed');
      expect(clean.category).toBe('clean');
    }
    expect(dailyFor('2026-12-15')?.daily).toBe(true);
  });
});
