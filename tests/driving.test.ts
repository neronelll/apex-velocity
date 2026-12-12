import {describe,it,expect} from 'vitest';
import {Driving,updateDrafts} from '../src/core/Driving';
import {Track} from '../src/world/Track';
import {TRACKS} from '../src/data/tracks';
import {CARS} from '../src/data/cars';
import {Car} from '../src/entities/Car';
import {defaultSettings} from '../src/utils/storage';

describe('driver controls',()=>{
  it('respects manual brake, handbrake, and assist toggles',()=>{
    const tr=new Track(TRACKS[0]), car=new Car(CARS[0],'flat'), d=new Driving(), s=defaultSettings();
    car.placeAt(tr,0,0);
    const input=(changes={})=>d.sample({...Car.idle,...changes},car,tr,s,1/60);
    expect(input().throttle).toBe(1);
    expect(input({brake:.8,boost:true})).toMatchObject({brake:.8,throttle:0,boost:false});
    expect(input({handbrake:true}).throttle).toBe(0);
    s.autoGas=s.steeringAssist=false;
    s.brakeAssist='off';
    expect(input({steer:.6})).toMatchObject({steer:.6,throttle:0,brake:0});
  });
  it('needs a moving, aligned leader and fades consistently',()=>{
    const a=new Car(CARS[0],'flat'),b=new Car(CARS[1],'flat');
    b.position.z=10;
    updateDrafts([a,b],1);
    expect(a.draft).toBe(0);
    a.telemetry.speedKmh=b.telemetry.speedKmh=150;
    for(let i=0;i<30;i++)updateDrafts([a,b],1/30);
    expect(a.draft).toBeGreaterThan(.7);
    expect(b.draft).toBe(0);
    const strength=a.draft;
    a.draft=0;
    for(let i=0;i<120;i++)updateDrafts([a,b],1/120);
    expect(a.draft).toBeCloseTo(strength,6);
    b.position.x=4;
    updateDrafts([a,b],1);
    expect(a.draft).toBeLessThan(.01);
    b.position.x=0; b.yaw=Math.PI;
    updateDrafts([a,b],1);
    expect(a.draft).toBeLessThan(.001);
  });
  for (const spec of TRACKS) it(spec.id+' handles a full lap',()=>{
    const track=new Track(spec),car=new Car(CARS[0],'flat'),drive=new Driving(),settings=defaultSettings();
    car.placeAt(track,0,0);
    let distance=0,braked=false,off=0;
    for(let i=0;i<60*90 && distance<track.length;i++){
      const input=drive.sample(Car.idle,car,track,settings,1/60);
      braked ||= input.brake>.1;
      const prev=car.projection!.along;
      car.update(1/60,input,track);
      const delta=car.projection!.along-prev;
      distance+=delta-track.length*Math.round(delta/track.length);
      if(Math.abs(car.projection!.lateral)>track.halfWidth)off++;
    }
    expect(braked).toBe(true);
    expect(distance).toBeGreaterThanOrEqual(track.length);
    expect(off).toBeLessThan(30);
  });
});
