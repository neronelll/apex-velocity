/**
 * Pure HTML renderers for the Apex Trials hub, detail panel, history and
 * results block. No DOM access here: the controller inserts these strings,
 * and tests can check the markup without a browser.
 */

import {
  CATEGORY_META,
  MEDAL_LABEL,
  TRIALS,
  findTrial,
  medalRank,
  type MedalTier,
  type TrialCategory,
  type TrialDef,
  type TrialMetric,
} from '../data/trials';
import { getCar } from '../data/cars';
import { getTrack } from '../data/tracks';
import type { TrialHistoryEntry, TrialRecord, DailyState } from '../systems/TrialSave';
import type { DailyView, TrialStats } from '../systems/TrialProgress';
import {
  formatTrialMetric,
  trialNextInfo,
  trialObjective,
  voidReasonText,
  type TrialVoidReason,
} from '../systems/TrialEngine';
import {
  formatResetCountdown,
  getDailyModifier,
  isValidDateKey,
  msUntilReset,
  previousDateKey,
} from '../systems/DailyTrials';
import { formatShortTime } from '../utils/math';
import { t as tr, type Lang } from './strings';

export type TrialFilter = 'all' | TrialCategory;

export const TRIAL_FILTERS: TrialFilter[] = ['all', 'drift', 'time', 'speed', 'clean'];

export interface TrialResultSummary {
  trialId: string;
  name: string;
  category: TrialCategory;
  metric: TrialMetric;
  metricText: string;
  medal: MedalTier;
  valid: boolean;
  reason?: TrialVoidReason;
  /** Reward value of the earned medal (0 for none). */
  reward: number;
  /** Money actually paid now (0 when the medal was already paid). */
  paid: number;
  improvedMedal: boolean;
  medalBefore: MedalTier;
  daily: boolean;
  streak: number;
  streakCounted?: boolean;
  modifiers?: string[];
  medals: { bronze: number; silver: number; gold: number };
  cleanLaps: number;
  dirtyLaps: number;
  totalLaps: number;
  requireClean?: boolean;
  requireNoPenalty?: boolean;
}

const MEDAL_SHOW: MedalTier[] = ['gold', 'silver', 'bronze'];

/** Escape text inserted into generated markup. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Localised medal label for the hub (falls back to English). */
export function medalName(tier: MedalTier, lang: Lang): string {
  const entry = MEDAL_LABEL[tier];
  return entry ? entry[lang] ?? entry.en : tier;
}

/** Three medal pips: bronze, silver, gold; earned ones are lit. */
export function medalPips(tier: MedalTier, extraClass = ''): string {
  const rank = medalRank(tier);
  const pips = (['bronze', 'silver', 'gold'] as MedalTier[])
    .map((m, i) => `<i class="medal-pip pip-${m}${i < rank ? ' on' : ''}"></i>`)
    .join('');
  const cls = `medal-pips${extraClass ? ` ${extraClass}` : ''}`;
  return `<span class="${cls}" data-medal="${tier}" aria-label="${escapeHtml(tier)}">${pips}</span>`;
}

/** Reward in the player's cash format. */
export function moneyText(value: number): string {
  return `$${Math.max(0, Math.round(value))}`;
}

/** Display name of a circuit for a trial. */
function trackName(trackId: string): string {
  return getTrack(trackId).name;
}

function carName(carId: string): string {
  return getCar(carId).name;
}

// ---------------------------------------------------------------- cards

export interface TrialCardOptions {
  selected?: boolean;
  lang?: Lang;
}

