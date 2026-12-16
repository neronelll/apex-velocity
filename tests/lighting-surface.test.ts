import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getTrack } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { buildCircuit } from '../src/world/TrackBuilder';
import { Environment, buildHeadlight } from '../src/world/Environment';
import { Rain } from '../src/world/Atmosphere';
import { SkidMarks } from '../src/systems/SkidMarks';
import { asphaltOcclusionField, asphaltOcclusionTexture, asphaltNormalTexture } from '../src/world/Textures';
import { ensureCanvasStub } from '../tools/test-stand';

const lin = (c: number) => Math.pow(Math.max(0, c), 2.2); // sRGB -> linear
const aces = (x: number) => Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
const outLum = (rgb: THREE.Color, light: number) =>
  Math.pow(aces((0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b)) * light * 1.02), 1 / 2.2);

function build() {
  ensureCanvasStub();
  const track = new Track(getTrack('costa-aurora'));
  const scene = new THREE.Scene();
  const env = new Environment(track, scene);
  const circuit = buildCircuit(track);
  scene.add(circuit); scene.add(env.group);
  return { track, scene, env, circuit };
}
function meshNamed(root: THREE.Object3D, name: string): THREE.Mesh {
  let found: THREE.Mesh | undefined;
  root.traverse((o) => { if (o instanceof THREE.Mesh && o.name === name && !found) found = o; });
  if (!found) throw new Error(`mesh ${name} not found`);
  return found;
}

