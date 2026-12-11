import * as T from 'three';
import { Rng, smoothstep } from '../utils/math';
import type { Track } from './Track';

export function coastHeight(x:number,z:number):number {
  return 7 + 23*smoothstep(42,335,z) + Math.sin(x*.021)*3*smoothstep(80,230,z);
}

// Batch each family of scenery into one draw call, including individual colours.
type Placement = [number,number,number,number,number,number,number,number?];
export function buildCoast(track:Track):T.Group {
  const root = new T.Group();
  const rng = new Rng(90210);
  const boxes:Placement[]=[], cones:Placement[]=[], rocks:Placement[]=[], trunks:Placement[]=[];
  function batch(geometry:T.BufferGeometry,items:Placement[]) {
    const mesh = new T.InstancedMesh(geometry,new T.MeshLambertMaterial(),items.length);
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
  }
  const sea = new T.Mesh(new T.PlaneGeometry(3300,2700),new T.ShaderMaterial({
    vertexShader:`varying vec3 world;
      void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
    fragmentShader:`varying vec3 world;
      void main(){
        vec3 viewDir=normalize(cameraPosition-world);
        float ripples=sin(world.z*3.1+sin(world.x*.67))+sin(world.z*1.6+world.x*.32);
        float shimmer=pow(max(0.,dot(normalize(vec3(.74,.21,-.64)),reflect(-viewDir,normalize(vec3(.02*ripples,1.,.07*ripples))))),52.);
        vec3 water=mix(vec3(.014,.42,.46),vec3(.008,.137,.245),smoothstep(20.,195.,-world.z));
        water+=.012*ripples+vec3(1.,.74,.4)*shimmer;
        gl_FragColor=vec4(mix(water,vec3(.62,.75,.83),smoothstep(200.,1200.,distance(cameraPosition,world))),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  sea.rotation.x=-Math.PI/2;
  root.add(sea);
  const terrain=new T.PlaneGeometry(1560,930,130,93);
  terrain.rotateX(-Math.PI/2);
  terrain.name='shoreline';
  const pos=terrain.getAttribute('position'), colors:number[]=[];
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i)+360;
    const edge=z+43+8*Math.sin(x*.022)+4*Math.cos(x*.07);
    const rise=smoothstep(395,720,z);
    const y=coastHeight(x,z)-5.6-12*(1-smoothstep(-7,12,edge))
      +rise*(105+44*Math.sin(.024*x)+26*Math.cos(.043*z)+rng.range(-8,8));
    pos.setXYZ(i,x,y,z);
    const col=new T.Color(edge<14?0xc99b6a:rise>.48?0x687777:0x7d914e);
    col.multiplyScalar(rng.range(.82,1.1)); colors.push(col.r,col.g,col.b);
  }
  terrain.setAttribute('color',new T.Float32BufferAttribute(colors,3));terrain.computeVertexNormals();
  root.add(new T.Mesh(terrain,new T.MeshLambertMaterial({vertexColors:true})));
  for(let x=-670;x<670;x+=7) {
    const z=-42-8*Math.sin(x*.022)-4*Math.cos(x*.07);
    rocks.push([x,1,z,rng.range(5,12),rng.range(3,6),8,0xc3a17b,rng.range(0,3)]);
  }
  // White villas with terracotta roofs on the far hillside.
  for(let n=0;n<100;n++){
    const x=rng.range(-425,425),z=rng.range(398,503),h=rng.range(5,14);
    const y=coastHeight(x,z)-6+smoothstep(395,720,z)*(105+44*Math.sin(.024*x)+26*Math.cos(.043*z));
    boxes.push([x,y+h/2-3,z,12,h+6,10,rng.pick([0xffefcd,0xffcf97,0xe8c69f])]);
    cones.push([x,y+h+1.6,z,9.5,3.4,8.5,0xa34b2b,Math.PI/4]);
    boxes.push([x,y+h-2.6,z-5.06,9,1.4,.15,0x324656]);
  }
  for(let i=0;i<track.sampleCount;i+=6){
    const sample=track.samples[i];
    for(const side of [-1,1]){
      const p=sample.pos.clone().addScaledVector(sample.right,side*rng.range(20,36));
      if(p.z<16 || rng.chance(.38) || (p.z<60 && Math.abs(p.x)<75)) continue;
      if(track.samples.some((s,j)=>j%4===0 && (s.pos.x-p.x)**2+(s.pos.z-p.z)**2<18**2)) continue;
      const h=rng.range(6,14),y=coastHeight(p.x,p.z)-5.6;
      trunks.push([p.x,y+2,p.z,.41,5,.41,0x654734]);
      rocks.push([p.x,y+h*.6,p.z,1.55,h*.52,1.55,rng.pick([0x154738,0x2b5332,0x385d36])]);
    }
  }
  // Lighthouse and the marina lie outside the driving surface.
  const lx=253,lz=-66;
  rocks.push([lx,-2,lz,25,10,24,0x968275]);
  for(let j=0;j<5;j++)trunks.push([lx,9+4*j,lz,4.6-.32*j,4.1,4.6-.32*j,j%2?0xd73823:0xfff5df]);
  trunks.push([lx,28,lz,4,1,4,0x253e52],[lx,30,lz,2.4,3.6,2.4,0xffda73]);
  cones.push([lx,33,lz,4,3,4,0xb73827,Math.PI/4]);
  for(let i=0;i<19;i++){
    const x=rng.range(-495,495),z=rng.range(-275,-91),s=rng.range(.65,1.65);
    boxes.push([x,.72*s,z,10*s,1.6*s,3*s,0xfdf6e9],[x,7*s,z,.17,14*s,.17,0x293d48]);
    cones.push([x-1.6*s,7.4*s,z,3*s,11.5*s,.22,i%4?0xfff8ea:0xff754f]);
  }
  batch(new T.BoxGeometry(),boxes);
  batch(new T.ConeGeometry(1,1,4),cones);
  batch(new T.CylinderGeometry(.87,1,1,12),trunks);
  batch(new T.IcosahedronGeometry(1,1),rocks);
  return root;
}
