/** Print the Costa Aurora lap audit as JSON. Run: npx vite-node tools/track-audit-cli.ts > docs/qa/09.01/audit.json */
import { auditLap } from './track-audit';

console.log(JSON.stringify(auditLap('costa-aurora'), null, 2));
