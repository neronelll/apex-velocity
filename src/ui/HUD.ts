/** HUD: speedometer, timing, standings, minimap, drift and warnings. */

import { Vector3, type PerspectiveCamera } from 'three';
import type { Vehicle } from '../sim/Vehicle';
import type { RaceManager, Racer } from '../systems/RaceManager';
import { Minimap } from './Minimap';
import { RaceDash } from './RaceDash';
import { formatTime } from '../utils/math';
import { displayDrift } from '../systems/DriftScore';
import { t as tr, type Lang } from './strings';

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

export class HUD {
  private expert = false;
  /** UI language (34.04); Game sets it from the save/device locale. */
  private lang: Lang = 'en';
  private marker = el('rival-marker');
  private point = new Vector3();
  private forward = new Vector3();

  setExpert(enabled: boolean): void {
    this.expert = enabled;
    this.root.classList.toggle('expert', enabled);
    this.standingsSignature = '';
    this.minimap.updateSize();
  }

  /** 34.04: switch the HUD warning labels to the chosen language. */
  setLang(lang: Lang): void {
    this.lang = lang;
    this.wrongWay.textContent = tr(lang, 'wrongWay');
    if (this.boostNoteEl && !this.wasBoostFull) this.boostNoteEl.textContent = tr(lang, 'nitroReady');
    if (this.tutorialSkipBtn) this.tutorialSkipBtn.textContent = tr(lang, 'skip');
    this.standingsSignature = '';
    this.tutorialShown = '';
  }

  /** Only tag the nearest challenger within the central field of view.
   * Suppress the tag behind the camera and in solo runs. */
  private lastCamPos = new Vector3(1e9, 0, 0);
  private lastCamQuat = { x: 1e9, y: 0, z: 0, w: 0 };
  trackOpponent(race: RaceManager, camera: PerspectiveCamera): void {
    const q = camera.quaternion;
    if (this.lastCamPos.distanceToSquared(camera.position) > 1e-8 || this.lastCamQuat.x !== q.x || this.lastCamQuat.y !== q.y || this.lastCamQuat.z !== q.z || this.lastCamQuat.w !== q.w) {
      camera.updateMatrixWorld();
      this.lastCamPos.copy(camera.position);
      this.lastCamQuat.x = q.x; this.lastCamQuat.y = q.y; this.lastCamQuat.z = q.z; this.lastCamQuat.w = q.w;
    }
    camera.getWorldDirection(this.forward);
    let closest = 45;
    let target: Racer | undefined;
    let x = 0, y = 0;
    for (const r of race.racers) {
      if (r.isPlayer || r.finished) continue;
      const distance = this.point.subVectors(r.car.position, camera.position).length();
      if (distance >= closest || this.point.dot(this.forward) < 6) continue;
      this.point.copy(r.car.position);
      this.point.y += 1.48 + distance * 0.018;
      this.point.project(camera);
      if (Math.abs(this.point.x) > 0.68 || this.point.y > 0.38 || this.point.y < -0.07) continue;
      closest = distance;
      target = r;
      x = this.point.x;
      y = this.point.y;
    }
    this.marker.hidden = !target;
    if (!target) return;
    if (this.marker.textContent !== target.name) {
      this.marker.textContent = target.name;
      this.marker.style.setProperty('--paint', '#' + target.color.toString(16).padStart(6, '0'));
    }
    this.marker.style.left = (50 + x * 50) + '%';
    this.marker.style.top = (50 - y * 50) + '%';
  }

  private root = el('hud');
  private posValue = el('hud-pos');
  private posTotal = el('hud-pos-total');
  private lapValue = el('hud-lap');
  private lapsTotal = el('hud-laps-total');
  private timeValue = el('hud-time');
  private bestValue = el('hud-best');
  private lastValue = el('hud-last');
  private speedValue = el('hud-speed');
  private gearValue = el('hud-gear');
  private boostFill = el('hud-boost');
  private arc = document.getElementById('speedo-arc') as unknown as SVGCircleElement;
  private needle = document.getElementById('speedo-needle') as unknown as SVGLineElement;
  private standingsBox = el('standings');
  private minimapCanvas = el<HTMLCanvasElement>('minimap');
  private driftTag = el('drift-tag');
  private driftScore = el('drift-score');
  private driftTierEl: HTMLElement | null = document.getElementById('drift-tier');
  private driftChainEl: HTMLElement | null = document.getElementById('drift-chain');
  private feedBox: HTMLElement | null = document.getElementById('hud-feed');
  private boostNoteEl: HTMLElement | null = document.getElementById('hud-boost-note');
  private wrongWay = el('wrong-way');
  private flashBox = el('race-flash');
  private hintBar = el('hint-bar');
  private tutorialPromptBox: HTMLElement | null = document.getElementById('tutorial-prompt');
  private tutorialSkipBtn: HTMLButtonElement | null =
    document.getElementById('tutorial-skip') as HTMLButtonElement | null;
  private tutorialShown = '';

