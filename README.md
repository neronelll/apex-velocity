# APEX VELOCITY

A 3D racing game that runs in the browser. TypeScript + Three.js + Vite. No external assets:
cars, circuits, textures and sounds are generated in code.

## Features

- 6 circuits with different layouts and palettes: Neon Bay, Canyon Run, Alpine Pass, Harbor Loop, Tokyo Spiral, Salt Flats.
- 8 cars with different handling: top speed, grip, brakes, mass and paint colours.
- Quick race, time trial with a ghost car, and the APEX CUP career championship.
- Career: 5 stages, points table, standings, prize money, champion screen, saved progress.
- Garage with 4 upgrade parts (engine, tires, brakes, nitro) and 4 levels each.
- 15 achievements, profile screen with records, settings for quality, sound and effects.
- Skid marks, slipstream, rain and night conditions, live minimap, smart rivals.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build into dist/
```

## Controls

Arrow keys or WASD to steer, throttle and brake. Space for nitro, Shift for handbrake,
P or Esc to pause.

## Project layout

```
src/data       circuits, cars, upgrades, championship
src/entities   car physics, procedural car model, rival driver
src/systems    race manager, camera, particles, ghost, skid marks, achievements
src/ui         screens, HUD, minimap, profile and settings
src/world      track geometry, environment, textures
src/core       game loop, audio, input
```
