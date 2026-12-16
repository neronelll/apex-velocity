# Apex Velocity — agent guide

Apex Velocity is a browser 3D arcade racing game: TypeScript + Three.js + Vite. No external assets: cars, circuits, textures and sounds are generated in code.

## Commands

- `npm ci` — install dependencies.
- `npm run dev` — dev server on http://localhost:3000 (host 0.0.0.0).
- `npm run build` — production build into `dist/` plus service worker stamp.
- `npm run preview` — preview the build.
- `npm run typecheck` — `tsc --noEmit`.
- `npm test` — Vitest unit tests (node environment, `tests/**/*.test.ts`).
- `npm run regression:webgl|race|mobile|faults` — Playwright regression (needs built app).
- Scenario CLIs: `npm run scenarios`, `contact-repro`, `passport`, `grip-repro`.

## Layout

- `src/core` — game loop, audio, input, state machine, offline cache.
- `src/data` — circuits, cars, upgrades, championship, trials, content templates.
- `src/entities` — car physics, procedural car models, rival driver, cockpit.
- `src/sim` — vehicle simulation, contact, tyres, racing line, ruleset, replay.
- `src/systems` — race manager, camera, particles, ghost, skid marks, achievements, trials.
- `src/ui` — screens, HUD, minimap, profile, settings, trials views.
- `src/world` — track geometry, environment, textures, scenery.
- `src/utils` — math, storage.
- `tests` — Vitest unit tests.
- `tools` — CLIs, audit stands, regression scripts.
- `docs/roadmap` — audit, strategy, handoff, state registry (no plan file).

## Conventions

- TypeScript strict mode; `noEmit`; run `npm run typecheck` after changes.
- Assets are procedural: do not add binary assets or external URLs.
- Mobile-first: portrait and landscape, touch and gamepad support.
- Keep the build relative (`base: './'`) for GitHub Pages sub-paths.
- Tests live in `tests/` and import from `../src/...`.

## Verification

After a change: run `npm run typecheck`, `npm test`, and `npm run build` where relevant. Use the regression scripts for browser-level checks. Do not invent infrastructure that is not present.

## Tracking

The roadmap plan file was removed. Task registry and handoff notes remain in `docs/roadmap/STATE.json` and `docs/roadmap/HANDOFF.md`. Do not recreate the plan file.