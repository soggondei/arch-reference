import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { newPlan, updateSubmissionPlan } from '../lib/submission-check.ts';

// Isolate the browser's PDF reader and loopback boundary. Exercise the actual
// digest, evidence validation, plan comparison and draft serialization.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.endsWith('/lib/pc-client.ts')) {
      if (name === './guideline-pdf') return {shortCircuit:true,url:'mock:pc-pdf'};
      if (name === './pc-guideline' || name === './submission-check') return next(name+'.ts',context);
    }
    return next(name,context);
  },
  load(url, context, next) {
    if (url !== 'mock:pc-pdf') return next(url,context);
    return {shortCircuit:true,format:'module',source:
      'export const readGuidelinePdf = (file,signal,progress) => file.readFixture(signal,progress);'};
  },
});
const { pcAnalyze } = await import('../lib/pc-client.ts');
hooks.deregister();

const storage = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>'f'.repeat(64)}});
after(()=>{
  if (storage) Object.defineProperty(globalThis,'localStorage',storage);
  else delete globalThis.localStorage;
});

const title='가상 공원 설계공모';
const quote='설계설명서 PDF 15쪽 이내 (표지 포함)';

function fixture(t) {
  const pages=[{page:1,text:title+'\n참가자는 설계 작품 제출 시 아래의 기준을 지켜야 합니다.\n'+quote}];
  const output={
    projectTitle:title,basis:'예제 지침 제1판',note:'제출 전 표지를 점검하세요.',
    zip:false,maxMB:0,pinName:false,
    rules:[{title:'설계설명서',formats:'PDF',filename:'',maxPages:'15',a3Landscape:false,
      source:'제출물 목록',page:1,quote,manual:'익명성 확인'}],
  };
  const doc={pages,warnings:[],close:t.mock.fn()};
  const read=t.mock.fn(async (signal,progress)=>{
    signal.throwIfAborted();
    progress(1,pages.length);
    return doc;
  });
  const send=t.mock.fn(async (url,options)=>{
    assert.equal(new URL(url).hostname,'127.0.0.1');
    assert.equal(new URL(url).pathname,'/v1/analyze');
    assert.equal(options.method,'POST');
    assert.equal(options.credentials,'omit');
    assert.deepEqual(JSON.parse(options.body),{title,pages});
    return Response.json({result:output});
  });
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(new URL(url).pathname==='/v1/status')return Response.json({version:1,amendments:true});
    return send(url,options);
  });
  function run(plan=newPlan(),force=undefined,bytes='synthetic bytes',signal=new AbortController().signal) {
    const file=new File([bytes],'예제.pdf',{type:'application/pdf'});
    file.readFixture=read;
    return pcAnalyze(file,title,plan,signal,()=>{},force);
  }
  async function firstPlan(){
    const first=await run();
    assert.equal(first.kind,'new');
    return updateSubmissionPlan({},first.draft).submissionPlan;
  }
  return {doc,send,read,run,output,firstPlan};
}

test('직접 올린 파일로 미확정 기준을 만들고 같은 내용은 PDF 읽기와 PC 요청 모두 건너뛴다',async t=>{
  const {firstPlan,doc,send,read,run}=fixture(t);
  const plan=await firstPlan();
  assert.equal(plan.confirmed,false);
  assert.equal(plan.version,1);
  assert.equal(plan.rules[0].maxPages,'15');
  assert.match(plan.codex.pc.digest,/^[a-f0-9]{64}$/);
  assert.equal(plan.codex.pc.pages,1);
  assert.doesNotMatch(JSON.stringify(plan),/예제\.pdf|synthetic bytes|표지 포함/);
  assert.equal((await run(plan)).kind,'duplicate');
  assert.equal((await run(plan,false)).kind,'duplicate');
  assert.equal(read.mock.callCount(),1);
  assert.equal(doc.close.mock.callCount(),1);
  assert.equal(send.mock.callCount(),1);
});

test('같은 파일도 명시적으로 재분석하면 대조 이력만 갱신하고 기존 직접 편집을 유지한다',async t=>{
  const {firstPlan,run,send,read,doc}=fixture(t);
  const plan=await firstPlan();
  plan.rules[0].manual='담당자 확인 조건';
  plan.rules[0].source='직접 확인한 근거';
  plan.codex.note='보존할 담당자 메모';
  plan.codex.pc.checkedAt='2020-01-01T00:00:00.000Z';
  const before=structuredClone(plan);
  const again=await run(plan,true);
  assert.equal(again.kind,'matched');
  assert.equal(read.mock.callCount(),2);
  assert.equal(send.mock.callCount(),2);
  assert.equal(doc.close.mock.callCount(),2);
  assert.deepEqual(plan,before);
  const checkedAt=again.draft.codex.pc.checkedAt;
  assert.ok(Date.parse(checkedAt)>Date.parse(plan.codex.pc.checkedAt));
  before.codex.pc.checkedAt=checkedAt;
  assert.deepEqual(again.draft,before);
  const other=await run(plan,false,'different synthetic bytes');
  assert.equal(other.kind,'matched');
  assert.notEqual(other.draft.codex.pc.digest,plan.codex.pc.digest);
  assert.equal(send.mock.callCount(),3);
});

test('강제 재분석도 확정본, 수동 기준, 기계 조건이 달라진 분석은 검토로 보낸다',async t=>{
  const {firstPlan,run,output}=fixture(t);
  const plan=await firstPlan();
  for(const prior of [{...plan,confirmed:true},{...plan,codex:undefined}]){
    const snapshot=structuredClone(prior);
    assert.equal((await run(prior,true)).kind,'review');
    assert.deepEqual(prior,snapshot);
  }
  output.rules[0].maxPages='';
  const changed=await run(plan,true);
  assert.equal(changed.kind,'review');
  assert.equal(changed.draft.rules[0].maxPages,'');
  assert.equal(plan.rules[0].maxPages,'15');
});

test('강제 재분석에도 다른 공모, 조작된 근거, 누락된 쪽은 자동 반영하지 않는다',async t=>{
  const {firstPlan,run,output,doc}=fixture(t);
  const plan=await firstPlan();
  const before=structuredClone(plan);
  output.projectTitle='다른 공모';
  await assert.rejects(run(plan,true),/공모/);
  output.projectTitle=title;
  output.rules[0].quote='설계설명서 PDF 80쪽';
  await assert.rejects(run(plan,true),/근거/);
  output.rules[0].quote=quote;
  doc.pages.push({page:2,text:''});
  const partial=await run(plan,true);
  assert.equal(partial.kind,'review');
  assert.match(partial.why,/2쪽/);
  assert.deepEqual(plan,before);
});

test('취소와 불완전한 본문은 PC 분석 요청 전에 중단한다',async t=>{
  const {run,send,read,doc}=fixture(t);
  await assert.rejects(run(newPlan(),true,'cancel',AbortSignal.abort()),{name:'AbortError'});
  assert.equal(read.mock.callCount(),0);
  doc.warnings.push('일부 페이지를 읽지 못했습니다.');
  await assert.rejects(run(newPlan(),true),/중단/);
  doc.warnings=[];
  doc.pages[0].text='';
  await assert.rejects(run(newPlan(),true),/OCR/);
  assert.equal(doc.close.mock.callCount(),2);
  assert.equal(send.mock.callCount(),0);
});
