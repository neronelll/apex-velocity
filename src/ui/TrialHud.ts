/**
 * In-race trial HUD: objective name, live metric, meter, medal target and
 * clean-lap state. DOM writes are cached so repeated frames only touch nodes
 * whose text actually changed.
 */

import type { TrialDef, TrialCategory, MedalTier } from '../data/trials';
import { CATEGORY_META } from '../data/trials';
import { getDailyModifier } from '../systems/DailyTrials';
import { medalText, type TrialLive } from '../systems/TrialEngine';
import { t as tr, type Lang } from './strings';

export class TrialHud {
  private root: HTMLElement | null = document.getElementById('trial-hud');
  private badge: HTMLElement | null = document.getElementById('trial-hud-badge');
  private nameEl: HTMLElement | null = document.getElementById('trial-hud-name');
  private modsEl: HTMLElement | null = document.getElementById('trial-hud-mods');
  private labelEl: HTMLElement | null = document.getElementById('trial-hud-label');
  private valueEl: HTMLElement | null = document.getElementById('trial-hud-value');
  private fillEl: HTMLElement | null = document.getElementById('trial-hud-fill');
  private targetEl: HTMLElement | null = document.getElementById('trial-hud-target');
  private lapsEl: HTMLElement | null = document.getElementById('trial-hud-laps');
  private medalEl: HTMLElement | null = document.getElementById('trial-hud-medal');

  private last: Record<string, string> = {};
  private shown = false;

  get visible(): boolean {
    return this.shown;
  }

  /** Show the overlay for a trial; resets cached text. */
  show(def: TrialDef, lang: Lang): void {
    this.last = {};
    this.shown = true;
    if (this.root) {
      this.root.classList.remove('hidden', 'state-void');
      this.root.dataset.category = def.category;
      this.root.classList.remove('cat-drift', 'cat-time', 'cat-speed', 'cat-clean');
      this.root.classList.add(`cat-${def.category}`);
    }
    this.write('badge', this.badge, tr(lang, 'trialsHudBadge'));
    this.write('name', this.nameEl, def.name);
    const mods = (def.modifiers ?? [])
      .map((id) => getDailyModifier(id)?.name)
      .filter((m): m is string => !!m)
      .join(' · ');
    this.write('mods', this.modsEl, mods);
    this.write('label', this.labelEl, CATEGORY_META[def.category].metricLabel);
    if (this.fillEl) {
      this.fillEl.style.width = '0%';
      this.fillEl.classList.remove('full');
    }
    if (this.medalEl) this.medalEl.className = 'trial-hud-medal';
  }

  hide(): void {
    this.shown = false;
    this.last = {};
    this.root?.classList.add('hidden');
  }

  /** Update every readout from the live trial view. */
  update(live: TrialLive, def: TrialDef, lang: Lang): void {
    if (!this.shown) return;
    this.write('label', this.labelEl, CATEGORY_META[def.category].metricLabel);
    this.write('value', this.valueEl, live.metricText);

    const pct = Math.round(Math.max(0, Math.min(1, live.meter)) * 100);
    const pctKey = String(pct);
    if (this.last.pct !== pctKey && this.fillEl) {
      this.last.pct = pctKey;
      this.fillEl.style.width = `${pct}%`;
      this.fillEl.classList.toggle('full', pct >= 100);
    }

    // Time-based trials count down toward the bronze limit; score and speed
    // trials fill toward gold. The meter colour follows the live state.
    const fillClass = live.valid ? `trial-hud-fill cat-${def.category}` : 'trial-hud-fill void';
    if (this.last.fillClass !== fillClass && this.fillEl) {
      this.last.fillClass = fillClass;
      this.fillEl.className = fillClass;
    }

    const target = live.targetText;
    this.write('target', this.targetEl, target);

    let lapsText: string;
    if (def.category === 'clean') {
      lapsText = `${tr(lang, 'trialsCleanLaps')} ${live.cleanLaps}/${live.totalLaps}`;
    } else {
      lapsText = `${tr(lang, 'trialsLaps')} ${live.completedLaps}/${live.totalLaps}`;
    }
    this.write('laps', this.lapsEl, lapsText);

    const medalLabel = live.valid ? (live.medal !== 'none' ? medalText(live.medal, lang) : '') : tr(lang, 'trialsHudVoid');
    const medalClass = `trial-hud-medal${live.valid ? (live.medal !== 'none' ? ` show medal-${live.medal}` : '') : ' void'}`;
    if (this.last.medalClass !== medalClass && this.medalEl) {
      this.last.medalClass = medalClass;
      this.medalEl.className = medalClass;
    }
    this.write('medal', this.medalEl, medalLabel);

    const rootClass = live.valid ? 'trial-hud' : 'trial-hud state-void';
    if (this.last.rootClass !== rootClass && this.root) {
      this.last.rootClass = rootClass;
      this.root.classList.toggle('state-void', !live.valid);
    }
    const stateKey = live.valid ? live.medal : 'void';
    if (this.last.stateKey !== stateKey && this.root) {
      this.last.stateKey = stateKey;
      this.root.dataset.state = stateKey as MedalTier | 'void';
    }
  }

  /** Avoid touching the DOM when the text is unchanged. */
  private write(key: string, node: HTMLElement | null, text: string): void {
    if (!node) return;
    if (this.last[key] === text) return;
    this.last[key] = text;
    node.textContent = text;
  }
}

/** Category class helper used by tests and the hub. */
export function trialCategoryClass(category: TrialCategory): string {
  return `cat-${category}`;
}
