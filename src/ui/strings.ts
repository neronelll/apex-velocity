/** Localisation and effects intensity (34.04).
 *
 * One shared string table for Russian and English: every HUD warning,
 * tutorial prompt and language-covered menu caption lives here, keyed
 * once and translated once. Keys the table does not know fall back to
 * English, so a missing translation can never blank a warning.
 *
 * `effectsIntensity` is the continuous 0..1 speed of flashes, shake
 * and speed streaks. The old comfort switches survive as the 0 and 1
 * ends: switch off already meant "no flash", which is intensity 0.
 */

export type Lang = 'en' | 'ru';

export function resolveLang(raw: unknown, deviceLang?: string): Lang {
  if (raw === 'ru' || raw === 'en') return raw;
  const tag = (deviceLang ?? '').toLowerCase();
  return tag.startsWith('ru') ? 'ru' : 'en';
}

export const STRINGS = {
  // ---------------------------------------------------------- HUD warnings
  wrongWay: { en: 'WRONG WAY', ru: 'НЕ ТОЙ ДОРОГОЙ' },
  nitroReady: { en: 'NITRO READY', ru: 'НИТРО ГОТОВО' },
  nitro: { en: 'NITRO', ru: 'НИТРО' },
  driftLost: { en: 'DRIFT LOST', ru: 'ДРИФТ ПОТЕРЯН' },
  cleanLap: { en: 'CLEAN LAP', ru: 'ЧИСТЫЙ КРУГ' },
  lapInvalidated: { en: 'LAP INVALIDATED (TRACK LIMITS)', ru: 'КРУГ НЕ ЗАЧИТАН (ГРАНИЦЫ ТРАССЫ)' },
  finalLap: { en: 'FINAL LAP', ru: 'ФИНАЛЬНЫЙ КРУГ' },
  finish: { en: 'FINISH', ru: 'ФИНИШ' },
  go: { en: 'GO!', ru: 'СТАРТ!' },
  goShort: { en: 'GO', ru: 'СТАРТ' },
  newBestLap: { en: 'NEW BEST LAP', ru: 'НОВЫЙ ЛУЧШИЙ КРУГ' },
  standings: { en: 'STANDINGS', ru: 'ТАБЛИЦА' },
  leader: { en: 'LEADER', ru: 'ЛИДЕР' },
  driftPoints: { en: 'DRIFT +{points} PTS', ru: 'ДРИФТ +{points} ОЧКОВ' },
  chain: { en: 'CHAIN x{mult}', ru: 'ЦЕПОЧКА x{mult}' },
  soundOn: { en: 'SOUND ON', ru: 'ЗВУК ВКЛ' },
  soundOff: { en: 'SOUND OFF', ru: 'ЗВУК ВЫКЛ' },
  controlsStandard: { en: 'CONTROLS STANDARD', ru: 'УПРАВЛЕНИЕ СТАНДАРТ' },
  controlsMirrored: { en: 'CONTROLS MIRRORED', ru: 'УПРАВЛЕНИЕ ЗЕРКАЛЬНО' },
  raceUnavailable: { en: 'The circuit could not be loaded', ru: 'Не удалось загрузить трассу' },
  profileExported: { en: 'Profile exported. Keep the file somewhere safe.', ru: 'Профиль экспортирован. Сохраните файл в безопасном месте.' },
  profileExportFailed: { en: 'Export failed. Your current save was not changed.', ru: 'Экспорт не удался. Текущий сейв не изменён.' },
  profileImported: { en: 'Profile restored and saved.', ru: 'Профиль восстановлен и сохранён.' },
  profileImportedSession: {
    en: 'Profile restored for this session; saving is unavailable, so export it again to keep a copy.',
    ru: 'Профиль восстановлен на эту сессию; сохранение недоступно — экспортируйте его снова, чтобы сохранить копию.',
  },
  profileImportInvalid: { en: 'That file is not a valid Apex Velocity profile. Your current save was not changed.', ru: 'Этот файл не является профилем Apex Velocity. Текущий сейв не изменён.' },
  profileImportUnreadable: { en: 'That file could not be read. Your current save was not changed.', ru: 'Не удалось прочитать файл. Текущий сейв не изменён.' },
  saveWarning: { en: 'SAVE WARNING', ru: 'СОХРАНЕНИЕ' },
  saveUnavailable: { en: 'SAVE UNAVAILABLE — export your profile in Settings', ru: 'СОХРАНЕНИЕ НЕДОСТУПНО — экспортируйте профиль в настройках' },
  autoInfo: { en: 'AUTO drops shadows and particles when the frame rate falls.', ru: 'AUTO отключает тени и частицы при падении частоты кадров.' },
  buildingCircuit: { en: 'BUILDING CIRCUIT…', ru: 'СТРОИМ ТРАССУ…' },
  paintLabel: { en: 'paint', ru: 'цвет кузова' },
  preparingGrid: { en: 'PREPARING GRID…', ru: 'ГОТОВИМ СТАРТ…' },
  trackLimitsWarning: { en: 'TRACK LIMITS WARNING {warnings}/{max}', ru: 'ГРАНИЦЫ ТРАССЫ {warnings}/{max}' },
  penalty: { en: '+{sec}s PENALTY', ru: '+{sec} с ШТРАФ' },
  lapOf: { en: 'LAP {lap}/{laps}', ru: 'КРУГ {lap}/{laps}' },
  raceUnavailableTitle: { en: 'RACE UNAVAILABLE', ru: 'ЗАЕЗД НЕДОСТУПЕН' },
  achievement: { en: 'ACHIEVEMENT', ru: 'ДОСТИЖЕНИЕ' },
  // ---------------------------------------------------------- tutorial (34.02)
  tutSteer: { en: 'STEER — turn left and right', ru: 'РУЛЬ — поверните влево и вправо' },
  tutBrake: { en: 'BRAKE before the corner', ru: 'ТОРМОЗ перед поворотом' },
  tutSlipstream: { en: 'Follow a rival closely for SLIPSTREAM', ru: 'Держитесь близко за соперником — СЛИПСТРИМ' },
  tutOvertake: { en: 'OVERTAKE a rival', ru: 'ОБГОНИТЕ соперника' },
  tutDrift: { en: 'DRIFT: SPACE + steer in a turn', ru: 'ДРИФТ: ПРОБЕЛ + руль в повороте' },
  tutNitro: { en: 'NITRO: SHIFT when the bar is charged', ru: 'НИТРО: SHIFT, когда полоса заряжена' },
  skip: { en: 'SKIP', ru: 'ПРОПУСТИТЬ' },
  // ---------------------------------------------------------- settings screen
  settings: { en: 'SETTINGS', ru: 'НАСТРОЙКИ' },
  language: { en: 'LANGUAGE', ru: 'ЯЗЫК' },
  languageSub: {
    en: 'Russian or English. Changes apply at once.',
    ru: 'Русский или английский. Применяется сразу.',
  },
  effectsIntensity: { en: 'EFFECTS INTENSITY', ru: 'ИНТЕНСИВНОСТЬ ЭФФЕКТОВ' },
  effectsIntensitySub: {
    en: 'Speed streaks, flashes and camera shake. Minimum keeps the road calm.',
    ru: 'Полосы скорости, вспышки и дрожание камеры. Минимум — спокойная дорога.',
  },
  effectsOff: { en: 'OFF', ru: 'ВЫКЛ' },
  effectsLow: { en: 'LOW', ru: 'НИЗКАЯ' },
  effectsStandard: { en: 'STANDARD', ru: 'СТАНДАРТ' },
  effectsFull: { en: 'FULL', ru: 'ПОЛНАЯ' },
  menu: { en: 'MENU', ru: 'МЕНЮ' },
  back: { en: 'BACK', ru: 'НАЗАД' },
  // ---------------------------------------------------------- title screen
  play: { en: 'PLAY', ru: 'ИГРАТЬ' },
} as const;

export type StringKey = keyof typeof STRINGS;

/** The translated string for a key; English is the fallback for both. */
export function t(lang: Lang, key: StringKey, vars?: Record<string, string | number>): string {
  const entry = STRINGS[key];
  let text: string = entry[lang] ?? entry.en;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}

/** Intensity bands shown in settings: off / low / standard / full. */
export function effectsBand(intensity: number): 'off' | 'low' | 'standard' | 'full' {
  const v = clampIntensity(intensity);
  if (v <= 0.01) return 'off';
  if (v < 0.5) return 'low';
  if (v < 0.85) return 'standard';
  return 'full';
}

/** Clamp any stored value into the valid 0..1 intensity; NaN keeps full. */
export function clampIntensity(raw: unknown): number {
  const v = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(0, v));
}

/** Resolve the stored intensity, honouring the older comfort switches:
 *  a player who switched flashes or shake off keeps a calm road. */
export function storedIntensity(raw: unknown, comfort?: { shake?: boolean; flashes?: boolean }): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return clampIntensity(raw);
  if (comfort && (comfort.shake === false || comfort.flashes === false)) return 0;
  return 1;
}
