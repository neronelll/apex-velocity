/**
 * APEX TRIALS — solo medal events.
 *
 * Each trial fixes the circuit, car and lap count, and asks for one
 * measurable result: drift points, a fast total time, a top speed or a
 * clean run. Bronze, silver and gold thresholds give the player a target;
 * the reward is paid once per medal step.
 *
 * Thresholds are generated from track length, car top speed and lap count
 * so every event stays in a similar difficulty band without hand tuning
 * 32 x 3 numbers. All data here is pure (no Three.js, no DOM).
 */

import { CARS, getCar } from './cars';
import { TRACKS, getTrack } from './tracks';

export type TrialCategory = 'drift' | 'time' | 'speed' | 'clean';
export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold';
/** What the player is measured on. 'time' is used by both time and clean events. */
export type TrialMetric = 'drift' | 'time' | 'speed';

export interface TrialMedals {
  bronze: number;
  silver: number;
  gold: number;
}

export interface TrialRewards {
  bronze: number;
  silver: number;
  gold: number;
}

export interface TrialDef {
  /** Stable id, e.g. 'drift-costa-aurora' or 'daily-2026-12-15'. */
  id: string;
  name: string;
  category: TrialCategory;
  trackId: string;
  carId: string;
  laps: number;
  metric: TrialMetric;
  medals: TrialMedals;
  reward: TrialRewards;
  /** Every counted lap must be free of grass, contact and track-limit cuts. */
  requireClean?: boolean;
  /** Any track-limit warning voids the medal for this run. */
  requireNoPenalty?: boolean;
  brief: string;
  tip: string;
  /** True for the generated daily challenge. */
  daily?: boolean;
  /** Modifier ids applied to a daily challenge (see DailyTrials.ts). */
  modifiers?: string[];
}

export const TRIAL_CATEGORIES: TrialCategory[] = ['drift', 'time', 'speed', 'clean'];

export const CATEGORY_META: Record<TrialCategory, { label: string; short: string; metricLabel: string; blurb: string; icon: string }> = {
  drift: {
    label: 'DRIFT',
    short: 'DRIFT',
    metricLabel: 'SCORE',
    blurb: 'Bank drift chains before the laps run out.',
    icon: '≈',
  },
  time: {
    label: 'TIME ATTACK',
    short: 'TIME',
    metricLabel: 'TOTAL TIME',
    blurb: 'Finish the stint under the medal times.',
    icon: '⏱',
  },
  speed: {
    label: 'TOP SPEED',
    short: 'SPEED',
    metricLabel: 'TOP SPEED',
    blurb: 'Reach a peak speed before the flag.',
    icon: '»',
  },
  clean: {
    label: 'CLEAN RUN',
    short: 'CLEAN',
    metricLabel: 'TOTAL TIME',
    blurb: 'Every lap clean: no grass, no contact, no cuts.',
    icon: '✓',
  },
};

export const MEDAL_TIERS: MedalTier[] = ['none', 'bronze', 'silver', 'gold'];

export const MEDAL_LABEL: Record<MedalTier, { en: string; ru: string }> = {
  none: { en: 'NO MEDAL', ru: 'БЕЗ МЕДАЛИ' },
  bronze: { en: 'BRONZE', ru: 'БРОНЗА' },
  silver: { en: 'SILVER', ru: 'СЕРЕБРО' },
  gold: { en: 'GOLD', ru: 'ЗОЛОТО' },
};

export function isMedalTier(value: unknown): value is MedalTier {
  return value === 'none' || value === 'bronze' || value === 'silver' || value === 'gold';
}

/** 0 = none, 1 = bronze, 2 = silver, 3 = gold. */
export function medalRank(tier: MedalTier): number {
  switch (tier) {
    case 'gold':
      return 3;
    case 'silver':
      return 2;
    case 'bronze':
      return 1;
    default:
      return 0;
  }
}

/** The next tier above `tier`, or null when gold is already reached. */
export function nextMedalTier(tier: MedalTier): MedalTier | null {
  switch (tier) {
    case 'none':
      return 'bronze';
    case 'bronze':
      return 'silver';
    case 'silver':
      return 'gold';
    default:
      return null;
  }
}

