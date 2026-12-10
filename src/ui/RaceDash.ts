/**
 * Realistic race dashboard: shift lights, speed numbers, pedal trace,
 * tyre temperatures, damage, slip/draft and gaps to rivals.
 *
 * All DOM writes are cached so unchanged values do not touch the layout.
 * The math itself lives in systems/RaceTelemetry.ts (unit-tested).
 */

import type { Car } from '../entities/Car';
import type { RaceManager, Racer } from '../systems/RaceManager';
import {
  damageState,
  formatDelta,
  formatGap,
  gapSeconds,
  lapDelta,
  shiftLightZone,
  shiftLightsFlash,
  shiftLightsLit,
  slipDegrees,
  surfaceLabel,
  tyreState,
} from '../systems/RaceTelemetry';
import { formatTime } from '../utils/math';

const SHIFT_TOTAL = 12;
const MAX_RPM_K = 7.5; // display redline, thousands of rpm

const $ = <T extends HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

export class RaceDash {
  private pedalThr = $('pedal-thr');
  private pedalBrk = $('pedal-brk');
  private rpmValue = $('hud-rpm');
  private surfaceValue = $('hud-surface');
  private slipValue = $('hud-slip');
  private draftValue = $('hud-draft');
  private damageFill = $('hud-damage');
  private damagePct = $('hud-damage-pct');
  private deltaValue = $('hud-delta');
  private sectorValue = $('hud-sector');
  private sectorTimeValue = $('hud-sector-time');
  private gapAhead = $('hud-gap-ahead');
  private gapBehind = $('hud-gap-behind');
  private tyreBoxes: (HTMLElement | null)[] = [
    $('tyre-fl'),
    $('tyre-fr'),
    $('tyre-rl'),
    $('tyre-rr'),
  ];
  private tyreTemps: (HTMLElement | null)[] = [
    $('tyre-fl-t'),
    $('tyre-fr-t'),
    $('tyre-rl-t'),
    $('tyre-rr-t'),
  ];
  private lights: SVGCircleElement[] = [];
  private lastRpmText = '';
  private lastSurface = '';
  private lastSlip = -1;
  private lastDamagePct = -1;
  private lastDamageState = '';
  private lastDeltaText = '';
  private lastSectorText = '';
  private lastSectorTimeText = '';
  private lastGapAhead = '';
  private lastGapBehind = '';
  private tyreTextCache = ['', '', '', ''];
  private tyreStateCache = ['', '', '', ''];

  constructor() {
    this.buildShiftLights();
  }

  private buildShiftLights(): void {
    const g = document.getElementById('shift-lights');
    if (!g) return;
    const cx = 110;
    const cy = 110;
    const radius = 70;
    for (let i = 0; i < SHIFT_TOTAL; i++) {
      const f = SHIFT_TOTAL <= 1 ? 0 : i / (SHIFT_TOTAL - 1);
      const angle = (-135 + f * 270) * (Math.PI / 180);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', x.toFixed(1));
      c.setAttribute('cy', y.toFixed(1));
      c.setAttribute('r', '4.2');
      c.setAttribute('class', `shift-light zone-${shiftLightZone(i, SHIFT_TOTAL)}`);
      g.appendChild(c);
      this.lights.push(c);
    }
  }

