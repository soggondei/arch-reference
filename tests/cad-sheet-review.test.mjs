import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-sheet-audit'?s+'.ts':s,c)});
const {reviewSheets,encodeSheets,sheetReport}=await import('../lib/cad-sheet-review.ts');
hook.deregister();

const site='가상동 88-8';
function drawing(id,name){
  const texts=['LV LAB ARCHITECTS / '+site,'평면',id].map((text,i)=>({
    text,handle:String(i+1),position:[[0,0],[0,-50],[1000,-50]][i],layer:'title'}));
  return {name,scope:'model',texts,units:4,stamp:'c'.repeat(64),total:4,failed:0,omitted:0,shapes:[],openPaths:[{points:[[1,1],[7,2]]}]};
}
const inputs=[drawing('A-101','floor.dwg'),drawing('A-103','frame.dwg'),drawing('A-205','wall.dwg')];
const basis={address:site,source:inputs[0].name,stamp:inputs[0].stamp,
  frame:{name:inputs[1].name,notes:inputs[1].texts},lower:{name:inputs[2].name,notes:inputs[2].texts}};
const run=(files=inputs,previous,ref,signal=new AbortController().signal)=>reviewSheets(
  basis,ref,async name=>files.find(f=>f.name===name),signal,()=>{},previous);
test('06-8 distinguishes title references from actual sheets, and exports evidence without changing input IDs',async()=>{
  const initial=await run();
  const again=await run(inputs,initial);
  const {audit}=again;
  assert.deepEqual(encodeSheets(audit),{template:1,counts:[10,3,7,0,0,0,0,0,0,3],marks:[128,1,128,1,1,1,1,128,1,1]});
  const report=sheetReport(audit,'기본',site);
  assert.ok(report.some(row=>row.includes('wall.dwg')&&row.includes('A-205')&&row.includes('3')));
  assert.ok(report.some(row=>row.includes('도면 누락')));
  const {audit:custom}=await run(inputs,undefined,[{id:'A-101',revision:'1',title:'다른 도면'}]);
  assert.deepEqual(encodeSheets(custom).marks,[160,256,130,256,256,256,256,130,256,256]);
});
test('changes between review and save, unreadable drawings and stale references stop the write',async()=>{
  const old=await run();
  for(const i of [0,1,2]){
    const bad=structuredClone(inputs);
    bad[i].openPaths[0].points[0][0]++;
    await assert.rejects(run(bad,old),/달라졌/);
    bad[i].omitted=1;
    await assert.rejects(run(bad),/온전히/);
    bad[i].omitted=0;
    if(i===0)bad[i].stamp=undefined;
    else bad[i].texts[0].position[1]++;
    await assert.rejects(run(bad),/다시 대조/);
  }
  await assert.rejects(run(inputs,undefined,undefined,AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(reviewSheets({...basis,source:basis.frame.name},undefined,()=>{},new AbortController().signal,()=>{}),/세 파일/);
});
