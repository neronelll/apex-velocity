import {it,expect,vi,afterEach} from 'vitest';
import {Input} from '../src/core/Input';
afterEach(()=>vi.unstubAllGlobals());
it('keeps a short nitro tap active, respects a second thumb and cancels on brake',()=>{
  const windowTarget=new EventTarget();
  vi.stubGlobal('window',windowTarget);
  const buttons=['boost','left','down'].map(touch=>Object.assign(new EventTarget(),{
    dataset:{touch},classList:{add(){},remove(){},toggle(){}}
  }));
  const input=new Input();
  input.attach({querySelectorAll:()=>buttons} as unknown as HTMLElement);
  const event=(type:string,pointerId:number)=>Object.assign(new Event(type),{pointerId});
  buttons[1].dispatchEvent(event('pointerdown',1));
  const tap=()=>{
    buttons[0].dispatchEvent(event('pointerdown',2));
    windowTarget.dispatchEvent(event('pointerup',2));
  };
  tap();
  for(let i=0;i<42;i++){
    const state=input.sample(1/60);
    expect(state.boost).toBe(true);
    expect(state.steer).toBeGreaterThan(0);
  }
  for(let i=0;i<3;i++)input.sample(1/60);
  expect(input.sample(1/60).boost).toBe(false);
  tap();
  buttons[2].dispatchEvent(event('pointerdown',2));
  expect(input.sample(1/60)).toMatchObject({boost:false,brake:1});
  input.reset();
  expect(input.sample(1/60).boost).toBe(false);
});
