import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {compareRevisions,revisionCsv,writeRevision,revisionDxf}=await import('../lib/cad-multi-revision.ts');
const prev=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),fetcher=globalThis.fetch;
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=> 'a'.repeat(64)}});
after(()=>{
  hook.deregister();globalThis.fetch=fetcher;
  if(prev)Object.defineProperty(globalThis,'localStorage',prev);
  else delete globalThis.localStorage;
});
function scan(revised){
  const shapes=[],openPaths=[],texts=[];
  for(const i of [0,1]){
    const x=30000*i,extra=revised?(i?100:-100):0;
    const id=String(i+1),height=3000+extra;
    texts.push({handle:id+'A',layer:'SYM',text:id+'층 평면도',position:[x,-600]},
      {handle:id+'B',layer:'SYM',text:'사무실',position:[x+500,900]});
    shapes.push({type:'polyline',layer:'ROOM',handle:id+'C',area:4000*height,
      ring:[[x,0],[x+4000,0],[x+4000,height],[x,height]]});
    openPaths.push({layer:'A-WALL',handle:id+'D',points:[[x,height],[x+4000,height]]},
      {layer:'WID',handle:id+'E',points:[[x+100,0],[x+1300+extra,0]]},
      {layer:'EQUIP',handle:id+'F',points:[[x+50,1000+extra],[x+500,1000+extra]]});
    shapes.push({type:'circle',layer:revised?'NEW':'OLD',handle:id+'00',area:Math.PI*90000,circle:[x+1200,1200,300]});
  }
  return {scope:'model',total:14,name:revised?'수정.dwg':'원본.dwg',stamp:(revised?'c':'b').repeat(64),
    texts,shapes,openPaths,units:4,omitted:0,failed:0};
}
const compare=()=>compareRevisions(scan(false),scan(true));
test('two floors keep same-named rooms separate and preserve exact area signs',()=>{
  const report=compare();
  assert.deepEqual(report.floors.map(f=>[f.floor,f.matchedRooms]),[['1F',1],['2F',1]]);
  assert.deepEqual(report.rows.filter(r=>r.kind==='실').map(r=>[r.floor,r.delta]),[['1F','-0.4 ㎡'],['2F','+0.4 ㎡']]);
  for(const f of report.floors)for(const [kind,act] of [['벽체','이동'],['창','변경'],['도형','이동'],['도형','추가'],['도형','삭제']]){
    assert.ok(report.rows.some(r=>r.floor===f.floor&&r.kind===kind&&r.action===act&&r.markable),kind+act);
  }
  assert.match(revisionCsv(report),/^\uFEFF/);
  assert.match(revisionCsv(report),/D01/);
});
test('strict model and unit checks, unsupported sheets and withheld file stamps',()=>{
  const a=scan(false),b=scan(true);
  assert.throws(()=>compareRevisions(a,a));assert.throws(()=>compareRevisions(a,b,-1));
  assert.throws(()=>compareRevisions(a,{...b,units:0}));
  assert.throws(()=>compareRevisions(a,{...b,scope:'selection'}));
  const r=compareRevisions(a,{...b,stamp:undefined});
  assert.ok(r.rows.length&&!r.rows.some(r=>r.markable));
  assert.equal(compareRevisions(a,b,3,'invented').floors.length,0);
});
test('only selected paired marks go to the writer and returned file must match the frozen source pair',async()=>{
  const report=compare();
  const ids=report.rows.filter(r=>r.markable).map(r=>r.id);
  await assert.rejects(writeRevision(report,[]));
  await assert.rejects(writeRevision(report,[ids[0],ids[0]]));
  await assert.rejects(writeRevision({...report},ids));
  let payload;
  const reply=body=>new Response(JSON.stringify(body)+'\n',{headers:{'Content-Type':'application/x-ndjson'}});
  const ok={kind:'revision',name:'LV-LAB_Diff_20270101_121314_abcdef01.dwg',source:report.base,current:report.current,verified:true,count:ids.length};
  globalThis.fetch=async(u,o)=>{payload=JSON.parse(o.body);return reply(ok);};
  assert.equal((await writeRevision(report,ids)).verified,true);
  assert.equal(payload.op,'revisionDwg');assert.equal(payload.plans.length,2);
  for(const [i,p] of payload.plans.entries()){
    assert.deepEqual(p.marks.map(m=>m[0]),ids);
    for(const m of p.marks)assert.equal(m[5].length===0,m[3]===(i?'삭제':'추가'));
  }
  for(const bad of [{verified:false},{name:'../x.dwg'},{source:report.current},{count:0},{kind:'error',code:'stale'}]){
    globalThis.fetch=async()=>reply({...ok,...bad});
    await assert.rejects(writeRevision(report,ids));
  }
});
test('full DXF keeps change ids and omits review graphics from the difference pass',async()=>{
  const a=scan(false),b=scan(false);b.name='사본.dwg';
  b.openPaths.push({handle:'FFFF',layer:'LV615-PIN',points:[[0,0],[1000,300]]});
  assert.equal(compareRevisions(a,b).rows.filter(r=>r.markable).length,0);
  const report=compare(),dxf=await revisionDxf(report);
  assert.match(dxf,/LV616-NEW/);
  for(const r of report.rows.filter(r=>r.markable))assert.ok(dxf.includes('D'+String(r.id).padStart(2,'0')));
});