  private minimap: Minimap;
  private dash: RaceDash | null = null;
  private standingsSignature = '';
  private lastSpeed = -1;
  private lastGear = -1;
  private lastPos = -1;
  private lastLap = -1;
  private lastBoost = -1;
  private lastDash = '';
  private lastTimeText = '';
  private lastBestText = '';
  private lastLastText = '';
  private hudTimer = 0;
  private flashTimeout = 0;
  private hintTimeout = 0;
  private feedTimeout = 0;
  private feedTimer = 0;
  private boostNoteTimer = 0;
  private lastTier = '';
  private wasBoostFull = false;

  /** Short-lived centre message (best lap, clean lap, drift banked). */
  feed(text: string, tone: 'good' | 'warn' | 'info' = 'info'): void {
    if (!this.feedBox) return;
    this.feedBox.textContent = text;
    this.feedBox.className = `hud-feed show tone-${tone}`;
    void this.feedBox.offsetWidth;
    window.clearTimeout(this.feedTimeout);
    this.feedTimeout = window.setTimeout(() => {
      this.feedBox?.classList.remove('show');
    }, 1800);
  }

  constructor() {
    this.minimap = new Minimap(this.minimapCanvas);
    this.buildTicks();
    this.dash = new RaceDash();
    this.dash.buildSpeedNumbers();
  }