/** One selectable event card in the grid. */
export function renderTrialCard(def: TrialDef, record: TrialRecord | undefined, opts: TrialCardOptions = {}): string {
  const lang = opts.lang ?? 'en';
  const meta = CATEGORY_META[def.category];
  const best = record?.metric && record.metric > 0 ? formatTrialMetric(def.metric, record.metric) : tr(lang, 'trialsUntouched');
  const medal = record?.medal ?? 'none';
  return `<button type="button" class="trial-card cat-${def.category}${opts.selected ? ' selected' : ''}${medal !== 'none' ? ` has-${medal}` : ''}" data-trial-id="${escapeHtml(def.id)}" aria-pressed="${opts.selected ? 'true' : 'false'}">
    <span class="trial-card-top">
      <span class="trial-cat"><i aria-hidden="true">${meta.icon}</i>${meta.label}</span>
      ${def.daily ? `<span class="trial-daily-tag">DAILY</span>` : ''}
    </span>
    <span class="trial-card-name">${escapeHtml(def.name)}</span>
    <span class="trial-card-meta">${escapeHtml(trackName(def.trackId))} · ${escapeHtml(carName(def.carId))} · ${def.laps} ${def.laps === 1 ? 'LAP' : 'LAPS'}</span>
    <span class="trial-card-foot">
      ${medalPips(medal)}
      <span class="trial-card-best">${escapeHtml(best)}</span>
      <span class="trial-card-reward">${moneyText(def.reward.gold)}</span>
    </span>
  </button>`;
}

/** Category filter chips with completion counters. */
export function renderTrialFilters(
  active: TrialFilter,
  counts: Record<TrialFilter, { done: number; total: number }>,
  lang: Lang,
): string {
  return TRIAL_FILTERS.map((filter) => {
    const label = filter === 'all' ? tr(lang, 'trialsAll') : CATEGORY_META[filter].label;
    const count = counts[filter] ?? { done: 0, total: 0 };
    const icon = filter === 'all' ? '◆' : CATEGORY_META[filter].icon;
    return `<button type="button" class="trial-filter${filter === active ? ' active' : ''}${filter !== 'all' ? ` cat-${filter}` : ''}" data-trial-filter="${filter}" aria-pressed="${filter === active ? 'true' : 'false'}">
      <i aria-hidden="true">${icon}</i><span class="trial-filter-name">${escapeHtml(label)}</span>
      <span class="trial-filter-count">${count.done}/${count.total}</span>
    </button>`;
  }).join('');
}

/** Summary strip: medals earned and overall completion. */
export function renderTrialSummary(stats: TrialStats, lang: Lang): string {
  const pct = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;
  return `<div class="trial-summary-tile">
      <span class="label">${tr(lang, 'trialsCompleted')}</span>
      <b>${stats.completed}<small>/${stats.total}</small></b>
      <span class="trial-summary-sub">${pct}%</span>
    </div>
    <div class="trial-summary-tile">
      <span class="label">${tr(lang, 'trialsMedals')}</span>
      <b class="trial-summary-medals">
        <span class="t-medal gold"><i></i>${stats.gold}</span>
        <span class="t-medal silver"><i></i>${stats.silver}</span>
        <span class="t-medal bronze"><i></i>${stats.bronze}</span>
      </b>
      <span class="trial-summary-sub">${moneyText(stats.paidTotal)} ${tr(lang, 'trialsEarned')}</span>
    </div>
    <div class="trial-summary-tile">
      <span class="label">${tr(lang, 'dailyStreak')}</span>
      <b>${stats.dailyStreak}<small> d</small></b>
      <span class="trial-summary-sub">${tr(lang, 'dailyBestStreak')} ${stats.bestDailyStreak}</span>
    </div>`;
}

/** The seven most recent days ending today, as streak dots. */
export function renderStreakWeek(results: DailyState['results'], now: Date): string {
  const dots: string[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const medal = isValidDateKey(key) ? results[key]?.medal ?? 'none' : 'none';
    const cls = `streak-dot day-${offset}${medal !== 'none' ? ` on medal-${medal}` : ''}${offset === 0 ? ' today' : ''}`;
    dots.push(`<span class="${cls}" title="${key}"></span>`);
  }
  return `<div class="streak-week" aria-hidden="true">${dots.join('')}</div>`;
}