  /** Add numbers 0..320 to the dial (called once from HUD). */
  buildSpeedNumbers(): void {
    const g = document.getElementById('speedo-numbers');
    if (!g || g.childElementCount > 0) return;
    const cx = 110;
    const cy = 110;
    const radius = 84;
    for (let speed = 0; speed <= 320; speed += 40) {
      const f = speed / 320;
      const angle = (-135 + f * 270) * (Math.PI / 180);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', x.toFixed(1));
      text.setAttribute('y', y.toFixed(1));
      text.setAttribute('class', 'speedo-number');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'middle');
      text.textContent = String(speed);
      g.appendChild(text);
    }
  }

  reset(): void {
    this.lastRpmText = '';
    this.lastSurface = '';
    this.lastSlip = -1;
    this.lastDamagePct = -1;
    this.lastDamageState = '';
    this.lastDeltaText = '';
    this.lastSectorText = '';
    this.lastSectorTimeText = '';
    this.lastGapAhead = '';
    this.lastGapBehind = '';
    this.tyreTextCache = ['', '', '', ''];
    this.tyreStateCache = ['', '', '', ''];
    for (const l of this.lights) l.classList.remove('lit', 'flash');
    if (this.pedalThr) this.pedalThr.style.width = '0%';
    if (this.pedalBrk) this.pedalBrk.style.width = '0%';
    if (this.damageFill) this.damageFill.style.width = '0%';
  }

  update(race: RaceManager, player: Racer): void {
    const car: Car = player.car;
    const t = car.telemetry;
    const rpm01 = t.rpm01;

    // Shift lights.
    const lit = shiftLightsLit(rpm01, SHIFT_TOTAL);
    const flash = shiftLightsFlash(rpm01);
    for (let i = 0; i < this.lights.length; i++) {
      const el = this.lights[i];
      const on = i < lit;
      if (on !== el.classList.contains('lit')) el.classList.toggle('lit', on);
      if (flash !== el.classList.contains('flash')) el.classList.toggle('flash', flash && on);
    }

    // RPM readout (display value: 0.8k idle .. 7.5k redline).
    const rpmK = (0.8 + Math.max(0, Math.min(1, rpm01)) * (MAX_RPM_K - 0.8)).toFixed(1);
    const rpmText = `${rpmK}k`;
    if (rpmText !== this.lastRpmText) {
      this.lastRpmText = rpmText;
      if (this.rpmValue) this.rpmValue.textContent = rpmText;
    }

    // Pedal trace.
    if (this.pedalThr) this.pedalThr.style.width = `${Math.round(Math.max(0, Math.min(1, t.throttle)) * 100)}%`;
    if (this.pedalBrk) this.pedalBrk.style.width = `${Math.round(Math.max(0, Math.min(1, t.brake)) * 100)}%`;

    // Surface + slip.
    const surface = surfaceLabel(t.surface);
    if (surface !== this.lastSurface) {
      this.lastSurface = surface;
      if (this.surfaceValue) {
        this.surfaceValue.textContent = surface;
        this.surfaceValue.className = `cs-surface surface-${surface.toLowerCase()}`;
      }
    }
    const slipDeg = slipDegrees(t.slip);
    if (slipDeg !== this.lastSlip) {
      this.lastSlip = slipDeg;
      if (this.slipValue) this.slipValue.textContent = `${slipDeg}°`;
    }

    // Draft (slipstream) from the car ahead, set by the race loop.
    if (this.draftValue) {
      const d = Math.max(0, Math.min(1, car.draft));
      const text = d > 0.05 ? `${Math.round(d * 100)}%` : '—';
      if (this.draftValue.textContent !== text) this.draftValue.textContent = text;
      this.draftValue.classList.toggle('draft-on', d > 0.05);
    }

    // Tyres.
    const temps = car.tyreTemps;
    for (let i = 0; i < 4; i++) {
      const rounded = Math.round(temps[i]);
      const text = `${rounded}°`;
      if (text !== this.tyreTextCache[i]) {
        this.tyreTextCache[i] = text;
        if (this.tyreTemps[i]) this.tyreTemps[i]!.textContent = text;
      }
      const state = tyreState(temps[i]);
      if (state !== this.tyreStateCache[i]) {
        this.tyreStateCache[i] = state;
        const box = this.tyreBoxes[i];
        if (box) {
          box.classList.remove('tyre-cold', 'tyre-warm', 'tyre-ideal', 'tyre-hot');
          box.classList.add(`tyre-${state}`);
        }
      }
    }

    // Damage.
    const dmg = Math.max(0, Math.min(1, car.damage));
    const pct = Math.round(dmg * 100);
    if (pct !== this.lastDamagePct) {
      this.lastDamagePct = pct;
      if (this.damageFill) this.damageFill.style.width = `${pct}%`;
      if (this.damagePct) this.damagePct.textContent = `${pct}%`;
    }
    const dState = damageState(dmg);
    if (dState !== this.lastDamageState) {
      this.lastDamageState = dState;
      if (this.damageFill) this.damageFill.className = `damage-fill damage-${dState}`;
    }

    // Delta to best lap + sector.
    const progress = race.track.length > 0 ? (player.car.projection?.along ?? 0) / race.track.length : 0;
    const elapsed = Math.max(0, race.time - player.lapStart);
    const delta = lapDelta(elapsed, progress, player.bestLap);
    const deltaText = delta === null ? '--' : formatDelta(delta);
    if (deltaText !== this.lastDeltaText) {
      this.lastDeltaText = deltaText;
      if (this.deltaValue) {
        this.deltaValue.textContent = deltaText;
        this.deltaValue.className = delta === null ? '' : delta < 0 ? 'delta-good' : 'delta-bad';
      }
    }
    const sectorText = `S${player.sector + 1}`;
    if (sectorText !== this.lastSectorText) {
      this.lastSectorText = sectorText;
      if (this.sectorValue) this.sectorValue.textContent = sectorText;
    }
    const sectorElapsed = Math.max(0, race.time - player.sectorStart);
    const sectorBest = player.bestSectors[player.sector] ?? 0;
    const sectorTimeText =
      sectorBest > 0 ? formatTime(Math.min(sectorElapsed, sectorBest)) : formatTime(sectorElapsed);
    if (sectorTimeText !== this.lastSectorTimeText) {
      this.lastSectorTimeText = sectorTimeText;
      if (this.sectorTimeValue) this.sectorTimeValue.textContent = sectorTimeText;
    }

    // Gaps to the car ahead / behind in race order.
    const ordered = race.standings();
    const idx = ordered.findIndex((r) => r.id === player.id);
    const ahead = idx > 0 ? ordered[idx - 1] : null;
    const behind = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : null;
    const aheadText = !ahead
      ? player.position === 1
        ? 'LEADER'
        : '--'
      : formatGap(gapSeconds(Math.max(0, ahead.progress - player.progress), player.car.telemetry.speedKmh / 3.6));
    if (aheadText !== this.lastGapAhead) {
      this.lastGapAhead = aheadText;
      if (this.gapAhead) this.gapAhead.textContent = aheadText;
    }
    const behindText = !behind
      ? 'LAST'
      : formatGap(-gapSeconds(Math.max(0, player.progress - behind.progress), player.car.telemetry.speedKmh / 3.6));
    if (behindText !== this.lastGapBehind) {
      this.lastGapBehind = behindText;
      if (this.gapBehind) this.gapBehind.textContent = behindText;
    }
  }
}
