import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { carbonTexture } from '../world/Textures';
import { isOpenWheel } from './Prototype';
import { PrototypeView } from './PrototypeView';
import type { Car } from './Car';

/** GT driving position. The interior shares the camera's stabilised frame.
 * The display only uploads when a displayed value changes. */
export class Cockpit {
  readonly root = new THREE.Group();
  private readonly gt = new THREE.Group();
  private prototype?: PrototypeView;
  private readonly wheel = new THREE.Group();
  private readonly paint = new THREE.MeshStandardMaterial({ roughness: .23, metalness: .48 });
  private readonly display: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private lastReadout = '';

  constructor() {
    this.gt.name = 'gt-interior';
    this.root.add(this.gt);
    const carbon = new THREE.MeshStandardMaterial({ map: carbonTexture(), color: 0x585f66, roughness: .39, metalness: .26 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x171b22, roughness: .74 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x818994, metalness: .75, roughness: .27 });
    const amber = new THREE.MeshBasicMaterial({ color: 0xffc333, toneMapped: false });
    const box = (parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number,
                 w: number, h: number, d: number, radius = .008) => {
      const part = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, radius), material);
      part.position.set(x, y, z);
      parent.add(part);
      return part;
    };
    // Windshield base, cowl, painted bonnet and fender peaks.
    box(this.gt, this.paint, 0, -.49, -1.42, 2.4, .115, 1.07, .05).rotation.x = -.105;
    box(this.gt, leather, 0, -.52, -.95, 4.5, .46, .39, .09);
    box(this.gt, carbon, 0, -.41, -.785, 3.6, .18, .18, .055);
    box(this.gt, steel, 0, -.332, -.718, 2.4, .008, .015);
    box(this.gt, leather, 0, -.325, -.88, .61, .22, .25, .085);
    for (const side of [-1, 1]) {
      box(this.gt, this.paint, side * .77, -.46, -1.41, .33, .18, 1, .088).rotation.x = -.12;
      box(this.gt, leather, side * 1.24, .12, -.95, .099, 1.27, .144, .048).rotation.z = side * -.69;
      box(this.gt, carbon, side * .524, -.35, -.795, .242, .068, .081, .023);
      for (let j = 0; j < 3; j++) {
        box(this.gt, steel, side * .524, -.332 - .014 * j, -.751, .21, .003, .005);
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Dashboard display unavailable');
    this.ctx = ctx;
    this.display = new THREE.CanvasTexture(canvas);
    this.display.colorSpace = THREE.SRGBColorSpace;
    this.display.minFilter = THREE.LinearFilter;
    this.display.generateMipmaps = false;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(.29, .099),
      new THREE.MeshBasicMaterial({ map: this.display, toneMapped: false }));
    screen.position.set(0, -.272, -.689);
    box(this.gt, carbon, 0, -.272, -.711, .316, .123, .04, .014);
    this.gt.add(screen);
    this.gt.add(this.wheel);
    this.wheel.position.set(0, -.379, -.624);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.23, .024, 12, 72), leather);
    this.wheel.add(rim);
    const index = new THREE.Mesh(new THREE.TorusGeometry(.23, .0248, 12, 5, .078), amber);
    index.rotation.z = Math.PI / 2 - .039;
    this.wheel.add(index);
    box(this.wheel, carbon, 0, -.022, 0, .29, .12, .053, .035);
    box(this.wheel, steel, 0, .027, .026, .112, .004, .004);
    for (const side of [-1, 1]) {
      box(this.wheel, carbon, side * .18, 0, 0, .117, .057, .044, .017).rotation.z = side * .15;
      box(this.wheel, leather, side * .213, .01, 0, .057, .135, .068, .028).rotation.z = side * .05;
      box(this.wheel, steel, side * .174, .061, -.042, .055, .113, .012);
      for (let j = 0; j < 3; j++) {
        const color = [0xff4821, 0xffc632, 0x3597d8][j];
        const button = new THREE.Mesh(new THREE.CylinderGeometry(.010, .012, .012, 12),
          new THREE.MeshStandardMaterial({ color, roughness: .29 }));
        button.rotation.x = Math.PI / 2;
        button.position.set(side * (.098 + j * .025), .016, .03);
        this.wheel.add(button);
      }
    }
  }

  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, live: boolean): void {
    if (this.prototype?.root.visible) this.prototype.renderMirrors(renderer, scene, camera, live);
  }

  update(car: Car, fov: number): void {
    const open = isOpenWheel(car.spec);
    if (open && !this.prototype) {
      this.prototype = new PrototypeView(this.display,
        new THREE.MeshStandardMaterial({map:carbonTexture(), color:0x565c63, metalness:.49, roughness:.32}));
      this.root.add(this.prototype.root);
    }
    this.gt.visible = !open;
    if (this.prototype) {
      this.prototype.root.visible = open;
      if (open) this.prototype.update(car);
    }
    this.paint.color.setHex(car.spec.bodyColor);
    const t = car.telemetry;
    this.wheel.rotation.z = t.steer * 1.24;
    this.root.scale.y = Math.tan(THREE.MathUtils.degToRad(fov / 2)) / .6745;
    const speed = Math.round(t.speedKmh);
    const rev = Math.round(t.rpm01 * 18);
    const key = [speed, t.gear, rev].join('/');
    if (key === this.lastReadout) return;
    this.lastReadout = key;
    const c = this.ctx;
    c.fillStyle = '#071119';
    c.fillRect(0, 0, 512, 192);
    for (let i = 0; i < 18; i++) {
      c.fillStyle = i >= rev ? '#22313c' : i < 10 ? '#51ebac' : i < 14 ? '#ffe940' : '#ff4029';
      c.fillRect(14 + i * 27, 11, 22, 16);
    }
    c.fillStyle = '#1c303d';
    c.fillRect(277, 40, 4, 140);
    c.fillRect(299, 40, 149, 140);
    c.fillStyle = '#faffff';
    c.font = 'bold 97px Arial,sans-serif';
    c.textAlign = 'right';
    c.fillText(String(speed), 255, 123);
    c.fillStyle = '#97afc2';
    c.font = 'bold 25px Arial,sans-serif';
    c.fillText('KM/H', 254, 158);
    c.fillStyle = '#e3fe3a';
    c.textAlign = 'center';
    c.font = 'bold 132px Arial,sans-serif';
    c.fillText(String(t.gear), 366, 149);
    this.display.needsUpdate = true;
  }
}
