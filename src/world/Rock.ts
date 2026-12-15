import * as THREE from 'three';

/** Shared value noise in local metres for coastal cliffs and desert mesas. */
export const rockNoise = /* glsl */ `
  float gridHash(vec2 c) {
    vec3 p=fract(c.xyx*vec3(.1031,.1030,.0973));
    p+=dot(p,p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
  }
  float grainAt(vec2 uv) {
    vec2 c=floor(uv), t=fract(uv);
    t=t*t*(3.-2.*t);
    return mix(mix(gridHash(c),gridHash(c+vec2(1.,0.)),t.x),
               mix(gridHash(c+vec2(0.,1.)),gridHash(c+1.),t.x),t.y);
  }
`;

/** One instanced draw. Broad talus slopes support a weathered upper shelf.
 * Keep the furthest vertex inside the two-radius scatter clearance. */
export function sandstoneGeometry(): THREE.BufferGeometry {
  const heights = [6, 5.86, 5.42, 4.24, 4.1, 3.86, 3.67, 2.63, 2.44, 1.89, .78, -.33, -6];
  const radii = [.55, .63, .67, .69, .74, .71, .84, .93, 1.04, 1.07, 1.48, 1.64, 1.72];
  const tints = [0xebae72,0xd18c58,0xb36a43,0x964f32,0xc7794a,0x77412c,0xcf8655,
    0x984d33,0xe29d6e,0xac6445,0xc48157,0xb37855,0x864531];
  const steps = heights.length - 1;
  const geometry = new THREE.CylinderGeometry(1, 1, 12, 28, steps);
  const position = geometry.getAttribute('position');
  const tones: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const tier = Math.round((6 - y) * steps / 12);
    const a = Math.atan2(z, x);
    const crown = Math.max(y / 6, 0);
    const cracks = Math.sin(7*a + .08*tier) * Math.sin(3*a + 1.2);
    const radius = radii[tier] * (.91 + .14*Math.sin(3*a) + .09*cracks + .06*Math.cos(11*a));
    const breakage = Math.max(0, .3 + Math.sin(4*a) + .32*Math.cos(7*a));
    const height = heights[tier] + x*.31 - .22*z - crown*.94*breakage*Math.hypot(x,z);
    position.setXYZ(i, radius*x + .18*crown, height, radius*z);
    const color = new THREE.Color(tints[tier]).multiplyScalar(.8 + .26*cracks);
    tones.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function sandstoneMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vRock;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vRock = (instanceMatrix * vec4(position,1.)).xyz;');
    shader.fragmentShader = 'varying vec3 vRock;\n' + rockNoise
      + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        // The beds run across neighbouring formations in the same world frame.
        float cut = grainAt(vRock.xz*.24 + vRock.y*.015);
        float strata = vRock.y + cut*.4 + .25*sin(.32*vRock.z) + .057*vRock.x;
        vec2 face = vec2(vRock.x + .73*vRock.z, strata);
        float bands = grainAt(face*vec2(.18,1.9));
        float grit = grainAt(face*vec2(2.6,6.4) + cut*2.);
        float seams = smoothstep(.09,.28,cut + .18*(grit-.5));
        diffuseColor.rgb *= (.48 + .42*bands + .46*grit) * (.46 + .64*seams);
        diffuseColor.rgb += vec3(.092,.048,.022)*smoothstep(.58,.8,bands)*grit;
      `);
  };
  return material;
}
