import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hooks=registerHooks({resolve:(s,c,n)=>n(s==='./cad-cross-multilevel'?s+'.ts':s,c)});
const {revisionFloors,revisionAlternatives}=await import('../lib/cad-revision-floors.ts');
hooks.deregister();

function scan(name='기준.dwg'){
  let id=0;
  const handle=()=>(++id).toString(16);
  const data={name,units:4,texts:[],shapes:[],openPaths:[]};
  const text=(text,x,y)=>data.texts.push({text,position:[x,y],handle:handle(),layer:'TEXT'});
  const path=(x,y,w=4000)=>data.openPaths.push({handle:handle(),layer:'WAL',points:[[x,y],[x+w,y]]});
  function sheet(floor,x,y,width=4900,code='A-101'){
    text(code,x+9000,y-2200);
    text(floor+' 평면도',x+8100,y-2200);
    const axis=(value,x,y)=>{
      text(value,x,y);
      data.shapes.push({type:'circle',bounds:[x-200,y-200,x+200,y+200],handle:handle(),layer:'AXIS'});
    };
    axis('X1',x,y+8000);axis('X2',x+width,y+8000);
    axis('Y1',x-2400,y);axis('Y2',x-2400,y+5900);
  }
  return {data,text,path,sheet};
}
test('shared grid sheets match once by axis, unaffected by review table or frame translation',()=>{
  const a=scan(),b=scan();
  a.sheet('2층~3층',0,0);b.sheet('2층~3층',4200,-5000);
  b.text('개정 비교표',100000,-50000); b.path(98000,-50000);
  const {pairs,warnings}=revisionFloors(a.data,b.data);
  assert.deepEqual(pairs.map(v=>[v.floor,v.dx,v.dy]),[['2F+3F',4200,-5000]]);
  assert.ok(pairs[0].after[2]<98000);
  assert.match(warnings.join(' '),/공통/);
});
test('different grid extents hold the floor instead of guessing an offset',()=>{
  const a=scan(),b=scan();
  a.sheet('1층',0,0);b.sheet('1층',0,0,7400);
  assert.equal(revisionFloors(a.data,b.data).pairs.length,0);
});

test('repeated rows require a unique full translation of codes, titles and grid pitches',()=>{
  const a=scan(),b=scan();
  function row(file,y,first='A-101'){
    file.sheet('1층',0,y,4900,first);
    file.sheet('2층',32000,y,4900,'A-102');
  }
  row(a,0);row(b,52000,'A-101B');row(b,13000);
  const r=revisionFloors(a.data,b.data);
  assert.deepEqual(r.pairs.map(p=>[p.floor,p.dy]),[['1F',13000],['2F',13000]]);
  assert.match(r.warnings.join(' '),/A-101B/);
  assert.match(r.pairs[1].basis,/A-102 \(32000, 13000\)/);
  assert.equal(r.pairs[1].after[2]-r.pairs[1].after[0],r.pairs[1].before[2]-r.pairs[1].before[0]);
  assert.deepEqual(revisionFloors(b.data,a.data).pairs.map(p=>p.dy),[-13000,-13000]);
  const options=revisionAlternatives(a.data,b.data);
  assert.equal(options.length,1);assert.match(options[0].label,/A-101B/);
  assert.deepEqual(revisionFloors(a.data,b.data,options[0].key).pairs.map(p=>p.dy),[52000,52000]);
  assert.equal(revisionFloors(a.data,b.data,'unknown').pairs.length,0);
  b.data.texts.find(t=>t.text==='A-101B').text='A-101';
  assert.equal(revisionFloors(a.data,b.data).pairs.length,0);
  assert.equal(revisionFloors(a.data,b.data,options[0].key).pairs.length,0);
});
test('alternate revision flags offset from title and aligns by actual axes, not sheet placement',()=>{
  const a=scan(),b=scan();
  for(const doc of [a,b]){
    doc.sheet('1층',0,0);doc.sheet('2층',32000,0,4900,'A-102');
  }
  b.sheet('1층',50000,10000,4900,'A-101C');
  for(const t of b.data.texts.slice(-6,-4))t.position[0]+=230;
  b.sheet('2층',82230,10000,4900,'A-102');
  const [choice]=revisionAlternatives(a.data,b.data);
  const {pairs,warnings}=revisionFloors(a.data,b.data,choice.key);
  assert.deepEqual(pairs.map(p=>p.dx),[50000,50230]);
  assert.match(warnings.join(' '),/X -230 mm/);
  b.data.texts.find(t=>t.text==='A-101C').text='S-101C';
  assert.equal(revisionAlternatives(a.data,b.data).length,0);
});
test('title and gap partition planar geometry and keep adjacent detail out',()=>{
  const a=scan();
  for(const [i,value] of ['지하1층 평면도','1층 평면도','구조 상세도'].entries()){
    a.text(value,i*10000,0);a.path(i*10000+500,400,8200);
  }
  const {pairs}=revisionFloors(a.data,a.data);
  assert.deepEqual(pairs.map(p=>p.floor),['B1F','1F']);
  assert.ok(pairs[0].before[2]>8700&&pairs[0].before[2]<10500);
  assert.ok(pairs[1].before[2]>18700&&pairs[1].before[2]<20500);
});
test('same WCS by filename is explicit, unknown mixed floors are held',()=>{
  const a=scan('기준_1층.dwg'),b=scan('수정_1F.dwg');a.path(0,0);b.path(90,120);
  const {pairs,warnings}=revisionFloors(a.data,b.data);
  assert.deepEqual(pairs.map(p=>[p.floor,p.dx,p.dy]),[['1F',0,0]]);
  assert.match(warnings.join(' '),/WCS/);
  b.data.name='1층_2층.dwg';
  assert.equal(revisionFloors(a.data,b.data).pairs.length,0);
});
test('moving a title does not move the frame unless other anchors corroborate it',()=>{
  const a=scan(),b=scan();
  a.text('2F PLAN',0,0);b.text('2F PLAN',3000,0);
  a.path(10,5);b.path(3010,5);
  assert.equal(revisionFloors(a.data,b.data).pairs.length,0);
  a.path(55,150);b.path(3055,150);
  assert.equal(revisionFloors(a.data,b.data).pairs[0].dx,3000);
  for(const p of b.data.openPaths)for(const pt of p.points)pt[0]-=3000;
  assert.equal(revisionFloors(a.data,b.data).pairs[0].dx,0);
});
test('duplicate plans, unmatched strata and section level labels do not pair',()=>{
  const a=scan('1층.dwg'),b=scan('수정_1층.dwg');
  a.text('1층 평면도',0,0);a.text('1층 평면도',12000,0);
  b.text('1층 평면도',0,0);b.text('옥상 평면도',12000,0);
  assert.equal(revisionFloors(a.data,b.data).pairs.length,0);
  const c=scan('1층.dwg');c.text('종단면도',0,0);c.text('지상1층',0,2000);
  assert.equal(revisionFloors(c.data,c.data).pairs.length,0);
});
