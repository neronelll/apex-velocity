import { auditMaterials } from './materials-audit';

const issues = auditMaterials();
for (const i of issues) console.log(`ISSUE ${i.path}: ${i.message}`);
console.log(issues.length === 0 ? 'OK: paint/glass/rubber/optics/metal/carbon separated; readable in day/wet/night; repaint keeps glass' : `FAIL: ${issues.length} issue(s)`);
