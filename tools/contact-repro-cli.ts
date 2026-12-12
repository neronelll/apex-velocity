/**
 * Contact reproduction CLI (31.01).
 * Run: npx vite-node tools/contact-repro-cli.ts > docs/qa/31.01/repro.json
 */

import { runContactRepro } from './contact-repro';

// The report is the command's output; `allPassed` is its verdict.
console.log(JSON.stringify(runContactRepro(), null, 2));
