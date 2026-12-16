import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import {
  hdriEnvironment,
  hdriYaw,
  placeRealModel,
  preloadRealAssets,
  realAssetSummary,
  realConcreteTexture,
  realHdriFor,
  realCar,
  realCarsReady,
  realCarSummary,
  realModel,
  realModelsReady,
  realTextureSet,
  realWaterTextures,
} from '../src/world/RealAssets';
import { createRealCarModel } from '../src/entities/RealCarModel';
import { getCar } from '../src/data/cars';

describe('real asset layer fallback (no preload, Node)', () => {
  it('returns no real assets before the browser preload', () => {
    expect(realModelsReady()).toBe(false);
    expect(realTextureSet('asphalt')).toBeNull();
    expect(realConcreteTexture()).toBeNull();
    expect(realModel('pine')).toBeNull();
    expect(realHdriFor(getTrack('costa-aurora').theme)).toBeNull();
    expect(realAssetSummary()).toEqual({ textures: [], hdris: [], models: {} });
  });

  it('preload resolves without window and places nothing from missing models', async () => {
    await expect(preloadRealAssets()).resolves.toBeUndefined();
    const group = new THREE.Group();
    const placed = placeRealModel(group, 'pine', [{ position: new THREE.Vector3(0, 0, 0) }]);
    expect(placed).toBe(0);
    expect(group.children).toHaveLength(0);
    expect(realModelsReady()).toBe(false);
  });

  it('keeps the pass 13 fallbacks: cars, water, buildings, crowd and street signs stay procedural', () => {
    expect(realWaterTextures()).toBeNull();
    expect(realCarsReady()).toBe(false);
    expect(realCarSummary()).toEqual([]);
    expect(realCar('sports')).toBeNull();
    for (const key of ['curb', 'skyscraper', 'warehouse', 'villa', 'sailboat', 'billboard', 'noticeBoard', 'spectatorA', 'cypress'] as const) {
      expect(realModel(key)).toBeNull();
    }
    expect(createRealCarModel(getCar('vipr'), 'high')).toBeNull();
  });

  it('keeps a separate HDRI yaw per theme and the PMREM helper present', () => {
    const coast = getTrack('costa-aurora').theme;
    const forest = getTrack('alpine-pass').theme;
    const canyon = getTrack('canyon-run').theme;
    const night = getTrack('tokyo-spiral').theme;
    expect(hdriYaw(coast)).not.toBe(hdriYaw(forest));
    expect(hdriYaw(canyon)).not.toBe(hdriYaw(coast));
    // Night wins over wet for the rainy night city.
    expect(hdriYaw(night)).toBe(0.4);
    expect(typeof hdriEnvironment).toBe('function');
  });
});
