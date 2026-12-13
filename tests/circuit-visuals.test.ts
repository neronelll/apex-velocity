import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getCar } from '../src/data/cars';
import { getTrack } from '../src/data/tracks';
import { Car } from '../src/entities/Car';
import { Cockpit } from '../src/entities/Cockpit';
import { CameraRig } from '../src/systems/CameraRig';
import { Track } from '../src/world/Track';
import { buildPaddock } from '../src/world/Paddock';
import { auditCircuitFullLap } from '../tools/circuit-lap-audit';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

describe('circuit visuals', () => {
  const mountain = new Track(getTrack('alpine-pass'));
  const coast = new Track(getTrack('costa-aurora'));

  it('only shows the selected interior and keeps steering linked to the front axle', () => {
    const dash = new Cockpit();
    const car = new Car(getCar('titan'), 'high');
    car.placeAt(coast, 52, 0);
    car.velocity.copy(car.forward()).multiplyScalar(23);
    for (let i=0; i<10; i++) car.update(1/60, { ...Car.idle, steer: .67 }, coast);
    dash.update(car,68);
    const open = dash.root.getObjectByName('prototype-interior')!;
    const gt = dash.root.getObjectByName('gt-interior')!;
    expect(open.visible).toBe(true);
    expect(gt.visible).toBe(false);
    expect(Math.abs(open.getObjectByName('steering-wheel')!.rotation.z)).toBeGreaterThan(.1);
    for (const side of ['left','right']) {
      const hub = open.getObjectByName('driver-' + side + '-hub')!;
      expect(hub.rotation.y).toBeCloseTo(car.model.frontPivots[0].rotation.y);
      expect(Math.abs(hub.rotation.y)).toBeGreaterThan(.001);
    }
    dash.update(new Car(getCar('vipr'), 'flat'), 68);
    expect(open.visible).toBe(false);
    expect(gt.visible).toBe(true);
    dash.update(car,68);
    expect(dash.root.children).toHaveLength(2);
  });

  it('keeps both front tyres below the sight line around the full mountain lap', () => {
    const car = new Car(getCar('titan'), 'low');
    const rig = new CameraRig(812/375);
    const dash = new Cockpit();
    rig.camera.add(dash.root);
    rig.setMode('cockpit');
    for (let d=0; d<mountain.length; d+=6) {
      car.placeAt(mountain,d,0);
      rig.update(.1,car,mountain,false);
      dash.update(car, rig.camera.fov);
      rig.camera.updateMatrixWorld(true);
      for (const side of ['left','right']) {
        const hub = dash.root.getObjectByName('driver-' + side + '-hub')!;
        const p = hub.localToWorld(new THREE.Vector3(0,.365,0)).project(rig.camera);
        expect(Math.abs(p.x)).toBeLessThan(.95);
        expect(p.y).toBeGreaterThan(-.9);
        expect(p.y).toBeLessThan(-.08);
      }
    }
  });

  it('keeps rendered wheel contact on steep slopes and the banked starting grid', () => {
    const car = new Car(getCar('vipr'), 'low');
    for (const direction of [-1,1]) {
      const steep = mountain.samples.reduce((a,b) => direction*a.tangent.y > direction*b.tangent.y ? a : b);
      car.placeAt(mountain,steep.dist,0);
      car.alignToGrid(mountain);
      expect(Math.sign(car.sim.pitch)).toBe(-direction);
      for (let i=0; i<8; i++) car.update(1/60, Car.idle, mountain);
      car.group.updateMatrixWorld(true);
      for (const hub of car.model.allPivots) {
        const p = hub.getWorldPosition(new THREE.Vector3());
        const surface = mountain.project(p,car.sampleIndex).surfaceY;
        expect(Math.abs(p.y - car.spec.shape.wheelRadius - surface)).toBeLessThan(.06);
      }
    }
  });

  it('keeps the spectator mesh outside the road and spans the straight overhead', () => {
    const paddock = buildPaddock(coast);
    const gallery = paddock.getObjectByName('grandstands') as THREE.Mesh;
    const pos = gallery.geometry.getAttribute('position');
    for (let i=0; i<pos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos,i);
      expect(Math.abs(coast.project(p).lateral)).toBeGreaterThan(coast.barrierOffset);
    }
    const sign = paddock.getObjectByName('pedestrian-bridge')!;
    const bounds = new THREE.Box3().setFromObject(sign);
    expect(bounds.min.y - coast.project(sign.position).surfaceY).toBeGreaterThan(6);
  });

  it('passes full-lap five-camera, seam, corridor and LOD audit on Costa Aurora and Alpine Pass (33.03)', () => {
    for (const [trackId, carId] of [
      ['costa-aurora', 'vipr'],
      ['alpine-pass', 'titan'],
    ] as const) {
      const report = auditCircuitFullLap(trackId, carId);
      expect(report.passed).toBe(true);
      expect(report.surface.drivableDefectCount).toBe(0);
      expect(report.wrapSeam.clean).toBe(true);
      expect(report.corridorIntersections).toHaveLength(0);
      expect(report.lod.clean).toBe(true);
      expect(report.cameras).toHaveLength(5);
      for (const cam of report.cameras) {
        expect(cam.clean).toBe(true);
        expect(cam.maxBarrierExceedM).toBe(0);
        expect(cam.sceneryClipSamples).toBe(0);
        expect(cam.carOutOfFrameSamples).toBe(0);
      }
    }
  }, 60000);
});