/** Today's daily challenge hero card. */
export function renderDailyCard(
  view: DailyView,
  results: DailyState['results'],
  lang: Lang,
  now: Date,
): string {
  const trial = view.trial;
  if (!trial) return '';
  const meta = CATEGORY_META[trial.category];
  const mods = (trial.modifiers ?? []).map((id) => getDailyModifier(id)).filter((m) => !!m);
  const medal = view.record?.medal ?? 'none';
  const countdown = formatResetCountdown(msUntilReset(now));
  const resetText = tr(lang, 'dailyResetsIn', { time: countdown });
  const alive = view.streakAlive;
  const modChips = mods
    .map((m) => `<span class="daily-mod" title="${escapeHtml(m!.description)}">${escapeHtml(m!.name)}</span>`)
    .join('');
  const rewardGold = trial.reward.gold;
  return `<div class="daily-card${view.resultToday ? ' done' : ''}">
    <div class="daily-card-main">
      <div class="daily-kicker"><span class="daily-pulse"></span>${tr(lang, 'dailyChallenge')}<span class="daily-reset">${escapeHtml(resetText)}</span></div>
      <div class="daily-title"><span class="trial-cat cat-${trial.category}"><i aria-hidden="true">${meta.icon}</i>${meta.label}</span><h3>${escapeHtml(trial.name)}</h3></div>
      <div class="daily-setup">${escapeHtml(trackName(trial.trackId))} · ${escapeHtml(carName(trial.carId))} · ${trial.laps} ${trial.laps === 1 ? 'LAP' : 'LAPS'}</div>
      <p class="daily-brief">${escapeHtml(trialObjective(trial))}.</p>
      <div class="daily-tags">
        ${modChips}
        <span class="daily-mod bonus">${tr(lang, 'trialsDailyBonus')}</span>
        ${view.resultToday ? `<span class="daily-mod done-tag">${tr(lang, 'dailyCompletedToday')}</span>` : ''}
      </div>
    </div>
    <div class="daily-card-side">
      <div class="daily-medal-row">
        ${medalPips(medal)}
        <span class="daily-best">${tr(lang, 'trialsBest')} · ${view.record?.metric ? escapeHtml(formatTrialMetric(trial.metric, view.record.metric)) : '—'}</span>
      </div>
      <div class="daily-reward"><span class="label">${tr(lang, 'trialsMedalTargets')}</span>
        <div class="daily-reward-row">
          <span class="t-medal gold"><i></i>${formatTrialMetric(trial.metric, trial.medals.gold)}</span>
          <span class="t-medal silver"><i></i>${formatTrialMetric(trial.metric, trial.medals.silver)}</span>
          <span class="t-medal bronze"><i></i>${formatTrialMetric(trial.metric, trial.medals.bronze)}</span>
        </div>
      </div>
      <div class="daily-streak-row">
        ${renderStreakWeek(results, now)}
        <span class="daily-streak-text${alive ? ' alive' : ' cold'}">${tr(lang, 'dailyStreak')} ${view.streak} · ${tr(lang, 'dailyBestStreak')} ${view.bestStreak}</span>
      </div>
      <button type="button" class="btn btn-primary daily-start" data-action="trial-start" data-trial-id="${escapeHtml(trial.id)}">
        ${view.resultToday ? tr(lang, 'dailyPlayAgain') : tr(lang, 'dailyStart')}
        <span class="daily-start-reward">${moneyText(rewardGold)}</span>
      </button>
      ${!alive && view.streak > 0 ? `<span class="daily-streak-warn">${tr(lang, 'trialsStreakLost')}</span>` : ''}
    </div>
  </div>`;
}

// ---------------------------------------------------------------- detail

