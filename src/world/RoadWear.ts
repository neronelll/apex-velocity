import * as THREE from 'three';
import { getCar } from '../data/cars';
import { brakingDecel, buildRacingLine } from '../sim/RacingLine';
import type { Track } from './Track';

/** The road has two vertices per cross-section. Interpolating signed distance
 * across that pair keeps the rubber on the banked surface at no extra pass. */
export function applyRoadWear(track: Track, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial): void {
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
  material.customProgramCacheKey = () => 'daylight-rubber-v1';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 rubber; varying vec2 vRubber;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRubber = rubber;');
    shader.fragmentShader = 'varying vec2 vRubber;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float laneDistance = abs(vRubber.x);
        float tyreDistance = abs(laneDistance - .79);
        float shoulder = 1. - smoothstep(.3, 2.45, laneDistance);
        float deposit = vRubber.y * (.31 * shoulder + .23 * (1. - smoothstep(.06, .62, tyreDistance)));
        diffuseColor.rgb *= 1. - deposit;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = max(.56, roughnessFactor - .32 * deposit);`);
  };
}
