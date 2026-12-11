import * as fs from 'node:fs';
import { runMassRun } from './mass-run';

const grids = Number(process.argv[2] ?? '20');
const t0 = Date.now();
const { cells, runs } = runMassRun(grids);
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

let totStarted = 0;
let totFinished = 0;
let totStuck = 0;
let totRec = 0;
let totContacts = 0;
let totOvertakes = 0;
console.log('track              diff    runs  fin%    worst(s) ctrl(s) stuck rec  cont  over  worst slot%');
for (const c of cells) {
  totStarted += c.startedBots;
  totFinished += c.finishedBots;
  totStuck += c.stuckTotal;
  totRec += c.recoveriesTotal;
  totContacts += c.contactsTotal;
  totOvertakes += c.overtakesTotal;
  const worst = c.worstFinishMs !== null ? (c.worstFinishMs / 1000).toFixed(1) : '-';
  const ctrl = c.controlMs !== null ? (c.controlMs / 1000).toFixed(1) : '-';
  const minSlot = Math.min(...c.slotFinishRate);
  console.log(
    `${c.trackId.padEnd(18)} ${c.difficulty.padEnd(8)} ${String(c.runs).padStart(4)}  ${String(c.finishRatePct).padStart(5)}  ${worst.padStart(8)} ${ctrl.padStart(7)} ${String(c.stuckTotal).padStart(5)} ${String(c.recoveriesTotal).padStart(3)} ${String(c.contactsTotal).padStart(5)} ${String(c.overtakesTotal).padStart(5)}  seeds=${c.worstSeeds.join(',')} minslot=${minSlot}`,
  );
}
console.log(`TOTAL started=${totStarted} finished=${totFinished} rate=${totStarted ? (totFinished / totStarted * 100).toFixed(2) : 0}% stuck=${totStuck} recoveries=${totRec} contacts=${totContacts} overtakes=${totOvertakes}`);
console.log(`runs=${runs.length} elapsed=${elapsed}s`);

const out = {
  generatedAt: new Date().toISOString(),
  gridsPerCell: grids,
  cells,
  totals: { started: totStarted, finished: totFinished, stuck: totStuck, recoveries: totRec, contacts: totContacts, overtakes: totOvertakes },
};
fs.mkdirSync('docs/qa/06.06', { recursive: true });
fs.writeFileSync('docs/qa/06.06/mass-run.json', JSON.stringify(out, null, 2));
console.log('wrote docs/qa/06.06/mass-run.json');
