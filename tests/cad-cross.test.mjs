import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve:(s,c,n)=>n(s.startsWith('./cad-cross-')?s+'.ts':s,c)});
const {crossReview,crossCsv,parseCrossCsv,crossTemplate}=await import('../lib/cad-cross.ts');
hook.deregister();

function scan(name,lines,extra={}){
  return {name,scope:'model',texts:lines.map((text,i)=>({text,handle:(i+16).toString(16),layer:'주기'})),
    shapes:[],units:4,...extra};
}

test('end to end review finds five independent discrepancies with correct deltas and can change tolerance',()=>{
  const a=scan('north.dwg',['1F 평면 층고=3750','2F 평면 X1-X2 간격 5200','2F 평면 기둥 C4 X=600 기준=A1',
    '2F 평면 보 G7 춤 500','2F 평면 창호 AW-3 폭 1400']);
  const b=scan('east.dwg',['1F 단면 GL+0mm','2F 단면 GL+3800mm','2F 단면 X1-X2 간격 5260',
    '2F 단면 기둥 C4 X=610 기준=A1','2F 단면 보 G7 춤 540','2F 상세 창호 AW-3 폭 1430']);
  const result=crossReview([a,b]);
  const deltas=Object.fromEntries(result.rows.filter(r=>r.status==='불일치').map(r=>[r.category,r.delta]));
  assert.deepEqual(deltas,{'층고':50,'축선':60,'기둥':10,'보':40,'창호':30});
  assert.equal(crossReview([a,b],[],30).rows.filter(r=>r.status==='불일치').length,3);
  assert.ok(crossCsv(result).includes('AW-3'));
});
test('unit and partial scan warnings remain visible in export and do not create false pairs',()=>{
  const a=scan('p.dwg',['3F 평면 기둥 C9 X=320 기준=A1'],{units:1});
  const b=scan('d.dwg',['3F 상세 기둥 C9 X=320 기준=A1'],{omitted:2});
  const r=crossReview([a,b]);
  assert.equal(r.rows.length,1);assert.equal(r.rows[0].status,'보류');
  assert.match(crossCsv(r),/INSUNITS/);assert.match(crossCsv(r),/누락/);
  assert.throws(()=>crossReview([a,a]),/중복/);
  assert.throws(()=>crossReview(Array(9).fill(a)),/8개/);
});
test('supplementary CSV resolves a held DWG key without overriding conflicts',()=>{
  const a=scan('p.dwg',['3F 평면 기둥 C9 Y=620 기준=A1']);
  const extra=parseCrossCsv(crossTemplate().trimEnd()+'\ncheck.dwg,S-305,상세,3F,기둥,C9,Y,A1,630,BB,기준 확인');
  assert.equal(crossReview([a],extra).rows[0].delta,10);
  assert.equal(crossReview([],extra).rows[0].status,'보류');
});
