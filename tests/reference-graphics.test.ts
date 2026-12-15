import { beforeAll, expect, it } from 'vitest';
import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { getTrack, TRACKS } from '../src/data/tracks';
import { createCarModel } from '../src/entities/CarModel';
import { ParticleSystem } from '../src/systems/Particles';
import { defaultSettings, normalizeSaveForTest } from '../src/utils/storage';
import { buildPaddock } from '../src/world/Paddock';
import { Track } from '../src/world/Track';
import { buildCircuit } from '../src/world/TrackBuilder';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

it('starts on High and preserves the selected quality on load', () => {
  expect(defaultSettings().quality).toBe('high');
  for (const quality of ['auto', 'low', 'medium', 'high'] as const) {
    const settings = { ...defaultSettings(), quality };
    expect(normalizeSaveForTest({ settings }).settings.quality).toBe(quality);
  }
});

it('keeps the VIPR aero cosmetic and the swept brake lenses behind the cabin', () => {
  const spec = getCar('vipr');
  const shape = { ...spec.shape };
  expect(shape.hasSpoiler).toBe(false);
  for (const detail of ['high', 'low'] as const) {
    const model = createCarModel(spec, { detail });
    expect(spec.shape).toEqual(shape);
    expect(model.brakeLights).toHaveLength(3);
    const left = model.nodes.get('light-brake-l')!;
    const lens = new THREE.Box3().setFromObject(left, true);
    expect(lens.max.z).toBeLessThan(-shape.length * .95);
    expect(lens.max.z - lens.min.z).toBeGreaterThan(.03);
    const wing = model.group.children.some(part => {
      const box = new THREE.Box3().setFromObject(part, true);
      return box.max.z < -shape.length * .75 && box.min.y > 1 && box.max.x - box.min.x > 1.7;
    });
    expect(wing).toBe(true);
  }
});

it('wraps tyre trails and adds puddle response only to the wet shader', () => {
  const keys = new Set<string>();
  for (const id of ['tokyo-spiral', 'costa-aurora']) {
    const track = new Track(getTrack(id));
    const road = buildCircuit(track).getObjectByName('road') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const uv = road.geometry.getAttribute('uv');
    const shader = { ...THREE.ShaderLib.standard, uniforms: { ...THREE.ShaderLib.standard.uniforms } };
    road.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    const wraps = uv.getY(uv.count - 1) * shader.uniforms.uTrailScale.value;
    expect(wraps).toBeCloseTo(Math.round(wraps), 6);
    expect(wraps).toBeGreaterThan(0);
    expect(shader.fragmentShader).toContain('mix(pavementNormal, normal');
    expect(shader.fragmentShader.includes('float pool =')).toBe(id === 'tokyo-spiral');
    keys.add(road.material.customProgramCacheKey());
  }
  expect(keys.size).toBe(2);
});

it('keeps all tyre stacks behind the barriers, including at switchbacks', () => {
  const transform = new THREE.Matrix4();
  const centre = new THREE.Vector3();
  let total = 0;
  for (const spec of TRACKS) {
    const track = new Track(spec);
    const stacks = buildPaddock(track).getObjectByName('tyre-stacks') as THREE.InstancedMesh | undefined;
    if (!stacks) continue;
    total += stacks.count;
    for (let i = 0; i < stacks.count; i++) {
      stacks.getMatrixAt(i, transform);
      centre.setFromMatrixPosition(transform);
      expect(Math.abs(track.project(centre).lateral)).toBeGreaterThan(track.barrierOffset + .345);
    }
  }
  expect(total).toBeGreaterThan(0);
});

it('fades spray from its emitter opacity and uploads the last zero alpha', () => {
  const particles = new ParticleSystem();
  particles.emit({ x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: .3, color: new THREE.Color(), alpha: .2 });
  const alpha = particles.points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute;
  particles.update(.5);
  expect(alpha.getX(0)).toBeCloseTo(.05, 6);
  const version = alpha.version;
  particles.update(.5);
  expect(alpha.getX(0)).toBe(0);
  expect(alpha.version).toBeGreaterThan(version);
  particles.dispose();
});

it('keeps High through ordinary frame drops and recovers after repeated visible stalls', async () => {
  const { Game } = await import('../src/core/Game');
  // Exercise the real frame watchdog without starting a render loop in Node.
  const levels: number[] = [];
  const game = Object.assign(Object.create(Game.prototype), {
    state: 'menu', renderer: {}, qualityMode: 'high', quality: 3, fpsAvg: 60, stalledFrames: 0,
    setQuality: (level: number) => levels.push(level),
  }) as InstanceType<typeof Game>;
  const frame = (seconds: number) => game['adaptQuality'](seconds);
  for (let i = 0; i < 100; i++) frame(.12);
  for (const dt of [.9, .8, .8, .02, .8, .9, .8]) frame(dt);
  expect(levels).toEqual([]);
  frame(.9);
  expect(levels).toEqual([1]);
  expect(game['qualityMode']).toBe('high');
});

it('keeps the complete sandstone mesh within the scatter clearance', async () => {
  const { sandstoneGeometry } = await import('../src/world/Rock');
  const geo = sandstoneGeometry();
  const pos = geo.getAttribute('position');
  let radius = 0;
  for (let i = 0; i < pos.count; i++) {
    radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getZ(i)));
    expect(Number.isFinite(pos.getY(i))).toBe(true);
  }
  expect(radius).toBeLessThanOrEqual(2);
  geo.dispose();
});
