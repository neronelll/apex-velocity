# Changelog

## 1.1.0 — Phase 0 + Phase 1

- Lock all dependencies with `package-lock.json`; CI and Pages now run `npm ci`.
- Add Vitest tests for math, storage/progress, game data, and drift scoring.
- Drift: points now chain (up to x4.0), survive a short 0.9s grace, and bank
  only on a clean stop. A hard crash loses the unbanked chain.
- HUD: live drift points with chain multiplier and tier, tier-up and
  banked/lost messages, "BOOST READY" note, and clean-lap / new-best-lap feed.
- Camera: look-ahead into steering and upcoming curves; FOV kick now only
  while nitro is active.
- Audio: nitro whoosh on boost start; `M` key toggles mute with a screen note.
- Touch: add a BOOST button. Bump version to 1.1.0.

## 1.0.0

- Initial release: 6 circuits, 8 cars, career championship, garage, ghost
  time trials, achievements.
