import { describe, expect, it } from 'vitest';
import { CARS, getCar } from '../src/data/cars';
import { TRACKS, getTrack } from '../src/data/tracks';
import {
  auditContentTemplate,
  checkCar,
  checkRoute,
  CONTENT_TEMPLATE_VERSION,
  type TemplateArea,
} from '../src/data/content-template';
import { buildCarExport, type CarExport } from '../src/data/car-export';
import { buildRouteData, type RouteData } from '../src/world/Route';

const areas = (issues: { area: TemplateArea }[]): TemplateArea[] => issues.map((i) => i.area);

describe('33.05 content template', () => {
  it('the live roster and every route hold the template', () => {
    const report = auditContentTemplate();
    expect(report.version).toBe(CONTENT_TEMPLATE_VERSION);
    expect(report.cars).toBe(CARS.length);
    expect(report.routes).toBe(TRACKS.length);
    expect(report.issues, JSON.stringify(report.issues, null, 2)).toEqual([]);
  });

  it('the added car and route pass without any core change', () => {
    const car = getCar('meridian');
    expect(car.id).toBe('meridian');
    expect(checkCar(car)).toEqual([]);

    const track = getTrack('azure-coast');
    expect(track.id).toBe('azure-coast');
    expect(checkRoute(track)).toEqual([]);

    // The whole roster grew by one of each, not by editing the core.
    expect(CARS.length).toBe(9);
    expect(TRACKS.length).toBe(8);
  });

  it('checks an imported car that is not in the roster', () => {
    const base = getCar('meridian');
    const imported = { ...base, id: 'template-import', name: 'TEMPLATE IMPORT', bodyColor: 0x00c2a8 };
    expect(checkCar(imported)).toEqual([]);
  });

  it('checks an imported route that is not in the catalogue', () => {
    const base = getTrack('azure-coast');
    const imported = { ...base, id: 'template-route', name: 'TEMPLATE ROUTE' };
    expect(checkRoute(imported)).toEqual([]);
  });

  it('rejects a car outside the size scale', () => {
    const huge = { ...getCar('meridian'), shape: { ...getCar('meridian').shape, length: 3.5 } };
    expect(areas(checkCar(huge))).toContain('scale');
    const narrow = { ...getCar('meridian'), shape: { ...getCar('meridian').shape, width: 0.5 } };
    expect(areas(checkCar(narrow))).toContain('scale');
  });

  it('rejects broken materials, LOD and collisions in an import', () => {
    const exp = buildCarExport(getCar('meridian'));

    const noGlass: CarExport = { ...exp, materials: exp.materials.filter((m) => m.role !== 'glass') };
    expect(areas(checkCar(getCar('meridian'), noGlass))).toContain('materials');

    const roughPaint: CarExport = {
      ...exp,
      materials: exp.materials.map((m) => (m.role === 'body' ? { ...m, roughness: 0.6 } : m)),
    };
    expect(areas(checkCar(getCar('meridian'), roughPaint))).toContain('materials');

    const flatLods: CarExport = {
      ...exp,
      lods: exp.lods.map((l) => ({ ...l, segments: 8, castShadow: true })),
    };
    expect(areas(checkCar(getCar('meridian'), flatLods))).toContain('lod');

    const fatCollider: CarExport = {
      ...exp,
      collider: { ...exp.collider, sizeM: { ...exp.collider.sizeM, x: exp.sizeM.width + 0.5 } },
    };
    expect(areas(checkCar(getCar('meridian'), fatCollider))).toContain('collision');

    const oldVersion: CarExport = { ...exp, version: exp.version + 1 };
    expect(areas(checkCar(getCar('meridian'), oldVersion))).toContain('version');
  });

  it('rejects a route outside the scale and theme rules', () => {
    const wide = { ...getTrack('azure-coast'), width: 30 };
    expect(areas(checkRoute(wide))).toContain('scale');

    const forest: RouteData = buildRouteData(getTrack('azure-coast'));
    const badTheme = {
      ...getTrack('azure-coast'),
      theme: { ...getTrack('azure-coast').theme, decor: 'swamp' as never },
    };
    expect(areas(checkRoute(badTheme, forest))).toContain('materials');

    const broken: RouteData = JSON.parse(JSON.stringify(forest)) as RouteData;
    broken.samples[10].pos = [broken.samples[10].pos[0] + 60, broken.samples[10].pos[1], broken.samples[10].pos[2]];
    expect(areas(checkRoute(getTrack('azure-coast'), broken))).toContain('import');
  });
});
