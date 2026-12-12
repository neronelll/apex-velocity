# 07.02 · Завести реестр происхождения

**Критерий:** неизвестный источник блокирует включение ассета в релиз. Выгружается список уведомлений. По умолчанию собственные марки.

## Что сделано

- Новый модуль `src/data/provenance.ts` — реестр на 6 видов ассетов (модель, текстура, шрифт, звук, код, логотип). Каждая запись: `author`, `basis` (original/of​l/mit/public-domain/unknown), `modify`, `distribute`, `attribution`, `source`.
- Записи по факту проекта:
  - model/texture/sound/code/logo — `original`, автор «Apex Velocity project team» (процедурные меши `CarModel.ts`, canvas-текстуры `Textures.ts`, WebAudio-синтез `Audio.ts`, собственный код и логотип-вордмарк). По умолчанию — собственные марки.
  - font-orbitron и font-rajdhani — OFL 1.1, полные тексты лицензий уже вшиты в `index.html`.
  - three-js — MIT, уведомление в `index.html`.
- `releaseBlockers()` — записи с `basis: 'unknown'` или пустыми автором/источником блокируют релиз; `validateProvenance()` дополнительно требует все 6 видов, уникальные ID и текст атрибуции для OFL/MIT.
- `attributionNotice()` — выгрузка уведомлений для релиза (3 строки: Orbitron, Rajdhani, three.js).
- CLI: `tools/provenance-cli.ts` печатает реестр, уведомления и вердикт.

## Критерий доказан

`tests/provenance.test.ts` — 5 тестов:

1. Живой реестр валиден, все 6 видов покрыты.
2. Своя работа по умолчанию `original`; уведомления содержат Orbitron и three.js.
3. Неизвестный источник (unknown + пустой автор) попадает в блокеры релиза и в проблемы валидатора.
4. Валидатор отклоняет дубликаты и отсутствие вида.
5. OFL-запись без текста атрибуции отклоняется.

## Проверки

- `tests/provenance.test.ts` — 5/5; typecheck 0.
- CLI: `entries=8 blockers=0`, `OK: provenance registry valid, release clear`.
- Визуальная проверка не выполнялась (нет headless-браузера, 01.05).
