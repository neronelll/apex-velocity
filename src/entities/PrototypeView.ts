import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { slickTexture } from '../world/Textures';
import { strut } from './Prototype';
import type { Car } from './Car';

type Material = THREE.Material;
type Point = [number, number, number];

/** Driver's view, in metres relative to the stabilised camera. Carried by
 * the camera like the GT cabin so roll never moves the instruments offscreen. */
export class PrototypeView {
  readonly root = new THREE.Group();
  private readonly mirrors: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly rearCamera = new THREE.PerspectiveCamera(35, 4, .45, 2050);
  private rearTarget?: THREE.WebGLRenderTarget;
  private refreshAfter = 0;
  private readonly rearPoint = new THREE.Vector3();
  private readonly tyres: THREE.Mesh[] = [];
  private readonly uprights: THREE.Group[] = [];
  private readonly wheel = new THREE.Group();
  private readonly paint = new THREE.MeshPhysicalMaterial({
    metalness: .5, roughness: .24, clearcoat: 1, clearcoatRoughness: .12,
  });

  constructor(display: THREE.CanvasTexture, carbon: Material) {
    this.root.name = 'prototype-interior';
    const black = new THREE.MeshStandardMaterial({ color: 0x12161a, roughness: .8 });
    const tyre = new THREE.MeshStandardMaterial({ map: slickTexture(), roughness: .83 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x00aca8, roughness: .26, metalness: .42 });
    const mirror = new THREE.MeshStandardMaterial({ color: 0xc3d2e8, roughness: .08, metalness: 1, envMapIntensity: 1.65 });
    const amber = new THREE.MeshBasicMaterial({ color: 0xffc72b });
    const glove = new THREE.MeshStandardMaterial({ color: 0xe6e1d8, roughness: .78 });

    const pad = (parent: THREE.Object3D, mat: Material, dims: Point, pos: Point, bevel = .014) => {
      const part = new THREE.Mesh(new RoundedBoxGeometry(...dims, 2, bevel), mat);
      part.position.set(...pos);
      parent.add(part);
      return part;
    };

    // The top edge of the nose sits below the vanishing point, even on a crest.
    pad(this.root, this.paint, [.43,.33,1.56], [0,-.572,-1.55], .126).rotation.x = -.127;
    pad(this.root, carbon, [.069,.027,1.3], [0,-.399,-1.54]).rotation.x = -.127;
    pad(this.root, carbon, [.79,.31,.52], [0,-.496,-.859], .1);
    const hoop = new THREE.CatmullRomCurve3([
      [-.435,-.443,-.62],[-.424,-.27,-.82],[-.276,-.203,-1.005],
      [0,-.176,-1.107],[.276,-.203,-1.005],[.424,-.27,-.82],[.435,-.443,-.62],
    ].map(([x,y,z]) => new THREE.Vector3(x,y,z)));
    this.root.add(new THREE.Mesh(new THREE.TubeGeometry(hoop, 40, .029, 10), carbon));
    strut(this.root, carbon, [0,-.18,-1.11], [0,-.39,-1.04], .024);
    strut(this.root, trim, [0,-.183,-1.08], [0,-.34,-1.025], .006);

    this.root.add(this.wheel);
    this.wheel.name = 'steering-wheel';
    this.wheel.position.set(0,-.323,-.679);
    pad(this.wheel, carbon, [.34,.206,.068], [0,0,0], .032);
    const readout = new THREE.Mesh(new THREE.PlaneGeometry(.202,.088),
      new THREE.MeshBasicMaterial({ map: display, toneMapped:false }));
    readout.position.set(0,.026,.036);
    this.wheel.add(readout);
    const buttons = [0xff351f,0x1badff,0xfbca2e,0x36db77].map(color => new THREE.MeshBasicMaterial({color}));
    const tread = new THREE.LatheGeometry([
      [.015,-.155],[.29,-.155],[.333,-.15],[.358,-.137],[.365,-.111],
      [.365,.111],[.358,.137],[.333,.15],[.29,.155],[.015,.155],
    ].map(([r,h]) => new THREE.Vector2(r,h)), 48);
    tread.rotateZ(Math.PI / 2);
    const stripe = new THREE.TorusGeometry(.309,.009,5,48);
    stripe.rotateY(Math.PI / 2);
    for (const sign of [-1,1]) {
      const upright = new THREE.Group();
      upright.position.set(sign*.855, -.643, -1.73);
      upright.name = sign < 0 ? 'driver-left-hub' : 'driver-right-hub';
      this.root.add(upright);
      this.uprights.push(upright);
      const wheel = new THREE.Mesh(tread, tyre);
      wheel.name = 'slick';
      this.tyres.push(wheel);
      upright.add(wheel);
      const ring = new THREE.Mesh(stripe, amber);
      ring.position.x = -sign * .156;
      upright.add(ring);
      for (const h of [-.535,-.701]) {
        for (const z of [-1.17,-1.92]) strut(this.root, carbon, [sign*.15,h,z],[sign*.79,h,-1.73], .022);
      }
      strut(this.root, mirror, [sign*.17,-.431,-1.22], [sign*.787,-.686,-1.73], .016);
      pad(this.root, this.paint, [.20,.207,.96], [sign*.397,-.474,-.958], .077).rotation.z = -sign*.32;
      strut(this.root, trim, [sign*.415,-.362,-.593], [sign*.428,-.372,-1.23], .012);
      strut(this.root, carbon, [sign*.326,-.38,-.788], [sign*.662,-.316,-.976], .018);
      pad(this.root, trim, [.223,.119,.108], [sign*.635,-.298,-.973], .025);
      pad(this.root, black, [.211,.105,.07], [sign*.635,-.306,-.96], .018);
      pad(this.root, mirror, [.186,.074,.022], [sign*.635,-.299,-.917], .009).rotation.y = -sign*.105;

      // Overlapping crops of a shared rear camera, horizontally reversed
      // so a rival on the driver's left stays in the left-hand mirror.
      const pane = new THREE.PlaneGeometry(.178, .069);
      const uv = pane.getAttribute('uv');
      for (let j = 0; j < uv.count; j++) {
        uv.setX(j, (sign < 0 ? 1 : .63) - uv.getX(j) * .63);
      }
      const inset = new THREE.Mesh(pane, new THREE.MeshBasicMaterial());
      inset.position.set(sign*.635,-.299,-.902);
      inset.rotation.y = -sign * .105;
      inset.visible = false;
      this.mirrors.push(inset);
      this.root.add(inset);

      pad(this.wheel, black, [.062,.223,.071], [sign*.177,0,0], .027);
      const hand = pad(this.wheel, glove, [.080,.129,.093], [sign*.205,-.015,.019], .037);
      hand.rotation.z = sign * .15;
      pad(this.wheel, glove, [.041,.071,.046], [sign*.168,.022,.063], .02).rotation.z = sign * .58;
      pad(this.wheel, carbon, [.103,.267,.119], [sign*.237,-.193,.046], .04).rotation.z = sign * .245;
      pad(this.wheel, trim, [.098,.025,.113], [sign*.221,-.093,.043]).rotation.z = sign*.245;
      for (let i=0; i<4; i++) {
        const button = new THREE.Mesh(new THREE.CylinderGeometry(.010,.012,.014,12), buttons[(i + (sign > 0 ? 2 : 0))%4]);
        button.rotation.x = Math.PI / 2;
        button.position.set(sign*.131,.064-i*.034,.04);
        this.wheel.add(button);
      }
    }
    for (let i = -1; i <= 1; i++) {
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(.022,.025,.014,16), buttons[i+1]);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(i*.065,-.059,.04);
      this.wheel.add(dial);
      pad(this.wheel, black, [.009,.036,.009], [i*.065,-.059,.048]).rotation.z = i * .72;
    }
  }

  /** At most one extra low-resolution pass per 100 ms. Never re-render
   * the shadow map, driver interior or mirror itself in the rear view. */
  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, live: boolean): void {
    for (const pane of this.mirrors) pane.visible = live;
    if (!live || performance.now() < this.refreshAfter) return;
    if (!this.rearTarget) {
      this.rearTarget = new THREE.WebGLRenderTarget(384, 96);
      for (const pane of this.mirrors) {
        pane.material.map = this.rearTarget.texture;
        pane.material.needsUpdate = true;
      }
    }
    const rear = this.rearCamera;
    rear.position.copy(camera.position);
    camera.getWorldDirection(this.rearPoint).negate();
    this.rearPoint.y -= .15;
    rear.lookAt(this.rearPoint.add(rear.position));
    const previous = renderer.getRenderTarget();
    const updateShadows = renderer.shadowMap.autoUpdate;
    this.root.visible = false;
    try {
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.rearTarget);
      renderer.render(scene, rear);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.autoUpdate = updateShadows;
      this.root.visible = true;
    }
    this.refreshAfter = performance.now() + 100;
  }

  update(car: Car): void {
    this.paint.color.setHex(car.spec.bodyColor);
    this.wheel.rotation.z = car.telemetry.steer * .64;
    for (const [i, hub] of this.uprights.entries()) {
      hub.rotation.y = car.sim.wheelSteerAngle;
      this.tyres[i].rotation.x = car.sim.wheelAngle;
      hub.position.y = -.643 + THREE.MathUtils.clamp(car.sim.wheelTravel[i], -.07,.08);
    }
  }
}
