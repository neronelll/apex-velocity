/** Print the 31.03 grip report as JSON. */
import { runGripRepro } from './grip-repro';

console.log(JSON.stringify(runGripRepro(), null, 2));
