import * as THREE from 'three';
import type { CarSpec } from '../types';
import type { CarDetail } from './CarModel';

export const isOpenWheel = (spec: CarSpec): boolean => spec.id === 'titan';

type Point = [number, number, number];

export function strut(parent: THREE.Object3D, material: THREE.Material, from: Point, to: Point, radius: number): void {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const axis = end.clone().sub(start);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, axis.length(), 8), material);
  rod.position.lerpVectors(start, end, .5);
  rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
  parent.add(rod);
}

// Compound curves are rings swept along the centreline. Each section gives
// distance from the centre, half width, lower surface and upper surface.
function shell(sections: [number,number,number,number][], sides: number): THREE.BufferGeometry {
  const xyz: number[] = [], indices: number[] = [], uv: number[] = [];
  sections.forEach(([z, width, lo, hi], i) => {
    for (let j = 0; j < sides; j++) {
      const t = 2 * Math.PI * j / sides;
      const x = Math.cos(t), y = Math.sin(t);
      xyz.push(width * Math.sign(x) * Math.abs(x) ** .68,
        (lo + hi + (hi - lo) * Math.sign(y) * Math.abs(y) ** .74) * .5, z);
      uv.push(j / sides, i / (sections.length - 1));
      if (!i) continue;
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      indices.push(a - sides, b - sides, a, b - sides, b, a);
    }
  });
  const last = (sections.length - 1) * sides;
  for (let i = 1; i < sides - 1; i++) {
    indices.push(0, i + 1, i, last, last + i, last + i + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface Finishes {
  paint: THREE.Material;
  carbon: THREE.Material;
  glass: THREE.Material;
  rubber: THREE.Material;
  metal: THREE.Material;
}

export function buildPrototype(group: THREE.Group, detail: CarDetail, mats: Finishes,
  nameNode: (name: string, obj: THREE.Object3D) => THREE.Object3D,
  brakeLights: THREE.Mesh[], headLights: THREE.Mesh[]): void {
  const {paint, carbon, glass, rubber, metal} = mats;
  const far = detail === 'far';
  const n = far ? 6 : detail === 'high' ? 24 : 12;
  const cyan = new THREE.MeshStandardMaterial({ color: 0x00b2ac, metalness: .36, roughness: .21 });
  function add(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
    const part = new THREE.Mesh(geo, mat);
    part.position.set(x, y, z);
    group.add(part);
    return part;
  }
  const box = (mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) =>
    add(new THREE.BoxGeometry(w,h,d), mat, x,y,z);

  const body = add(shell([
    [-2.08,.14,.16,.41],[-1.42,.24,.13,.54],[-.81,.32,.11,.73],
    [-.43,.37,.09,.74],[.45,.36,.11,.62],[1.04,.245,.21,.56],
    [1.73,.14,.21,.42],[2.12,.105,.18,.28],[2.18,.065,.19,.25],
  ], n), paint);
  body.castShadow = body.receiveShadow = true;
  nameNode('body', body);
  add(shell([[-1.87,.08,.29,.45],[-1.28,.16,.39,.69],[-.72,.24,.53,1.08],
    [-.49,.22,.52,1.11],[-.36,.18,.53,.91]], n), paint);
  box(carbon, 1.64,.065,2.1,0,.098,-.24);
  box(carbon, 1.3,.12,.32,0,.17,-1.92).rotation.x = .18;
  box(carbon, 1.95,.045,.30,0,.138,2.04).rotation.x = .09;
  box(carbon, 1.41,.10,.27,0,.94,-2.015).rotation.x = -.16;
  box(cyan, 1.41,.045,.18,0,1.046,-1.956).rotation.x = -.23;
  box(carbon, .08,.66,.095,0,.63,-2.01);
  const helmet = add(new THREE.SphereGeometry(.167, n, Math.max(5,n/2)), cyan, 0,.815,-.12);
  helmet.scale.y = 1.1;
  const visor = add(new THREE.SphereGeometry(.17,n,8), glass, 0,.841,-.092);
  visor.scale.y = .47;
  nameNode('cabin', visor);
  for (const sign of [-1,1]) {
    const pod = add(shell([[-1.23,.035,.15,.3],[-.8,.19,.17,.45],[-.1,.29,.15,.585],
      [.44,.28,.16,.6],[.57,.23,.22,.55]], n), paint, sign * .531);
    pod.castShadow = !far;
    box(carbon, .033,.33,.41,sign*.705,.957,-2.016);
    box(paint, .035,.217,.43,sign*.965,.205,2.01);
    box(cyan, .73,.038,.16,sign*.588,.218,1.9).rotation.x = .18;
    const head = box(new THREE.MeshBasicMaterial({ color: 0xeaf4ff }), .16,.022,.042,sign*.77,.18,2.178);
    nameNode(sign < 0 ? 'light-head-l' : 'light-head-r', head);
    headLights.push(head);
    if (far) continue;
    box(rubber, .39,.193,.038,sign*.536,.427,.58);
    box(cyan, .041,.053,1.44,sign*.811,.144,-.138);
    box(carbon, .53,.035,.16,sign*.642,.273,1.776).rotation.x = .26;
    box(cyan, .19,.085,.134,sign*.592,.707,.417);
    box(glass, .159,.062,.015,sign*.592,.71,.344);
    strut(group, carbon, [sign*.28,.581,.34],[sign*.59,.7,.41],.022);
    strut(group, carbon, [sign*.285,.635,-.44],[sign*.28,1.017,-.25],.032);
    strut(group, carbon, [sign*.28,1.017,-.25],[sign*.238,1.016,.246],.032);
    strut(group, carbon, [sign*.238,1.016,.246],[0,.965,.50],.033);
    for (const z of [-1.53, 1.485]) {
      for (const height of [.25,.47]) {
        for (const dz of [-.25,.25]) {
          strut(group, carbon, [sign*.15,height,z+dz],[sign*.9,height-.038,z],.024);
        }
      }
      strut(group, metal, [sign*.16,.51,z-.09],[sign*.92,.28,z],.018);
    }
    for (let vent = 0; vent < 7; vent++) {
      box(carbon,.169,.018,.036,sign*.532,.586 - vent*.008,.252 - vent*.061).rotation.z = sign * .07;
    }
  }
  if (!far) {
    strut(group, carbon, [0,.965,.50],[0,.57,.53],.027);
    for (let i = -3; i <= 3; i++) box(carbon,.019,.137,.29,i*.161,.135,-1.99);
    for (const sign of [-1,1]) box(cyan,.025,.037,.048,sign*.708,.95,-2.21);
  }
  for (const sign of [-1,0,1]) {
    const lamp = box(new THREE.MeshBasicMaterial({ color: 0x8a0d1c, toneMapped:false }),
      sign ? .059 : .113, sign ? .154 : .11, .047, sign*.674, sign ? .965 : .31, sign ? -2.202 : -2.106);
    nameNode(sign < 0 ? 'light-brake-l' : sign > 0 ? 'light-brake-r' : 'light-brake-center', lamp);
    brakeLights.push(lamp);
  }
}
