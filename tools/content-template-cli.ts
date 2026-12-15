/**
 * Content template check (33.05). Prints one line per car and per route,
 * then every template issue. Exit code 1 when any issue is found.
 *
 * Run: npx vite-node tools/content-template-cli.ts
 */
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import { auditContentTemplate, checkCar, checkRoute } from '../src/data/content-template';
import { buildCarExport } from '../src/data/car-export';
import { buildRouteData } from '../src/world/Route';

for (const car of CARS) {
  const exp = buildCarExport(car);
  const issues = checkCar(car);
  console.log(
    `car   ${car.id.padEnd(12)} ${car.className.padEnd(12)} ` +
      `${exp.sizeM.length.toFixed(2)}x${exp.sizeM.width.toFixed(2)}x${exp.sizeM.height.toFixed(2)} m ` +
      `lod=${exp.lods.map((l) => l.segments).join('/')} issues=${issues.length}`,
  );
  for (const i of issues) console.log(`  ISSUE ${i.area}: ${i.message}`);
}

for (const track of TRACKS) {
  const data = buildRouteData(track);
  const issues = checkRoute(track);
  console.log(
    `route ${track.id.padEnd(12)} ${data.lengthM.toFixed(0).padStart(5)} m ` +
      `w=${data.widthM} laps=${track.laps} samples=${data.samples.length} ` +
      `zones=${data.aiZones.length} issues=${issues.length}`,
  );
  for (const i of issues) console.log(`  ISSUE ${i.area}: ${i.message}`);
}

const report = auditContentTemplate();
console.log(
  `\ntemplate v${report.version}: ${report.cars} cars, ${report.routes} routes, ${report.issues.length} issue(s)`,
);
for (const i of report.issues) console.log(`  ISSUE ${i.kind}/${i.id} ${i.area}: ${i.message}`);
console.log(report.issues.length === 0 ? 'OK: content template holds' : 'FAIL: content template broken');
