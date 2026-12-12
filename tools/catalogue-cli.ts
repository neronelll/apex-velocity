import { CATALOGUE, validateCatalogue } from '../src/data/catalogue';

const issues = validateCatalogue(CATALOGUE);
const byKind = new Map<string, number>();
for (const p of CATALOGUE.packages) byKind.set(p.kind, (byKind.get(p.kind) ?? 0) + 1);
console.log(`schema=${CATALOGUE.schemaVersion} packages=${CATALOGUE.packages.length}`);
for (const [kind, n] of [...byKind.entries()].sort()) console.log(`  ${kind}: ${n}`);
if (issues.length === 0) {
  console.log('OK: catalogue valid');
} else {
  for (const i of issues) console.log(`ISSUE ${i.code} ${i.id}: ${i.message}`);
}
