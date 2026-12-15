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
  // ---------------------------------------------------------- Apex Trials
  trials: { en: 'APEX TRIALS', ru: 'APEX TRIALS' },
  trialsSub: { en: '32 solo medal events · 4 disciplines · daily challenge', ru: '32 одиночных испытания с медалями · 4 дисциплины · ежедневный вызов' },
  trialsAll: { en: 'ALL', ru: 'ВСЕ' },
  dailyChallenge: { en: 'DAILY CHALLENGE', ru: 'ВЫЗОВ ДНЯ' },
  dailyStreak: { en: 'STREAK', ru: 'СЕРИЯ' },
  dailyBestStreak: { en: 'BEST STREAK', ru: 'ЛУЧШАЯ СЕРИЯ' },
  dailyResetsIn: { en: 'RESETS IN {time}', ru: 'СБРОС ЧЕРЕЗ {time}' },
  dailyCompletedToday: { en: 'DONE TODAY', ru: 'ВЫПОЛНЕНО СЕГОДНЯ' },
  dailyStart: { en: 'START DAILY ▶', ru: 'НАЧАТЬ ВЫЗОВ ▶' },
  dailyPlayAgain: { en: 'PLAY DAILY AGAIN', ru: 'ЕЩЁ РАЗ' },
  dailyModifiers: { en: 'MODIFIERS', ru: 'МОДИФИКАТОРЫ' },
  trialsStart: { en: 'START TRIAL ▶', ru: 'НАЧАТЬ ИСПЫТАНИЕ ▶' },
  trialsReward: { en: 'REWARD', ru: 'НАГРАДА' },
  trialsRewardsTitle: { en: 'MEDAL REWARDS', ru: 'НАГРАДЫ ЗА МЕДАЛИ' },
  trialsBrief: { en: 'BRIEF', ru: 'ЗАДАНИЕ' },
  trialsTip: { en: 'TIP', ru: 'СОВЕТ' },
  trialsBest: { en: 'BEST', ru: 'ЛУЧШИЙ' },
  trialsYourBest: { en: 'YOUR BEST', ru: 'ВАШ ЛУЧШИЙ РЕЗУЛЬТАТ' },
  trialsUntouched: { en: 'NOT SET', ru: 'НЕТ' },
  trialsNextMedal: { en: 'NEXT MEDAL', ru: 'СЛЕДУЮЩАЯ МЕДАЛЬ' },
  trialsNextUp: { en: 'NEXT UP', ru: 'ДАЛЕЕ' },
  trialsProgress: { en: 'TRIAL PROGRESS', ru: 'ПРОГРЕСС ИСПЫТАНИЙ' },
  trialsCompleted: { en: 'COMPLETED', ru: 'ПРОЙДЕНО' },
  trialsMedals: { en: 'MEDALS', ru: 'МЕДАЛИ' },
  trialsHistory: { en: 'RECENT RUNS', ru: 'ПОСЛЕДНИЕ ЗАЕЗДЫ' },
  trialsHistoryEmpty: { en: 'No trial runs yet. Pick an event and set a time.', ru: 'Испытаний пока нет. Выберите событие и покажите время.' },
  trialsAttempts: { en: 'ATTEMPTS', ru: 'ПОПЫТКИ' },
  trialsLaps: { en: 'LAPS', ru: 'КРУГИ' },
  trialsCleanLaps: { en: 'CLEAN LAPS', ru: 'ЧИСТЫЕ КРУГИ' },
  trialsTarget: { en: 'TARGET', ru: 'ЦЕЛЬ' },
  trialsMedalTargets: { en: 'MEDAL TARGETS', ru: 'ЦЕЛИ ДЛЯ МЕДАЛЕЙ' },
  trialsEarned: { en: 'EARNED', ru: 'ПОЛУЧЕНО' },
  trialsLocked: { en: 'LOCKED', ru: 'ЗАКРЫТО' },
  trialsFinish: { en: 'TRIAL COMPLETE', ru: 'ИСПЫТАНИЕ ПРОЙДЕНО' },
  trialsVoid: { en: 'NO MEDAL', ru: 'БЕЗ МЕДАЛИ' },
  trialsNewMedal: { en: 'NEW MEDAL', ru: 'НОВАЯ МЕДАЛЬ' },
  trialsPayout: { en: 'TRIAL PAY-OUT', ru: 'ВЫПЛАТА ЗА ИСПЫТАНИЕ' },
  trialsPaid: { en: 'PAID NOW', ru: 'ВЫПЛАЧЕНО' },
  trialsStreakKept: { en: 'DAY {days} STREAK', ru: 'СЕРИЯ {days} ДНЕЙ' },
  trialsRequireClean: { en: 'Every counted lap must be clean: no grass, no contact, no cuts.', ru: 'Каждый зачётный круг должен быть чистым: без травы, контактов и срезок.' },
  trialsRequireNoPenalty: { en: 'Any track-limit warning voids the medal.', ru: 'Любое предупреждение о границах трассы аннулирует медаль.' },
  trialsDailyBonus: { en: 'DAILY BONUS INCLUDED', ru: 'ВКЛЮЧЁН БОНУС ЗА ВЫЗОВ ДНЯ' },
  trialsHudBadge: { en: 'TRIAL', ru: 'ИСПЫТАНИЕ' },
  trialsHudVoid: { en: 'MEDAL VOID', ru: 'МЕДАЛЬ АННУЛИРОВАНА' },
  trialsHudGap: { en: 'TO NEXT', ru: 'ДО СЛЕДУЮЩЕЙ' },
  trialsStreakLost: { en: 'PLAY TODAY TO KEEP THE STREAK ALIVE', ru: 'СЫГРАЙТЕ СЕГОДНЯ, ЧТОБЫ СОХРАНИТЬ СЕРИЮ' },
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
