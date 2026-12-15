/** Print Costa surface + wheel contact audits as JSON. Run: npx vite-node tools/track-surface-cli.ts > docs/qa/09.02/surface.json */
import { auditCostaWheels, auditTrackSurface } from './track-surface';

const { index: _i, track: _t, ...report } = auditTrackSurface('costa-aurora');
console.log(JSON.stringify({ surfaces: [{ ...report, defects: report.defects.slice(0, 25) }], wheels: auditCostaWheels() }, null, 2));
