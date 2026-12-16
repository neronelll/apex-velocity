import * as T from 'three';
import { Rng } from '../utils/math';
import { Track } from './Track';
import { canopyTexture, cargoTexture, grassBladeTexture, palmLeafTexture } from './Textures';
import { realModelsReady } from './RealAssets';

type Point = [number, number, number];
const up = new T.Vector3(0,1,0);

/** A batch is an instance buffer, not a hierarchy of props per sector. */
class Batch {
  private matrices: T.Matrix4[] = [];
  private colors: T.Color[] = [];
  add(center:T.Vector3, dims:Point, color:number, rotation:T.Quaternion): void {
    this.matrices.push(new T.Matrix4().compose(center,rotation,new T.Vector3(...dims)));
    this.colors.push(new T.Color(color));
  }
  emit(root:T.Group, name:string, geometry:T.BufferGeometry, material:T.Material, shadows=false): void {
    if (!this.matrices.length) {
      geometry.dispose();
      material.dispose();
      return;
    }
    const mesh=new T.InstancedMesh(geometry,material,this.matrices.length);
    mesh.name=name;
    this.matrices.forEach((m,i)=>{
      mesh.setMatrixAt(i,m);
      mesh.setColorAt(i,this.colors[i]);
    });
    mesh.receiveShadow=true;
    mesh.castShadow=shadows;
    root.add(mesh);
  }
}

/** Props are authored in metres, relative to a tangent frame at a single station. */
class Site {
  readonly yaw: T.Quaternion;
  constructor(readonly p:T.Vector3, heading:number, private steel:Batch) {
    this.yaw=new T.Quaternion().setFromAxisAngle(up,heading);
  }
  point(x:number,y:number,z:number):T.Vector3 {
    return new T.Vector3(x,y,z).applyQuaternion(this.yaw).add(this.p);
  }
  box(pos:Point,size:Point,color:number,batch=this.steel):void {
    batch.add(this.point(...pos),size,color,this.yaw);
  }
  beam(a:Point,b:Point,width:number,color:number):void {
    const start=this.point(...a), end=this.point(...b);
    const delta=end.clone().sub(start);
    this.steel.add(start.lerp(end,.5),[width,delta.length(),width],color,
      new T.Quaternion().setFromUnitVectors(up,delta.normalize()));
  }
}

function portCrane(site:Site):void {
  const paint=0xe35b31, cable=0x293443;
  for(const z of [-5,5]) {
    for(const sign of [-1,1]) {
      site.beam([sign*5,-8,z],[sign*3.3,18,z],.81,paint);
      site.box([sign*5,.44,z],[2.3,1.3,4],cable);
      site.beam([sign*3,18,z],[0,30,z],.44,paint);
    }
    site.box([0,17,z],[9,.96,1.1],paint);
    site.beam([-4,6,z],[4,16,z],.27,paint);
    site.beam([4,6,z],[-4,16,z],.27,paint);
  }
  for(const x of [-1.4,1.4]) {
    site.box([x,19,4],[.65,1.35,40],paint);
    for(const z of [-15,12,23]) site.beam([0,30,0],[x,19,z],.105,cable);
    site.beam([x,19,12],[x,10,12],.069,cable);
    site.beam([x,19,15],[x,10,15],.069,cable);
  }
  site.box([0,30,0],[1,.8,11],paint);
  site.box([0,10,13.5],[3.6,.64,5.1],0xffb835);
  site.box([0,19,-13],[4.7,4.2,6],0xefd9bb);
  site.box([0,17,7],[3,3,3.8],0x20384a);
  site.box([0,18.42,7],[3.5,.4,4.3],0xffc550);
}

function marshalPost(site:Site,accent:number):void {
  site.box([0,.27,0],[2.7,1.6,3.5],0x87898a);
  site.box([0,1.2,0],[2.64,.3,3.48],accent);
  site.box([0,2.1,0],[2.46,1.5,3.28],0x274255);
  for(const x of [-1.24,1.24]) for(const z of [-1.65,0,1.65])
    site.box([x,2.15,z],[.09,1.66,.08],0xd0cdc3);
  site.box([0,2.97,0],[3.3,.22,4.1],0xf1ede3);
  site.box([0,3.11,0],[3.32,.11,4.12],accent);
  site.box([.98,3.95,.7],[.04,1.8,.04],0x242832);
}

