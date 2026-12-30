import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSync } from '../scripts/sync-guideline.mjs';
import { blankInputs, evaluateSubmission, updateSubmissionPlan } from '../lib/submission-check.ts';

const current={id:'proj-a',title:"Example 'test'",ref_type:'entry',kind:null,revision:'9',plan:null};
const input={projectId:'proj-a',title:current.title,baseVersion:0,basis:'공모지침서 1판',note:'정정 대조 전',
  archive:{maxMB:12,pinName:true},rules:[
    {id:'report',title:'보고서',formats:'PDF',maxPages:'6',a3Landscape:true,source:'§4',manual:'익명성'},
    {id:'img',title:'이미지',formats:'JPG',source:'§5'},
  ]};
const result=prepareSync(current,{...input,confirmed:true,privateFiles:['private data']});
const files=[{id:'1',name:'보고서.pdf',size:2900,pages:6,nonA3Landscape:[]},{id:'2',name:'이미지.jpg',size:1050}];
const zip={name:'XY-12345.zip',size:12000000};
const run=(archive,list=files)=>evaluateSubmission(result.plan,list,blankInputs(),archive);
test('Codex results use validated fields only, never mark approved, guard title, revision and previous state',()=>{
  assert.equal(result.plan.confirmed,false);
  assert.equal(result.plan.version,1);
  assert.equal(result.plan.privateFiles,undefined);
  assert.ok(!result.sql.includes(current.title));
  assert.match(result.sql,/scheduleRevision'\) = '9'/);
  assert.match(result.sql,/submissionPlan','null'::jsonb\) = 'null'::jsonb/);
  assert.deepEqual(updateSubmissionPlan({submissionPlan:result.plan},{...result.plan,confirmed:true}).submissionPlan,{...result.plan,version:2,confirmed:true});
  for (const patch of [{kind:'office'},{id:'others'},{title:'other'},{ref_type:'image'},{revision:'1 OR 1=1'}]) {
    assert.throws(()=>prepareSync({...current,...patch},input));
  }
  assert.throws(()=>prepareSync(current,{...input,rules:[{...input.rules[0],source:''}]}));
  assert.throws(()=>prepareSync(current,{...input,archive:{pinName:true,maxMB:-3}}));
});
test('repeating a sync is a no-op, stale versions, removals and protected plans are rejected',()=>{
  const fresh={...current,plan:result.plan,revision:'10'};
  const request={...input,baseVersion:1};
  assert.throws(()=>prepareSync(fresh,input,true));
  assert.equal(prepareSync(fresh,request).sql,null);
  assert.throws(()=>prepareSync(fresh,{...request,note:'amended'}));
  assert.throws(()=>prepareSync(fresh,{...request,rules:input.rules.slice(1)},true));
  assert.throws(()=>prepareSync({...fresh,plan:{...result.plan,confirmed:true}},{...request,note:'new'},true));
  assert.equal(prepareSync(fresh,{...request,note:'new'},true).plan.version,2);
});
test('original archive, decimal MB limit and PIN naming are independent of individual files',()=>{
  assert.equal(run()[1].status,'unknown');
  assert.equal(run(zip)[1].status,'ok');
  assert.equal(run({...zip,size:zip.size+1})[1].status,'issue');
  assert.equal(run({...zip,name:'xy-12345.zip'})[1].status,'issue');
  assert.equal(run(zip,files.slice(0,1)).filter(r=>r.status==='issue').length,2);
  assert.equal(run(zip)[2].status,'unknown');
  assert.match(run(zip)[2].detail,/6쪽 · 전 페이지 A3 가로/);
  const bad=run(zip,[{...files[0],pages:7,nonA3Landscape:[3]},files[1]])[2];
  assert.equal(bad.status,'issue');
  assert.match(bad.detail,/1쪽 초과/);
  assert.match(bad.detail,/A3 가로 불일치 · 3쪽/);
});
