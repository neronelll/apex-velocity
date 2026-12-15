/** Print the car acceptance kit as JSON. Run: npx vite-node tools/car-acceptance-cli.ts */
import { measureCarAcceptance } from './car-acceptance';

console.log(JSON.stringify(measureCarAcceptance(), null, 2));
