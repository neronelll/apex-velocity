/** CLI for the 32.01 start stand. Prints JSON for the report. */

import { runStartStand } from './start-stand';

const report = runStartStand(['costa-aurora', 'alpine-pass'], 4);
console.log(JSON.stringify(report, null, 2));
