import { runLapAcceptance } from './lap-acceptance';

/** Print the lap-acceptance report as JSON. Run: npx vite-node tools/lap-acceptance-cli.ts > docs/qa/09.06/acceptance.json */
const report = runLapAcceptance();
console.log(JSON.stringify(report, null, 2));
