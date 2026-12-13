/** CLI for the 32.03 difficulty stand: table first, then the JSON report. */

import { runDifficultyStand } from './difficulty-stand';

const SEEDS = 6;
const report = runDifficultyStand(SEEDS);

const sec = (ms: number | null) => (ms === null ? '-' : (ms / 1000).toFixed(1));
console.log('track              diff    runs  fin    median  best   worst  slot%  brake%  lineErr mistakes  overtakes/race  contacts  stuck');
for (const c of report.cells) {
  console.log(
    `${c.trackId.padEnd(18)} ${c.difficulty.padEnd(8)} ${String(c.runs).padStart(4)}  ${String(c.finished).padStart(3)}/${String(c.started).padEnd(3)} ${sec(c.medianFinishMs).padStart(7)} ${sec(c.bestFinishMs).padStart(6)} ${sec(c.worstFinishMs).padStart(6)} ${String(c.slotSpreadPct ?? '-').padStart(6)} ${String(c.brakeSharePct).padStart(6)} ${String(c.meanLineErrorM).padStart(7)} ${String(c.mistakesPerCarLap).padStart(8)} ${String(c.overtakesPerRace).padStart(15)} ${String(c.contactTotal).padStart(9)} ${String(c.stuck).padStart(6)}`,
  );
}
console.log(JSON.stringify(report.checks, null, 2));
console.log('repeat', report.repeat.filter((r) => !r.identical).map((r) => `${r.cell}#${r.seed}`).join(',') || 'all identical');
console.log(`allPassed=${report.allPassed}`);
console.log('---JSON---');
console.log(JSON.stringify({ generatedAt: new Date().toISOString(), ...report }, null, 2));
