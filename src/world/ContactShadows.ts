import * as THREE from 'three';
import type { Car } from '../entities/Car';
import type { Track } from './Track';

/** One batch for the grid. Decouple occlusion from chassis roll and suspension
 * travel, including on devices with directional shadow maps disabled. */
export class ContactShadows {
  private _proj: import('../types').Projection | null = null;
  private _frame: { pos: THREE.Vector3; right: THREE.Vector3; tangent: THREE.Vector3; bank: number; index: number; t: number } | null = null;
  private readonly brush = new THREE.Object3D();
  readonly mesh: THREE.InstancedMesh;

  constructor() {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
      vertexShader: `
        varying vec2 coord;
        void main() {
          coord = (uv - 0.5) * 2.;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 coord;
        void main(){
          vec2 d = abs(coord);
          float body = length(max(d - vec2(.43,.58), 0.));
          float tire = length((d - vec2(.605,.515)) * vec2(.88,1.35));
          float a = .84 * (1. - smoothstep(.025,.43,body));
          gl_FragColor = vec4(.008,.015,.025,max(a,.96*(1.-smoothstep(.06,.21,tire))));
        }`,
    });
    this.mesh = new THREE.InstancedMesh(plane, material, 8);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 2;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  update(track: Track, cars: Car[], showcase: Car | null): void {
    let count = 0;
    const brush = this.brush;
    for (let i = showcase ? -1 : 0; i < cars.length && count < 8; i++) {
      const car = i === -1 ? showcase! : cars[i];
      if (!car.group.parent || car.group.userData.rivalAlpha < .22) continue;
      const pos = car.group.position;
      // Reuse one scratch projection/frame for all cars — identical values.
      if (!this._proj) {
        this._proj = { index: 0, along: 0, lateral: 0, tangent: new THREE.Vector3(), right: new THREE.Vector3(), center: new THREE.Vector3(), surfaceY: 0 };
        this._frame = { pos: new THREE.Vector3(), right: new THREE.Vector3(), tangent: new THREE.Vector3(), bank: 0, index: 0, t: 0 };
      }
      const p = track.project(pos, car.sampleIndex, this._proj);
      const frame = track.frameAt(p.along, this._frame ?? undefined);
      const trackYaw = Math.atan2(frame.tangent.x, frame.tangent.z);
      brush.position.set(pos.x, p.surfaceY + 0.034, pos.z);
      brush.rotation.set(-Math.asin(frame.tangent.y), trackYaw, frame.bank, 'YXZ');
      brush.rotateY(car.yaw - trackYaw);
      brush.scale.set(car.spec.shape.width * 3.34, 1, car.spec.shape.length * 2.71);
      brush.updateMatrix();
      this.mesh.setMatrixAt(count++, brush.matrix);
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
