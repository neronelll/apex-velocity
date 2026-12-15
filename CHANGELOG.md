# Changelog

## 1.2.0 — Apex Trials

- New **Apex Trials** mode: 32 solo medal events — 8 drift, 8 time attack,
  8 top speed and 8 clean run — across all 7 circuits, each with bronze,
  silver and gold targets and cash rewards.
- **Daily Challenge**: one generated event per day with deterministic
  modifiers (Pressure, Clean Sweep, No Limits, Long Haul), a daily reward
  bonus, a seven-day streak strip and best-streak tracking. Works offline.
- New TRIALS tile on the title screen and an events hub with a medal
  summary, category filters, event cards, a detail panel (brief, tip,
  targets, best result, attempts) and a recent runs list.
- In-race trial HUD: live metric, meter, next medal target, clean-lap
  counter and a clear void state for dirty laps or track-limit warnings.
- Trial results block in the results screen: medal rows, clean laps,
  modifiers, new-medal and pay-out chips. Pay-outs are idempotent: only
  the difference to a better medal is paid.
- Save data now stores trial records, paid amounts, daily results, streak
  and run history. Older saves load with empty trials. Trials use the
  stock car so every medal target means the same thing.
- Tests cover trial data, the runner, daily generation, save sanitising,
  progress and pay-outs, view markup, navigation and shell wiring.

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
