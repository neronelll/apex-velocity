# 01.02 · Метки этапов старта

Дата: 2026-12-11. Ветка freebuff/901aead166d923a788eedbe9.

## Что добавлено

- `src/systems/StartupTrace.ts`: метки холодного входа (navigation, boot, menu-ready) и метки каждого заезда (tap, geometry, compiled, first-frame, go). Интервалы считаются из меток.
- `StartGate`: один запуск за раз. Повторный обработчик не создаёт второй заезд, пока идёт загрузка.
- Game: метки в boot, старте заезда, построении трассы, компиляции, первом кадре и GO. Dev-хэндл `window.__apexStartup()`.
- `tests/startup-trace.test.ts`: 5 проверок.

## Живая проверка

Холодный вход: navigation 0.2 мс, boot 0.2 мс, menu-ready 824 мс.

Первый заезд: tap → geometry 23.6 мс, geometry → compiled 116.9 мс, compiled → first-frame 377 мс, first-frame → go 3020 мс (отсчёт), tap → go 3538 мс.

Повторный заезд (RESTART RACE): race 2, метки сброшены, интервалы свои: tap → geometry 40.2 мс, geometry → compiled 73.1 мс, compiled → first-frame 384.4 мс, first-frame → go 3823.2 мс, tap → go 4320.9 мс. Метки холодного входа не изменились.

Дубликат: метка с тем же именем не перезаписывается. StartGate в тестах: первый begin — true, второй — false, после end — снова true; при состоянии loading begin сразу false.

## Проверки

- `npx vitest run tests/startup-trace.test.ts` — 5 из 5.
- `npm run typecheck` — 0, `npm run build` — 0.

## Ограничения

- GO включает трёхсекундный отсчёт, поэтому first-frame → go около 3 секунд. Это ожидание, а не задержка загрузки.
- Замеры в браузере на программном рендере; на телефоне не проверялись.