/** The tier below `tier`, or null when there is none. */
export function previousMedalTier(tier: MedalTier): MedalTier | null {
  switch (tier) {
    case 'gold':
      return 'silver';
    case 'silver':
      return 'bronze';
    default:
      return null;
  }
}

/** Time events are better when smaller; score and speed when larger. */
export function metricHigherIsBetter(metric: TrialMetric): boolean {
  return metric !== 'time';
}

/** Bronze / silver / gold target for a tier (0 when the tier is 'none'). */
export function medalTarget(medals: TrialMedals, tier: MedalTier): number {
  switch (tier) {
    case 'bronze':
      return medals.bronze;
    case 'silver':
      return medals.silver;
    case 'gold':
      return medals.gold;
    default:
      return 0;
  }
}

/** Medal earned by a result value. A zero or non-finite value earns nothing. */
export function medalFor(def: Pick<TrialDef, 'metric' | 'medals'>, value: number): MedalTier {
  if (!Number.isFinite(value) || value <= 0) return 'none';
  const m = def.medals;
  if (def.metric === 'time') {
    if (value <= m.gold) return 'gold';
    if (value <= m.silver) return 'silver';
    if (value <= m.bronze) return 'bronze';
    return 'none';
  }
  if (value >= m.gold) return 'gold';
  if (value >= m.silver) return 'silver';
  if (value >= m.bronze) return 'bronze';
  return 'none';
}

