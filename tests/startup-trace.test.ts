import { describe, expect, it } from 'vitest';
import { StartupTrace, StartGate, canStartRace } from '../src/systems/StartupTrace';

const clock = (start = 0) => {
  let t = start;
  return {
    now: () => t,
    at: (value: number) => { t = value; },
  };
};

describe('startup trace', () => {
  it('keeps separate cold-entry and race intervals', () => {
    const c = clock();
    const trace = new StartupTrace(c.now);
    trace.bootMark('navigation');
    c.at(90); trace.bootMark('boot');
    c.at(240); trace.bootMark('menu-ready');
    c.at(500); trace.beginRace();
    c.at(620); trace.raceMark('geometry');
    c.at(700); trace.raceMark('compiled');
    c.at(760); trace.raceMark('first-frame');
    c.at(3610); trace.raceMark('go');

    const report = trace.report();
    const ms = (from: string, to: string) =>
      report.intervals.find((i) => i.from === from && i.to === to)?.ms;
    expect(ms('navigation', 'boot')).toBe(90);
    expect(ms('boot', 'menu-ready')).toBe(150);
    expect(ms('tap', 'geometry')).toBe(120);
    expect(ms('geometry', 'compiled')).toBe(80);
    expect(ms('compiled', 'first-frame')).toBe(60);
    expect(ms('first-frame', 'go')).toBe(2850);
    expect(ms('tap', 'go')).toBe(3110);
    expect(report.race).toBe(1);
  });

  it('gives a repeat start its own intervals and keeps the boot marks', () => {
    const c = clock();
    const trace = new StartupTrace(c.now);
    trace.bootMark('navigation');
    c.at(100); trace.bootMark('boot');
    c.at(250); trace.bootMark('menu-ready');
    c.at(1000); trace.beginRace();
    c.at(1300); trace.raceMark('geometry');
    c.at(1400); trace.raceMark('compiled');
    c.at(1500); trace.raceMark('first-frame');
    c.at(4000); trace.raceMark('go');

    c.at(9000); trace.beginRace();
    c.at(9050); trace.raceMark('geometry');
    c.at(9100); trace.raceMark('compiled');
    c.at(9150); trace.raceMark('first-frame');
    c.at(10000); trace.raceMark('go');

    const report = trace.report();
    const interval = (from: string, to: string) =>
      report.intervals.find((i) => i.from === from && i.to === to)?.ms;
    expect(report.race).toBe(2);
    expect(interval('tap', 'geometry')).toBe(50);
    expect(interval('first-frame', 'go')).toBe(850);
    expect(interval('navigation', 'boot')).toBe(100);
  });

  it('ignores a repeated mark from a double handler', () => {
    const c = clock();
    const trace = new StartupTrace(c.now);
    trace.bootMark('navigation');
    trace.bootMark('navigation');
    c.at(40); trace.bootMark('navigation');
    trace.beginRace();
    c.at(200); trace.raceMark('geometry');
    c.at(260); trace.raceMark('geometry');
    const report = trace.report();
    expect(report.marks.geometry).toBe(200);
    expect(report.intervals.find((i) => i.from === 'tap' && i.to === 'geometry')?.ms).toBe(160);
  });
});

describe('start gate', () => {
  it('allows one start while loading and blocks duplicates', () => {
    const gate = new StartGate();
    expect(gate.begin('menu')).toBe(true);
    expect(gate.begin('menu')).toBe(false);
    expect(gate.pending).toBe(true);
    gate.end();
    expect(gate.begin('menu')).toBe(true);
  });

  it('blocks a start while the game is already loading', () => {
    expect(canStartRace('loading')).toBe(false);
    expect(canStartRace('menu')).toBe(true);
    expect(canStartRace('racing')).toBe(true);
    const gate = new StartGate();
    expect(gate.begin('loading')).toBe(false);
    expect(gate.pending).toBe(false);
  });
});