/** One medal target row: tier, threshold, reward, earned marker. */
function medalTargetRow(
  tier: MedalTier,
  target: number,
  reward: number,
  earned: boolean,
  metric: TrialMetric,
): string {
  return `<div class="trial-medal-row medal-${tier}${earned ? ' earned' : ''}">
    <span class="tm-badge"><i></i>${MEDAL_LABEL[tier].en}</span>
    <span class="tm-target">${escapeHtml(formatTrialMetric(metric, target))}</span>
    <span class="tm-reward">${moneyText(reward)}</span>
    <span class="tm-state">${earned ? '✓' : '—'}</span>
  </div>`;
}

/** Requirement notices for a trial (clean / no track-limit warnings). */
export function renderTrialRequirements(def: TrialDef, lang: Lang): string {
  const lines: string[] = [];
  if (def.requireClean) lines.push(tr(lang, 'trialsRequireClean'));
  if (def.requireNoPenalty) lines.push(tr(lang, 'trialsRequireNoPenalty'));
  if (lines.length === 0) return '';
  return `<div class="trial-requirements">${lines.map((line) => `<div class="trial-req">${escapeHtml(line)}</div>`).join('')}</div>`;
}

/** Modifier chips and their explanations for a daily trial. */
export function renderTrialModifierList(def: TrialDef, lang: Lang): string {
  const ids = def.modifiers ?? [];
  if (ids.length === 0) return '';
  const rows = ids
    .map((id) => getDailyModifier(id))
    .filter((m) => !!m)
    .map((m) => `<div class="trial-mod-row"><b>${escapeHtml(m!.name)}</b><span>${escapeHtml(m!.description)}</span></div>`)
    .join('');
  if (!rows) return '';
  return `<div class="trial-modifiers"><span class="label">${tr(lang, 'dailyModifiers')}</span>${rows}</div>`;
}

/** Detail panel for the selected event, including its start button. */
export function renderTrialDetail(def: TrialDef, record: TrialRecord | undefined, lang: Lang): string {
  const meta = CATEGORY_META[def.category];
  const medal = record?.medal ?? 'none';
  const bestValue = record?.metric && record.metric > 0 ? record.metric : 0;
  const bestText = bestValue > 0 ? formatTrialMetric(def.metric, bestValue) : tr(lang, 'trialsUntouched');
  const next = bestValue > 0 || medal !== 'none' ? trialNextInfo(def, bestValue || (medal !== 'none' ? 1 : 0), medal === 'gold') : null;
  const nextLine = medal === 'gold'
    ? `<span class="trial-next-done">★ ${lang === 'ru' ? 'ЗОЛОТО ВЗЯТО' : 'GOLD SECURED'}</span>`
    : next && next.tier
      ? `<span class="trial-next-line">${tr(lang, 'trialsNextMedal')}: <b>${medalName(next.tier, lang)}</b> · ${escapeHtml(formatTrialMetric(def.metric, next.target))}</span>`
      : '';
  const rows = MEDAL_SHOW.map((tier) => {
    const target = tier === 'gold' ? def.medals.gold : tier === 'silver' ? def.medals.silver : def.medals.bronze;
    const reward = tier === 'gold' ? def.reward.gold : tier === 'silver' ? def.reward.silver : def.reward.bronze;
    const earned = medalRank(medal) >= medalRank(tier);
    return medalTargetRow(tier, target, reward, earned, def.metric);
  }).join('');

  return `<div class="trial-detail-head">
      <div class="trial-detail-kicker">
        <span class="trial-cat cat-${def.category}"><i aria-hidden="true">${meta.icon}</i>${meta.label}</span>
        ${def.daily ? `<span class="trial-daily-tag">DAILY</span>` : `<span class="trial-detail-id">${escapeHtml(def.id)}</span>`}
      </div>
      <h3 class="trial-detail-name">${escapeHtml(def.name)}</h3>
      <div class="trial-detail-meta">${escapeHtml(trackName(def.trackId))} · ${escapeHtml(carName(def.carId))} · ${def.laps} ${def.laps === 1 ? 'LAP' : 'LAPS'}</div>
    </div>
    <p class="trial-detail-brief">${escapeHtml(def.brief)}</p>
    <div class="trial-detail-objective"><span class="label">${tr(lang, 'trialsTarget')}</span><b>${escapeHtml(trialObjective(def))}</b></div>
    ${renderTrialRequirements(def, lang)}
    ${renderTrialModifierList(def, lang)}
    <div class="trial-detail-medals">
      <div class="trial-medal-head"><span class="label">${tr(lang, 'trialsMedalTargets')}</span><span class="label">${tr(lang, 'trialsReward')}</span></div>
      ${rows}
    </div>
    <div class="trial-detail-record">
      <div class="trial-record-best">
        <span class="label">${tr(lang, 'trialsYourBest')}</span>
        <div class="trial-record-line">${medalPips(medal)}<b>${escapeHtml(bestText)}</b></div>
        ${nextLine}
      </div>
      <div class="trial-record-meta"><span class="label">${tr(lang, 'trialsAttempts')}</span><b>${record?.attempts ?? 0}</b></div>
    </div>
    <div class="trial-detail-tip"><span class="label">${tr(lang, 'trialsTip')}</span><p>${escapeHtml(def.tip)}</p></div>
    <button type="button" class="btn btn-primary btn-wide trial-start-btn" data-action="trial-start" data-trial-id="${escapeHtml(def.id)}">
      ${medal === 'none' ? tr(lang, 'trialsStart') : `${tr(lang, 'trialsStart')}`}
    </button>`;
}

