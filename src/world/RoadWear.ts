import * as THREE from 'three';
import { getCar } from '../data/cars';
import { brakingDecel, buildRacingLine } from '../sim/RacingLine';
import type { Track } from './Track';

/** The road has two vertices per cross-section. Interpolating signed distance
 * across that pair keeps the rubber on the banked surface at no extra pass. */
export function applyRoadWear(track: Track, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, rubberMap: THREE.Texture): void {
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
  // Integer repeats keep the asphalt and longer tyre trails continuous
  // across the start line even when their tile lengths are unrelated.
  const trailScale = Math.max(1, Math.round(repeats / 5.5)) / repeats;
  const wet = !!track.spec.theme.wet;
  material.customProgramCacheKey = () => wet ? 'racing-wet-v1' : 'racing-dry-v1';
  material.onBeforeCompile = shader => {
    shader.uniforms.uRubberMap = { value: rubberMap };
    shader.uniforms.uTrailScale = { value: trailScale };
    shader.vertexShader = 'attribute vec2 rubber; varying vec2 vRubber; varying vec2 vRoad;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRubber = rubber; vRoad = uv;');
    shader.fragmentShader = `
      uniform sampler2D uRubberMap;
      uniform float uTrailScale;
      varying vec2 vRubber;
      varying vec2 vRoad;
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 surface = texture2D(roughnessMap, vRoughnessMapUv).rgb;
        float offsetM = abs(vRubber.x);
        float lane = 1. - smoothstep(1.05, 3.8, offsetM);
        float worn = 1. - smoothstep(.08, .83, abs(offsetM - .81));
        float trail = texture2D(uRubberMap, vec2(.5 + .1 * vRubber.x, vRoad.y * uTrailScale)).r;
        float loadFactor = .59 + .41 * vRubber.y;
        float deposit = min(.79, loadFactor * (lane * (.18 + trail * 1.18) + .11 * worn));
        float edge = smoothstep(.39, .5, abs(vRoad.x - .5));
        float grain = surface.b - .5;
        diffuseColor.rgb *= (1. - deposit) * (1. + grain * .46);
        diffuseColor.rgb *= mix(vec3(1.), vec3(1.09, 1.065, 1.0), edge);
        float joint = abs(fract(vRoad.x * 4. + .002 * grain) - .5);
        diffuseColor.rgb *= 1. - .22 * (1. - smoothstep(.001, .004 + fwidth(joint), joint))
                                  * (1. - smoothstep(.002, .018, fwidth(joint)));
        ${wet ? `
        float pool = smoothstep(.57, .67, surface.r + .064 * grain - .09 * lane + .055 * edge);
        diffuseColor.rgb *= 1. - .48 * pool;
        ` : ''}
      `)
      .replace('#include <roughnessmap_fragment>', wet
        ? 'float roughnessFactor = mix(roughness * surface.g, .095, pool);'
        : `float roughnessFactor = roughness * surface.g;
           roughnessFactor = max(.56, roughnessFactor - .26 * deposit);`)
      .replace('#include <normal_fragment_maps>', `
        vec3 pavementNormal = normal;
        #include <normal_fragment_maps>
        float detailWeight = 1. - smoothstep(16., 48., length(vViewPosition));
        ${wet ? 'detailWeight *= 1. - .94 * pool;' : ''}
        normal = normalize(mix(pavementNormal, normal, detailWeight));
      `);
  };
}
