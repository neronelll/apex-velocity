import * as THREE from 'three';
import type { TrackTheme } from '../types';
import { Rng } from '../utils/math';

/** A camera-centered sky, with the same sun direction used by the scene lights. */
export function buildSky(theme: TrackTheme, light: THREE.Vector3): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      zenith: { value: new THREE.Color(theme.sky) },
      horizon: { value: new THREE.Color(theme.skyLow) },
      haze: { value: new THREE.Color(theme.fog) },
      accent: { value: new THREE.Color(theme.accentLight) },
      lightDirection: { value: light.clone().normalize() },
      alpine: { value: Number(theme.decor === 'forest') },
      sunset: { value: THREE.MathUtils.clamp((32 - theme.sunElevation) / 18, 0, 1) },
      night: { value: Number(theme.night) },
      wet: { value: Number(!!theme.wet) },
    },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 zenith, horizon, haze, accent, lightDirection;
      uniform float night, wet, alpine, sunset;
      varying vec3 direction;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 cell = floor(p);
        vec2 t = fract(p);
        t = t * t * (3.0 - 2.0 * t);
        return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), t.x),
                   mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), t.x), t.y);
      }

      void main() {
        vec3 ray = normalize(direction);
        float elevation = max(0.0, ray.y);
        float towardLight = max(0.0, dot(ray, lightDirection));
        vec3 dayHorizon = mix(vec3(.57,.84,1.12),horizon,.22 + .48*sunset);
        vec3 dayBlue = mix(vec3(.024,.185,.53),zenith,0.16);
        vec3 color = mix(mix(dayHorizon, horizon, night), mix(dayBlue, zenith, night),
                         smoothstep(-0.02, mix(0.38,0.77,night), elevation));
        color += vec3(.36,.14,.032) * (1. + sunset) * (1.-night) * exp(-elevation*8.) * pow(towardLight,4.);
        vec3 lightColor = mix(vec3(1.0, 0.47, 0.18), vec3(0.44, 0.64, 1.0), night);
        color += lightColor * pow(towardLight, mix(13.0, 26.0, night)) * mix(0.32, 0.12, night);
        color += lightColor * smoothstep(.99982, .99995, towardLight) * mix(5.5, 1.5, night) * (1.0 - wet);

        color += vec3(1.,.79,.52) * (1.-night) * (1.-wet) * .64 * pow(towardLight, 240.);
        vec2 plane = ray.xz / (0.25 + elevation);
        float cloud = noise(plane * vec2(2.0, 6.0)) * 0.48
                    + noise(plane * 10.0 + 7.0) * 0.29
                    + noise(plane * 24.0 - 11.0) * 0.16 + noise(plane * 62.) * .07;
        float coverage = smoothstep(mix(0.54, 0.30, wet), 0.80, cloud);
        coverage *= smoothstep(0.015, 0.27, elevation);
        vec3 cloudColor = mix(mix(horizon * 0.80, vec3(0.75, 0.69, 0.64),
                                  0.17 + towardLight * 0.50), haze + accent * 0.035, night);
        vec3 cloudTop = mix(vec3(1.56,1.69,1.82), vec3(1.96,1.51,1.05), sunset * towardLight);
        vec3 cloudBase = mix(vec3(.42,.54,.73), vec3(.73,.56,.47), sunset);
        vec3 daylightCloud = mix(cloudBase, cloudTop, smoothstep(.47,.78,cloud + .1*elevation));
        color = mix(color, mix(daylightCloud,cloudColor,night), coverage * mix(.94,.56,night));

        // Several silhouette bands give the fog a visible horizon on open tracks.
        vec2 ring = ray.xz / max(.0001, length(ray.xz));
        float ridges = noise(ring * 5.0) * 0.045 + noise(ring * 13.0 + 4.0) * 0.015;
        float land = 1.0 - smoothstep(ridges - 0.006, ridges + 0.005, ray.y);
        color = mix(color + accent * exp(-elevation * 19.0) * mix(0.04, 0.09, night),
                    haze * (0.54 + smoothstep(-0.02, 0.06, ray.y) * 0.34), land);
        // Angular mountain silhouettes remain continuous at the panorama seam.
        if (night < .5 && ray.y < .34) for (int i=0; i<3; i++) {
          float layer = float(i);
          vec2 p = ring * (5. + layer) + layer*47.;
          float crags = noise(p*17.);
          float r = .012 + (1. + 1.18*alpine) * (.135 - layer*.037) *
            (.66*noise(p) + .3*noise(p*4.) + .12*crags);
          float silhouette = 1. - smoothstep(r-.0015, r+.0015, ray.y);
          if (silhouette < .001) continue;
          // Warp the gullies down the face, breaking the snow line on exposed rock.
          vec2 uv = p*5.2 + vec2(5.,-6.)*ray.y;
          float valley = noise(uv);
          float spur = noise(uv*3.1 + valley*2.7 + ray.y*23.);
          float rock = noise(uv*10. + spur*2. + vec2(-26.,52.)*ray.y);
          float facet = smoothstep(.26,.76,.42*valley+.42*spur+.16*rock);
          float sunlit = smoothstep(.23,.77,facet+.19*(rock-.5));
          vec3 slope = mix(vec3(.24,.37,.48), vec3(.047,.14,.16), layer*.37);
          slope *= .67 + .6*facet + .22*rock;
          float snow = smoothstep(.134,.157,ray.y + .063*(spur-.5) + .043*(rock-.5) + .038*(valley-.5));
          vec3 ice = mix(vec3(.30,.46,.64),vec3(1.,1.09,1.14),sunlit);
          slope = mix(slope,ice,alpine*snow);
          float mist = .24 - .092*layer + .23*exp(-elevation*17.);
          slope = mix(slope, mix(vec3(.66,.79,.9),haze,sunset),mist);
          color = mix(color, slope, silhouette);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1750, 32, 20), material);
  sky.renderOrder = -10;
  return sky;
}

/** Fixed-size pool of world-space rain streaks around the camera. */
export class Rain {
  readonly lines: THREE.LineSegments;
  private readonly rng = new Rng(219);
  private readonly positions = new Float32Array(420 * 6);
  private readonly vertices = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
  private readonly center = new THREE.Vector3();
  private initialized = false;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.vertices);
    this.lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      color: 0xcfe2ff,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    }));
    this.lines.frustumCulled = false;
  }

  update(camera: THREE.Camera, dt: number, enabled: boolean): void {
    this.lines.visible = enabled;
    if (!enabled) return;
    this.center.copy(camera.position);
    const { x, y, z } = this.center;
    const points = this.positions;
    for (let i = 0; i < points.length; i += 6) {
      points[i] -= dt * 3;
      points[i + 1] -= dt * 24;
      if (!this.initialized || points[i + 1] < y - 5 || Math.abs(points[i] - x) > 24 ||
          Math.abs(points[i + 2] - z) > 24 || points[i + 1] > y + 19) {
        points[i] = x + this.rng.range(-23, 23);
        points[i + 1] = y + this.rng.range(this.initialized ? 6 : -5, 18);
        points[i + 2] = z + this.rng.range(-23, 23);
      }
      points[i + 3] = points[i] + 0.12;
      points[i + 4] = points[i + 1] + 0.92;
      points[i + 5] = points[i + 2] + 0.04;
    }
    this.initialized = true;
    this.vertices.needsUpdate = true;
  }

  dispose(): void {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    (this.lines.material as THREE.Material).dispose();
  }
}