function crownGeometry():T.BufferGeometry {
  const geo=new T.PlaneGeometry(1,1);
  geo.setAttribute('color',new T.Float32BufferAttribute([1,1,1,.91,.93,.92,.21,.23,.19,.16,.22,.21],3));
  return geo;
}

/** One curved palm leaf with a folded blade and a twist along the stem.
 * The three columns of the plane give the midrib and both leaflet halves. */
function frondGeometry():T.BufferGeometry {
  const geo=new T.PlaneGeometry(1,1,2,6);
  const pos=geo.getAttribute('position');
  for(let i=0;i<pos.count;i++) {
    const t=pos.getY(i)+.5, x=pos.getX(i);
    const arch=.64*Math.sin(Math.PI*t)-.74*t*t;
    // Leaflets fold up from the midrib; the tip curls and rolls.
    const fold=Math.abs(x)*(.30+.42*Math.sin(Math.PI*t))-.18*t*t;
    pos.setXYZ(i,x,arch+fold-.24*Math.abs(x),t+.34*x*t);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Three crossed, alpha-cut grass cards. Base at y=0, top at y=1. */
function grassTuftGeometry():T.BufferGeometry {
  const pos:number[]=[],uv:number[]=[],nor:number[]=[],idx:number[]=[];
  const corners=[[-.5,0],[.5,0],[.5,1],[-.5,1]] as const;
  for(let q=0;q<3;q++){
    const a=q*Math.PI/3, ca=Math.cos(a), sa=Math.sin(a), base=pos.length/3;
    for(const [x,y] of corners){
      pos.push(x*ca,y,-x*sa);
      uv.push(x+.5,y);
      nor.push(sa,0,ca);
    }
    idx.push(base,base+1,base+2,base,base+2,base+3);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setAttribute('normal',new T.Float32BufferAttribute(nor,3));
  geo.setIndex(idx);
  return geo;
}

/** Visible ground height at a station and lateral offset: the verge prism is
 * flat, and outside it the apron falls to the flat ground (TrackBuilder apronY).
 * Plants must stand on THIS surface, not on the road cross-section, or the
 * skirt of a bush lifts off the slope. */
export function tracksideGroundY(track:Track,at:number,lat:number):number {
  const fr=track.frameAt(at);
  const abs=Math.abs(lat);
  const edge=track.halfWidth+Track.KERB_W+Track.VERGE_W;
  if(abs<=edge) return fr.pos.y+track.sectionHeight(lat,fr.bank);
  const rel=track.sectionHeight(edge*Math.sign(lat),fr.bank)-0.02;
  const t=Math.min(1,(abs-edge)/40);
  return fr.pos.y+rel+(-0.62-rel)*t;
}

/** Lowest visible ground under a plant footprint. A flat card over a crest or
 * a bank lifts at one corner first, so the base is set from the lowest ground
 * the card covers. */
export function tracksidePlantGroundY(track:Track,at:number,lat:number,radius:number):number {
  let low=Infinity;
  for(const [da,dl] of [[0,0],[-radius,0],[radius,0],[0,-radius],[0,radius],
    [-radius,-radius],[radius,-radius],[-radius,radius],[radius,radius]] as const){
    low=Math.min(low,tracksideGroundY(track,at+da,lat+dl));
  }
  return low;
}

/** Clear in plan view even if a different leg of a hairpin is at another height. */
export function clearOfRoad(track:Track,p:T.Vector3,radius:number):boolean {
  const r2=(track.barrierOffset+radius+.4)**2;
  return track.samples.every(s=>(s.pos.x-p.x)**2+(s.pos.z-p.z)**2>r2);
}

export class Trackside {
  readonly root=new T.Group();
  private readonly secondary=new T.Group();
  private readonly rotorHubs:T.Vector3[]=[];
  private blades?:T.InstancedMesh;
  private angle=0;
  private readonly brush=new T.Object3D();
  /** Shared wind clock for the grass and palm-frond vertex shaders. */
  private readonly wind={value:0};

  /** Gentle vertex-shader sway. No new instances or vertices, so the batch
   * and triangle budget stays exactly as it was. */
  private windMaterial(material:T.Material,kind:'grass'|'frond'|'shrub'):T.Material {
    const wind=this.wind;
    // The lean is a WORLD offset in metres at the plant top, then turned back
    // into the instance frame. Crossed cards of one bush therefore stay
    // together and lean the same way as the wind, instead of splitting apart.
    const offset=kind==='grass'
      ? 'vec3 windOffset=vec3(lean*.24,0.,lean*.15);'
      : kind==='shrub'
      ? 'vec3 windOffset=vec3(lean*.20,sin(uWindTime*3.1+windPhase*2.2)*.035*uv.y,lean*.12);'
      : 'vec3 windOffset=vec3(lean*.17,lean*.12+sin(uWindTime*4.2+windPhase*3.)*.022*uv.y,0.);';
    // Grounded ambient occlusion: leaves close to the soil sit in shadow, the
    // lit top of the plant keeps its colour. This is what stops a cut-out card
    // from reading as a flat sticker against the verge.
    const aoBase=kind==='shrub'?.44:kind==='grass'?.5:.55;
    material.onBeforeCompile=shader=>{
      shader.uniforms.uWindTime=wind;
      shader.vertexShader='uniform float uWindTime;\nvarying float vPlantHeight;\n'+shader.vertexShader.replace('#include <begin_vertex>',
`#include <begin_vertex>
        vPlantHeight=uv.y;
#ifdef USE_INSTANCING
        float windPhase=instanceMatrix[3].x*.23+instanceMatrix[3].z*.19;
        vec3 windX=instanceMatrix[0].xyz, windY=instanceMatrix[1].xyz, windZ=instanceMatrix[2].xyz;
        float windSx=max(length(windX),.001), windSy=max(length(windY),.001), windSz=max(length(windZ),.001);
#else
        float windPhase=0.;
        vec3 windX=vec3(1.,0.,0.), windY=vec3(0.,1.,0.), windZ=vec3(0.,0.,1.);
        float windSx=1., windSy=1., windSz=1.;
#endif
        float sway=sin(uWindTime*1.25+windPhase)*.7+sin(uWindTime*2.35+windPhase*1.7)*.3;
        float gust=.62+.38*sin(uWindTime*.31+windPhase*.35);
        float lean=sway*gust*uv.y;
        ${offset}
#ifdef USE_INSTANCING
        // Undo the instance rotation and scale: the same world offset for a
        // wide bush and a narrow tuft.
        transformed+=vec3(dot(windOffset,windX/windSx)/windSx,
          dot(windOffset,windY/windSy)/windSy,
          dot(windOffset,windZ/windSz)/windSz);
#else
        transformed+=windOffset;
#endif`);
      shader.fragmentShader='varying float vPlantHeight;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n        diffuseColor.rgb *= mix(${aoBase.toFixed(2)}, 1., smoothstep(0., .72, vPlantHeight));`);
    };
    material.customProgramCacheKey=()=>'wind-'+kind;
    // Dev handle: lets a capture scrub the wind clock without changing the code.
    material.userData.windUniform=wind;
    return material;
  }

  constructor(track:Track) {
    const {decor,night,accentLight}=track.spec.theme;
    const steel=new Batch(), shrubs=new Batch(), cargo=new Batch(), leaves=new Batch(), grass=new Batch();
    const rng=new Rng(319+track.sampleCount);
    // Real glTF plants take over when the asset preload ran; the old card
    // batches are only built on the fallback path (Node tests, failed fetch).
    const realNature=realModelsReady();
    this.root.name='trackside';
    this.secondary.name='roadside-detail';
    this.root.add(this.secondary);
    const station=(at:number,side:number,setback:number,radius:number) => {
      const frame=track.frameAt(at);
      const p=track.positionAt(at,side*(track.barrierOffset+setback));
      if(!clearOfRoad(track,p,radius)) return;
      return new Site(p, Math.atan2(frame.tangent.x,frame.tangent.z), steel);
    };
    const green=decor==='forest'||decor==='coast';
    const onCoast=decor==='coast';
    const canPlant=(at:number,side:number)=> {
      if (at< (onCoast?115:70) || at>track.length-48) return false;
      const d=(at/track.length);
      return !(side>0 && ((d>.44&&d<.5)||(d>.74&&d<.8)));
    };
    const palm=(site:Site)=>{
      const h=rng.range(7.6,13.8), bend=rng.range(-1,1);
      const bark=0x776047;
      for(let j=0;j<4;j++) {
        const node=(t:number):Point=>[bend*t*t,h*t-.38,.28*t];
        site.beam(j===0?[0,-8,0]:node(j/4),node((j+1)/4),.33-.04*j,bark);
      }
      const top=site.point(bend,h-.45,.28);
      // Two rings: an open upper crown and a heavier drooping skirt below it.
      for(let k=0;k<14;k++) {
        const upper=k<7;
        const droop=upper?-.12-rng.range(0,.34):-.66-rng.range(0,.42);
        const yaw=2*Math.PI*k/14+h+rng.range(-.14,.14);
        const roll=rng.range(-.34,.34);
        const rot=new T.Quaternion().setFromEuler(new T.Euler(droop,yaw,roll,'YXZ'));
        leaves.add(top,[1.12,rng.range(1.25,1.95),rng.range(2.35,3.85)],
          rng.pick([0xfff0c4,0xc3e198,0xc7d8ac,0xe4eeab]),rot);
      }
    };
    for(let d=20;d<track.length;d+=7.5) {
      const frame=track.frameAt(d);
      for(const sign of [-1,1]) {
        if(!canPlant(d,sign)) continue;
        const inside=frame.bank*sign<-.052;
        if(green && !inside && !realNature && rng.chance(.76)) {
          const setback=rng.range(3.1,5.8);
          const site=station(d,sign,setback,2.3);
          if(!site) continue;
          // Plant on the surface the player sees, with the skirt buried, so a
          // slope never opens a gap under the bush when the top leans.
          const lat=sign*(track.barrierOffset+setback);
          for(let k=0;k<3;k++){
            const h=rng.range(.65,2.45),w=rng.range(1.5,3.75);
            const ground=tracksidePlantGroundY(track,d,lat,w*.55);
            const center=site.point(rng.range(-.6,.6),h*.39,k*1.6-1.6);
            // Skirt buried below the lowest ground the card covers.
            center.y=ground+h*.5-(.16+.05*h);
            const tint=rng.pick([0xcad894,0xc5d8bb,0xffedb5,0xa0bc95]);
            for(const angle of [0,Math.PI/2]) shrubs.add(center,[w,h,1],tint,
              new T.Quaternion().setFromAxisAngle(up,angle+d));
          }
        }
        if(onCoast && !inside && !realNature && d%30<7.5 && (sign>0 || track.spec.id==='azure-coast')) {
          const site=station(d,sign,10,5);
          if(site) palm(site);
        }
      }
    }
    // A row behind the pit lane breaks up the skyline on the start straight.
    if(onCoast && !realNature) for(let d=-39;d<=132;d+=17) {
      const site=station(d,-1,17,5);
      if(site) palm(site);
    }
    // Verge grass tufts: three crossed cards per tuft, one instanced batch.
    // Kept close behind the barrier so the chase camera sees them above it.
    if(green && !realNature) for(let d=0;d<track.length;d+=3.4) {
      for(const sign of [-1,1]) {
        if(!canPlant(d,sign)) continue;
        const at=d+rng.range(-1.6,1.6);
        const lat=sign*(track.barrierOffset+rng.range(.9,12));
        const p=track.positionAt(at,lat);
        // Tall dry coastal grass: the barrier hides the base, the tips must still
        // rise above it in the chase view, so the band reaches past the barrier.
        const h=rng.range(.95,1.65), w=h*rng.range(.42,.64);
        // Base below the lowest ground the three cards cover. The sink also
        // covers the few millimetres where the apron mesh bends inside a
        // tight corner and the analytic ground is off.
        p.y=tracksidePlantGroundY(track,at,lat,w*.5)-.18;
        grass.add(p,[w,h,w],rng.pick([0xb9cb84,0xa9bf7a,0xcfcf8d,0x93ac72]),
          new T.Quaternion().setFromAxisAngle(up,rng.range(0,Math.PI*2)));
      }
    }
    for(let d=155;d<track.length-72;d+=145) {
      const sign=track.frameAt(d).bank<0 ? -1 : 1;
      const site=station(d,sign,4.4,3);
      if(site && canPlant(d,sign)) marshalPost(site,night ? accentLight : 0xe94e2c);
    }
    if(decor==='harbor') {
      for(let at=0;at<track.length;at+=18) {
        const sign=track.frameAt(at).bank<0?-1:1;
        if(!canPlant(at,sign)) continue;
        const site=station(at,sign,10,7.9);
        if(!site) continue;
        for(let i=0;i<2;i++) {
          const height=rng.int(1,3);
          for(let j=0;j<height;j++) {
            site.box([sign*i*2.7,1.18+2.56*j,0],[2.5,2.51,12],
              rng.pick([0xd15d2a,0x356e93,0x8c3324,0xcfc8ae,0x488a84,0xebae42]),cargo);
          }
        }
      }
      for(const at of [72,282,584,793,1058,1230]){
        const site=station(at,-1,31,25)??station(at,1,31,25);
        if(site) portCrane(site);
      }
    }
    if(decor==='salt') {
      for(let i=0;i<14;i++){
        const a=i/14*Math.PI*2;
        const pole=new T.Vector3(484*Math.sin(a),-3,165+384*Math.cos(a));
        const site=new Site(pole,0,steel);
        site.box([0,31,0],[2.4,63,2.4],0xe9e5db);
        site.box([0,63,0],[3,3,6],0xcccfd3);
        this.rotorHubs.push(site.point(0,63,3.3));
      }
      this.blades=new T.InstancedMesh(new T.BoxGeometry(1.12,28,.58),new T.MeshLambertMaterial({color:0xfaf8f5}),this.rotorHubs.length*3);
      this.blades.name='wind-farm';
      this.blades.instanceMatrix.setUsage(T.DynamicDrawUsage);
      this.blades.frustumCulled=false;
      this.root.add(this.blades);
      this.update(0,true);
    }
    if (decor==='city') {
      // Lit transit shelters and continuous light strips along the outside bends.
      const light=new Batch();
      for(let at=82;at<track.length-48;at+=19) {
        const sign=track.frameAt(at).bank<0?-1:1;
        const site=station(at,sign,5.2,4.6);
        if(!site || !canPlant(at,sign)) continue;
        const tint=(Math.floor(at/100)%2) ? 0x69deff : 0xff527b;
        for (const z of [-3.6,0,3.6]) site.box([0,2.36,z],[.16,4.96,.14],0x4c5868);
        site.box([0,2.65,0],[.12,3.4,7.28],0x18263a);
        site.box([-.86*sign,4.7,0],[2.45,.18,7.6],0x2a3952);
        site.box([-2.11*sign,4.6,0],[.14,.11,7.5],tint,light);
        site.box([-.12*sign,3.6,0],[.07,.06,7.3],0xffe6bd,light);
      }
      light.emit(this.root,'station-lights',new T.BoxGeometry(),new T.MeshBasicMaterial({toneMapped:false}));
    }
    steel.emit(this.root,'trackside-structures',new T.BoxGeometry(),new T.MeshLambertMaterial(),true);
    // Lit, not unlit: the sun and the sky now shape each bush.
    if(green) shrubs.emit(this.secondary,'verge-shrubs',crownGeometry(),this.windMaterial(new T.MeshLambertMaterial({
      map:canopyTexture(),alphaTest:.42,vertexColors:true,side:T.DoubleSide,
    }),'shrub'));
    if(green) grass.emit(this.secondary,'verge-grass',grassTuftGeometry(),this.windMaterial(new T.MeshLambertMaterial({
      map:grassBladeTexture(),alphaTest:.36,side:T.DoubleSide,
    }),'grass'));
    if(onCoast) leaves.emit(this.root,'palm-fronds',frondGeometry(),this.windMaterial(new T.MeshLambertMaterial({
      map:palmLeafTexture(),alphaTest:.38,side:T.DoubleSide,
    }),'frond'),true);
    if(decor==='harbor') cargo.emit(this.root,'container-yard',new T.BoxGeometry(),new T.MeshStandardMaterial({
      map:cargoTexture(),metalness:.22,roughness:.72,
    }),true);
  }

  update(dt:number,detail:boolean):void {
    this.wind.value=(this.wind.value+Math.min(dt,.1))%628.3;
    this.secondary.visible=detail;
    if(!this.blades) return;
    this.angle=(this.angle+Math.min(dt,.1)*.84)%(2*Math.PI);
    for(let i=0;i<this.rotorHubs.length;i++) {
      for(let k=0;k<3;k++) {
        const a=this.angle+i*3.5+k*2*Math.PI/3;
        this.brush.rotation.z=a;
        this.brush.position.copy(this.rotorHubs[i]);
        this.brush.translateY(14);
        this.brush.updateMatrix();
        this.blades.setMatrixAt(3*i+k,this.brush.matrix);
      }
    }
    this.blades.instanceMatrix.needsUpdate=true;
  }
}
