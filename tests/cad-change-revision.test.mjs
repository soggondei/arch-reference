import test from 'node:test';
import assert from 'node:assert/strict';
import {readChangeRevision} from '../lib/cad-change-revision.ts';

const title='LV LAB   /   3층 증축 B안   /   06-9';
function fixture(){
  const shapes=[];
  function box(layer,x,y,u,v){
    shapes.push({layer,type:'polyline',handle:(shapes.length+1).toString(16),
      ring:[[x,y],[u,y],[u,v],[x,v]],bounds:[x,y,u,v],area:(u-x)*(v-y)});
  }
  box('LV63-EXT',0,0,10000,6000);
  box('LV63-EXT',200,200,9800,5800);
  box('LV63-WALL',6300,200,6500,2200);
  box('LV63-WALL',6500,2000,7800,2200);
  box('LV63-WALL',8700,2000,9800,2200);
  box('LV63-STAIR',100,4300,300,5900);
  box('LV63-STAIR',4800,4300,5000,5900);
  box('LV63-STAIR',300,5700,4800,5900);
  box('LV63-STAIR',300,4300,2500,4500);
  box('LV63-STAIR',3400,4300,4800,4500);
  box('LV64-WINDOW',9800,3000,10000,4200);
  box('LV64-WINDOW',700,0,1600,200);
  box('기준-창호',3000,1000,3300,1300);
  return {name:'copy.dwg',scope:'model',units:4,total:100,omitted:0,failed:0,shapes,
    texts:[{layer:'LV63-NOTE',handle:'F1',text:title},{layer:'LV63-NOTE',handle:'F2',text:'창고  999 m²'}],
    openPaths:[{layer:'LV64-WINDOW',handle:'F3',points:[[700,100],[1600,100]]}]};
}
test('06-9 reads closed plan geometry and both wall gaps without needing printed areas or an open door leaf',()=>{
  const input=fixture(),before=structuredClone(input);
  const p=readChangeRevision(input);
  assert.deepEqual(input,before);
  assert.deepEqual([p.stage,p.floor,p.plan],['06-9',3,'B']);
  assert.deepEqual(p.room,{x0:6.5,y0:.2,x1:9.8,y1:2});
  assert.deepEqual(p.stair,{x0:.1,y0:4.3,x1:5,y1:5.9});
  assert.deepEqual(p.door,{x:7.8,width:.9});
  assert.deepEqual(p.entry,{x:2.5,width:.9});
  assert.deepEqual([p.roomArea,p.wallArea,p.thresholdArea,p.storageArea,p.usableArea],[5.94,.88,.18,39.56,46.56]);
  assert.deepEqual(p.windows,[{x0:.7,y0:0,x1:1.6,y1:.2},{x0:9.8,y0:3,x1:10,y1:4.2}]);
  assert.deepEqual(p.windowHandles,['c','b']);
  assert.equal(p.duplicates,0);
  assert.ok(!p.handles.includes('d')&&!p.handles.includes('F3'));
});
test('legacy English heading, arbitrary order, reversed winding and coincident windows',()=>{
  const d=fixture();
  d.texts[0].text='LV LAB  /  5F   /   PLAN A    /    06-4';
  d.shapes.push({...structuredClone(d.shapes[10]),handle:'B1'});
  d.shapes.reverse();
  for(const s of d.shapes){
    s.ring.reverse();
    s.ring.push(s.ring.shift());
  }
  const p=readChangeRevision(d);
  assert.deepEqual([p.stage,p.plan,p.floor,p.duplicates,p.windows.length],['06-4','A',5,1,2]);
  assert.equal(p.windowHandles[1],'B1');
  assert.equal(p.storageArea,39.56);
});
test('a changed jamb, measured partition and storage area are recalculated from the wall edges',()=>{
  const d=fixture();
  const move=(row,side,dx)=>{
    const s=d.shapes[row],x=s.bounds[side];
    s.bounds[side]+=dx;
    for(const point of s.ring)if(point[0]===x)point[0]+=dx;
    s.area=(s.bounds[2]-s.bounds[0])*(s.bounds[3]-s.bounds[1]);
  };
  move(2,0,-200);move(2,2,-200);move(3,0,-200);move(3,2,100);move(4,0,100);
  const p=readChangeRevision(d);
  assert.deepEqual(p.door,{x:7.9,width:.9});
  assert.deepEqual([p.roomArea,p.wallArea,p.storageArea],[6.3,.92,39.16]);
});
test('a stepped north wall is integrated by strips and its overlap with the stair is subtracted once',()=>{
  const d=fixture();
  const [outer,inner]=d.shapes;
  outer.ring=[[0,0],[10000,0],[10000,5800],[6000,5800],[6000,6000],[0,6000]];
  outer.area=59200000;
  inner.ring=[[200,200],[9800,200],[9800,5600],[5800,5600],[5800,5800],[200,5800]];
  inner.area=52960000;
  const p=readChangeRevision(d);
  assert.equal(p.outer.length,6);
  assert.equal(p.usableArea,45.76);
  assert.equal(p.storageArea,38.76);
  inner.ring[2][1]=inner.ring[3][1]=5700;
  inner.area=53360000;
  assert.throws(()=>readChangeRevision(d),/안쪽 경계/);
});
test('unusable captures, ambiguous titles, broken polygons, incomplete or non-facade windows fail closed',()=>{
  for(const mutate of [
    d=>d.units=6,d=>d.scope='selection',d=>d.omitted=1,d=>d.failed=1,d=>d.openPathSkipped=1,
    d=>d.texts[0].text=title.replace('06-9','06-3'),d=>d.texts[0].text=title.replace('3층','701층'),
    d=>d.texts.push({...d.texts[0],handle:'FF'}),d=>d.shapes[0].ring[0][0]=Infinity,
    d=>d.shapes[1].ring[1][1]+=1,d=>d.shapes[1].area*=.8,d=>d.shapes.splice(2,1),
    d=>d.shapes[6].type='hatch',d=>d.shapes[7].ring.pop(),d=>d.shapes.splice(10,2),
    d=>d.shapes[10].handle=d.shapes[1].handle,d=>d.shapes[12].layer='LV64-WINDOW',
    d=>d.shapes.push({...d.shapes[11],handle:'F6',bounds:[800,0,1700,200],
      ring:[[800,0],[1700,0],[1700,200],[800,200]]}),
  ]){
    const d=fixture();mutate(d);
    assert.throws(()=>readChangeRevision(d),/수정 도면/,String(mutate));
  }
});
