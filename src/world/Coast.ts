import { rockNoise } from './Rock';
import * as T from 'three';
import { Rng, smoothstep } from '../utils/math';
import type { Track } from './Track';
import {
  placeRealModel,
  realModel,
  realWaterTextures,
  type RealModelKey,
  type RealPlacement,
} from './RealAssets';

export function coastHeight(x:number,z:number):number {
  return 7 + 23*smoothstep(42,335,z) + Math.sin(x*.021)*3*smoothstep(80,230,z);
}

// Batch each family of scenery into one draw call, including individual colours.
type Placement = [number,number,number,number,number,number,number,number?];
export function buildCoast(track:Track, foliage?:T.Texture, time={value:0}):T.Group {
  const root = new T.Group();
  // All authored props use the lighthouse datum. Move water, rocks, hulls
  // and terrain together when the start straight has a different altitude.
  root.position.y = track.samples[0].pos.y - 7;
  const landHeight = track.spec.id === 'azure-coast'
    ? (x: number, z: number) => 7 + smoothstep(50, 335, z) * (4 + 6 * smoothstep(135, 375, x))
    : coastHeight;
  const rng = new Rng(90210);
  const waterTex = realWaterTextures();
  const realCypress = realModel('cypress');
  const cypressList: RealPlacement[] = [];
  const boxes:Placement[]=[], cones:Placement[]=[], rocks:Placement[]=[], trunks:Placement[]=[], crowns:Placement[]=[];
  function batch(geometry:T.BufferGeometry,items:Placement[], material:T.Material=new T.MeshLambertMaterial()) {
    const mesh = new T.InstancedMesh(geometry,material,items.length);
    const node=new T.Object3D();
    items.forEach(([x,y,z,w,h,d,color,angle],i)=>{
      node.position.set(x,y,z);
      node.scale.set(w,h,d);
      node.rotation.y=angle??0;
      node.updateMatrix();
      mesh.setMatrixAt(i,node.matrix);
      mesh.setColorAt(i,new T.Color(color));
    });
    root.add(mesh);
    return mesh;
  }
  const az=T.MathUtils.degToRad(track.spec.theme.sunAzimuth);
  const el=T.MathUtils.degToRad(track.spec.theme.sunElevation);
  const sun=new T.Vector3(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el));
  let sea: T.Mesh;
  if (waterTex) {
    // Real scanned foam: colour, normal, roughness and foam mask from Foam001.
    for (const tx of [waterTex.map, waterTex.normalMap, waterTex.roughnessMap, waterTex.opacityMap]) tx.repeat.set(42, 34);
    const seaMat = new T.MeshStandardMaterial({
      color: 0x7ec4d6,
      map: waterTex.map,
      normalMap: waterTex.normalMap,
      normalScale: new T.Vector2(0.9, 0.9),
      roughnessMap: waterTex.roughnessMap,
      roughness: 0.26,
      metalness: 0.05,
      envMapIntensity: 1.25,
    });
    seaMat.onBeforeCompile = shader => {
      shader.uniforms.uFoamMask = { value: waterTex.opacityMap };
      shader.fragmentShader = 'uniform sampler2D uFoamMask;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
          float foamMask = texture2D(uFoamMask, vMapUv).r;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.96, 1.0), smoothstep(0.42, 0.92, foamMask) * 0.55);