/** Empty-state detail card when a filter has no events (defensive). */
export function renderTrialDetailEmpty(lang: Lang): string {
  return `<div class="trial-detail-empty">${tr(lang, 'trialsHistoryEmpty')}</div>`;
}

// ---------------------------------------------------------------- history

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Compact timestamp: "DEC 15 · 09:42". */
export function formatHistoryDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${d.getDate()} · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Resolve the display name for a history entry id. */
export function trialNameForId(id: string, now: Date): string {
  const fixed = findTrial(id);
  if (fixed) return fixed.name;
  if (id.startsWith('daily-')) {
    const key = id.slice('daily-'.length);
    if (isValidDateKey(key)) {
      const today = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
      return key === today ? 'DAILY CHALLENGE' : `DAILY · ${key}`;
    }
  }
  return 'TRIAL';
}

/** Recent runs list. */
export function renderTrialHistory(entries: TrialHistoryEntry[], lang: Lang, now: Date): string {
  if (entries.length === 0) {
    return `<div class="trial-history-empty">${tr(lang, 'trialsHistoryEmpty')}</div>`;
  }
  const rows = entries
    .map((entry) => {
      const def = findTrial(entry.trialId);
      const metric = def ? formatTrialMetric(def.metric, entry.metric) : entry.metric > 0 ? String(Math.round(entry.metric)) : '—';
      const name = trialNameForId(entry.trialId, now);
      const medal = dataMedalName(entry.medal);
      return `<div class="trial-history-row medal-${entry.medal}">
        <span class="th-medal medal-${entry.medal}"><i></i>${medal}</span>
        <span class="th-name">${escapeHtml(name)}${entry.daily ? '<em>DAILY</em>' : ''}</span>
        <span class="th-metric">${escapeHtml(metric)}</span>
        <span class="th-date">${formatHistoryDate(entry.at)}</span>
      </div>`;
    })
    .join('');
  return `<div class="trial-history-list">${rows}</div>`;
}

function dataMedalName(tier: MedalTier): string {
  return MEDAL_LABEL[tier]?.en ?? '—';
}

// ---------------------------------------------------------------- results

