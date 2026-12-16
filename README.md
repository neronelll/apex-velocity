# APEX VELOCITY

A 3D racing game that runs in the browser. TypeScript + Three.js + Vite. No external assets:
cars, circuits, textures and sounds are generated in code.

## Graphics in 1.3.0

New profiles start on **High**. Existing profiles keep their settings and custom paint. Choose **Settings → Graphics Quality → High** for the full lighting, reflections and shadows. **Auto** adjusts the rendering budget on slower devices. On High or Medium, if four consecutive visible frames each take over half a second, the game switches to direct rendering for that session. Selecting High again or reloading retries the full effects.

Try the pearl white **VIPR GT** at Costa Aurora for the grid and grandstands, Alpine Pass for the ridges and forest, and Tokyo Spiral for wet asphalt. The new wing is cosmetic. All cars keep their handling and collision dimensions.

## Features

- 8 circuits including Neon Bay, Canyon Run, Alpine Pass, Harbor Loop, Tokyo Spiral, Salt Flats, Costa Aurora and Azure Coast.
- 8 cars with different handling: top speed, grip, brakes, mass and paint colours.
- Quick race, time trial with a ghost car, and the APEX CUP career championship.
- Apex Trials: 32 solo medal events (drift, time attack, top speed, clean run) across all circuits, a daily challenge with modifiers and streaks, in-race trial HUD and a recent runs list.
- Career: 5 stages, points table, standings, prize money, champion screen, saved progress.
- Garage with 4 upgrade parts (engine, tires, brakes, nitro) and 4 levels each.
- 15 achievements, profile screen with records, settings for quality, sound and effects.
- Skid marks, slipstream, rain and wet grip at Tokyo Spiral, night racing, a live minimap, and AI rivals.
- Circuit-specific skies, lighting, illuminated track edges, and banked start-grid markings.
- Drift chains with tiers (Rookie Slide → Legendary), banked points, and a 0.9s grace.
- Press C or tap CAM to cycle through chase, cockpit, far, hood and side views. The cockpit shows live speed, gear and RPM.
- Pause and enable Expert HUD for additional telemetry. Smaller displays retain the gear and lap delta.
- Quiet HUD messages: new best lap, clean lap, drift banked/lost, boost ready.

## Development roadmap

[Current audit](docs/roadmap/AUDIT.md) · [Release strategy](docs/roadmap/STRATEGY.md) · [Task registry](docs/roadmap/STATE.json)

## Run it

```bash
npm ci
npm run dev      # http://localhost:3000
npm run build    # production build into dist/
npm test         # unit tests (Vitest)
npm run typecheck
```

## Controls

Arrow keys or WASD to steer, throttle and brake. Space for the handbrake, Shift for nitro,
P or Esc to pause. Touch controls and standard gamepads are supported.

## Project layout

```
src/data       circuits, cars, upgrades, championship
src/entities   car physics, procedural car model, rival driver
src/systems    race manager, camera, particles, ghost, skid marks, achievements
src/ui         screens, HUD, minimap, profile and settings
src/world      track geometry, environment, textures
src/core       game loop, audio, input
```
