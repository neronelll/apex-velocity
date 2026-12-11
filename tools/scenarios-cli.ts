/** Print the three standard race scenarios as JSON. Run: npm run scenarios */

import { runAll } from './scenarios';

console.log(JSON.stringify(runAll(), null, 2));
