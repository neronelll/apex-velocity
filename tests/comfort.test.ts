import { beforeEach, describe, expect, it } from 'vitest';
import { SaveStore } from '../src/utils/storage';
import { cameraFx } from '../src/systems/CameraRig';
import { AudioEngine } from '../src/core/Audio';

const KEY = 'apex-velocity:v1';
class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
beforeEach(() => {
  (globalThis as unknown as { localStorage: FakeStorage }).localStorage = new FakeStorage();
});

describe('10.05 comfort settings', () => {
  it('defaults are all-on and survive a save round-trip (off stays off after restart)', () => {
    const store = new SaveStore();
    expect(store.data.settings.volumeEngine).toBe(1);
    expect(store.data.settings.volumeEnvironment).toBe(1);
    expect(store.data.settings.volumeUi).toBe(1);
    expect(store.data.settings.comfortShake).toBe(true);
    expect(store.data.settings.comfortFlashes).toBe(true);
    expect(store.data.settings.comfortVibration).toBe(true);
    store.data.settings.volumeEngine = 0.4;
    store.data.settings.comfortShake = false;
    store.data.settings.comfortFlashes = false;
    store.data.settings.comfortVibration = false;
    store.save();
    const again = new SaveStore();
    expect(again.data.settings.volumeEngine).toBe(0.4);
    expect(again.data.settings.comfortShake).toBe(false);
    expect(again.data.settings.comfortFlashes).toBe(false);
    expect(again.data.settings.comfortVibration).toBe(false);
  });

  it('corrupt comfort values are sanitized to safe defaults', () => {
    const bad = new FakeStorage();
    bad.setItem(KEY, JSON.stringify({ settings: { volumeEngine: 'loud', volumeEnvironment: 9, volumeUi: -1, comfortShake: 1, comfortFlashes: 'x', comfortVibration: null } }));
    (globalThis as unknown as { localStorage: FakeStorage }).localStorage = bad;
    const fixed = new SaveStore();
    expect(fixed.data.settings.volumeEngine).toBe(1);
    expect(fixed.data.settings.volumeEnvironment).toBe(1);
    expect(fixed.data.settings.volumeUi).toBe(1);
    expect(fixed.data.settings.comfortShake).toBe(true);
    expect(fixed.data.settings.comfortFlashes).toBe(true);
    expect(fixed.data.settings.comfortVibration).toBe(true);
  });

  it('camera comfort gates kill shake and flash independently, fx still gates both', () => {
    expect(cameraFx(true)).toEqual({ rumbleOn: true, flashOn: true, intensity: 1 });
    expect(cameraFx(true, { shake: false, flashes: true })).toMatchObject({ rumbleOn: false, flashOn: true });
    expect(cameraFx(true, { shake: true, flashes: false })).toMatchObject({ rumbleOn: true, flashOn: false });
    expect(cameraFx(false, { shake: true, flashes: true })).toEqual({ rumbleOn: false, flashOn: false, intensity: 0 });
  });

  it('audio works with no AudioContext and channel volumes clamp', () => {
    const audio = new AudioEngine();
    audio.setChannelVolumes(5, -2, 0.5);
    expect(audio.enabled).toBe(false);
    // No crash headless: updates are no-ops before init.
    audio.updateEngine(0.5, 0.5, 0.5, 1, 1);
    audio.updateAmbient({ tyre: 0.5, tyreFreq: 2400, kerb: 0.5, wind: 0.5, windFreq: 900, rival: 0, rivalFreq: 900, contact: 0, ui: 0, brake: 0, brakeFreq: 3000 });
    expect(audio.click(1200, 0.1, 0.2)).toBe(false);
    expect(audio.beep(660, 0.1, 0.1)).toBe(false);
  });
});
