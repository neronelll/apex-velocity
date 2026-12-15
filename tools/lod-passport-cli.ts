/** Print the model-cost passport as JSON. Run: npx vite-node tools/lod-passport-cli.ts */
import { measureModelPassport } from './lod-passport';

console.log(JSON.stringify(measureModelPassport(), null, 2));
