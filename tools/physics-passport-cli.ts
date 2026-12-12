/** Print the physics passport as JSON. Run: npm run passport */

import { measurePassport, PHYSICS_PASSPORT_VERSION } from './physics-passport';

console.log(JSON.stringify({ version: PHYSICS_PASSPORT_VERSION, entries: measurePassport() }, null, 2));
