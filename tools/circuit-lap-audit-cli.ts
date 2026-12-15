import { auditCircuitFullLap } from './circuit-lap-audit';

const costa = auditCircuitFullLap('costa-aurora', 'vipr');
const alpine = auditCircuitFullLap('alpine-pass', 'titan');

const summary = {
  costa,
  alpine,
  allPassed: costa.passed && alpine.passed,
};

console.log(JSON.stringify(summary, null, 2));
