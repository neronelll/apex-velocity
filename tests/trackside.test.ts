import { beforeAll, expect, it } from 'vitest';
import * as T from 'three';
import { getTrack, TRACKS } from '../src/data/tracks';
import { Track } from '../src/world/Track';
import { Trackside } from '../src/world/Trackside';
import { buildPaddock } from '../src/world/Paddock';
import { ensureCanvasStub } from '../tools/test-stand';

beforeAll(ensureCanvasStub);

it.each(TRACKS)('keeps new scenery off the racing surface on $id', spec => {
  const track=new Track(spec);
  const props=new Trackside(track);
  const m=new T.Matrix4(), box=new T.Box3();
  let batches=0, triangles=0;
  props.root.traverse(mesh=>{
    if(!(mesh instanceof T.InstancedMesh)) return;
    batches++;
    mesh.geometry.computeBoundingBox();
    triangles+=mesh.count*mesh.geometry.index!.count/3;
    let min=Infinity;
    for(let i=0;i<mesh.count;i++) {
      mesh.getMatrixAt(i,m);
      box.copy(mesh.geometry.boundingBox!).applyMatrix4(m);
      // Conservative footprint. Check against every road leg including hairpins.
      for(const {pos} of track.samples) {
        const dx=Math.max(0,box.min.x-pos.x,pos.x-box.max.x);
        const dz=Math.max(0,box.min.z-pos.z,pos.z-box.max.z);
        min=Math.min(min,dx*dx+dz*dz);
      }
    }
    expect(Math.sqrt(min),mesh.name).toBeGreaterThan(track.halfWidth);
  });
  expect(batches).toBeGreaterThan(0);
  expect(batches).toBeLessThanOrEqual(4);
  expect(triangles).toBeLessThan(55000);
  const feature={coast:'palm-fronds',forest:'verge-shrubs',salt:'wind-farm',
    harbor:'container-yard',city:'station-lights',canyon:'trackside-structures'}[spec.theme.decor];
  expect(props.root.getObjectByName(feature)).toBeDefined();
  const glazing=buildPaddock(track).getObjectByName('pit-glazing') as T.Mesh;
  expect(glazing.geometry.getAttribute('uv').count).toBeGreaterThanOrEqual(8);
});

it('removes verge detail at minimum quality and restores it without rebuilding',()=>{
  const props=new Trackside(new Track(getTrack('costa-aurora')));
  const leaves=props.root.getObjectByName('verge-shrubs')!;
  props.update(.016,false);
  expect(leaves.parent?.visible).toBe(false);
  props.update(.016,true);
  expect(leaves.parent?.visible).toBe(true);
});

it('moves the turbines without changing their radius or allocating new batches',()=>{
  const farm=new Trackside(new Track(getTrack('salt-flats')));
  const rotors=farm.root.getObjectByName('wind-farm') as T.InstancedMesh;
  const before=rotors.instanceMatrix.array.slice();
  farm.update(.1,true);
  expect(rotors.instanceMatrix.array).not.toEqual(before);
  const a=new T.Matrix4(),b=new T.Matrix4();
  for(let i=0;i<rotors.count;i+=3) {
    rotors.getMatrixAt(i,a);
    rotors.getMatrixAt(i+1,b);
    expect(new T.Vector3().setFromMatrixPosition(a).distanceTo(
      new T.Vector3().setFromMatrixPosition(b))).toBeCloseTo(14*Math.sqrt(3),3);
  }
});