describe('09.05 light and surface (base profile = medium, quality 2)', () => {
  it('road edge stays readable against the sun at the worst sun-facing sector', () => {
    const { track, env, circuit } = build();
    const sunDir = env.sun.position.clone().sub(env.sun.target.position).normalize();
    // worst sector: driving most directly toward the sun
    let worst = -Infinity, worstAt = 0;
    for (let d = 0; d < track.length; d += 5) {
      const f = track.frameAt(d);
      const h = Math.hypot(f.tangent.x, f.tangent.z) || 1;
      const dot = (f.tangent.x / h) * sunDir.x + (f.tangent.z / h) * sunDir.z;
      if (dot > worst) { worst = dot; worstAt = d; }
    }
    expect(worst).toBeGreaterThan(0.85); // this sector really is against the sun
    const light = Math.max(0, sunDir.y) * env.sun.intensity + env.hemi.intensity * 0.5 + env.ambient.intensity;
    const roadMat = meshNamed(circuit, 'road').material as THREE.MeshStandardMaterial;
    const vergeMat = meshNamed(circuit, 'verge').material as THREE.MeshStandardMaterial;
    const kerbMat = meshNamed(circuit, 'kerb').material as THREE.MeshStandardMaterial;
    const roadL = outLum(new THREE.Color(track.spec.theme.road).multiply(roadMat.color), light);
    const vergeL = outLum(new THREE.Color(track.spec.theme.groundAlt).multiply(vergeMat.color), light);
    const kerbL = outLum(new THREE.Color(track.spec.theme.kerbA).multiply(kerbMat.color), light);
    // Road darker than both neighbours by a clear margin at the worst sector.
    expect(roadL).toBeLessThan(vergeL * 0.82);
    expect(roadL).toBeLessThan(kerbL * 0.82);
    void worstAt;
  }, 300000);

  it('no repeating texture grid in the main camera: 16 m tiles plus a rotated second tiling', () => {
    const { track, circuit } = build();
    const roadGeo = meshNamed(circuit, 'road').geometry;
    const uv = roadGeo.getAttribute('uv');
    let vMin = Infinity, vMax = -Infinity;
    for (let i = 0; i < uv.count; i++) { const v = uv.getY(i); vMin = Math.min(vMin, v); vMax = Math.max(vMax, v); }
    const tileLen = track.length / (vMax - vMin);
    expect(tileLen).toBeGreaterThan(14); // was 8.2 m: repeats sat inside the chase view
    const mat = meshNamed(circuit, 'road').material as THREE.MeshStandardMaterial;
    expect(mat.lightMap).toBeDefined();
    expect(mat.lightMapIntensity).toBeGreaterThan(0.25);
    // The second channel is sampled at a different scale/rotation: its uv1
    // attribute exists and is not a copy of uv.
    const uv1 = roadGeo.getAttribute('uv1');
    expect(uv1).toBeDefined();
    let differs = false;
    for (let i = 0; i < Math.min(uv.count, 500); i++) {
      if (Math.abs(uv1.getX(i) - uv.getX(i)) > 0.01 || Math.abs(uv1.getY(i) - uv.getY(i)) > 0.01) { differs = true; break; }
    }
    expect(differs).toBe(true);
    // Texture still tiles seamlessly (repeat wrap) with anisotropy for grazing views.
    expect(mat.map!.wrapS).toBe(THREE.RepeatWrapping);
    expect(mat.map!.wrapT).toBe(THREE.RepeatWrapping);
    expect(mat.map!.anisotropy).toBeGreaterThanOrEqual(8);
    // Roughness/env are agreed values (dry rough asphalt, wet glossy).
    expect(mat.roughness).toBeGreaterThan(0.7);
    expect(mat.envMapIntensity).toBeGreaterThanOrEqual(0.5);
  }, 300000);

  it('road uses the full asphalt PBR set with a tile-aligned AO map', () => {
    const { circuit } = build();
    const road = meshNamed(circuit, 'road').material as THREE.MeshStandardMaterial;
    expect(road.map).toBeDefined();
    expect(road.normalMap).toBeDefined();
    expect(road.roughnessMap).toBeDefined();
    expect(road.aoMap).toBeDefined();
    // AO samples the albedo UV channel (16 m tile), not the rotated lightMap channel.
    expect(road.aoMap!.channel).toBe(0);
    expect(road.aoMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(road.aoMap!.wrapS).toBe(THREE.RepeatWrapping);
    expect(road.aoMap!.wrapT).toBe(THREE.RepeatWrapping);
    expect(road.aoMap!.anisotropy).toBeGreaterThanOrEqual(8);
    expect(road.aoMapIntensity).toBeGreaterThan(0.3);
    expect(road.aoMapIntensity).toBeLessThan(1);
    const wetTrack = new Track(getTrack('tokyo-spiral'));
    const wet = meshNamed(buildCircuit(wetTrack), 'road').material as THREE.MeshStandardMaterial;
    expect(wet.aoMap).toBeDefined();
    expect(wet.aoMapIntensity).toBeLessThan(road.aoMapIntensity);
  }, 300000);

  it('asphalt AO field is tileable, keeps open stone at 1 and the normal map shares its tile', () => {
    const field = asphaltOcclusionField();
    const n = Math.sqrt(field.length);
    let min = Infinity, max = -Infinity, sum = 0;
    for (const v of field) { min = Math.min(min, v); max = Math.max(max, v); sum += v; }
    expect(field.length).toBe(512 * 512);
    expect(min).toBeGreaterThanOrEqual(0.36);
    expect(max).toBeLessThanOrEqual(1);
    expect(max).toBeGreaterThan(0.98);       // open stone is unoccluded
    expect(min).toBeLessThan(0.7);           // cavities really darken
    expect(sum / field.length).toBeGreaterThan(0.75);
    expect(sum / field.length).toBeLessThan(0.99);
    // The tile wraps: the seam columns differ no more than neighbouring columns.
    const colDiff = (a: number, b: number) => {
      let d = 0;
      for (let y = 0; y < n; y++) d += Math.abs(field[y * n + a] - field[y * n + b]);
      return d / n;
    };
    const rowDiff = (a: number, b: number) => {
      let d = 0;
      for (let x = 0; x < n; x++) d += Math.abs(field[a * n + x] - field[b * n + x]);
      return d / n;
    };
    expect(colDiff(0, n - 1)).toBeLessThan(colDiff(0, 1) * 2.2);
    expect(rowDiff(0, n - 1)).toBeLessThan(rowDiff(0, 1) * 2.2);
    expect(asphaltNormalTexture().image.height).toBe(n);
    expect(asphaltOcclusionTexture().image.height).toBe(n);
  }, 300000);

  it('contact shadow and rubber marks are on the baked-profile scene', () => {
    const { circuit } = build();
    // Road receives shadows; cars cast onto it (quality>=2 keeps the map on).
    expect((meshNamed(circuit, 'road').material as THREE.MeshStandardMaterial)).toBeDefined();
    expect(meshNamed(circuit, 'road').receiveShadow).toBe(true);
    expect(meshNamed(circuit, 'verge').receiveShadow).toBe(true);
    // Rubber: pooled skid quads with polygon offset above the road.
    const skids = new SkidMarks();
    const m = skids.mesh.material as THREE.MeshBasicMaterial;
    expect(m.opacity).toBeGreaterThan(0.2);
    expect(m.transparent).toBe(true);
    expect(m.polygonOffsetFactor).toBeLessThan(-1);
    expect(skids.mesh.renderOrder).toBeGreaterThan(0);
    skids.dispose();
  }, 300000);

  it('night rain race (33.04): headlight cone, visible rain and a glossy wet road', () => {
    ensureCanvasStub();
    const light = buildHeadlight();
    expect(light).toBeInstanceOf(THREE.SpotLight);
    expect(light.distance).toBeGreaterThanOrEqual(80);
    expect(light.intensity).toBeGreaterThanOrEqual(100);
    expect(light.angle).toBeGreaterThan(0.5);
    expect(light.target.position.z).toBeGreaterThan(10);

    const rain = new Rain();
    const rainMat = rain.lines.material as THREE.LineBasicMaterial;
    expect(rainMat.opacity).toBeGreaterThanOrEqual(0.42);
    expect(rain.lines.visible).toBe(true);
    rain.dispose();

    const wetTrack = new Track(getTrack('tokyo-spiral'));
    const dryTrack = new Track(getTrack('costa-aurora'));
    const wet = new Environment(wetTrack, new THREE.Scene());
    const dry = new Environment(dryTrack, new THREE.Scene());
    const wetRoad = meshNamed(buildCircuit(wetTrack), 'road').material as THREE.MeshStandardMaterial;
    const dryRoad = meshNamed(buildCircuit(dryTrack), 'road').material as THREE.MeshStandardMaterial;
    // Wet asphalt is glossy and mirror-like; dry asphalt stays rough.
    expect(wetRoad.roughness).toBeLessThan(0.5);
    expect(wetRoad.metalness).toBeGreaterThan(dryRoad.metalness * 3);
    expect(wetRoad.envMapIntensity).toBeGreaterThan(dryRoad.envMapIntensity * 1.5);
    expect(wet.sun.intensity).toBeLessThan(dry.sun.intensity);
    let streaks = 0;
    wet.group.traverse((o) => { if (o instanceof THREE.LineSegments) streaks++; });
    let dryStreaks = 0;
    dry.group.traverse((o) => { if (o instanceof THREE.LineSegments) dryStreaks++; });
    expect(streaks).toBeGreaterThan(dryStreaks);
  }, 300000);

  it('fog agrees with the sky haze and stays light at braking distance on the base profile', () => {
    const { track, scene } = build();
    const fog = scene.fog as THREE.FogExp2;
    expect(fog).toBeDefined();
    const f150 = 1 - Math.exp(-((fog.density * 150) ** 2));
    expect(f150).toBeLessThan(0.15); // 150 m board (09.03) not washed out
    const f400 = 1 - Math.exp(-((fog.density * 400) ** 2));
    expect(f400).toBeGreaterThan(0.25); // far lap still hazes into the horizon
  }, 300000);
});
