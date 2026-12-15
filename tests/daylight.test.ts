import { beforeAll, expect, it } from 'vitest';
import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { Car } from '../src/entities/Car';
import { Cockpit } from '../src/entities/Cockpit';
import { buildCircuit } from '../src/world/TrackBuilder';
import { reflectionSunU } from '../src/world/Reflections';
import { TRACKS, getTrack } from '../src/data/tracks';
import { buildCoast } from '../src/world/Coast';
import { Track } from '../src/world/Track';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

it.each(['azure-coast', 'costa-aurora'])('keeps terrain and sea below the entire %s circuit', id => {
  const track = new Track(getTrack(id));
  const coast = buildCoast(track);
  coast.updateMatrixWorld(true);
  const surfaces = coast.children.filter(m => m instanceof THREE.Mesh && m.geometry.type === 'PlaneGeometry');
  expect(surfaces).toHaveLength(2);
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0,-1,0));
  let clearance = Infinity;
  for (let i = 0; i < track.sampleCount; i += 4) {
    const {pos, right, bank} = track.samples[i];
    for (const lane of [-track.halfWidth, 0, track.halfWidth]) {
      ray.ray.origin.copy(pos).addScaledVector(right, lane);
      ray.ray.origin.y += 100;
      const hit = ray.intersectObjects(surfaces, false)[0];
      clearance = Math.min(clearance, pos.y + track.sectionHeight(lane, bank) - hit.point.y);
    }
  }
  console.info(id, 'min clearance (m)', clearance);
  expect(clearance).toBeGreaterThan(.4);
}, 30000);

it('matches the reflection panorama to the directional light on every circuit', () => {
  for (const {theme} of TRACKS) {
    const azimuth = THREE.MathUtils.degToRad(theme.sunAzimuth);
    const angle = (reflectionSunU(theme.sunAzimuth) - .5) * 2 * Math.PI;
    expect(Math.cos(angle)).toBeCloseTo(Math.sin(azimuth), 6);
    expect(Math.sin(angle)).toBeCloseTo(Math.cos(azimuth), 6);
  }
});

it('wraps the rubber and asphalt at the finish without another road mesh', () => {
  const track = new Track(getTrack('alpine-pass'));
  const circuit = buildCircuit(track);
  const road = circuit.getObjectByName('road') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const wear = road.geometry.getAttribute('rubber');
  const uv = road.geometry.getAttribute('uv');
  expect(wear.count).toBe(uv.count);
  expect(uv.getY(uv.count - 1) % 1).toBe(0);
  let min = Infinity, max = -Infinity, maxOffset = 0;
  for (let i = 0; i < wear.count; i += 2) {
    const offset = (wear.getX(i) + wear.getX(i+1)) / 2;
    maxOffset = Math.max(maxOffset, Math.abs(offset));
    min = Math.min(min, wear.getY(i));
    max = Math.max(max, wear.getY(i));
  }
  expect(maxOffset).toBeGreaterThan(2);
  expect(maxOffset).toBeLessThan(track.halfWidth - 1);
  expect(max-min).toBeGreaterThan(.3);
  for (const i of [0,1]) {
    expect(wear.getX(i)).toBe(wear.getX(wear.count-2+i));
    expect(wear.getY(i)).toBe(wear.getY(wear.count-2+i));
  }
  const program = {...THREE.ShaderLib.standard};
  road.material.onBeforeCompile(program as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  expect(program.vertexShader).toContain('vRubber = rubber;');
  expect(program.fragmentShader).toContain('float deposit =');
  expect(program.fragmentShader).toContain('roughnessFactor = max(.56');
});

it('rotates both visible slicks independently of steering in the prototype cockpit', () => {
  const car = new Car(getCar('titan'), 'high');
  const cockpit = new Cockpit();
  const track = new Track(getTrack('alpine-pass'));
  car.placeAt(track, 75, 0);
  car.velocity.copy(car.forward()).multiplyScalar(23);
  for (let i=0; i<10; i++) car.update(1/60, { ...Car.idle, steer: -.61 }, track);
  expect(Math.abs(car.sim.wheelAngle)).toBeGreaterThan(.1);
  expect(Math.abs(car.sim.wheelSteerAngle)).toBeGreaterThan(.01);
  cockpit.update(car,68);
  for (const side of ['left','right']) {
    const hub = cockpit.root.getObjectByName('driver-' + side + '-hub')!;
    const slick = hub.getObjectByName('slick') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    expect(slick.rotation.x).toBeCloseTo(car.sim.wheelAngle);
    expect(slick.material.map).toBeTruthy();
    expect(hub.rotation.y).toBeCloseTo(car.sim.wheelSteerAngle);
  }
});
