import {Vector3,PerspectiveCamera,Matrix4} from 'three';
import type {Track} from '../world/Track';
import type {Car} from '../entities/Car';

const hex=(n:number)=>'#'+n.toString(16).padStart(6,'0');
type Face={z:number;fill:string;points:Vector3[]};

// Lightweight perspective renderer for browsers without a WebGL context.
// World coordinates, banking, heading, and the camera come from the race itself.
export function drawCoast(ctx:CanvasRenderingContext2D,track:Track,camera:PerspectiveCamera,cars:Car[]){
  const {width:w,height:h}=ctx.canvas;
  camera.updateMatrixWorld();
  const view=camera.matrixWorldInverse;
  const projection=camera.projectionMatrix;
  const horizon=h*(1-projection.elements[5]*camera.matrixWorld.elements[9]/camera.matrixWorld.elements[5])/2;
  const sky=ctx.createLinearGradient(0,0,0,h*.53);
  sky.addColorStop(0,'#378bcc');sky.addColorStop(.52,'#a5e1ef');sky.addColorStop(1,'#ffdea2');
  ctx.setTransform(1,0,0,1,0,0);
  ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
  const line=Math.max(0,Math.min(h,Number.isFinite(horizon)?horizon:h*.38));
  ctx.fillStyle='#219bab';ctx.fillRect(0,line,w,h-line);
  const heading=Math.atan2(-view.elements[2],-view.elements[10]);
  for(let layer=0;layer<3;layer++){
    ctx.fillStyle=['#a2bbc2','#709cae','#487987'][layer];
    ctx.beginPath();ctx.moveTo(0,line);
    for(let x=0;x<w+10;x+=9){
      const theta=heading-Math.atan((x/w*2-1)/projection.elements[0]);
      const ridge=.5+.2*Math.sin(13*theta+layer)+.12*Math.cos(23*theta)+.06*Math.sin(61*theta+layer);
      const height=(.22-.054*layer)*Math.max(0,Math.cos(theta)+.45);
      ctx.lineTo(x,line-h*height*ridge);
    }
    ctx.lineTo(w,line);ctx.fill();
  }
  ctx.fillStyle='#aae3d655';
  for(let i=0;i<115;i++){
    const u=((i*43.1+heading*190)%w+w)%w;
    ctx.fillRect(u,line+1+(i*137)%76,5+i%18,1);
  }
  const faces:Face[]=[];
  let layer=0;
  function face(fill:string,...vertices:Vector3[]){
    let points=vertices.map(v=>v.applyMatrix4(view));
    if(points.every(p=>p.z>=-.45))return;
    if(points.some(p=>p.z>=-.45)){
      const cut:Vector3[]=[];
      for(let i=0;i<points.length;i++){
        const a=points[i],b=points[(i+1)%points.length];
        if(a.z<-.45)cut.push(a);
        if((a.z<-.45)!==(b.z<-.45))cut.push(a.clone().lerp(b,(-.45-a.z)/(b.z-a.z)));
      }
      points=cut;
    }
    const z=points.reduce((s,p)=>s-p.z,0)/points.length;
    for(const v of points)v.applyMatrix4(projection);
    if(points.every(p=>p.x>1)||points.every(p=>p.x< -1)||points.every(p=>p.y>1)||points.every(p=>p.y< -1))return;
    faces.push({z:z-layer*2000,fill,points});
  }

  const origin=camera.position;
  const up=new Vector3(0,1,0);
  const step=3;
  const begin=track.project(origin,cars[0]?.sampleIndex).index;
  function paint(){
    faces.sort((a,b)=>b.z-a.z);
    ctx.lineWidth=.9;
    for(const f of faces){
      ctx.beginPath();
      for(const v of f.points)ctx.lineTo(w*(v.x+1)/2,h*(1-v.y)/2);
      ctx.closePath();ctx.fillStyle=ctx.strokeStyle=f.fill;ctx.fill();ctx.stroke();
    }
    faces.length=0;
  }
  for(let i=-15;i<195;i+=step){
    const a=track.sampleAt(begin+i),b=track.sampleAt(begin+i+step);
    const point=(s:typeof a,l:number,y=0)=>s.pos.clone().addScaledVector(s.right,l)
      .addScaledVector(up,track.sectionHeight(l,s.bank)+y);
    const strip=(left:number,right:number,color:string,y=0)=>
      face(color,point(a,left,y),point(a,right,y),point(b,right,y),point(b,left,y));
    const W=track.halfWidth;
    layer=1;
    strip(-W,W,'#424857');
    for(const sign of [-1,1])strip(sign*(W-.22),sign*(W-.1),'#fff7dd',.015);
    for(const side of [-1,1]){
      const outside=side*(W+1);
      const stripe=Math.floor(a.dist/6)%2===0;
      layer=1;
      strip(side*W,outside,stripe?'#fb5134':'#fff4dd');
      layer=0;
      strip(outside,side*27,'#91a765');
      layer=2;
      face('#c7b9a2',point(a,outside),point(b,outside),point(b,outside,1),point(a,outside,1));
      if(Math.floor(a.dist/5)%3===0 && a.pos.z>25) {
        const base=point(a,side*16);
        face('#175445',base.clone().addScaledVector(a.tangent,-1.7),base.clone().addScaledVector(up,10),base.clone().addScaledVector(a.tangent,1.7));
      }
    }
    layer=1.5;
    if(Math.floor(a.dist/7)%2===0)strip(-.09,.09,'#fef5da',.02);
  }
  paint();
  // Draw complete vehicles far-to-near, after the road. Otherwise long road
  // segments overwrite parts of the body when their centroids pass the camera.
  const sorted=cars.slice().sort((a,b)=>b.position.distanceToSquared(origin)-a.position.distanceToSquared(origin));
  for(const car of sorted){
    if(car.position.distanceToSquared(origin)>240**2)continue;
    const transform=new Matrix4().compose(car.position,car.group.quaternion,car.group.scale);
    const p=(x:number,y:number,z:number)=>new Vector3(x,y,z).applyMatrix4(transform);
    const body=hex(car.spec.bodyColor);
    const flank=hex((car.spec.bodyColor>>1)&0x7f7f7f);
    layer=0;
    const panel=(z:number,x:number,y:number,X:number,Y:number,c:string)=>
      face(c,p(x,y,z),p(X,y,z),p(X,Y,z),p(x,Y,z));
    face('#192331',p(-1.12,.06,-2.36),p(1.12,.06,-2.36),p(1.12,.06,2.2),p(-1.12,.06,2.2));
    layer=1;
    face(body,p(-1,.85,-2.15),p(1,.85,-2.15),p(1,.85,2.15),p(-1,.85,2.15));
    face('#203545',p(-.89,.86,-1.6),p(.89,.86,-1.6),p(.73,1.35,-.65),p(-.73,1.35,-.65));
    face(body,p(-.73,1.35,-.65),p(.73,1.35,-.65),p(.73,1.35,.72),p(-.73,1.35,.72));
    face('#203545',p(-.73,1.35,.72),p(.73,1.35,.72),p(.91,.85,1.65),p(-.91,.85,1.65));
    panel(-2.15,-1,.19,1,.85,body);
    panel(-2.17,-.94,.26,.94,.52,'#14222d');
    panel(-2.19,-.28,.35,.28,.5,'#dae4ed');
    for(const s of [-1,1]){
      face(flank,p(s,.2,-2.14),p(s,.85,-2.14),p(s,.85,2.14),p(s,.2,2.14));
      face('#25465a',p(s*.94,.85,-1.6),p(s*.73,1.35,-.65),p(s*.73,1.35,.72),p(s*.94,.85,1.6));
      for(const axle of [-1.4,1.45]){
        const tyre:Vector3[]=[],rim:Vector3[]=[];
        for(let i=0;i<12;i++){
          const a=i*Math.PI/6;
          tyre.push(p(s*1.03,.36+.37*Math.sin(a),axle+.37*Math.cos(a)));
          rim.push(p(s*1.04,.36+.21*Math.sin(a),axle+.21*Math.cos(a)));
        }
        if((origin.x-car.position.x)*Math.cos(car.yaw)*s-(origin.z-car.position.z)*Math.sin(car.yaw)*s>1){
          layer=2;face('#111827',...tyre);layer=3;face('#8091a6',...rim);layer=1;
        }
      }
      panel(-2.16,s*.68,.05,s*.97,.32,'#10151f');
      panel(-2.19,s*.36,.6,s*.94,.76,car.telemetry.brake>.03?'#ff4924':'#a41832');
      if(car.telemetry.boostActive)face('#70faff',p(s*.6,.22,-2.2),p(s*.35,.22,-2.2),p(s*.5,.12,-3.6));
    }
    paint();
  }
}
