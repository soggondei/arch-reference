import {test} from 'node:test';
import assert from 'node:assert/strict';
import {identifyPlan} from '../lib/cad-plan-source.ts';

// Synthetic fixture. Revised south edge has moved in and the measured
// label in the original wet room is now outside that revised outline.
const outline=[[0,1.5],[12,1.5],[12,7.9],[0,7.9]];
function make(){
  const openPaths=[],texts=[];
  const add=(layer)=>(handle,x1,y1,x2,y2)=>openPaths.push({handle,layer,points:[[x1,y1],[x2,y2]]});
  const wall=add('외벽'),rc=add('기존-RC');
  wall('south',0,0,12,0);wall('east',12,8,12,0);
  wall('base',.3,.3,11.7,.3);wall('side',11.7,.3,11.7,7.7);
  wall('west',8.7,2.3,8.7,.3);wall('back',8.55,.3,8.55,2.45);
  wall('innerL',8.7,2.3,9.4,2.3);wall('innerR',11.7,2.3,10.4,2.3);
  wall('outerL',9.4,2.45,8.55,2.45);wall('outerR',10.4,2.45,11.7,2.45);
  for(const delta of [0,.25]){
    const l=.4+delta,r=5.6-delta,top=7.6-delta,bottom=5+delta;
    rc('cap'+delta,l,top,r,top);rc('left'+delta,l,bottom,l,top);rc('right'+delta,r,bottom,r,top);
    rc('bottomL'+delta,l,bottom,2.4,bottom);rc('bottomR'+delta,3.6,bottom,r,bottom);
  }
  rc('jambA',2.4,5,2.4,5.25);rc('jambB',3.6,5,3.6,5.25);
  const text=(key,x,y)=>texts.push({text:key,position:[x,y],handle:'tag-'+texts.length,layer:'주기'});
  text('화장실',10,1);text('창 고',6,4);text('계단실',3,6);text('3,000 × 2,000',9.9,.7);text('문 개구 1,000',10,2.6);
  text('간이화장실',25,1);text('계단실',24,6);text('창고',25,3);
  const shapes=[1,17].map(x=>({handle:'col'+x,type:'polyline',layer:'대조-기둥',bounds:[x,.3,x+.3,.6],area:.09}));
  return {openPaths,texts,shapes,units:6,failed:0,openPathSkipped:0,omitted:0};
}

test('reads the clear box, two wall thicknesses, door edges and fixed stair in source coordinates',()=>{
  const scan=make(),original=structuredClone(scan);
  const p=identifyPlan(scan,1,outline);
  assert.deepEqual(scan,original);
  assert.deepEqual(p.room,{x0:8.7,y0:.3,x1:11.7,y1:2.3});
  assert.deepEqual(p.door,{x:9.4,width:1});
  assert.deepEqual(p.stair,{x0:.4,y0:5,x1:5.6,y1:7.6});
  assert.deepEqual(p.entry,{x:2.4,width:1.2});
  assert.equal(p.shell,.3);assert.equal(p.t,.15);
  assert.deepEqual(p.columns,[{x0:1,x1:1.3,y0:.3,y1:.6}]);
  for(const item of ['innerL','outerR','jambB','col1','tag-4'])assert.ok(p.handles.includes(item));
  assert.equal(p.handles.includes('col17'),false);
});

test('a millimetre drawing with reversed line directions gives the same physical dimensions',()=>{
  const scan=make(),p=identifyPlan(scan,1,outline);
  scan.units=4;
  const mm=v=>v*1000;
  for(const path of scan.openPaths)path.points=path.points.reverse().map(pt=>pt.map(mm));
  for(const item of scan.texts)item.position=item.position.map(mm);
  for(const s of scan.shapes){s.area*=1e6;s.bounds=s.bounds.map(mm);}
  assert.deepEqual(identifyPlan(scan,.001,outline),p);
  assert.throws(()=>identifyPlan(scan,1,outline));
});

test('unmatched opening faces, notes, stale plans, ambiguous geometry and incomplete scans fail closed',()=>{
  for(const change of [
    d=>d.openPaths.find(p=>p.handle==='innerL').points[1][0]+=.10,
    d=>d.openPaths.find(p=>p.handle==='bottomR0').points[0][0]+=.08,
    d=>d.openPaths.pop(),
    d=>d.openPaths.push({...d.openPaths[6],points:[[8.7,2.3],[11.7,2.3]]}),
    d=>d.texts.push({...d.texts[0]}),
    d=>{d.texts[3].text='2900 x 2000';},
    d=>{d.texts[3].text='30,00 x 2,000';},
    d=>{d.texts[4].text='문 개구 800';},
    d=>{d.failed=2;},d=>{d.omitted=1;},d=>{d.openPathSkipped=1;},
    d=>{d.openPaths=[];},d=>{d.shapes[0].area=.05;}
  ]){
    const scan=make();change(scan);
    assert.throws(()=>identifyPlan(scan,1,outline));
  }
  const scan=make();
  assert.throws(()=>identifyPlan(scan,1,outline.map(([x,y])=>[x+1,y])));
  assert.throws(()=>identifyPlan(scan,0,outline));
});
