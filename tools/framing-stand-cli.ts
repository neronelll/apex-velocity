/** Print the battle framing table (34.01). Run: npx vite-node tools/framing-stand-cli.ts */
import { runFramingStand } from './framing-stand';

const rows = runFramingStand();
console.log('track         mode     orient     scenario  car  carNdc      centre  road%  roll°  fov');
for (const r of rows) {
  console.log(
    `${r.trackId.padEnd(13)} ${r.mode.padEnd(8)} ${r.orientation.padEnd(10)} ${r.scenario.padEnd(9)} ` +
      `${r.carInFrame ? 'yes' : 'NO '}  ${`${r.carNdc.x},${r.carNdc.y}`.padEnd(11)} ` +
      `${r.centreErrorNdc.toFixed(3).padStart(6)}  ${String(r.roadVisiblePct).padStart(4)}   ` +
      `${r.horizonRollDeg.toFixed(1).padStart(4)}  ${r.fovDeg.toFixed(1)}`,
  );
}
const offCentre = rows.filter((r) => r.centreErrorNdc > 0.3);
const hiddenCar = rows.filter((r) => !r.carInFrame);
const narrowRoad = rows.filter((r) => r.roadVisiblePct < 75);
console.log(`\nframes=${rows.length} offCentre=${offCentre.length} carOut=${hiddenCar.length} roadNarrow=${narrowRoad.length}`);
