import { runStand } from './test-stand';

const report = runStand();
for (const c of report.checks) {
  console.log(`${(c.ok ? 'PASS' : 'FAIL').padEnd(5)} ${c.path.padEnd(34)} ${c.message}`);
}
console.log(`\n${report.carId} on ${report.trackId}: ${report.checks.length - report.failures.length}/${report.checks.length} checks passed`);
console.log(report.passed ? 'OK: sample passes the whole stand' : `FAIL: ${report.failures.length} check(s) failed`);
