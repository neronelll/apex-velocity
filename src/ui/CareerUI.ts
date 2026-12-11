/** Career hub and upgrade shop: rendering plus their small interactions. */

import type { AudioEngine } from '../core/Audio';
import { CHAMPIONSHIP } from '../data/championship';
import { UPGRADE_DEFS, cloneUpgrades, upgradeScore } from '../data/upgrades';
import { getCar } from '../data/cars';
import { getTrack } from '../data/tracks';
import type { Progress } from '../systems/Progress';
import type { SaveStore } from '../utils/storage';
import type { CarSpec, UpgradeType } from '../types';
import { formatShortTime } from '../utils/math';

export interface CareerActions {
  startStage: () => void;
  newCareer: () => void;
  openShop: () => void;
  changeCar: () => void;
  closeShop: () => void;
  moneyChanged: (amount: number) => void;
  startFirstCareer: () => void;
  purchase: (level: number) => void;
}

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

export class CareerUI {
  private stageEl = el('career-stage');
  private posEl = el('career-pos');
  private pointsEl = el('career-points');
  private carEl = el('career-car');
  private stagesEl = el('career-stages');
  private standingsEl = el('career-standings');
  private banner = el('career-banner');
  private bannerTitle = el('career-banner-title');
  private bannerText = el('career-banner-text');
  private startBtn = el<HTMLButtonElement>('career-start');
  private newBtn = el<HTMLButtonElement>('career-new');
  private sideInfo = el('career-side-info');
  private careerMoney = el('career-money');

  private shopMoney = el('shop-money');
  private shopGrid = el('shop-grid');
  private shopCarName = el('shop-car-name');
  private shopPreviewName = el('shop-preview-name');
  private shopPreviewClass = el('shop-preview-class');
  private shopStats = el('shop-stats');
  private shopEarn = el('shop-earn');

  private confirmTimer = 0;
  private confirmDeadline = 0;
  private confirmSeq = 0;

  constructor(
    private save: SaveStore,
    private audio: AudioEngine,
    private progress: Progress,
    private actions: CareerActions,
  ) {}

  // ------------------------------------------------------------ career hub
  renderHub(): void {
    const career = this.progress.career;
    const stages = CHAMPIONSHIP.stages;
    const done = this.progress.careerDone;
    const car = getCar(this.save.data.lastCar);

    this.careerMoney.textContent = String(this.progress.money);
    this.carEl.textContent = car.name;
    this.stageEl.textContent = done ? 'DONE' : `${career ? career.stage + 1 : 1} / ${stages.length}`;
    this.posEl.textContent = career ? `${this.progress.playerStanding()} / ${stages.length ? career.standings.length : 8}` : '—';
    this.pointsEl.textContent = String(career?.standings.find((s) => s.isPlayer)?.points ?? 0);

    // Stage list.
    this.stagesEl.innerHTML = stages
      .map((stage, i) => {
        const track = getTrack(stage.trackId);
        const result = career?.results[i];
        let state = 'locked';
        if (career && i < career.stage) state = 'done';
        else if (career && i === career.stage && !done) state = 'current';
        else if (!career && i === 0) state = 'current';
        let right = '';
        if (result) right = `${result.points} PTS`;
        else if (state === 'current') right = 'NEXT';
        else right = `${stage.laps} LAPS`;
        return `<div class="stage-row ${state}">
          <span class="st-num">${String(i + 1).padStart(2, '0')}</span>
          <span class="st-name">${track.name}</span>
          <span class="st-note">${stage.note}</span>
          <span class="st-pts">${right}</span>
        </div>`;
      })
      .join('');

    // Championship table.
    const standings = this.progress.standings();
    const rows = standings.length
      ? standings
          .map(
            (s, i) => `<div class="champ-row${s.isPlayer ? ' is-player' : ''}">
              <span class="c-pos">${i + 1}</span>
              <span class="c-name">${s.name}</span>
              <span class="c-pts">${s.points}</span>
            </div>`,
          )
          .join('')
      : '<div class="champ-row"><span class="c-name">No season in progress</span></div>';
    this.standingsEl.innerHTML = rows;

    // Banner with the season outcome.
    if (done && career) {
      this.banner.classList.remove('hidden');
      this.banner.classList.toggle('lost', !career.won);
      this.bannerTitle.textContent = career.won ? 'CHAMPION!' : 'SEASON OVER';
      const place = this.progress.playerStanding();
      const best = standings[0];
      this.bannerText.textContent = career.won
        ? `You won the ${CHAMPIONSHIP.name} with ${standings[0]?.points ?? 0} points. Start a new career to defend the title.`
        : `You finished ${place}${place === 2 ? 'nd' : place === 3 ? 'rd' : 'th'} in the championship. ${best?.name ?? 'A rival'} took the title with ${best?.points ?? 0} points.`;
    } else {
      this.banner.classList.add('hidden');
    }

    this.startBtn.textContent = done ? 'SEASON COMPLETE' : `START STAGE ${career ? career.stage + 1 : 1} ▶`;
    this.startBtn.disabled = done;
    this.startBtn.classList.toggle('hidden', done);

    this.sideInfo.textContent = done ? 'FINAL' : `${stages.length - (career?.stage ?? 0)} LEFT`;

    // Keep the confirmation state across re-renders until its deadline passes.
    const seq = ++this.confirmSeq;
    if (this.confirmTimer > 0 && Date.now() < this.confirmDeadline) {
      this.newBtn.textContent = 'CLICK AGAIN TO RESET';
      this.newBtn.classList.add('btn-primary');
      this.newBtn.classList.remove('btn-ghost');
      window.setTimeout(() => {
        if (seq !== this.confirmSeq) return;
        this.confirmTimer = 0;
        this.newBtn.textContent = 'NEW CAREER';
        this.newBtn.classList.remove('btn-primary');
        this.newBtn.classList.add('btn-ghost');
      }, Math.max(0, this.confirmDeadline - Date.now()));
    } else {
      this.confirmTimer = 0;
      this.newBtn.textContent = 'NEW CAREER';
      this.newBtn.classList.remove('btn-primary');
      this.newBtn.classList.add('btn-ghost');
    }

    if (!career) return;
    void formatShortTime;
  }

