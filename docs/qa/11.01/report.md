# 11.01 · Навигация

Главная, продолжение карьеры, быстрый старт, гараж, события, профиль и настройки разведены стеком местоположения в `UIManager` (`navigateTo`/`goBack`, `NAV_SCREENS`, `NAV_PARENT`).

## Карта

- **Главная** (`title`): COSTA AURORA (событие), CAREER, QUICK RACE, TIME TRIAL, GARAGE, CIRCUITS, HOW TO PLAY, PROFILE, SETTINGS, SOUND.
- **Карьера** (`career`): START STAGE, UPGRADE SHOP, NEW CAREER. **Магазин** (`shop`): BACK, CHANGE CAR.
- **Гараж** (`garage`): выбор машины и краски, RACE THIS CAR. **Схемы** (`tracks`): выбор трассы, START RACE / TIME TRIAL.
- **Профиль** (`profile`), **Настройки** (`settings`), **Помощь** (`help`) — листья с главной.
- **Гоночные экраны** (pause/results/loading/countdown) в стек меню не попадают.

## Поведение

- `navigateTo(name)` запоминает происхождение: гараж из магазина уходит в стек `title → career → shop → garage`, и Back возвращает в магазин; раньше `back-title` всегда уводил на главную и терял контекст.
- `goBack()` снимает верхний экран; повторное открытие уже открытого экрана всплывает к нему без дублей в стеке.
- На корне Back остаётся на главной без сброса выбора (`selection.carId/laps` не трогаются).
- Открытия из `Game` (career/shop/profile/settings) проходят тем же стеком через `navigateTo`; магазин закрывается настоящим `goBack()`.

## Критерий

- От главной до быстрого заезда — одно касание: QUICK RACE на главной сразу стартует гонку с сохранённым выбором; событие COSTA AURORA — тоже одно.
- Назад возвращает на ожидаемый экран без сброса: проверено тестами на цепочках title→garage→back, title→career→shop→garage→back→shop→back→career и на корне.

## Проверки

- `tests/navigation.test.ts` — 5 тестов (DOM-стаб, настоящие кнопки).
- `npm run typecheck` — 0 ошибок.
- `npm test` — 341 тест в 63 файлах, все зелёные (было 336 в 62).
- `npm run build` — 0.

## Риски

- Живой клик по кнопкам в браузере не проверялся (01.05): навигация покрыта DOM-стабом с настоящими обработчиками, но не реальным рендером.
