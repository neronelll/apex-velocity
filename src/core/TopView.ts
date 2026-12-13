import type { Car } from '../entities/Car';
import type { Track } from '../world/Track';
import { Color } from 'three';

export function drawTop(ctx: CanvasRenderingContext2D,track: Track|null,focus: Car|null,cars:Car[],menu:boolean){
 const {width:w,height:h}=ctx.canvas;
 ctx.setTransform(1,0,0,1,0,0);
 ctx.fillStyle='#0a1a28';ctx.fillRect(0,0,w,h);
 if(!track||!focus)return;
 const scale=menu?h/24:Math.min(w/36,h/51);
 ctx.translate(w*(menu?.72:.5),h*(menu?.53:.68));
 ctx.scale(-scale,-scale);
 ctx.rotate(focus.yaw+(menu?-.55:0));
 ctx.translate(-focus.position.x,-focus.position.z);
 const road=new Path2D();
 // Only stroke the visible part of the circuit.
 const radius=Math.ceil((Math.hypot(w,h)/scale+track.spec.width)*track.sampleCount/track.length);
 for(let i=-radius;i<=radius;i++){
  const {pos}=track.sampleAt(focus.sampleIndex+i);
  road.lineTo(pos.x,pos.z);
 }
 ctx.lineJoin='round';
 for(const [width,color] of [[5,'#183c50'],[2.5,'#49dadb'],[2,'#192232'],[.45,'#ebeff8'],[0,'#344055']] as const){
  ctx.strokeStyle=color;ctx.lineWidth=track.spec.width+width;ctx.stroke(road);
 }
 ctx.setLineDash([3,5]);ctx.strokeStyle='#8296ac';ctx.lineWidth=.13;ctx.stroke(road);ctx.setLineDash([]);
 for(const car of menu?[focus]:cars){
  ctx.save();ctx.translate(car.position.x,car.position.z);ctx.rotate(-car.yaw);
  const rect=(color:string,x:number,z:number,a:number,b:number)=>{ctx.fillStyle=color;ctx.fillRect(x,z,a,b)};
  rect('#091421',-1.1,-2.27,2.2,4.54);
  rect('#'+new Color(car.spec.bodyColor).getHexString(),-.97,-2.2,1.94,4.4);
  rect('#11243b',-.85,-1.38,1.7,2.52);
  rect('#ffffff66',-.69,-.61,1.38,1.14);
  for(const x of [-.9,.37]){rect('#ecffff',x,1.96,.53,.2);rect('#ff3156',x,-2.2,.53,.19)}
  if(car===focus&&!menu){ctx.fillStyle='#c6ff2e';ctx.beginPath();ctx.moveTo(0,-2.5);ctx.lineTo(-.64,-3.3);ctx.lineTo(.64,-3.3);ctx.fill()}
  ctx.restore();
 }
}