  private buildTicks(): void {
    const g = document.getElementById('speedo-ticks');
    if (!g) return;
    const cx = 110;
    const cy = 110;
    const outer = 96;
    const inner = 90;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const angle = (135 + t * 270) * (Math.PI / 180);
      const x1 = cx + Math.cos(angle) * outer;
      const y1 = cy + Math.sin(angle) * outer;
      const x2 = cx + Math.cos(angle) * inner;
      const y2 = cy + Math.sin(angle) * inner;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(x1));
      line.setAttribute('y1', String(y1));
      line.setAttribute('x2', String(x2));
      line.setAttribute('y2', String(y2));
      line.setAttribute('stroke-width', i % 2 === 0 ? '2.5' : '1.2');
      line.setAttribute('opacity', i % 2 === 0 ? '0.5' : '0.25');
      g.appendChild(line);
    }
  }

  setTrack(race: RaceManager): void {
    this.minimap.setTrack(race.track);
    this.lapsTotal.textContent = String(race.laps);
    this.posTotal.textContent = String(race.racers.length);
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.minimap.updateSize();
    window.clearTimeout(this.hintTimeout);
    this.hintTimeout = window.setTimeout(() => this.hintBar.classList.add('faded'), 9000);
  }

  hide(): void {
    this.root.classList.add('hidden');
    window.clearTimeout(this.hintTimeout);
  }

  resetTransient(): void {
    window.clearTimeout(this.feedTimeout);
    window.clearTimeout(this.flashTimeout);
    this.wasBoostFull = false;
    this.standingsSignature = '';
    this.driftTag.classList.remove('active');
    this.lastTier = '';
    this.feedBox?.classList.remove('show');
    this.boostNoteEl?.classList.remove('show');
    this.wrongWay.classList.remove('visible');
    this.flashBox.classList.remove('show');
    this.hintBar.classList.remove('faded');
    this.lastSpeed = -1;
    this.lastGear = -1;
    this.lastPos = -1;
    this.lastLap = -1;
    this.lastBoost = -1;
    this.marker.hidden = true;
    this.dash?.reset();
  }

  /** First-lap tutorial prompt (34.02): text, or null to hide. The skip
   *  button is wired by Game (it owns the save). */
  showTutorialPrompt(text: string | null, onSkip?: () => void): void {
    if (!this.tutorialPromptBox) return;
    if (onSkip && this.tutorialSkipBtn) {
      this.tutorialSkipBtn.onclick = onSkip;
    }
    if (!text) {
      this.tutorialPromptBox.hidden = true;
      if (this.tutorialSkipBtn) this.tutorialSkipBtn.hidden = true;
      this.tutorialShown = '';
      return;
    }
    if (this.tutorialShown !== text) {
      this.tutorialPromptBox.textContent = text;
      this.tutorialShown = text;
    }
    this.tutorialPromptBox.hidden = false;
    if (this.tutorialSkipBtn) this.tutorialSkipBtn.hidden = false;
  }

  flash(text: string): void {
    this.flashBox.textContent = text;
    this.flashBox.classList.remove('show');
    // Force a reflow so the animation restarts.
    void this.flashBox.offsetWidth;
    this.flashBox.classList.add('show');
    window.clearTimeout(this.flashTimeout);
    this.flashTimeout = window.setTimeout(() => this.flashBox.classList.remove('show'), 1500);
  }

  update(dt: number, race: RaceManager, player: Racer): void {
    const car: Vehicle = player.car;
    const t = car.telemetry;
    this.hudTimer += dt;

    const speed = Math.round(t.speedKmh);
    if (speed !== this.lastSpeed) {
      this.speedValue.textContent = String(speed);
      this.lastSpeed = speed;
    }
    if (t.gear !== this.lastGear) {
      this.gearValue.textContent = String(t.gear);
      this.lastGear = t.gear;
    }

    // Speedometer arc + needle (0..320 km/h) — write DOM only when the
    // rounded dash value changes (identical output at 0.1 precision).
    const frac = Math.min(1, t.speedKmh / 320);
    const dash = (frac * 452).toFixed(1);
    if (dash !== this.lastDash) {
      this.lastDash = dash;
      this.arc.style.strokeDasharray = `${dash} 999`;
      this.needle.setAttribute('transform', `rotate(${-135 + frac * 270} 110 110)`);
    }

    const boostPct = Math.round(car.boost * 100);
    if (boostPct !== this.lastBoost) {
      this.boostFill.style.width = `${boostPct}%`;
      this.boostFill.classList.toggle('full', car.boost > 0.98);
      this.lastBoost = boostPct;
    }

    if (this.expert) this.dash?.update(race, player);

    const timeText = race.time > 0 ? formatTime(race.time) : '0:00.000';
    if (timeText !== this.lastTimeText) { this.timeValue.textContent = timeText; this.lastTimeText = timeText; }
    const bestText = player.bestLap ? formatTime(player.bestLap) : '--:--.---';
    if (bestText !== this.lastBestText) { this.bestValue.textContent = bestText; this.lastBestText = bestText; }
    const lastText = player.lastLap ? formatTime(player.lastLap) : '--:--.---';
    if (lastText !== this.lastLastText) { this.lastValue.textContent = lastText; this.lastLastText = lastText; }

    if (player.position !== this.lastPos) {
      this.posValue.textContent = String(player.position);
      this.lastPos = player.position;
    }
    const lapShown = Math.min(player.lap, race.laps);
    if (lapShown !== this.lastLap) {
      this.lapValue.textContent = String(lapShown);
      this.lastLap = lapShown;
    }

    // Drift tag live: points, chain multiplier and tier.
    if (car.currentDrift > 8) {
      this.driftTag.classList.add('active');
      this.driftScore.textContent = String(displayDrift(car.currentDrift));
      if (this.driftTierEl) this.driftTierEl.textContent = car.driftTierLabel || '';
      if (this.driftChainEl) {
        const ch = car.driftChain || 1;
        this.driftChainEl.textContent = ch > 1.05 ? tr(this.lang, 'chain', { mult: ch.toFixed(1) }) : '';
      }
      const tier = car.driftTierLabel || '';
      if (tier && tier !== '—' && tier !== this.lastTier && tier !== 'ROOKIE SLIDE') {
        this.feed(tier, 'good');
      }
      if (tier) this.lastTier = tier;
    } else {
      this.driftTag.classList.remove('active');
      this.lastTier = '';
    }
    // Banked / lost drift feedback.
    if (t.driftBanked > 0) this.feed(tr(this.lang, 'driftPoints', { points: t.driftBanked }), 'good');
    if (t.driftLost) this.feed(tr(this.lang, 'driftLost'), 'warn');
    // Boost full note (once per fill, not spammed).
    const boostFull = car.boost > 0.98;
    if (boostFull && !this.wasBoostFull && this.boostNoteEl) {
      this.boostNoteEl.textContent = tr(this.lang, 'nitroReady');
      this.boostNoteEl.classList.add('show');
      window.clearTimeout(this.boostNoteTimer);
      this.boostNoteTimer = window.setTimeout(() => this.boostNoteEl?.classList.remove('show'), 1400);
    }
    this.wasBoostFull = boostFull;

    this.wrongWay.classList.toggle('visible', player.wrongWayTimer > 0.8);

    // Standings refresh at a low rate.
    if (this.hudTimer > 0.14) {
      this.hudTimer = 0;
      if (this.expert) this.updateStandings(race, player);
      this.minimap.draw(race.racers, car.yaw);
    }
  }

  private updateStandings(race: RaceManager, player: Racer): void {
    const ordered = race.standings();
    const signature = ordered.map((r) => `${r.id}:${r.position}`).join(',');
    if (signature === this.standingsSignature) return;
    this.standingsSignature = signature;

    const rows = ordered
      .map((r, i) => {
        const color = `#${r.color.toString(16).padStart(6, '0')}`;
        const gap = i === 0 ? tr(this.lang, 'leader') : `+${race.gapToLeader(r).toFixed(1)}s`;
        return `<div class="standing-row${r.isPlayer ? ' is-player' : ''}">
          <span class="s-pos">${r.position}</span>
          <span class="s-dot" style="background:${color};color:${color}"></span>
          <span class="s-name">${r.name}</span>
          <span class="s-gap">${r.finished ? 'FIN' : gap}</span>
        </div>`;
      })
      .join('');
    this.standingsBox.innerHTML = `<div class="label" style="margin-bottom:4px">${tr(this.lang, 'standings')}</div>${rows}`;
    void player;
  }

  resize(): void {
    this.minimap.updateSize();
  }

  setTrackForMinimap(race: RaceManager): void {
    this.minimap.setTrack(race.track);
  }
}
