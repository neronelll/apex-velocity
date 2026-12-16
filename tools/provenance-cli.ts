import { PROVENANCE, releaseBlockers, validateProvenance, attributionNotice } from '../src/data/provenance';

const problems = validateProvenance();
console.log(`entries=${PROVENANCE.length} blockers=${releaseBlockers().length}`);
for (const e of PROVENANCE) {
  console.log(
    `${e.kind.padEnd(8)} ${e.id.padEnd(16)} basis=${e.basis.padEnd(8)} modify=${e.modify ? 'y' : 'n'} distribute=${e.distribute ? 'y' : 'n'} author=${e.author}`,
  );
}
console.log('--- attribution notices ---');
for (const n of attributionNotice()) console.log(n);
if (problems.length === 0) {
  console.log('OK: provenance registry valid, release clear');
} else {
  for (const p of problems) console.log(`PROBLEM ${p}`);
}
