# 33.05 · Шаблоны контента

**Критерий:** зафиксировать шкалу размеров, материалы, LOD, столкновения, версии, лицензии и проверки импорта. Ещё одна машина и маршрут проходят шаблон без изменения ядра.

## Что сделано

- Новый модуль `src/data/content-template.ts` — контракт из семи разделов. Чистые проверки `checkCar(spec, exp?)` и `checkRoute(spec, data?)` работают по данным, поэтому импортированный ресурс проверяется так же, как встроенный. Полная проверка `auditContentTemplate()` добавляет каталог, пакеты загрузки и лицензии.
- `tools/content-template-cli.ts` — таблица по всем машинам и трассам, затем сводка и список нарушений.
- `docs/content-template.md` — сам шаблон: допуски, роли материалов, уровни LOD, коллайдер, версии, лицензии и порядок добавления ресурса.
- Новая машина `MERIDIAN R8` (`meridian`, класс Endurance) — добавлена только записью в `src/data/cars.ts`.
- Новый маршрут `AZURE COAST` (`azure-coast`) — добавлен только записью в `src/data/tracks.ts`.
- Каталог трасс поднят до версии 2; список версии 1 заморожен на семи исходных трассах, поэтому GRAND SLAM серии, начатой раньше, не пересчитывается. Тест `tests/track-catalogue.test.ts` проверяет обе версии.
- `tests/content-template.test.ts` (7 тестов) — живой состав, новая машина и маршрут, импорт вне ростера, отказы по масштабу, материалам, LOD, коллайдеру, версии и теме.

## Фактические результаты

`npx vite-node tools/content-template-cli.ts`:

```
car   vipr         Sport        4.30x1.90x1.04 m lod=36/8/6 issues=0
car   bolide       Hyper        4.60x2.00x0.92 m lod=36/8/6 issues=0
car   kodiak       Rally        4.10x2.04x1.36 m lod=36/8/6 issues=0
car   zephyr       Electric     4.40x1.96x1.00 m lod=36/8/6 issues=0
car   wasp         Lightweight  3.90x1.80x0.92 m lod=36/8/6 issues=0
car   titan        Prototype    4.50x2.06x0.88 m lod=36/8/6 issues=0
car   gecko        Touring      4.30x1.98x1.10 m lod=36/8/6 issues=0
car   nightowl     Muscle       4.70x2.10x1.04 m lod=36/8/6 issues=0
car   meridian     Endurance    4.48x2.00x1.00 m lod=36/8/6 issues=0
route costa-aurora  2613 m w=16 laps=2 samples=1633 zones=6 issues=0
route neon-bay      1102 m w=15 laps=3 samples=689 zones=2 issues=0
route canyon-run    1230 m w=14 laps=3 samples=769 zones=7 issues=0
route alpine-pass   1097 m w=13 laps=3 samples=686 zones=7 issues=0
route harbor-loop   1326 m w=16 laps=3 samples=829 zones=6 issues=0
route tokyo-spiral  1023 m w=12 laps=3 samples=639 zones=4 issues=0
route azure-coast   1527 m w=15 laps=3 samples=955 zones=4 issues=0
route salt-flats    1764 m w=19 laps=3 samples=1102 zones=1 issues=0

template v1: 9 cars, 8 routes, 0 issue(s)
OK: content template holds
```

Новая трасса: 1527 м, 15 м шириной, 955 сэмплов, 4 зоны ИИ, маршрут проходит `validateRouteData` без замечаний (шов, нормали, стартовые места, точки восстановления).

## Проверки

- `npx vitest run tests/content-template.test.ts tests/route.test.ts tests/track-catalogue.test.ts tests/car-export.test.ts tests/catalogue.test.ts tests/packages.test.ts tests/provenance.test.ts tests/data.test.ts` — 52 теста в 8 файлах, все прошли.
- `npm run typecheck` — 0.
- `npm test` — все тесты проекта.
- `npm run build` — 0.

## Ограничения

- Визуальный просмотр новой машины и трассы в браузере не выполнялся: оба ресурса процедурные и используют уже принятые материалы и декор `coast`; силуэт MERIDIAN R8 и вид AZURE COAST глазами не проверены.
- Баланс новой машины и время круга AZURE COAST отдельно не замерены; шаблон проверяет контракт, а не спортивный баланс.
- Замеры на физических телефонах остаются за 30.01.

## Откат

Удалить записи `meridian` и `azure-coast`, вернуть `TRACK_CATALOGUE_VERSION = 1` и прежнюю реализацию `catalogueTrackIds`; модуль шаблона можно оставить или удалить вместе с тестом.
