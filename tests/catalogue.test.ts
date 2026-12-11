import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { TRACKS } from '../src/data/tracks';
import {
  buildCatalogue,
  validateCatalogue,
  CATALOGUE,
  CATALOGUE_SCHEMA_VERSION,
  getPackage,
  type Catalogue,
} from '../src/data/catalogue';

function clone(c: Catalogue): Catalogue {
  return JSON.parse(JSON.stringify(c)) as Catalogue;
}

describe('07.01 content catalogue', () => {
  it('the live catalogue validates clean', () => {
    expect(CATALOGUE.schemaVersion).toBe(CATALOGUE_SCHEMA_VERSION);
    expect(validateCatalogue(CATALOGUE)).toEqual([]);
    expect(validateCatalogue(buildCatalogue())).toEqual([]);
  });

  it('every car splits into car + physics + model + livery packages', () => {
    for (const car of CARS) {
      const pkg = getPackage(car.id);
      expect(pkg?.kind).toBe('car');
      expect(pkg?.refs).toEqual([`${car.id}-physics`, `${car.id}-model`, `${car.id}-livery`]);
      expect(getPackage(`${car.id}-physics`)?.params.topSpeed).toBe(car.topSpeed);
      expect(getPackage(`${car.id}-model`)?.params.length).toBe(car.shape.length);
      expect(getPackage(`${car.id}-livery`)?.params.bodyColor).toBe(car.bodyColor);
    }
  });

  it('every route sits at a location; the event references all routes', () => {
    for (const track of TRACKS) {
      const route = getPackage(track.id);
      expect(route?.kind).toBe('route');
      expect(route?.refs).toHaveLength(1);
      expect(getPackage(route!.refs[0])?.kind).toBe('location');
      expect(route?.params.pointCount).toBe(track.points.length);
    }
    const slam = getPackage('grand-slam');
    expect(slam?.kind).toBe('event');
    expect(slam?.refs).toEqual(TRACKS.map((t) => t.id));
  });

  it('validator rejects duplicate ids', () => {
    const c = clone(CATALOGUE);
    c.packages.push({ ...c.packages[0] });
    const issues = validateCatalogue(c);
    expect(issues.some((i) => i.code === 'duplicate-id' && i.id === c.packages[0].id)).toBe(true);
  });

  it('validator rejects missing references', () => {
    const c = clone(CATALOGUE);
    const car = c.packages.find((p) => p.kind === 'car')!;
    car.refs.push('ghost-physics');
    const issues = validateCatalogue(c);
    expect(issues.some((i) => i.code === 'missing-ref' && i.id === car.id)).toBe(true);
  });

  it('validator rejects negative and non-finite params', () => {
    const c = clone(CATALOGUE);
    const phys = c.packages.find((p) => p.kind === 'physics')!;
    phys.params.topSpeed = -5;
    let issues = validateCatalogue(c);
    expect(issues.some((i) => i.code === 'negative-param' && i.id === phys.id)).toBe(true);

    const c2 = clone(CATALOGUE);
    const phys2 = c2.packages.find((p) => p.kind === 'physics')!;
    phys2.params.grip = Number.NaN;
    issues = validateCatalogue(c2);
    expect(issues.some((i) => i.code === 'nonfinite-param' && i.id === phys2.id)).toBe(true);
  });

  it('validator rejects incompatible versions and a future schema', () => {
    const c = clone(CATALOGUE);
    const route = c.packages.find((p) => p.kind === 'route')!;
    route.version = 99;
    let issues = validateCatalogue(c);
    expect(issues.some((i) => i.code === 'incompatible-version' && i.id === route.id)).toBe(true);

    const c2 = clone(CATALOGUE);
    c2.schemaVersion = CATALOGUE_SCHEMA_VERSION + 1;
    issues = validateCatalogue(c2);
    expect(issues.some((i) => i.code === 'incompatible-version' && i.id === '')).toBe(true);
  });

  it('validator rejects malformed ids and non-object catalogues', () => {
    const c = clone(CATALOGUE);
    c.packages[0].id = 'Bad ID!';
    const issues = validateCatalogue(c);
    expect(issues.some((i) => i.code === 'bad-schema')).toBe(true);
    expect(validateCatalogue(null as unknown as Catalogue)[0].code).toBe('bad-schema');
  });
});
