import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CARS } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Car } from '../src/entities/Car';
import { Cockpit } from '../src/entities/Cockpit';
import { CameraRig } from '../src/systems/CameraRig';
import { updateRivalVisibility } from '../src/systems/RivalVisibility';
import { ContactShadows } from '../src/world/ContactShadows';
import { Track } from '../src/world/Track';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

describe('race presentation', () => {
  const track = new Track(getTrack('costa-aurora'));

  it('keeps the chase camera close to the rendered car at racing speed', () => {
    const car = new Car(CARS[0], 'flat');
    const rig = new CameraRig(1.91);
    for (let distance = 10; distance < 110; distance += 1.3) {
      car.placeAt(track, distance, 0);
      rig.update(1 / 60, car, track, false);
      rig.camera.updateMatrixWorld();
      const p = car.group.position.clone();
      expect(p.distanceTo(rig.camera.position)).toBeLessThan(6.5);
      p.y += .6;
      p.project(rig.camera);
      expect(Math.abs(p.x)).toBeLessThan(.12);
      expect(p.y).toBeGreaterThan(-.5);
      expect(p.y).toBeLessThan(-.1);
    }
  });

  it('switches to the driver position without gliding through the body', () => {
    const car = new Car(CARS[1], 'flat');
    const rig = new CameraRig(2);
    car.placeAt(track, 50, 0);
    rig.update(.016, car, track, false);
    expect(rig.cycle()).toBe('cockpit');
    rig.update(.016, car, track, false);
    const offset = rig.camera.position.clone().sub(car.group.position);
    expect(offset.y).toBeCloseTo(1.13);
    expect(offset.dot(car.forward())).toBeCloseTo(.16, 1);
    const dash = new Cockpit();
    dash.update(car, rig.camera.fov);
    expect(dash.root.scale.y).toBeCloseTo(1);
    expect(rig.cycle()).toBe('far');
    rig.update(.016, car, track, false);
    expect(rig.camera.position.distanceTo(car.group.position)).toBeGreaterThan(10);
  });

  it('retains the animated parts and named nodes after trim batching and LOD changes', () => {
    const car = new Car(CARS[0], 'high');
    for (const detail of ['high','low','high'] as const) {
      car.setDetail(detail);
      const m = car.model;
      const nodes = new Set<THREE.Object3D>();
      m.group.traverse(node => { nodes.add(node); });
      expect(m.wheels).toHaveLength(4);
      expect(m.brakeLights.length).toBeGreaterThan(0);
      for (const part of [...m.nodes.values(), ...m.wheels, ...m.frontPivots, ...m.brakeLights]) {
        expect(nodes.has(part), part.name || part.type).toBe(true);
      }
    }
  });

  it('clears the camera in traffic and restores opacity without changing the race', () => {
    const hero = new Car(CARS[0], 'flat');
    const rival = new Car(CARS[1], 'low');
    const rig = new CameraRig(2);
    hero.placeAt(track, 50, 0);
    rival.placeAt(track, 46, 0);
    rig.update(.016, hero, track, false);
    const pos = rival.position.clone();
    const material = rival.model.brakeLights[0].material as THREE.Material;
    updateRivalVisibility(rig, hero, [hero, rival]);
    expect(material.opacity).toBeLessThan(.2);
    expect(rival.position.equals(pos)).toBe(true);
    rig.setMode('cockpit');
    rig.update(.016, hero, track, false);
    rival.placeAt(track, 52.15, 0);
    updateRivalVisibility(rig, hero, [hero, rival]);
    expect(material.opacity).toBeLessThan(.2);
    rival.placeAt(track, 52.15, 3.2);
    updateRivalVisibility(rig, hero, [hero, rival]);
    expect(material.opacity).toBe(1);
    expect(material.transparent).toBe(false);
  });

  it('updates one contact shadow per attached car, with no stale grid after returning to menu', () => {
    const shadows = new ContactShadows();
    const scene = new THREE.Scene();
    const cars = CARS.slice(0, 8).map((spec, i) => {
      const car = new Car(spec, 'flat');
      car.placeAt(track, i * 8, i % 2 ? -2 : 2);
      scene.add(car.group);
      return car;
    });
    shadows.update(track, cars, null);
    expect(shadows.mesh.count).toBe(8);
    const matrix = new THREE.Matrix4();
    cars.forEach((car, i) => {
      shadows.mesh.getMatrixAt(i, matrix);
      expect(matrix.elements.every(Number.isFinite)).toBe(true);
      const pos = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(pos.x).toBeCloseTo(car.group.position.x);
      expect(pos.z).toBeCloseTo(car.group.position.z);
    });
    scene.clear();
    shadows.update(track, cars, null);
    expect(shadows.mesh.count).toBe(0);
    scene.add(cars[0].group);
    shadows.update(track, [], cars[0]);
    expect(shadows.mesh.count).toBe(1);
  });
});
