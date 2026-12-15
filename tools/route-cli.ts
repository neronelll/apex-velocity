import { TRACKS } from '../src/data/tracks';
import { buildRouteData, validateRouteData } from '../src/world/Route';

let bad = 0;
for (const spec of TRACKS) {
  const data = buildRouteData(spec);
  const issues = validateRouteData(data);
  bad += issues.length;
  console.log(
    `${spec.id.padEnd(16)} len=${data.lengthM.toFixed(0)}m samples=${data.samples.length} zones=${data.aiZones.length} gates=${data.gates.length} grid=${data.gridSlots.length} recovery=${data.recoveryPoints.length} issues=${issues.length}`,
  );
  for (const i of issues) console.log(`  ISSUE ${i.code}: ${i.message}`);
}
console.log(bad === 0 ? 'OK: all routes valid' : `FAIL: ${bad} issue(s)`);