/** Money paid for a medal tier. A 'none' tier pays nothing. */
export function medalReward(def: Pick<TrialDef, 'reward'>, tier: MedalTier): number {
  switch (tier) {
    case 'bronze':
      return def.reward.bronze;
    case 'silver':
      return def.reward.silver;
    case 'gold':
      return def.reward.gold;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------- calibration

/** Measured circuit lengths in metres (Track.length at sample count 1). */
export const TRACK_LENGTH_M: Record<string, number> = {
  'costa-aurora': 2613.1,
  'neon-bay': 1102,
  'canyon-run': 1230,
  'alpine-pass': 1097,
  'harbor-loop': 1326,
  'tokyo-spiral': 1023,
  'azure-coast': 1527,
  'salt-flats': 1764,
};

/** Share of top speed a quick lap averages on this layout. */
const TRACK_FLOW: Record<string, number> = {
  'costa-aurora': 0.62,
  'neon-bay': 0.58,
  'canyon-run': 0.54,
  'alpine-pass': 0.52,
  'harbor-loop': 0.6,
  'tokyo-spiral': 0.5,
  'azure-coast': 0.6,
  'salt-flats': 0.68,
};

/** Share of top speed a driver can realistically reach on the fastest part. */
const TRACK_REACH: Record<string, number> = {
  'costa-aurora': 0.9,
  'neon-bay': 0.84,
  'canyon-run': 0.82,
  'alpine-pass': 0.8,
  'harbor-loop': 0.86,
  'tokyo-spiral': 0.76,
  'azure-coast': 0.9,
  'salt-flats': 0.95,
};

const roundTo = (value: number, step: number): number => Math.round(value / step) * step;

/** Reference total time in ms for a clean, quick stint. */
export function referenceStintMs(trackId: string, carId: string, laps: number): number {
  const length = TRACK_LENGTH_M[trackId] ?? 1200;
  const flow = TRACK_FLOW[trackId] ?? 0.58;
  const topMs = getCar(carId).topSpeed;
  const seconds = (laps * length) / (topMs * flow);
  return seconds * 1000;
}

export function timeMedals(trackId: string, carId: string, laps: number): TrialMedals {
  const reference = referenceStintMs(trackId, carId, laps);
  return {
    bronze: roundTo(reference * 1.1, 250),
    silver: roundTo(reference, 250),
    gold: roundTo(reference * 0.9, 250),
  };
}

export function speedMedals(trackId: string, carId: string): TrialMedals {
  const topKmh = getCar(carId).topSpeed * 3.6;
  const reachable = topKmh * (TRACK_REACH[trackId] ?? 0.84);
  return {
    bronze: roundTo(reachable * 0.82, 5),
    silver: roundTo(reachable * 0.92, 5),
    gold: roundTo(reachable, 5),
  };
}

export function driftMedals(carId: string, laps: number): TrialMedals {
  const grip = getCar(carId).grip;
  const scale = Math.min(1.15, Math.max(0.85, grip / 8));
  return {
    bronze: roundTo(900 * laps * scale, 50),
    silver: roundTo(2000 * laps * scale, 50),
    gold: roundTo(3600 * laps * scale, 50),
  };
}

export function rewardTiers(laps: number): TrialRewards {
  const bronze = 180 + 60 * Math.max(1, laps);
  return {
    bronze,
    silver: roundTo(bronze * 2.1, 10),
    gold: roundTo(bronze * 4.2, 10),
  };
}

/** Build the medal thresholds for a category + circuit + car + laps. */
export function buildMedals(
  category: TrialCategory,
  trackId: string,
  carId: string,
  laps: number,
): TrialMedals {
  switch (category) {
    case 'drift':
      return driftMedals(carId, laps);
    case 'speed':
      return speedMedals(trackId, carId);
    default:
      return timeMedals(trackId, carId, laps);
  }
}

/** Metric measured by a category. */
export function metricForCategory(category: TrialCategory): TrialMetric {
  switch (category) {
    case 'drift':
      return 'drift';
    case 'speed':
      return 'speed';
    default:
      return 'time';
  }
}

// ---------------------------------------------------------------- trial list

interface TrialSeed {
  id: string;
  name: string;
  category: TrialCategory;
  trackId: string;
  carId: string;
  laps: number;
  brief: string;
  tip: string;
}

/** Create a trial definition; thresholds and rewards follow from the seed. */
export function createTrial(seed: TrialSeed): TrialDef {
  const metric = metricForCategory(seed.category);
  const def: TrialDef = {
    ...seed,
    metric,
    medals: buildMedals(seed.category, seed.trackId, seed.carId, seed.laps),
    reward: rewardTiers(seed.laps),
  };
  if (seed.category === 'clean') def.requireClean = true;
  return def;
}

const SEEDS: TrialSeed[] = [
  // ------------------------------------------------------------ Costa Aurora
  {
    id: 'drift-costa-aurora', name: 'LIGHTHOUSE SIDEWAYS', category: 'drift',
    trackId: 'costa-aurora', carId: 'nightowl', laps: 2,
    brief: 'Bank drift points along the seafront and the hillside switchbacks.',
    tip: 'Hold the slide through the lighthouse bend, then release early to bank the chain.',
  },
  {
    id: 'time-costa-aurora', name: 'GOLDEN HOUR SPRINT', category: 'time',
    trackId: 'costa-aurora', carId: 'vipr', laps: 2,
    brief: 'Two flying laps of Costa Aurora in the VIPR GT.',
    tip: 'Brake in a straight line before the hairpin and get on the power at the apex.',
  },
  {
    id: 'speed-costa-aurora', name: 'SEAFRONT FLYER', category: 'speed',
    trackId: 'costa-aurora', carId: 'bolide', laps: 2,
    brief: 'Reach the target top speed on the coastal straight.',
    tip: 'Save the nitro bar for the long start straight and keep the wheel straight.',
  },
  {
    id: 'clean-costa-aurora', name: 'RIVIERA LINE', category: 'clean',
    trackId: 'costa-aurora', carId: 'meridian', laps: 2,
    brief: 'Two clean laps at speed: stay off the grass and out of the barriers.',
    tip: 'A tidy line beats a brave one. Give the kerbs room and brake a touch earlier.',
  },
  // ---------------------------------------------------------------- Neon Bay
  {
    id: 'drift-neon-bay', name: 'NEON SLIDE', category: 'drift',
    trackId: 'neon-bay', carId: 'zephyr', laps: 2,
    brief: 'Light up the waterfront with a long drift score.',
    tip: 'The instant torque of the ZEPHYR lets you start the slide early at street corners.',
  },
  {
    id: 'time-neon-bay', name: 'MIDNIGHT DASH', category: 'time',
    trackId: 'neon-bay', carId: 'gecko', laps: 3,
    brief: 'Three laps of Neon Bay in the GECKO TR.',
    tip: 'The two hairpins reward patience: brake, turn, then full throttle on exit.',
  },
  {
    id: 'speed-neon-bay', name: 'ELECTRIC AVENUE', category: 'speed',
    trackId: 'neon-bay', carId: 'nightowl', laps: 2,
    brief: 'Hit the speed target on the city waterfront straight.',
    tip: 'Use nitro as you exit the last corner so the whole straight is at full throttle.',
  },
  {
    id: 'clean-neon-bay', name: 'CLEAN CIRCUIT', category: 'clean',
    trackId: 'neon-bay', carId: 'wasp', laps: 2,
    brief: 'Two spotless night laps in the WASP R.',
    tip: 'The WASP turns fast: lift instead of touching the kerb at the fast sweepers.',
  },
  // --------------------------------------------------------------- Canyon Run
  {
    id: 'drift-canyon-run', name: 'RED ROCK SLIDE', category: 'drift',
    trackId: 'canyon-run', carId: 'kodiak', laps: 2,
    brief: 'Score big in the desert in the all-wheel-drive KODIAK.',
    tip: 'On the crests let the rally car settle before you open the throttle.',
  },
  {
    id: 'time-canyon-run', name: 'CANYON BLITZ', category: 'time',
    trackId: 'canyon-run', carId: 'vipr', laps: 3,
    brief: 'Three laps against the clock through the red rock.',
    tip: 'The downhill section is faster than it looks: stay flat and trust the grip.',
  },
  {
    id: 'speed-canyon-run', name: 'DESERT WIND', category: 'speed',
    trackId: 'canyon-run', carId: 'meridian', laps: 2,
    brief: 'Carry maximum speed down the canyon run.',
    tip: 'Save nitro for the long descending straight after the tight section.',
  },
  {
    id: 'clean-canyon-run', name: 'THE NARROW LINE', category: 'clean',
    trackId: 'canyon-run', carId: 'bolide', laps: 2,
    brief: 'Keep the wide hypercar between the canyon walls for two clean laps.',
    tip: 'The BOLIDE is quick but nervous: steer smoothly and avoid the outside kerb.',
  },
  // -------------------------------------------------------------- Alpine Pass
  {
    id: 'drift-alpine-pass', name: 'SWITCHBACK SLIDE', category: 'drift',
    trackId: 'alpine-pass', carId: 'wasp', laps: 2,
    brief: 'Dance the lightweight WASP through the mountain switchbacks.',
    tip: 'Short, sharp slides score best: flip the car left to right in the hairpins.',
  },
  {
    id: 'time-alpine-pass', name: 'SUMMIT CLIMB', category: 'time',
    trackId: 'alpine-pass', carId: 'gecko', laps: 3,
    brief: 'Climb the mountain for three laps under the medal times.',
    tip: 'Momentum matters uphill: keep a little throttle on the apex and brake less.',
  },
  {
    id: 'speed-alpine-pass', name: 'RIDGE RUN', category: 'speed',
    trackId: 'alpine-pass', carId: 'titan', laps: 2,
    brief: 'Prove the TITAN X can fly on the mountain straights.',
    tip: 'Wait for the road to open up before you fire the nitro; a clean exit is faster.',
  },
  {
    id: 'clean-alpine-pass', name: 'PINE NEEDLE', category: 'clean',
    trackId: 'alpine-pass', carId: 'kodiak', laps: 2,
    brief: 'Two tidy, contact-free laps of the Alpine Pass.',
    tip: 'All-wheel drive keeps you planted; the grass is the enemy, not the corner.',
  },
  // -------------------------------------------------------------- Harbor Loop
  {
    id: 'drift-harbor-loop', name: 'DOCKYARD DRIFT', category: 'drift',
    trackId: 'harbor-loop', carId: 'nightowl', laps: 2,
    brief: 'Swing the muscle car around the container port.',
    tip: 'The rear tyres break loose on throttle: hold a steady slide with gentle steering.',
  },
  {
    id: 'time-harbor-loop', name: 'CONTAINER RUN', category: 'time',
    trackId: 'harbor-loop', carId: 'meridian', laps: 3,
    brief: 'Three laps of the dawn port in the endurance racer.',
    tip: 'The long back straight is your best chance to gain time: exit the last corner clean.',
  },
  {
    id: 'speed-harbor-loop', name: 'CRANE STRAIGHT', category: 'speed',
    trackId: 'harbor-loop', carId: 'bolide', laps: 2,
    brief: 'Stretch the BOLIDE RS legs down the dock straight.',
    tip: 'Get a clean run out of the final corner, then nitro all the way.',
  },
  {
    id: 'clean-harbor-loop', name: 'STEADY HANDS', category: 'clean',
    trackId: 'harbor-loop', carId: 'vipr', laps: 2,
    brief: 'Two clean laps of the Harbor Loop in the VIPR GT.',
    tip: 'Leave room at the chicanes and keep two wheels on the tarmac at all times.',
  },
  // ------------------------------------------------------------- Tokyo Spiral
  {
    id: 'drift-tokyo-spiral', name: 'SPIRAL SLIDER', category: 'drift',
    trackId: 'tokyo-spiral', carId: 'gecko', laps: 2,
    brief: 'Score a drift chain on the tightest street circuit.',
    tip: 'The GECKO TR is balanced and predictable: initiate with a light handbrake tap.',
  },
  {
    id: 'time-tokyo-spiral', name: 'SHIBUYA SPRINT', category: 'time',
    trackId: 'tokyo-spiral', carId: 'wasp', laps: 3,
    brief: 'Three quick laps of the downtown street circuit.',
    tip: 'The WASP brakes late: trust the short wheelbase and turn in sharply.',
  },
  {
    id: 'speed-tokyo-spiral', name: 'TUNNEL VISION', category: 'speed',
    trackId: 'tokyo-spiral', carId: 'bolide', laps: 2,
    brief: 'Find a top speed on the narrow city streets.',
    tip: 'The straights are short: every exit must be perfect before you touch the nitro.',
  },
  {
    id: 'clean-tokyo-spiral', name: 'ZEN LINE', category: 'clean',
    trackId: 'tokyo-spiral', carId: 'zephyr', laps: 2,
    brief: 'Two precise laps of Tokyo Spiral without touching grass.',
    tip: 'The walls are close. Breathe, brake early and let the electric motor pull you out.',
  },
  // -------------------------------------------------------------- Azure Coast
  {
    id: 'drift-azure-coast', name: 'CLIFFSIDE SLIDE', category: 'drift',
    trackId: 'azure-coast', carId: 'kodiak', laps: 2,
    brief: 'Drift the noon coastal cliffs in the KODIAK 4X.',
    tip: 'Use the rally car\'s grip to carry long, smooth slides through the cliff bends.',
  },
  {
    id: 'time-azure-coast', name: 'AZURE DASH', category: 'time',
    trackId: 'azure-coast', carId: 'titan', laps: 2,
    brief: 'Two laps of the Azure Coast in the TITAN X.',
    tip: 'The prototype loves speed: brake late, get back on the power early.',
  },
  {
    id: 'speed-azure-coast', name: 'NOONBLAZE', category: 'speed',
    trackId: 'azure-coast', carId: 'meridian', laps: 2,
    brief: 'Push the MERIDIAN R8 to its peak on the coast road.',
    tip: 'The cliff straight is long and flat; take the final bend wide and open the taps.',
  },
  {
    id: 'clean-azure-coast', name: 'RAZOR EDGE', category: 'clean',
    trackId: 'azure-coast', carId: 'vipr', laps: 2,
    brief: 'Two clean, fast laps along the cliff edge.',
    tip: 'Stay a metre from the kerb on exit and the whole run stays spotless.',
  },
  // --------------------------------------------------------------- Salt Flats
  {
    id: 'drift-salt-flats', name: 'SALT SPRAY', category: 'drift',
    trackId: 'salt-flats', carId: 'bolide', laps: 2,
    brief: 'Paint the dry lake bed with drift points in the BOLIDE RS.',
    tip: 'Fast slides score more: enter the wide corners with speed and feather the throttle.',
  },
  {
    id: 'time-salt-flats', name: 'FLAT OUT FLYER', category: 'time',
    trackId: 'salt-flats', carId: 'zephyr', laps: 3,
    brief: 'Three flat-out laps of the salt lake under the clock.',
    tip: 'Carry speed through the sweepers and save the nitro for the long back section.',
  },
  {
    id: 'speed-salt-flats', name: 'TERMINAL VELOCITY', category: 'speed',
    trackId: 'salt-flats', carId: 'titan', laps: 2,
    brief: 'Reach the highest top speed target of the trials.',
    tip: 'The salt flats are wide and fast: keep the wheel straight and nitro early on the long straight.',
  },
  {
    id: 'clean-salt-flats', name: 'MIRROR LAKE', category: 'clean',
    trackId: 'salt-flats', carId: 'meridian', laps: 2,
    brief: 'Two flawless laps on the wide-open salt lake.',
    tip: 'Plenty of space means no excuses: avoid the loose outside edge and stay on the racing line.',
  },
];

export const TRIALS: TrialDef[] = SEEDS.map(createTrial);

const TRIAL_MAP = new Map<string, TrialDef>(TRIALS.map((t) => [t.id, t]));

export function findTrial(id: string): TrialDef | undefined {
  return TRIAL_MAP.get(id);
}

export function getTrial(id: string): TrialDef {
  return TRIAL_MAP.get(id) ?? TRIALS[0];
}

export function trialsForCategory(category: TrialCategory): TrialDef[] {
  return TRIALS.filter((t) => t.category === category);
}

export function trialsForTrack(trackId: string): TrialDef[] {
  return TRIALS.filter((t) => t.trackId === trackId);
}

export function trialsForCar(carId: string): TrialDef[] {
  return TRIALS.filter((t) => t.carId === carId);
}

/** Resolve a trial id that may belong to the generated daily challenge. */
export function trialFromId(id: string | undefined | null, dailyResolver?: (dateKey: string) => TrialDef | null): TrialDef | null {
  if (!id) return null;
  const fixed = TRIAL_MAP.get(id);
  if (fixed) return fixed;
  if (typeof id === 'string' && id.startsWith('daily-')) {
    const dateKey = id.slice('daily-'.length);
    if (dailyResolver) return dailyResolver(dateKey);
  }
  return null;
}

/** Data sanity: every trial points at a real track and car and has ordered medals. */
export function validateTrials(list: TrialDef[] = TRIALS): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const def of list) {
    if (seen.has(def.id)) problems.push(`${def.id}: duplicate id`);
    seen.add(def.id);
    if (!TRACKS.some((t) => t.id === def.trackId)) problems.push(`${def.id}: unknown track ${def.trackId}`);
    if (!CARS.some((c) => c.id === def.carId)) problems.push(`${def.id}: unknown car ${def.carId}`);
    if (!Number.isInteger(def.laps) || def.laps < 1 || def.laps > 9) problems.push(`${def.id}: bad laps ${def.laps}`);
    const { bronze, silver, gold } = def.medals;
    if (!(bronze > 0 && silver > 0 && gold > 0)) problems.push(`${def.id}: non-positive medal target`);
    const ordered = metricHigherIsBetter(def.metric) ? bronze < silver && silver < gold : bronze > silver && silver > gold;
    if (!ordered) problems.push(`${def.id}: medal targets out of order`);
    if (!(def.reward.bronze > 0 && def.reward.silver > def.reward.bronze && def.reward.gold > def.reward.silver)) {
      problems.push(`${def.id}: reward tiers out of order`);
    }
    if (def.category === 'clean' && !def.requireClean) problems.push(`${def.id}: clean trial must require clean laps`);
  }
  return problems;
}

export const TRIAL_COUNT_BY_CATEGORY: Record<TrialCategory, number> = TRIAL_CATEGORIES.reduce(
  (acc, category) => {
    acc[category] = trialsForCategory(category).length;
    return acc;
  },
  { drift: 0, time: 0, speed: 0, clean: 0 } as Record<TrialCategory, number>,
);

/** One-line track + car label shared by the hub, the HUD and results. */
export function trialSetupLabel(def: Pick<TrialDef, 'trackId' | 'carId' | 'laps'>): string {
  const track = getTrack(def.trackId);
  const car = getCar(def.carId);
  return `${track.name} · ${car.name} · ${def.laps} ${def.laps === 1 ? 'LAP' : 'LAPS'}`;
}