  private armNewCareer(): void {
    if (this.confirmTimer > 0 && Date.now() < this.confirmDeadline) {
      this.confirmTimer = 0;
      this.confirmDeadline = 0;
      this.confirmSeq++;
      this.newBtn.textContent = 'NEW CAREER';
      this.newBtn.classList.remove('btn-primary');
      this.newBtn.classList.add('btn-ghost');
      this.audio.uiClick();
      this.actions.newCareer();
      return;
    }
    this.confirmTimer = 1;
    this.confirmDeadline = Date.now() + 4000;
    this.confirmSeq++;
    this.newBtn.textContent = 'CLICK AGAIN TO RESET';
    this.newBtn.classList.add('btn-primary');
    this.newBtn.classList.remove('btn-ghost');
    this.audio.uiClick();
  }

  onNewCareerClick(): void {
    this.armNewCareer();
  }

  // ------------------------------------------------------------ shop
  renderShop(): void {
    const car: CarSpec = getCar(this.save.data.lastCar);
    const upgrades = this.progress.upgradesFor(car.id);
    const tuned = this.progress.tuneCar(car);

    this.shopMoney.textContent = String(this.progress.money);
    this.shopCarName.textContent = car.name;
    this.shopPreviewName.textContent = car.name;
    this.shopPreviewClass.textContent = `${car.className} · UPGRADE ${Math.round(upgradeScore(upgrades))}`;
    this.shopEarn.textContent =
      this.progress.money < 400
        ? 'Low on cash: finish a race in the top 4 to earn $480 or more.'
        : 'Win more races to buy the next level.';

    this.renderStats(this.shopStats, tuned, car);

    this.shopGrid.innerHTML = UPGRADE_DEFS.map((def) => {
      const level = upgrades[def.type];
      const price = this.progress.priceFor(car.id, def.type);
      const maxed = level >= def.maxLevel;
      const affordable = price > 0 && this.progress.money >= price;
      const pips = Array.from({ length: def.maxLevel })
        .map((_, i) => `<span class="upg-pip${i < level ? ' on' : ''}"></span>`)
        .join('');
      return `<div class="upgrade-card${maxed ? ' maxed' : ''}">
        <div class="upg-head">
          <span class="upg-name">${def.name}</span>
          <span class="upg-level">LV ${level}/${def.maxLevel}</span>
        </div>
        <div class="upg-pips">${pips}</div>
        <div class="upg-desc">${maxed ? 'Fully upgraded.' : def.effect(level + 1)}</div>
        <button class="upg-buy" data-buy="${def.type}" ${maxed || !affordable ? 'disabled' : ''}>
          ${maxed ? 'MAX LEVEL' : `BUY · $${price}`}
        </button>
      </div>`;
    }).join('');

    this.shopGrid.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.buy as UpgradeType;
        const bought = this.progress.buyUpgrade(car.id, type);
        if (!bought) {
          this.audio.beep(220, 0.1, 0.12, 'square');
          return;
        }
        this.audio.beep(1180, 0.09, 0.14, 'triangle');
        this.actions.moneyChanged(this.progress.money);
        this.actions.purchase(this.progress.levelFor(car.id, type));
        this.renderShop();
        this.renderHub();
      });
    });
  }

  private renderStats(host: HTMLElement, tuned: CarSpec, base: CarSpec): void {
    const rows: [string, number, number][] = [
      ['SPEED', base.rating.speed, tuned.rating.speed],
      ['ACCEL', base.rating.accel, tuned.rating.accel],
      ['HANDLING', base.rating.handling, tuned.rating.handling],
      ['BRAKES', base.rating.brakes, tuned.rating.brakes],
    ];
    host.innerHTML = rows
      .map(
        ([label, before, after]) => `<div class="stat">
          <div class="stat-head"><span>${label}</span><b>${after.toFixed(1)}</b></div>
          <div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, after * 10)}%${
            after > before ? ';box-shadow:0 0 10px rgba(198,255,46,.8)' : ''
          }"></div></div>
        </div>`,
      )
      .join('');
  }
}

export const emptyUpgradeCart = cloneUpgrades;
