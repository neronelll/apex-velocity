# 00.04 · Проверяемая сборка

Дата: 2026-12-11. Ветка freebuff/901aead166d923a788eedbe9.

## Версии

- Node v24.22.1
- npm 11.19.1
- Linux 4.19.0-gvisor (Ubuntu 24.04.5)
- Vite 5.4.21, TypeScript 5.6.x, Vitest 2.1.9, Three.js 0.169.x (из package-lock.json)

## Команды

```
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build
npx vite --host 0.0.0.0 --port 3001
curl -I http://127.0.0.1:3001/
```

## Два чистых прогона

| Шаг | Прогон 1 | Прогон 2 |
|---|---|---|
| npm ci | 0 | 0 |
| typecheck | 0 | 0 |
| test | 0, 72 теста в 9 файлах | 0, 72 теста в 9 файлах |
| build | 0 | 0 |
| dev server | HTTP 200 | HTTP 200 |

SHA-256 файлов dist совпали между прогонами:

```
9e2e5cbe...3267  dist/assets/index-7MC1Z8Cy.js
4041a5a1...633a  dist/assets/index-hl9L1o6.css
e412ca19...feef  dist/index.html
```

Полные хеши — dist-1.sha256 и dist-2.sha256, журналы — ci-*.log, typecheck-*.log, test-*.log, build-*.log.

## Допустимые различия

- Между двумя чистыми прогонами различий нет.
- Имена файлов сборки отличаются от сборки демо: в интеграции оставлены настройки Vite и относительные пути main. Совпадение байтов с демо не ожидается. Это записано в docs/baseline.md.
- Время тестов и сборки меняется, содержимое — нет.

## Ограничения

- Проверка выполнена на программном рендере Chromium, не на iPhone и Android.
- 72 теста строже исходных 13: они включают 13 исходных проверок и добавленные тесты Costa Aurora, управления и помощников.