/** Extra block shown on the results screen after a trial finish. */
export function renderTrialResultBlock(s: TrialResultSummary, lang: Lang): string {
  const meta = CATEGORY_META[s.category];
  const rows = MEDAL_SHOW.map((tier) => {
    const target = tier === 'gold' ? s.medals.gold : tier === 'silver' ? s.medals.silver : s.medals.bronze;
    const earned = medalRank(s.medal) >= medalRank(tier);
    return `<div class="trial-result-medal medal-${tier}${earned ? ' earned' : ''}${s.medal === tier ? ' current' : ''}">
      <i></i><span class="trm-name">${MEDAL_LABEL[tier].en}</span>
      <span class="trm-target">${escapeHtml(formatTrialMetric(s.metric, target))}</span>
      <span class="trm-mark">${earned ? '✓' : '—'}</span>
    </div>`;
  }).join('');
  const reasonLine = s.reason ? `<div class="trial-result-reason">${escapeHtml(voidReasonText(s.reason))}</div>` : '';
  const mods = (s.modifiers ?? [])
    .map((id) => getDailyModifier(id))
    .filter((m) => !!m)
    .map((m) => `<span class="daily-mod">${escapeHtml(m!.name)}</span>`)
    .join('');
  const chips: string[] = [];
  if (s.improvedMedal && s.medal !== 'none') chips.push(`<span class="reward-chip alt">${tr(lang, 'trialsNewMedal')}</span>`);
  if (s.paid > 0) chips.push(`<span class="reward-chip">${tr(lang, 'trialsPaid')} +${moneyText(s.paid)}</span>`);
  if (s.daily && s.streakCounted && s.streak > 0) chips.push(`<span class="partner-chip">${tr(lang, 'trialsStreakKept', { days: s.streak })}</span>`);
  if (s.paid === 0 && s.medal !== 'none' && !s.improvedMedal) chips.push(`<span class="partner-chip">${tr(lang, 'trialsReward')} ${moneyText(s.reward)} · ${tr(lang, 'trialsEarned')}</span>`);

  return `<div class="trial-result${s.valid ? '' : ' void'}" data-trial-result="${escapeHtml(s.trialId)}">
    <div class="trial-result-head">
      <span class="trial-result-badge cat-${s.category}"><i aria-hidden="true">${meta.icon}</i>${meta.label}</span>
      <span class="trial-result-title">${escapeHtml(s.name)}</span>
      ${s.daily ? '<span class="trial-daily-tag">DAILY</span>' : ''}
    </div>
    <div class="trial-result-body">
      <div class="trial-result-medals">${rows}</div>
      <div class="trial-result-info">
        <div class="trial-result-value"><span class="label">${tr(lang, 'trialsYourBest')}</span><b>${escapeHtml(s.metricText)}</b></div>
        <div class="trial-result-laps">
          <span class="label">${tr(lang, 'trialsCleanLaps')}</span>
          <b>${s.cleanLaps}/${s.totalLaps}</b>
        </div>
        ${mods ? `<div class="trial-result-mods">${mods}</div>` : ''}
      </div>
    </div>
    ${reasonLine}
    ${chips.length ? `<div class="trial-result-chips">${chips.join('')}</div>` : ''}
  </div>`;
}

/** Medal heading used by results: "GOLD MEDAL" / "NO MEDAL". */
export function trialResultTitle(s: TrialResultSummary, lang: Lang): string {
  if (s.medal === 'none') return tr(lang, 'trialsVoid');
  return `${medalName(s.medal, lang)} ${lang === 'ru' ? 'МЕДАЛЬ' : 'MEDAL'}`;
}

/** Small helper for profile-like labels: "1:02.50". */
export function formatTrialBest(metric: TrialMetric, value: number): string {
  if (metric === 'time') return value > 0 ? formatShortTime(value) : '—';
  return value > 0 ? formatTrialMetric(metric, value) : '—';
}

/** All fixed trial ids in display order (used by the controller/tests). */
export const TRIAL_IDS: string[] = TRIALS.map((t) => t.id);

/** Previous day key re-export for callers that only import views. */
export { previousDateKey };
