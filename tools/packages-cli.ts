import { bootPackages } from '../src/data/packages';

const { store, packages } = bootPackages();
for (const p of packages) {
  const m = p.manifest;
  console.log(
    `${m.id.padEnd(10)} v${m.version} size=${m.sizeBytes}B hash=${m.hash} deps=[${m.dependencies.join(', ')}] fallback=${m.fallback} — ${m.description}`,
  );
}
console.log(`ready=[${store.ready().join(', ')}] canBoot=${store.canBoot()}`);
console.log(store.canBoot() ? 'OK: starter boots without garage/locations' : 'FAIL: cannot boot');
