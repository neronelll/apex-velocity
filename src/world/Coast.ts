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
      +rise*(185+70*Math.sin(.024*x)+46*Math.cos(.043*z)+rng.range(-10,10));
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
    const y=coastHeight(x,z)-6+smoothstep(395,720,z)*(185+70*Math.sin(.024*x)+46*Math.cos(.043*z));
    boxes.push([x,y+h/2-3,z,12,h+6,10,rng.pick([0xffefcd,0xffcf97,0xe8c69f])]);
    cones.push([x,y+h+1.6,z,9.5,3.4,8.5,0xa34b2b,Math.PI/4]);
    boxes.push([x,y+h-2.6,z-5.06,9,1.4,.15,0x324656]);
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
      const h=rng.range(6,14),y=coastHeight(p.x,p.z)-5.6;
      // Planted on the terrain surface: trunk base at ground, canopy on top.
      trunks.push([p.x,y+2.5,p.z,.41,5,.41,0x654734]);
      rocks.push([p.x,y+h*.75,p.z,1.6,h*.55,1.6,rng.pick([0x17543c,0x2b6534,0x385d36])]);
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
  for(let i=0;i<19;i++){
    const x=rng.range(-495,495),z=rng.range(-275,-91),s=rng.range(.65,1.65);
    boxes.push([x,.72*s,z,10*s,1.6*s,3*s,0xfdf6e9],[x,7*s,z,.17,14*s,.17,0x293d48]);
    cones.push([x-1.6*s,7.4*s,z,3*s,11.5*s,.22,i%5===0?0xff754f:(i%3?0xfff8ea:0xffd98a)]);
  }
  batch(new T.BoxGeometry(),boxes);
  batch(new T.ConeGeometry(1,1,4),cones);
  batch(new T.CylinderGeometry(.87,1,1,12),trunks);
  batch(new T.IcosahedronGeometry(1,1),rocks);
  return root;
}
