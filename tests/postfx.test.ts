import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Car } from '../src/entities/Car';
import { Track } from '../src/world/Track';
import { gradeMoodFor } from '../src/world/PostFX';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

describe('postfx moods (Real Racing 3 grade)', () => {
  it('gives distinct day / sunset / night / wet moods', () => {
    const day = gradeMoodFor(false, false, false);
    const sunset = gradeMoodFor(false, false, true);
    const night = gradeMoodFor(true, false, false);
    const wet = gradeMoodFor(false, true, false);
    // Night blooms stronger and thresholds lower (lamps/neon).
    expect(night.strength).toBeGreaterThan(day.strength);
    expect(night.threshold).toBeLessThan(day.threshold);
    expect(night.vignette).toBeGreaterThan(day.vignette);
    // Sunset is the warmest; wet is the coolest.
    expect(sunset.warmth).toBeGreaterThan(day.warmth);
    expect(wet.warmth).toBeLessThan(0);
    expect(wet.warmth).toBeLessThan(day.warmth);
    // All moods stay in sane ranges.
    for (const m of [day, sunset, night, wet]) {
      expect(m.threshold).toBeGreaterThan(0.6);
      expect(m.threshold).toBeLessThan(1.0);
      expect(m.strength).toBeGreaterThan(0.3);
      expect(m.strength).toBeLessThan(1.2);
      expect(m.saturation).toBeGreaterThanOrEqual(1);
      expect(m.motionBlur).toBeGreaterThan(0);
    }
  });

  it('pushes brake and head lights into HDR so bloom can catch them', () => {
    const track = new Track(getTrack('costa-aurora'));
    const car = new Car(getCar('vipr'), 'high');
    car.placeAt(track, 52, 0);
    // Idle / coasting: brake off, headlights HDR.
    car.update(1 / 60, Car.idle, track);
    for (const hl of car.model.headLights) {
      const c = (hl.material as THREE.MeshBasicMaterial).color;
      expect(c.r).toBeGreaterThan(1.5);
    }
    // Braking: tail lights must exceed the day bloom threshold (~0.88 luminance).
    for (let i = 0; i < 30; i++) car.update(1 / 60, { ...Car.idle, brake: 1 }, track);
    expect(car.sim.brakeGlow).toBeGreaterThan(0.8);
    for (const bl of car.model.brakeLights) {
      const c = (bl.material as THREE.MeshBasicMaterial).color;
      const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      expect(lum).toBeGreaterThan(0.95);
    }
  });
});
