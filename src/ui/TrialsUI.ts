/**
 * Apex Trials hub controller: renders the daily card, category filters,
 * event grid, detail panel and recent runs, and wires their clicks.
 *
 * All markup comes from the pure renderers in TrialViews; this class only
 * owns the selected/filter state and the DOM interactions.
 */

import type { AudioEngine } from '../core/Audio';
import { TRIALS, findTrial, type TrialDef } from '../data/trials';
import { buildDailyTrial, dateKeyFor, isValidDateKey } from '../systems/DailyTrials';
import type { TrialProgress } from '../systems/TrialProgress';
import type { SaveStore } from '../utils/storage';
import type { Lang } from './strings';
import {
  renderDailyCard,
  renderTrialCard,
  renderTrialDetail,
  renderTrialDetailEmpty,
  renderTrialFilters,
  renderTrialHistory,
  renderTrialSummary,
  TRIAL_FILTERS,
  type TrialFilter,
} from './TrialViews';

export interface TrialsActions {
  startTrial: (trial: TrialDef) => void;
  moneyChanged?: (amount: number) => void;
}

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export class TrialsUI {
  private lang: Lang = 'en';
  private filter: TrialFilter = 'all';
  private selectedId: string | null = null;
  private bound = false;

  private screen = byId<HTMLElement>('screen-events');
  private summary = byId<HTMLElement>('trials-summary');
  private dailyHost = byId<HTMLElement>('daily-card');
  private filters = byId<HTMLElement>('trial-filters');
  private grid = byId<HTMLElement>('trial-grid');
  private detail = byId<HTMLElement>('trial-detail');
  private history = byId<HTMLElement>('trials-history');

  constructor(
    private save: SaveStore,
    private audio: AudioEngine,
    private progress: TrialProgress,
    private actions: TrialsActions,
    private now: () => Date = () => new Date(),
  ) {
    this.bind();
  }

  setLang(lang: Lang): void {
    this.lang = lang;
    if (this.visible) this.render();
  }

  get currentLang(): Lang {
    return this.lang;
  }

  get currentFilter(): TrialFilter {
    return this.filter;
  }

  get selectedTrialId(): string | null {
    return this.selectedId;
  }

  private get visible(): boolean {
    return !!this.screen && this.screen.classList.contains('active');
  }

  /** Wire delegated clicks once: the inner markup is replaced on every render. */
  private bind(): void {
    if (this.bound || !this.screen) return;
    this.bound = true;
    this.screen.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const start = target.closest<HTMLElement>('[data-action="trial-start"]');
      if (start) {
        const id = start.dataset.trialId ?? '';
        this.startTrial(id);
        return;
      }
      const filterBtn = target.closest<HTMLElement>('[data-trial-filter]');
      if (filterBtn) {
        const next = filterBtn.dataset.trialFilter as TrialFilter;
        if (TRIAL_FILTERS.includes(next)) {
          this.audio.init();
          this.audio.uiClick();
          this.filter = next;
          this.render();
        }
        return;
      }
      const card = target.closest<HTMLElement>('.trial-card[data-trial-id]');
      if (card) {
        const id = card.dataset.trialId ?? '';
        if (id && id !== this.selectedId) {
          this.audio.init();
          this.audio.uiClick();
          this.selectedId = id;
          this.render();
        }
      }
    });
  }

  /** Start a regular or daily trial by id. */
  startTrial(id: string): void {
    const def = this.resolveTrial(id);
    if (!def) return;
    this.audio.init();
    this.audio.uiClick();
    this.actions.startTrial(def);
  }

  /** Resolve a fixed trial id or a generated daily id. */
  resolveTrial(id: string): TrialDef | null {
    const fixed = findTrial(id);
    if (fixed) return fixed;
    if (id.startsWith('daily-')) {
      const key = id.slice('daily-'.length);
      if (isValidDateKey(key)) return buildDailyTrial(key);
    }
    return null;
  }

  /** Full re-render from the save. Called by Game when the hub opens. */
  render(): void {
    const now = this.now();
    const lang = this.lang;
    const dailyKey = dateKeyFor(now);
    const daily = buildDailyTrial(dailyKey);
    const stats = this.progress.stats(now);

    if (this.summary) this.summary.innerHTML = renderTrialSummary(stats, lang);

    if (this.dailyHost) {
      if (daily) {
        const view = this.progress.dailyView(daily, now);
        this.dailyHost.innerHTML = renderDailyCard(view, this.progress.data.daily.results, lang, now);
      } else {
        this.dailyHost.innerHTML = '';
      }
    }

    const counts: Record<TrialFilter, { done: number; total: number }> = {
      all: { done: stats.completed, total: stats.total },
      drift: this.progress.categoryCompleted('drift'),
      time: this.progress.categoryCompleted('time'),
      speed: this.progress.categoryCompleted('speed'),
      clean: this.progress.categoryCompleted('clean'),
    };
    if (this.filters) this.filters.innerHTML = renderTrialFilters(this.filter, counts, lang);

    const list = this.filter === 'all' ? TRIALS : TRIALS.filter((t) => t.category === this.filter);

    // Keep the selection when it is still visible; otherwise fall back to
    // the recommended next event, then the first card in the list.
    let selected: TrialDef | undefined = list.find((t) => t.id === this.selectedId);
    if (!selected) {
      const recommended = this.progress.nextRecommended();
      selected = recommended && list.some((t) => t.id === recommended.id) ? recommended : list[0];
      this.selectedId = selected ? selected.id : null;
    }

    if (this.grid) {
      this.grid.innerHTML = list
        .map((def) =>
          renderTrialCard(def, this.progress.recordFor(def.id), {
            selected: def.id === this.selectedId,
            lang,
          }),
        )
        .join('');
    }

    if (this.detail) {
      this.detail.innerHTML = selected
        ? renderTrialDetail(selected, this.progress.recordFor(selected.id), lang)
        : renderTrialDetailEmpty(lang);
    }

    if (this.history) this.history.innerHTML = renderTrialHistory(this.progress.history(), lang, now);

    this.actions.moneyChanged?.(this.save.data.money);
  }
}
