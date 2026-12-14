import * as THREE from 'three';
import { getCar } from '../data/cars';
import { brakingDecel, buildRacingLine } from '../sim/RacingLine';
import type { Track } from './Track';

/** The road has two vertices per cross-section. Interpolating signed distance
 * across that pair keeps the rubber on the banked surface at no extra pass. */
export function applyRoadWear(track: Track, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, dirtyMap?: THREE.Texture): void {
  const car = getCar('vipr');
  const brake = brakingDecel(car.brake, false);
  const line = buildRacingLine(track, {
    topSpeed: car.topSpeed, latAccel: 16, brakeDecel: brake, accelLimit: car.accel * .6, wet: false,
  });
  const uv = geometry.getAttribute('uv');
  const rows = uv.count / 2;
  const wear = new Float32Array(uv.count * 2);
  const repeats = Math.max(1, Math.round(uv.getY(uv.count - 1)));
  const scale = repeats / uv.getY(uv.count - 1);
  const n = line.speed.length;
  for (let row = 0; row < rows; row++) {
    const sample = (row / (rows - 1) * n) % n;
    const i = Math.floor(sample);
    const j = (i + 1) % n;
    const offset = THREE.MathUtils.lerp(line.lateral[i], line.lateral[j], sample - i);
    // Average braking load over a short approach to avoid crosswise stripes.
    const delta = line.speed[(i+n-4)%n] ** 2 - line.speed[(i+4)%n] ** 2;
    const braking = THREE.MathUtils.clamp(delta / (16 * line.sampleSpacing * brake), 0, 1);
    const turning = Math.min(1, Math.abs(line.curvature[i]) * 50);
    const load = .22 + .48 * braking + .30 * turning;
    for (let side = 0; side < 2; side++) {
      const k = row * 2 + side;
      uv.setY(k, uv.getY(k) * scale);
      wear[k*2] = (2 * side - 1) * track.halfWidth - offset;
      wear[k*2+1] = load;
    }
  }
  geometry.setAttribute('rubber', new THREE.BufferAttribute(wear, 2));
  material.customProgramCacheKey = () => dirtyMap ? 'daylight-rubber-v7-dirty' : 'daylight-rubber-v1';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 rubber; varying vec2 vRubber; varying vec2 vRubberUv;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRubber = rubber; vRubberUv = uv;');
    let frag = 'varying vec2 vRubber; varying vec2 vRubberUv;\n' + shader.fragmentShader;
    if (dirtyMap) {
      shader.uniforms.uDirtyMap = { value: dirtyMap };
      frag = 'uniform sampler2D uDirtyMap;\n' + frag;
    }
    frag = frag.replace('#include <color_fragment>', `#include <color_fragment>
        float laneDistance = abs(vRubber.x);
        float tyreDistance = abs(laneDistance - .79);
        float shoulder = 1. - smoothstep(.3, 2.45, laneDistance);
        float deposit = vRubber.y * (.31 * shoulder + .23 * (1. - smoothstep(.06, .62, tyreDistance)));
        diffuseColor.rgb *= 1. - deposit;` +
      (dirtyMap ? `
        {
          vec2 dirtyUv = vec2(vRubberUv.x, vRubberUv.y * .10);
          float dirty = texture2D(uDirtyMap, dirtyUv).r;
          // Dry dust lies lighter than the asphalt, so the shoulder and ruts read as tan against grey.
          // Kept low: strong tan made the tarmac look like camouflage.
          diffuseColor.rgb *= mix(vec3(1.34, 1.19, 1.0), vec3(1.), pow(dirty, 1.6));
        }` : ''));
    frag = frag.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = max(.56, roughnessFactor - .32 * deposit);` +
      (dirtyMap ? `
        {
          float dirtyR = texture2D(uDirtyMap, vec2(vRubberUv.x, vRubberUv.y * .10)).r;
          roughnessFactor = clamp(roughnessFactor * mix(.70, 1.35, dirtyR), .05, 1.);
        }` : ''));
    shader.fragmentShader = frag;
  };
}
