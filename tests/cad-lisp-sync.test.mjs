import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-change-revision'?s+'.ts':s,c)});
const {preferredLispFiles,readLispFiles,readLispSync,lispCsv}=await import('../lib/cad-lisp-sync.ts');
hook.deregister();

const marker='LV610|1|25.480000|4|2|2100|2|1234567.125';
function model(plan='A'){
  const shapes=[];
  function box(layer,x,y,r,t){
    shapes.push({layer,type:'polyline',handle:(shapes.length+1).toString(16),
      ring:[[x,y],[r,y],[r,t],[x,t]],bounds:[x,y,r,t],area:(r-x)*(t-y)});
  }
  box('LV63-EXT',0,0,8000,5000);
  box('LV63-EXT',200,200,7800,4800);
  box('LV63-STAIR',100,3400,300,4900);
  box('LV63-STAIR',3300,3400,3500,4900);
  box('LV63-STAIR',300,4700,3300,4900);
  box('LV63-STAIR',300,3400,1300,3600);
  box('LV63-STAIR',2200,3400,3300,3600);
  box('LV63-WALL',5100,200,5300,2000);
  box('LV63-WALL',5300,1800,6400,2000);
  box('LV63-WALL',7300,1800,7800,2000);
  box('LV64-WINDOW',7800,2600,8000,3800);
  box('LV64-WINDOW',600,0,1500,200);
  box('LV64-WINDOW',600,0,1500,200);
  box('base',100,200,500,600);
  return {name:plan+'.dwg',scope:'model',units:4,total:40,omitted:0,failed:0,shapes,readAt:'2026-07-01T10:00:00Z',
    texts:[{layer:'LV63-NOTE',handle:'AA',text:'LV LAB / 2층 증축 '+plan+'안 / 06-9'},
      {layer:'LV610-SYNC',handle:'AB',text:marker},{layer:'LV610-ROOM',handle:'AC',text:'창고 888.8㎡'}]};
}
test('06-10 reads only matching markers and live geometry, including vertical windows and duplicates',()=>{
  const scan=model();
  const data=readLispSync(scan);
  assert.deepEqual(data,{name:'A.dwg',readAt:scan.readAt,floor:2,plan:'A',storageArea:25.48,roomArea:4,
    windows:2,width:2100,doors:2,duplicates:1,handle:'AB',token:'1234567.125'});
  scan.texts[1].text='LV610|1|25.48|4.0000|2.000|2100.00|2|456';
  assert.equal(readLispSync(scan).token,'456');
});
test('missing, repeated, malformed or stale LVSYNC records and incomplete geometry fail closed',()=>{
  for(const bad of ['',marker+'|x',marker.replace('|1|','|2|'),marker.replace('LV610','lv610'),
    marker.replace('25.480000','2.548e1'),marker.replace('25.480000','25.4800000'),marker.replace('|4|','|4 |'),
    marker.replace('25.480000','25.49'),marker.replace('|4|','|5|'),marker.replace('|2|','|3|'),
    marker.replace('2100','2101'),marker.replace('|2|123','|1|123'),marker.replace('1234567.125','x')]){
    const scan=model();scan.texts[1].text=bad;
    assert.throws(()=>readLispSync(scan),/LVSYNC/);
  }
  for(const f of [s=>s.texts.splice(1,1),s=>s.texts.push({...s.texts[1],handle:'AF'}),
    s=>s.texts[1].layer='other',s=>s.texts[0].text=s.texts[0].text.replace('06-9','06-8'),
    s=>s.scope='selection',s=>s.units=1,s=>s.omitted=1,s=>s.failed=1,s=>s.shapes.splice(7,1)]){
    const scan=model();f(scan);assert.throws(()=>readLispSync(scan));
  }
});
test('preselects matching pairs only, with a single active DWG as fallback',()=>{
  const pick=(active,...names)=>preferredLispFiles({active,documents:names.map(name=>({name}))});
  const a='LV-LAB_Changes_20260101_123456_abcdef01_A.dwg',b=a.replace('_A.','_B.');
  const x='LV610_TEST_20260202_010203_A.dwg',y=x.replace('_A.','_B.');
  assert.deepEqual(pick('',y,a,b,x),[x,y]);
  assert.deepEqual(pick(b,y,x,b,a),[a,b]);
  assert.deepEqual(pick(y,y,a),[y,'']);
  assert.deepEqual(pick('missing.dwg',a),['','']);
});
test('reads serially and only compares distinct alternatives of the same background and floor',async()=>{
  const a=model(),b=model('B');
  const read=(names,fn)=>readLispFiles(names,fn,new AbortController().signal,()=>{});
  const calls=[];
  const fetch=async(name,mode,signal,progress)=>{
    calls.push(name);assert.equal(mode,'model');signal.throwIfAborted();progress(1,2);
    return name===a.name?a:b;
  };
  await assert.rejects(read(['a.dwg','A.dwg'],fetch),/서로 다른/);
  assert.equal(calls.length,0);
  const pair=[b.name,a.name];
  assert.deepEqual((await read(pair,fetch)).map(v=>v.plan),['A','B']);
  assert.deepEqual(calls,pair);
  await assert.rejects(read(['missing.dwg'],fetch),/응답/);
  const heading=b.texts[0].text;
  b.texts[0].text=a.texts[0].text;
  await assert.rejects(read(pair,fetch),/기본평면/);
  b.texts[0].text=heading.replace('2층','3층');
  await assert.rejects(read(pair,fetch),/기본평면/);
  b.texts[0].text=heading;
  b.shapes.at(-1).layer='other';
  await assert.rejects(read(pair,fetch),/기본평면/);
  assert.deepEqual((await read([b.name],fetch)).map(v=>v.plan),['B']);
  const ctrl=new AbortController();
  await assert.rejects(readLispFiles(pair,async()=>{ctrl.abort();return b;},ctrl.signal,()=>{}),{name:'AbortError'});
});
test('CSV preserves Korean labels, numeric quantities and protects spreadsheet fields',()=>{
  const csv=lispCsv([{...readLispSync(model()),name:' =calc,"A".dwg'}]);
  assert(csv.startsWith('\uFEFF'));
  assert(csv.includes('외창 폭 합계(mm)'));
  assert(csv.includes('"\' =calc,""A"".dwg"'));
  assert(csv.includes(',25.48,4,2,2100,2,1,'));
});
