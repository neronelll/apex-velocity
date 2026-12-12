/**
 * Provenance registry (07.02): for every asset kind in the game —
 * model, texture, font, sound, code, logo — who authored it, on what
 * basis we use it, whether it may be modified/distributed, and what
 * attribution is required.
 *
 * An entry with an unknown source (`basis: 'unknown'`) blocks the
 * asset from the release: `releaseBlockers()` lists it and the
 * validator fails. Own work is the default (`basis: 'original'`,
 * author = project team) so new assets start own-branded.
 */

export type AssetKind = 'model' | 'texture' | 'font' | 'sound' | 'code' | 'logo';
export type Basis =
  | 'original' // written/made by the project team
  | 'ofl' // SIL Open Font License 1.1
  | 'mit' // MIT License
  | 'public-domain' // CC0 / public domain
  | 'unknown'; // not established yet — blocks release

export interface ProvenanceEntry {
  /** Asset identifier (file, package or in-game name). */
  id: string;
  kind: AssetKind;
  /** Author / copyright holder. */
  author: string;
  /** Legal basis of use. */
  basis: Basis;
  /** May we modify it? */
  modify: boolean;
  /** May we redistribute it (in the game build / publicly)? */
  distribute: boolean;
  /** Attribution text that must ship with it ('' = none required). */
  attribution: string;
  /** Where it lives / where it came from. */
  source: string;
}

export const PROVENANCE: ProvenanceEntry[] = [
  {
    id: 'car-models',
    kind: 'model',
    author: 'Apex Velocity project team',
    basis: 'original',
    modify: true,
    distribute: true,
    attribution: '',
    source: 'src/entities/CarModel.ts — procedural meshes from car shape recipes (src/data/cars.ts)',
  },
  {
    id: 'textures',
    kind: 'texture',
    author: 'Apex Velocity project team',
    basis: 'original',
    modify: true,
    distribute: true,
    attribution: '',
    source: 'src/world/Textures.ts — CanvasTexture generated at runtime; the build is asset-free',
  },
  {
    id: 'font-orbitron',
    kind: 'font',
    author: 'The Orbitron Project Authors (github.com/theleagueof/orbitron)',
    basis: 'ofl',
    modify: true,
    distribute: true,
    attribution: 'Copyright 2018 The Orbitron Project Authors — SIL Open Font License 1.1 (full text embedded in index.html)',
    source: 'index.html @font-face orbitron (embedded woff2)',
  },
  {
    id: 'font-rajdhani',
    kind: 'font',
    author: 'Indian Type Foundry',
    basis: 'ofl',
    modify: true,
    distribute: true,
    attribution: 'Rajdhani — SIL Open Font License 1.1 (full text embedded in index.html)',
    source: 'index.html @font-face rajdhani (embedded woff2)',
  },
  {
    id: 'audio-synth',
    kind: 'sound',
    author: 'Apex Velocity project team',
    basis: 'original',
    modify: true,
    distribute: true,
    attribution: '',
    source: 'src/core/Audio.ts — WebAudio synthesis (engine, tyres, wind, impacts, UI beeps); no samples',
  },
  {
    id: 'game-code',
    kind: 'code',
    author: 'Apex Velocity project team',
    basis: 'original',
    modify: true,
    distribute: true,
    attribution: '',
    source: 'src/ — first-party TypeScript/Three.js application code',
  },
  {
    id: 'three-js',
    kind: 'code',
    author: 'three.js authors',
    basis: 'mit',
    modify: true,
    distribute: true,
    attribution: 'Copyright © 2010-2024 three.js authors — MIT License (notice in index.html)',
    source: 'npm dependency three ^0.169.0',
  },
  {
    id: 'logo',
    kind: 'logo',
    author: 'Apex Velocity project team',
    basis: 'original',
    modify: true,
    distribute: true,
    attribution: '',
    source: 'In-code wordmark (APEX VELOCITY title treatment in index.html/CSS); no external trademark assets',
  },
];

const REQUIRED_KINDS: AssetKind[] = ['model', 'texture', 'font', 'sound', 'code', 'logo'];

/** Entries whose source is unknown — these block the release. */
export function releaseBlockers(entries: readonly ProvenanceEntry[] = PROVENANCE): ProvenanceEntry[] {
  return entries.filter((e) => e.basis === 'unknown' || !e.author.trim() || !e.source.trim());
}

/**
 * Validate the registry: every required kind is present, ids are
 * unique, every entry names an author and a basis, and no unknown
 * source slips through. Returns human-readable problems; [] = clean.
 */
export function validateProvenance(entries: readonly ProvenanceEntry[] = PROVENANCE): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) problems.push(`duplicate id "${e.id}"`);
    seen.add(e.id);
    if (!e.author.trim()) problems.push(`"${e.id}" has no author`);
    if (!e.source.trim()) problems.push(`"${e.id}" has no source`);
    if (e.basis === 'unknown') problems.push(`"${e.id}" has unknown source — blocks release`);
    if (e.basis === 'original' && e.attribution) {
      // Own work needs no attribution; a note is fine but must not claim a third party.
      if (!/project team/i.test(e.attribution)) {
        problems.push(`"${e.id}" is original but attributes a third party`);
      }
    }
    if ((e.basis === 'ofl' || e.basis === 'mit') && !e.attribution) {
      problems.push(`"${e.id}" (${e.basis}) requires attribution text`);
    }
  }
  for (const kind of REQUIRED_KINDS) {
    if (!entries.some((e) => e.kind === kind)) problems.push(`no ${kind} entry in registry`);
  }
  return problems;
}

/** Notices to ship with the release: one line per third-party entry. */
export function attributionNotice(entries: readonly ProvenanceEntry[] = PROVENANCE): string[] {
  return entries.filter((e) => e.attribution).map((e) => `${e.id}: ${e.attribution}`);
}
