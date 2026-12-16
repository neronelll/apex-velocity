# Apex Velocity 1.3.0 · In-game graphics

[Play on GitHub Pages](https://neronelll.github.io/apex-velocity/?v=1.3.0) · [Source baseline 07a1d19](https://github.com/neronelll/apex-velocity/tree/07a1d19)

Select **Settings → Graphics Quality → High**. Choose **VIPR GT** in the garage and use the white paint swatch for this livery. Existing profiles keep their saved paint, camera and quality choices.

## Costa Aurora

![Racing from the chase camera past the pit garages and grandstands](v130-costa-chase.jpg)

![The same straight from inside the cockpit](v130-costa-cockpit.jpg)

## VIPR GT

| Front three-quarter | Rear three-quarter |
|---|---|
| ![Raked lights and carbon bonnet](v130-vipr-front34.jpg) | ![Tail lights, raised wing and diffuser](v130-vipr-rear34.jpg) |

![Side profile of the VIPR GT](v130-vipr-side.jpg)

## Tokyo Spiral

![Wet race at night with rain, spray and specular highlights](v130-tokyo-chase.jpg)

## Alpine Pass

![Starting grid in the forest](v130-alpine-chase.jpg)

## Corner entries

The inspection camera sits 1.24 m above the road, 19 m before a tight turn on each layout. The wet road reflects a filtered environment map built when the circuit loads. It does not show real-time reflections of nearby cars.

| Costa Aurora | Tokyo Spiral |
|---|---|
| ![Dry coastal turn](v130-costa-aurora-bend.jpg) | ![Puddles in the wet braking zone](v130-tokyo-spiral-bend.jpg) |
| **Canyon Run** | **Alpine Pass** |
| ![Sandstone and desert kerbs](v130-canyon-run-bend.jpg) | ![Tyre deposits and steel rails](v130-alpine-pass-bend.jpg) |

## Reproduce the frames

These are Chromium screenshots of the game's WebGL renderer on High. The chase and cockpit views use a fixed number of simulation steps. The car views orbit a stationary frame with the HUD, rivals and particles hidden. The corner views use the same circuit geometry with the cars removed. The test runner checks all eight layouts. Four corner views are included here.

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm test
npm run build
FORMAT=jpg CAR_ID=vipr SCENES=costa,tokyo,alpine,bolide,bends node tools/capture-graphics.mjs shots v130
npm run regression:webgl
npm run regression:mobile
npm run regression:race
```

The local runs used Chromium 131 with SwiftShader. Set CHROMIUM_PATH to use a local browser executable and ANGLE to select a rendering backend. Touch emulation checks input. Frame rate, memory limits and heat on physical iOS and Android devices remain unmeasured.
