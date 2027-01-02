import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-plan-source'?s+'.ts':s,c)});
const {readChangeSource}=await import('../lib/cad-change-source.ts');
hook.deregister();

const src={
  room:{x0:3.8,x1:5.8,y0:10.2,y1:11.7},t:.1,shell:.2,door:{x:4.2,width:.85},
  stair:{x0:-3.85,x1:.05,y0:15.15,y1:17.85},entry:{x:-2,width:1},columns:[],handles:[]
};
function frame(handle,x,y,w,h,layer='외창'){
  return {handle,layer,type:'polyline',flat:true,area:w*h,bounds:[x,y,x+w,y+h],
    ring:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]};
}
function sample(){
  const openPaths=[],texts=[];
  const add=layer=>(handle,a,b,c,d)=>openPaths.push({handle,layer,points:[[a,b],[c,d]]});
  const wall=add('외벽'),finish=add('마감'),rc=add('기존-RC');
  wall('bottom',-4,10,6,10);wall('right',6,18,6,10);wall('top',6,18,.2,18);wall('left',-4,10,-4,15);
  wall('south',-3.8,10.2,5.8,10.2);wall('east',5.8,10.2,5.8,17.8);
  wall('north',.2,17.8,5.8,17.8);wall('west',-3.8,15,-3.8,10.2);
  finish('cap',-4,18,.2,18);finish('westFinish',-4,18,-4,15);finish('eastFinish',.2,15,.2,18);
  finish('returnL',-2,15,-2,15.15);finish('returnR',-1,15,-1,15.15);
  finish('splitL',-4,15,-2,15);finish('splitR',.2,15,-1,15);
  for(const d of [0,.2]){
    const l=-3.85+d,r=.05-d,b=15.15+d,t=17.85-d;
    rc('rcN'+d,l,t,r,t);rc('rcW'+d,l,t,l,b);rc('rcE'+d,r,b,r,t);
    rc('rcL'+d,l,b,-2,b);rc('rcR'+d,-1,b,r,b);
  }
  rc('jamb1',-2,15.15,-2,15.35);rc('jamb2',-1,15.15,-1,15.35);
  for(const d of [0,.1]){
    const left=3.8-d,top=11.7+d;
    wall('bath'+d,left,10.2,left,top);
    wall('openingL'+d,left,top,4.2,top);wall('openingR'+d,5.05,top,5.8,top);
  }
  const tag=(text,x,y)=>texts.push({text,layer:'표기',position:[x,y],handle:'T'+texts.length});
  tag('계단실',-2.3,16);tag('창고',1,14);tag('간이화장실',4.7,11);
  tag('2,000 × 1,500 mm',4.7,10.7);tag('문 개구 850',4.7,12);
  return {units:6,scope:'model',failed:0,omitted:0,texts,openPaths,shapes:[
    frame('stair jamb',-2,15.15,.05,.15,'원도-창호'),frame('stair leaf',-1.1,15.3,.05,.9,'원도-창호'),
    frame('furniture',.2,10,1,.2,'창고집기'),frame('translated',25,10,1,.2,'원도-창호')
  ]};
}

test('clear area follows the notch and two jamb returns, separating wet room, walls and threshold',()=>{
  const d=sample(),before=structuredClone(d),r=readChangeSource(d,src);
  assert.deepEqual(d,before);
  assert.deepEqual(r.outer,[[-4,10],[6,10],[6,18],[-4,18]]);
  assert.deepEqual(r.usable,[[-3.8,10.2],[5.8,10.2],[5.8,17.8],[.2,17.8],[.2,15],[-3.8,15]]);
  assert.deepEqual([r.usableArea,r.roomArea,r.storageArea,r.wallArea,r.thresholdArea],[61.76,3,58.4,.275,.085]);
  assert.deepEqual([r.entry,r.door],[src.entry,src.door]);
  for(const name of ['south','east','west','north','splitL','splitR','returnL','returnR','eastFinish','jamb1','openingR0'])
    assert.ok(r.handles.includes(name),name);
  assert.deepEqual(r.windows,[]);assert.match(r.windowNote,/미검출/);
});

test('only unique full-depth frames in this WCS envelope count, in metres or reversed mm',()=>{
  const d=sample();
  d.shapes.push(frame('S',-2,10,1,.2),frame('S2',-2,10,1,.2),frame('E',5.8,14,.2,1),
    frame('W',-4,12,.2,1),frame('N',1,17.8,1,.2),frame('outside',25,10,1,.2));
  const r=readChangeSource(d,src);
  assert.deepEqual(r.windowHandles,['S','E','W','N']);
  assert.equal(r.windows.length,4);
  d.units=4;
  const mm=n=>1000*n;
  for(const p of d.openPaths)p.points=p.points.reverse().map(q=>q.map(mm));
  for(const v of d.shapes){v.area*=1e6;v.bounds=v.bounds.map(mm);v.ring=v.ring.map(q=>q.map(mm));}
  for(const t of d.texts)t.position=t.position.map(mm);
  assert.deepEqual(readChangeSource(d,src),r);
});

test('missing or conflicting boundaries, overlaps, incomplete sources and stale doors fail closed',()=>{
  for(const handle of ['left','south','east','west','north','splitL','splitR','returnR','eastFinish','jamb2','openingR0.1']){
    const d=sample();d.openPaths=d.openPaths.filter(p=>p.handle!==handle);
    assert.throws(()=>readChangeSource(d,src),undefined,handle);
  }
  for(const change of [
    d=>{d.openPaths.push({...d.openPaths.find(p=>p.handle==='north'),handle:'duplicate'});},
    d=>{d.openPaths.find(p=>p.handle==='splitL').points[1][0]-=.1;},
    d=>{d.shapes.push(frame('one',-2,10,1,.2),frame('two',-1.7,10,.9,.2));},
    d=>{d.shapes.push({...frame('one',-2,10,1,.2),area:.04});},
    d=>{d.failed=1;},d=>{d.omitted=1;},d=>{d.openPathSkipped=1;},d=>{d.units=0;},d=>{d.scope='selection';}
  ]){
    const d=sample();change(d);assert.throws(()=>readChangeSource(d,src));
  }
  for(const stale of [{door:{x:3.9,width:.85}},{entry:{x:-2,width:.8}},{t:.3},{room:{...src.room,x0:3.5}}])
    assert.throws(()=>readChangeSource(sample(),{...src,...stale}));
});
