import {it,expect} from 'vitest';
import {Mesh,Vector3,Raycaster,DoubleSide} from 'three';
import {getTrack} from '../src/data/tracks';
import {Track} from '../src/world/Track';
import {buildCoast} from '../src/world/Coast';
import {Car} from '../src/entities/Car';
import {CARS} from '../src/data/cars';
import {Driving} from '../src/core/Driving';
import {defaultSettings} from '../src/utils/storage';

const track=new Track(getTrack('costa-aurora'));
it('keeps the hillside below the road at the centre and both edges',()=>{
  const coast=buildCoast(track);
  const ground=coast.children.find(c=>c instanceof Mesh && c.geometry.name==='shoreline') as Mesh;
  if(Array.isArray(ground.material)) throw new Error("Expected one terrain material");
  ground.material.side=DoubleSide;
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0));
  let clearance=Infinity;
  for(let i=0;i<track.sampleCount;i+=8){
    const s=track.samples[i];
    for(const lane of [-8,0,8]){
      ray.ray.origin.copy(s.pos).addScaledVector(s.right,lane);
      ray.ray.origin.y+=100;
      const hit=ray.intersectObject(ground,false)[0];
      clearance=Math.min(clearance,s.pos.y+track.sectionHeight(lane,s.bank)-hit.point.y);
    }
  }
  expect(clearance).toBeGreaterThan(.4);
  expect(coast.children.length).toBeLessThan(9);
});
function runner(){
 const car=new Car(CARS[0],'flat');
 car.placeAt(track,0,0);
 car.velocity.copy(car.forward()).multiplyScalar(32);
 car.telemetry.speedKmh=115.2;
 return car;
}
it('charges a clean slide and restores grip on release',()=>{
 const car=runner(), drive=new Driving(), settings=defaultSettings();
 const run=(frames:number,drift:boolean)=>{
  for(let i=0;i<frames;i++) car.update(1/60,drive.sample({...Car.idle,steer:drift?.8:0,handbrake:drift},car,track,settings,1/60),track);
 };
 run(24,true);
 expect(car.telemetry.drifting).toBe(true);
 expect(car.boost).toBeGreaterThan(.37);
 expect(car.telemetry.slip).toBeLessThan(.85);
 run(40,false);
 expect(car.telemetry.slip).toBeLessThan(.18);
});
it('reduces coasting losses in the wake even without throttle',()=>{
 const wake=runner(),clear=runner();
 wake.draft=1;
 for(let i=0;i<60;i++) for(const c of [clear,wake])c.update(1/60,Car.idle,track);
 expect(wake.speedKmh).toBeGreaterThan(clear.speedKmh);
});