#endif`);
    };
    seaMat.customProgramCacheKey = () => 'real-foam-sea';
    sea = new T.Mesh(new T.PlaneGeometry(3300, 2700), seaMat);
  } else {
  sea = new T.Mesh(new T.PlaneGeometry(3300,2700),new T.ShaderMaterial({
    uniforms:{time, sun:{value:sun}},
    vertexShader:`varying vec3 world;
      void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
    fragmentShader:`varying vec3 world; uniform float time; uniform vec3 sun;
      void main(){
        vec3 viewDir=normalize(cameraPosition-world);
        vec2 uv=world.xz;
        float ripples=sin(uv.y*2.7+sin(uv.x*.67+time*.6)+time*1.35)
                    +sin(uv.y*1.6+uv.x*.32+time*.87)+.38*sin(uv.y*6.2+uv.x*.6-time);
        float crossWave=sin(uv.x*.87+sin(uv.y*.37)+time*.62);
        vec3 normal=normalize(vec3(.045*crossWave,1.,.092*ripples));
        float shimmer=pow(max(0.,dot(sun,reflect(-viewDir,normal))),76.);
        float fresnel=pow(1.-clamp(dot(viewDir,normal),0.,1.),4.);
        float edge=-uv.y-43.-8.*sin(uv.x*.022)-4.*cos(uv.x*.07);
        vec3 water=mix(vec3(.016,.44,.43),vec3(.008,.102,.205),smoothstep(0.,158.,edge));
        water=mix(water,vec3(.35,.57,.79),fresnel*.49);
        float foam=(1.-smoothstep(0.,14.,abs(edge+5.+2.*crossWave)))*smoothstep(.2,1.8,ripples);
        water+=.012*ripples+vec3(1.,.72,.34)*shimmer*2.8+foam*.6;
        gl_FragColor=vec4(mix(water,vec3(.62,.75,.83),smoothstep(200.,1200.,distance(cameraPosition,world))),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  }
  sea.rotation.x=-Math.PI/2;
  sea.name='sea';
  root.add(sea);
  if (waterTex) {
    // Foam band along the shoreline, using the scan's foam mask.
    const foamTex = waterTex.opacityMap.clone();
    foamTex.needsUpdate = true;
    foamTex.repeat.set(38, 1.4);
    const foam = new T.Mesh(
      new T.PlaneGeometry(1520, 9),
      new T.MeshBasicMaterial({ color: 0xffffff, alphaMap: foamTex, transparent: true, opacity: 0.78, depthWrite: false }),
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.set(0, 0.12, -45);
    foam.name = 'sea-foam';
    root.add(foam);
  }
  // Share the same ridgeline with the village foundations. Fold the far
  // slopes only, so the profile under the circuit is unchanged.
  function hill(x:number,z:number) {
    const rise=smoothstep(395,720,z);
    const fold=x+41*Math.sin(z*.019)+24*Math.cos(x*.033+z*.023);
    const fluting=19*Math.sin(fold*.086)+8*Math.cos(fold*.18+z*.031);
    return landHeight(x,z)-5.6+rise*(164+54*Math.sin(.014*x+.003*z)
      +36*Math.cos(.032*z-.007*x)+33*Math.sin(.029*fold)+fluting);
  }
  const terrain=new T.PlaneGeometry(1560,930,130,93);
  terrain.rotateX(-Math.PI/2);
  terrain.name='shoreline';
  const pos=terrain.getAttribute('position'), colors:number[]=[];
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i)+360;
    const edge=z+43+8*Math.sin(x*.022)+4*Math.cos(x*.07);
    const rise=smoothstep(395,720,z);
    const y=hill(x,z)-12*(1-smoothstep(-7,12,edge))+rise*rng.range(-6,6);
    pos.setXYZ(i,x,y,z);
    const col=new T.Color(edge<14?0xc99b6a:0x526d3e);
    const belt=smoothstep(.04,.65,rise+.12*Math.sin(.05*x+z*.08));
    if(edge>=14) col.lerp(new T.Color(0x596672),belt);
    col.multiplyScalar(rng.range(.64,1.08)); colors.push(col.r,col.g,col.b);
  }
  terrain.setAttribute('color',new T.Float32BufferAttribute(colors,3));terrain.computeVertexNormals();
  const slope=new T.MeshLambertMaterial({vertexColors:true});
  // Geology and vegetation in local metres. At this distance, a full
  // additional mountain mesh would mostly add subpixel triangles.
  slope.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 vSlope;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vSlope=position;');
    shader.fragmentShader=`varying vec3 vSlope;
${rockNoise}
    `+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      // Combine two projections so a steep wall never stretches the
      // ground texture into long streaks. Low ledges retain dark scrub.
      vec2 p = vec2(vSlope.x + .28*vSlope.z, vSlope.y + .22*vSlope.z);
      float fold = grainAt(vSlope.xz*.052 + vSlope.y*.007);
      float scree = grainAt(p*vec2(.068,.105) + 1.7*fold);
      float chips = grainAt(p*.62 + scree*2.7);
      float slopeHeight = smoothstep(30., 210., vSlope.y);
      float exposed = smoothstep(.44,.67,.40*fold + .31*scree + .29*chips + .21*slopeHeight);
      vec3 cliff = mix(vec3(.048,.07,.092),vec3(.39,.36,.33),scree);
      vec3 shrub = mix(vec3(.012,.036,.027),vec3(.089,.146,.039),fold);
      float beds = .78 + .22*grainAt(p*vec2(.045, .58) + fold);
      vec3 rock = mix(shrub,cliff*beds,exposed)*(.46+.86*chips);
      diffuseColor.rgb = mix(diffuseColor.rgb, rock, smoothstep(361.,432.,vSlope.z));
    `).replace('#include <fog_fragment>',`#ifdef USE_FOG
      float mist=1.-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth*.55);
      gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(fogColor,vec3(.68,.77,.84),.67),mist);
      #endif`);
  };
  root.add(new T.Mesh(terrain,slope));
  for(let x=-670;x<670;x+=7) {
    const z=-42-8*Math.sin(x*.022)-4*Math.cos(x*.07);
    rocks.push([x,1,z,rng.range(5,12),rng.range(3,6),8,0xc3a17b,rng.range(0,3)]);
  }
  // White villas with terracotta roofs on the far hillside.
  const realVillaKeys: RealModelKey[] = ['villa', 'beachHouse'];
  if (realVillaKeys.some(k => realModel(k))) {
    const lists = new Map<RealModelKey, RealPlacement[]>();
    for (let n = 0; n < 16; n++) {
      let key: RealModelKey = n % 3 === 0 ? 'beachHouse' : 'villa';
      if (!realModel(key)) key = key === 'villa' ? 'beachHouse' : 'villa';
      const proto = realModel(key);
      if (!proto) break;
      const x = rng.range(-360, 360), z = rng.range(405, 512);
      const targetW = key === 'villa' ? rng.range(12, 16) : rng.range(10, 13);
      const s = targetW / Math.max(proto.size.x, proto.size.z, 0.1);
      const list = lists.get(key) ?? [];
      list.push({
        position: new T.Vector3(x, hill(x, z) - 0.9, z),
        rotationY: Math.PI + rng.range(-0.35, 0.35),
        scale: new T.Vector3(s, s, s),
      });
      lists.set(key, list);
    }
    for (const [key, list] of lists) {
      placeRealModel(root, key, list, { name: `real-${key}`, castShadow: true, receiveShadow: true });
    }
  } else {
  for(let n=0;n<100;n++){
    const x=rng.range(-425,425),z=rng.range(398,503),h=rng.range(5,14);
    const y=hill(x,z)-.4;
    boxes.push([x,y+h/2-3,z,12,h+6,10,rng.pick([0xffefcd,0xffcf97,0xe8c69f])]);
    cones.push([x,y+h+1.6,z,9.5,3.4,8.5,0xa34b2b,Math.PI/4]);
    const floors=Math.max(1,Math.floor(h/3.3));
    for(let j=0;j<floors;j++){
      const level=y+h-1.6-3.1*j;
      boxes.push([x,level,z-5.06,9,1.65,.15,0x243b4b],
        [x,level-.94,z-5.46,10,.21,1.3,0xe9ddd2]);
      for(const dx of [-2,2]) boxes.push([x+dx,level,z-5.19,.44,1.78,.24,0xffe6c6]);
    }
  }
  }
  // Small groves between villas. Vary height and density by hillside.
  const grove=new Rng(333);
  if (realCypress) {
    // A few tall real cypresses frame the hillside village.
    for (let n = 0; n < 8; n++) {
      const x = grove.range(-320, 320), z = grove.range(412, 512);
      const s = grove.range(1.05, 1.55);
      cypressList.push({
        position: new T.Vector3(x, hill(x, z) - 0.35, z),
        rotationY: grove.range(0, 6.28),
        scale: new T.Vector3(s * 1.12, s, s * 1.12),
      });
    }
  }
  for(let n=0;n<68;n++) {
    const cx=grove.range(-460,460), cz=grove.range(401,548);
    for(let i=0;i<8;i++) {
      const x=cx+grove.range(-17,17), z=cz+grove.range(-10,10);
      const h=grove.range(5,15), w=grove.range(3,8);
      crowns.push([x,hill(x,z)+h*.29,z,w,h,1,grove.pick([0x92ad78,0xc0c883,0x93a590]),grove.range(-.5,.5)]);
    }
  }
  // Corner-entry clear zones (09.04): trees on the INSIDE of a corner,
  // from 120 m before its start up to the apex, close the driver's entry
  // sight line (eye at start-8 m -> apex). Keep that wedge empty; trees
  // elsewhere (and on the outside) stay.
  const entryZones:{from:number,to:number,inside:1|-1}[]=[];
  {
    const n=track.samples.length, mask=track.samples.map(s=>Math.abs(s.curvature)>=0.004);
    let i=0;
    const runs:{start:number,end:number,sign:1|-1}[]=[];
    while(i<n){
      if(!mask[i]){i++;continue;}
      const sign=(track.samples[i].curvature>0?1:-1) as 1|-1; let j=i;
      while(j<n&&mask[j]&&(track.samples[j].curvature>0?1:-1)===sign)j++;
      if(j-i>=3)runs.push({start:i,end:j-1,sign});
      i=j;
    }
    if(runs.length>1&&runs[0].start===0&&runs[runs.length-1].end===n-1&&runs[0].sign===runs[runs.length-1].sign){runs[runs.length-1].end=n-1+(runs[0].end+1);runs.shift();}
    const wrap=(k:number)=>((k%n)+n)%n;
    for(const r of runs){
      let apex=r.start;
      for(let j=r.start;j<=r.end;j++)if(Math.abs(track.samples[wrap(j)].curvature)>Math.abs(track.samples[wrap(apex)].curvature))apex=j;
      entryZones.push({from:track.samples[wrap(r.start)].dist-120,to:track.samples[wrap(apex)].dist,inside:r.sign>0?1:-1});
    }
  }
  const inEntryZone=(along:number,side:number)=>entryZones.some(z=>{
    if((side as 1|-1)!==z.inside)return false;
    const span=((z.to-z.from)%track.length+track.length)%track.length;
    const d=((along-z.from)%track.length+track.length)%track.length;
    return d<=span;
  });
  for(let i=0;i<track.sampleCount;i+=6){
    const sample=track.samples[i];
    for(const side of [-1,1]){
      const p=sample.pos.clone().addScaledVector(sample.right,side*rng.range(20,36));
      if(p.z<16 || rng.chance(.38) || (p.z<60 && Math.abs(p.x)<75)) continue;
      if(inEntryZone(sample.dist,side)) continue;
      if(track.samples.some((s,j)=>j%4===0 && (s.pos.x-p.x)**2+(s.pos.z-p.z)**2<18**2)) continue;
      const h=rng.range(6,14),y=landHeight(p.x,p.z)-5.6;
      if (realCypress) {
        // Real cypress models replace the old crossed roadside cards.
        if (cypressList.length < 30) {
          const s = rng.range(0.95, 1.45);
          cypressList.push({
            position: new T.Vector3(p.x, y - 0.3, p.z),
            rotationY: rng.range(0, 6.28),
            scale: new T.Vector3(s * 1.15, s, s * 1.15),
          });
        }
        continue;
      }
      // Planted on the terrain surface: trunk base at ground, canopy on top.
      trunks.push([p.x,y+2.5,p.z,.41,5,.41,0x654734]);
      const tint=rng.pick([0xc3ca84,0xaec790,0xd1d7af]);
      for(const rot of [i,i+Math.PI/2]) crowns.push([p.x,y+h*.75,p.z,3.8,h*1.1,1,tint,rot]);
    }
  }
  // Lighthouse and the marina lie outside the driving surface.
  const lx=253,lz=-66;
  rocks.push([lx,-2,lz,34,12,32,0x8f7a68]);
  for(let j=0;j<5;j++)trunks.push([lx,9+4*j,lz,5.2-.32*j,4.1,5.2-.32*j,j%2?0xd73823:0xfff5df]);
  trunks.push([lx,28.5,lz,4.6,1.4,4.6,0x253e52],[lx,31,lz,2.6,3.8,2.6,0xffda73]);
  cones.push([lx,34.4,lz,4.6,3,4.6,0xb73827,Math.PI/4]);
  // Harbour light: warm lamp visible from the lighthouse bend (T1).
  boxes.push([lx-2.9,6.2,lz,0.7,1.1,0.7,0xffda73],[lx+2.9,6.2,lz,0.7,1.1,0.7,0xffda73]);
  const boatKeys: RealModelKey[] = ['sailboat', 'motorboat', 'fishingBoat', 'motorboat', 'sailboat', 'fishingBoat', 'motorboat', 'sailboat'];
  if (boatKeys.some(k => realModel(k))) {
    const lists = new Map<RealModelKey, RealPlacement[]>();
    boatKeys.forEach((wanted, i) => {
      let key = wanted;
      if (!realModel(key)) key = (['sailboat', 'motorboat', 'fishingBoat'] as RealModelKey[]).find(k => realModel(k)) ?? wanted;
      const proto = realModel(key);
      if (!proto) return;
      const x = -390 + i * 108 + rng.range(-20, 20);
      const z = rng.range(-256, -108);
      const targetLen = key === 'sailboat' ? rng.range(10, 15) : key === 'motorboat' ? rng.range(5.5, 8) : rng.range(6.5, 10);
      const s = targetLen / Math.max(proto.size.z, 0.1);
      const list = lists.get(key) ?? [];
      list.push({
        position: new T.Vector3(x, 0.16 * s, z),
        rotationY: rng.range(-0.55, 0.55) + (i % 3 === 0 ? Math.PI : 0),
        scale: new T.Vector3(s, s, s),
      });
      lists.set(key, list);
    });
    for (const [key, list] of lists) {
      placeRealModel(root, key, list, { name: `real-${key}`, castShadow: true, receiveShadow: true });
    }
  } else {
  for(let i=0;i<19;i++){
    const x=rng.range(-495,495),z=rng.range(-275,-91),s=rng.range(.65,1.65);
    boxes.push([x,.72*s,z,10*s,1.6*s,3*s,0xfdf6e9],[x,7*s,z,.17,14*s,.17,0x293d48]);
    cones.push([x-1.6*s,7.4*s,z,3*s,11.5*s,.22,i%5===0?0xff754f:(i%3?0xfff8ea:0xffd98a)]);
  }
  }
  if(foliage) {
    const crownGeo = new T.PlaneGeometry(1, 1, 4, 4);
    for (const pos of [crownGeo.getAttribute('position')]) {
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        pos.setZ(i, 0.22 * Math.max(0, 1 - Math.abs(x) * 2 - Math.abs(y)));
      }
      pos.needsUpdate = true;
      crownGeo.computeVertexNormals();
    }
    // Roadside and hillside trees share the sea's clock. The wind is a vertex
    // displacement, so the batch count and the instance count do not change.
    const leafMaterial=new T.MeshLambertMaterial({
      map:foliage,alphaTest:.42,side:T.DoubleSide,
    });
    leafMaterial.onBeforeCompile=shader=>{
      shader.uniforms.uWindTime=time;
      shader.vertexShader='uniform float uWindTime;\n'+shader.vertexShader.replace('#include <begin_vertex>',
`#include <begin_vertex>
#ifdef USE_INSTANCING
        float windPhase=instanceMatrix[3].x*.17+instanceMatrix[3].z*.23;
        vec3 windX=instanceMatrix[0].xyz, windY=instanceMatrix[1].xyz, windZ=instanceMatrix[2].xyz;
        float windSx=max(length(windX),.001), windSy=max(length(windY),.001), windSz=max(length(windZ),.001);
#else
        float windPhase=0.;
        vec3 windX=vec3(1.,0.,0.), windY=vec3(0.,1.,0.), windZ=vec3(0.,0.,1.);
        float windSx=1., windSy=1., windSz=1.;
#endif
        // The crown bottom holds still and the top leans; a slow gust wave
        // keeps neighbouring trees out of step. The lean is a WORLD offset
        // in metres: both crossed cards of one tree lean together, and a tall
        // crown bends further than a young one.
        float sway=sin(uWindTime*1.05+windPhase)*.68+sin(uWindTime*2.1+windPhase*1.6)*.32;
        float gust=.6+.4*sin(uWindTime*.27+windPhase*.3);
        float lean=sway*gust*uv.y;
        float windSpan=.022*windSy;
        vec3 windOffset=vec3(lean*windSpan,sin(uWindTime*2.7+windPhase*2.)*.05*uv.y,lean*windSpan*.6);
#ifdef USE_INSTANCING
        transformed+=vec3(dot(windOffset,windX/windSx)/windSx,
          dot(windOffset,windY/windSy)/windSy,
          dot(windOffset,windZ/windSz)/windSz);
#else
        transformed+=windOffset;
#endif`);
    };
    leafMaterial.customProgramCacheKey=()=>'wind-cypress';
    leafMaterial.userData.windUniform=time;
    const trees=batch(crownGeo,crowns,leafMaterial);
    trees.castShadow=true;
    trees.name='coastal-cypress';
  }
  if (cypressList.length) {
    placeRealModel(root, 'cypress', cypressList, { name: 'real-coast-cypress', castShadow: true, receiveShadow: true });
  }
  batch(new T.BoxGeometry(),boxes);
  batch(new T.ConeGeometry(1,1,4),cones);
  batch(new T.CylinderGeometry(.87,1,1,12),trunks);
  batch(new T.IcosahedronGeometry(1,1),rocks);
  return root;
}
