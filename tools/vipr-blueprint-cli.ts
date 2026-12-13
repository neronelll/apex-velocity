import { proportionPassport, blueprintSvg } from './vipr-blueprint';

// Prints the passport JSON and the blueprint SVG to stdout; the shell
// redirect writes the files (tools/ stays browser-typesafe for tsc).
const passport = proportionPassport('vipr');
console.log(JSON.stringify(passport, null, 2));
console.log('---SVG---');
console.log(blueprintSvg(passport));
