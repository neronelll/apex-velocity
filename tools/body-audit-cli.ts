import { auditRoster } from './body-audit';

const audits = auditRoster();
let bad = 0;
for (const a of audits) {
  bad += a.issues.length;
  console.log(
    `${a.carId.padEnd(10)} ${a.detail.padEnd(4)} tris=${a.stats.triangles} meshes=${a.stats.meshes} rays=${a.rays} miss=${a.rayMisses} back=${a.rayBackfaces} issues=${a.issues.length}`,
  );
  for (const i of a.issues) console.log(`  ISSUE ${i.path}: ${i.message}`);
}
console.log(bad === 0 ? 'OK: all bodies clean (panels, normals, 360° rays at 6/18/40 m)' : `FAIL: ${bad} issue(s)`);
