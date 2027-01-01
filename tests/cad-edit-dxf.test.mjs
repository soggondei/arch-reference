import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,next)=>next(/^\.\/(building-mesh|design-mass|facade-design)$/.test(s)?s+'.ts':s,c)});
const {exportEditDxf}=await import('../lib/cad-edit-dxf.ts');
const {facadePair}=await import('../lib/facade-series.ts');
hook.deregister();

function sample(pattern='vertical',front=true){
  const level={role:'addition',floor:4,bottom:9.5,top:13.5,openings:[],handles:[],basis:'CAD',
    ring:[[1.25,-5.4],[11.25,-5.4],[11.25,-1],[5,-1],[5,-.9],[1.25,-.9]]};
  const study={count:3,models:[{id:'Before',floors:[]},{id:'A',add:40,floors:[level]},{id:'B',add:41,floors:[level]}]};
  return facadePair(study,{front,corner:0},{finish:'brick',pattern}).designs[0];
}
function read(source){
  assert.ok(/^[\x20-\x7e\r\n]+$/.test(source));
  assert.ok(source.includes('\r\n$INSUNITS\r\n70\r\n4\r\n'));
  assert.ok(source.endsWith('\r\n0\r\nEOF\r\n'));
  const entities=source.split('\r\nENTITIES\r\n')[1].split('\r\n0\r\nENDSEC')[0].split('\r\n');
  const data=[];
  for(let j=0;j<entities.length;j+=2){
    const code=Number(entities[j]),v=entities[j+1];
    if(code===0)data.push({type:v,points:[]});
    const item=data.at(-1);
    if(code===8)item.layer=v;
    if(code===5)item.handle=v;
    if(code===10)item.points.push([Number(v)]);
    if(code===20)item.points.at(-1).push(Number(v));
    if(code===1)item.text=v;
    if(code===70)item.closed=Number(v);
    if(code===90)item.count=Number(v);
  }
  assert.equal(data.length,new Set(data.map(r=>r.handle)).size);
  for(const item of data){
    assert.ok(['LWPOLYLINE','TEXT'].includes(item.type));
    if(item.type==='LWPOLYLINE')assert.equal(item.points.length,item.count);
    assert.ok(item.points.every(p=>p.length===2&&p.every(Number.isFinite)));
  }
  return data;
}

test('after plan retains source mm XY, stepped outline, independent layers and editable elevations',()=>{
  const a=sample(),b=structuredClone(a),old=structuredClone(a);
  const o=b.model.floors[0].openings[0];
  o.a[0]+=.05;o.b[0]-=.05;
  o.section.sill+=.1;o.section.head-=.1;
  b.finish='white';
  b.model.floors[0].basis='source\r\n0\r\nUNTRUSTED';
  o.handle='UNTRUSTED';
  const source=exportEditDxf(a,b),e=read(source);
  assert.equal(source,exportEditDxf(a,b));
  assert.deepEqual(a,old);
  assert.ok(!source.includes('UNTRUSTED'));
  const layer=k=>e.filter(v=>v.layer===k);
  assert.ok(layer('LV-REFERENCE').some(v=>v.points.length===6&&v.points[0][0]===1250&&v.points[0][1]===-5400));
  for(const state of ['OLD','NEW']){
    for(const group of ['PLAN','ELEV']){
      const cuts=layer('LV-'+state+'-'+group);
      assert.equal(cuts.length,5);
      assert.ok(cuts.every(v=>v.closed===1&&v.count===4));
    }
    const notes=layer('LV-'+state+'-NOTE');
    assert.equal(notes.filter(v=>v.text==='W01').length,3);
    assert.equal(notes.filter(v=>v.text==='W05').length,3);
  }
  assert.ok(layer('LV-NEW-NOTE').some(v=>v.text.includes('WHITE RENDER')));
  const plan=layer('LV-NEW-PLAN')[0].points;
  assert.deepEqual(plan[0],[1840,-5400]);
  assert.deepEqual(plan[1],[2660,-5400]);
  const before=layer('LV-OLD-ELEV')[0].points,after=layer('LV-NEW-ELEV')[0].points;
  assert.equal(after[0][1]-before[0][1],100);
  assert.equal(after[2][1]-after[0][1],2440);
  assert.equal(after[1][0]-after[0][0],820);
});

test('a two-face redesign renumbers cuts and emits the correct louver markers',()=>{
  const a=sample('ribbon',false),b=sample('screen',false);
  const data=read(exportEditDxf(a,b));
  const expected=b.model.floors[0].openings.reduce((sum,{a,b})=>
    sum+Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])/.235),0);
  assert.equal(data.filter(r=>r.layer==='LV-OLD-ELEV').length,2);
  assert.equal(data.filter(r=>r.layer==='LV-NEW-ELEV').length,3);
  assert.equal(data.filter(r=>r.layer==='LV-NEW-FINS').length,expected);
  assert.ok(data.filter(r=>r.layer==='LV-NEW-FINS').every(r=>r.points.length===2&&!r.closed));
});

test('unrelated plans, invalid geometry and unexpected labels stop export',()=>{
  const a=sample();
  for(const change of [
    b=>{b.model.id='B';},
    b=>{b.model.floors[0].top+=1;},
    b=>{b.model.floors[0].ring[2][0]+=.2;},
    b=>{b.model.floors[0].openings[0].section.head=Infinity;},
    b=>{b.finish='constructor';}
  ]){
    const b=structuredClone(a);change(b);assert.throws(()=>exportEditDxf(a,b));
  }
});
