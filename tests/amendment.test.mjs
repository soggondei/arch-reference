import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { newRule, blankInputs, evaluateSubmission, updateSubmissionPlan } from '../lib/submission-check.ts';
import { validAmendment } from '../scripts/pc-codex/analysis.mjs';

// Resolve the application's extensionless TypeScript imports without replacing
// the evidence, persistence or submission-checking implementations.
const hooks=registerHooks({
  resolve(name,context,next){
    if(context.parentURL?.endsWith('/lib/amendment.ts') && ['./pc-guideline','./submission-check'].includes(name))
      return next(name+'.ts',context);
    return next(name,context);
  },
});
const {amendmentBase,compareAmendment}=await import('../lib/amendment.ts');
const compatHooks=registerHooks({resolve(name,context,next){
  if(context.parentURL?.endsWith('/lib/pc-compat.ts')&&['./amendment','./pc-guideline'].includes(name))return next(name+'.ts',context);
  return next(name,context);
}});
const {mergedPages,compatibleComparison}=await import('../lib/pc-compat.ts');
compatHooks.deregister();
hooks.deregister();

const title='별바다시 빛마루 도서관 설계공모';
const now=new Date('2026-07-14T15:30:00.000Z'); // 7월 15일 KST
const qa={
  target:'report',field:'maxPages',before:'12',after:'14',page:1,
  quote:'설계설명서 전체 최대 쪽수를 12쪽에서 14쪽으로 변경합니다. 표지 1쪽, 목차 1쪽, 본문 12쪽입니다.',
};
const correction={
  target:'archive',field:'maxMB',before:'40',after:'35',page:1,
  quote:'제출 ZIP 전체 용량 상한을 40MB에서 35MB로 변경합니다.',
};
function baseline(){
  const report={...newRule('설계설명서','PDF'),id:'report',a3Landscape:true,maxPages:'12',
    source:'제3조 제1항',manual:'표지 1쪽, 목차 1쪽, 본문 10쪽 이내. 담당자 메모는 보존.'};
  const image={...newRule('대표이미지','JPG'),id:'image',source:'제3조 제2항'};
  return {
    version:4,basis:'2026. 7. 1. 공모 지침서',area:false,confirmed:false,
    archive:{maxMB:40,pinName:true},rules:[report,image],
    codex:{note:'기존에 공유한 메모',syncedAt:now.toISOString(),
      pc:{digest:'a'.repeat(64),pages:31,checkedAt:now.toISOString()}},
  };
}
function compare(plan=baseline(),{
  kind='qa',changes=[kind==='qa'?qa:correction],issued=kind==='qa'?'2026-07-12':'2026-07-15',
  digest=(kind==='qa'?'b':'c').repeat(64),compared=true,prefix='',override={},pages,
}={}){
  const result={projectTitle:title,identity:title,kind,issued,changes,disposition:'changes',...override};
  const heading=kind==='qa'?'질의회신\n답변':'정정공고\n정정 후';
  const text=[prefix,title,issued,heading,...changes.map(c=>c.quote)].join('\n');
  return compareAmendment(result,pages??[{page:1,text}],title,plan,digest,compared,now);
}
function save(plan,draft){
  return updateSubmissionPlan({submissionPlan:plan},draft).submissionPlan;
}
function inspect(plan,pages,size){
  const rows=evaluateSubmission(plan,[
    {id:'a',name:'설계설명서.pdf',size:5000,pages,nonA3Landscape:[]},
    {id:'b',name:'대표이미지.jpg',size:4000},
  ],{...blankInputs(),verified:{report:true}},{name:'ZZ-00000.zip',size});
  return Object.fromEntries(rows.map(row=>[row.key,row]));
}

test('질의회신과 정정공고를 순서대로 저장하면 점검기가 최신 PDF 쪽수와 ZIP 용량을 함께 적용한다',()=>{
  const initial=baseline(),snapshot=structuredClone(initial);
  const q=compare(initial);
  assert.deepEqual(q.warnings,[]);
  assert.equal(q.review,false);
  assert.equal(q.sample,false);
  assert.deepEqual(q.quotes,[qa.quote]);
  assert.equal(q.record.baseVersion,4);
  assert.equal(q.record.comparedOriginal,true);
  const v5=save(initial,q.draft);
  assert.equal(v5.version,5);
  assert.equal(v5.rules[0].maxPages,'14');
  assert.equal(v5.rules[0].manual,initial.rules[0].manual.replace('본문 10쪽','본문 12쪽'));
  assert.equal(v5.rules[0].id,initial.rules[0].id);
  assert.deepEqual(v5.rules[1],initial.rules[1]);
  assert.deepEqual(v5.archive,initial.archive);
  assert.match(v5.amendments[0].changes[0].before,/12쪽/);
  assert.match(v5.amendments[0].changes[0].after,/14쪽/);
  const c=compare(v5,{kind:'correction',compared:false});
  assert.deepEqual(c.warnings,[]);
  assert.equal(c.review,false);
  const schedules=[{taskName:'작품 접수'}];
  const data=updateSubmissionPlan({submissionPlan:v5,schedules,scheduleRevision:7},c.draft);
  assert.deepEqual(data.schedules,schedules);
  assert.equal(data.scheduleRevision,7);
  const current=data.submissionPlan;
  assert.equal(current.version,6);
  assert.deepEqual(current.archive,{maxMB:35,pinName:true});
  assert.deepEqual(current.rules,v5.rules);
  assert.deepEqual(current.codex,initial.codex);
  assert.deepEqual(current.amendments.map(a=>[a.kind,a.baseVersion,a.comparedOriginal]),[['qa',4,true],['correction',5,false]]);
  assert.deepEqual(initial,snapshot);
  assert.equal(inspect(initial,14,35000001)['rule-report'].status,'issue');
  assert.equal(inspect(v5,14,35000001).archive.status,'ok');
  const boundary=inspect(current,14,35000000);
  assert.equal(boundary.basis.status,'unknown');
  assert.equal(boundary.archive.status,'ok');
  assert.equal(boundary['rule-report'].status,'ok');
  const over=inspect(current,15,35000001);
  assert.match(over.archive.detail,/35MB 초과/);
  assert.match(over['rule-report'].detail,/1쪽 초과/);
});

test('전송 기준과 저장 이력에서 연락처, 원문 인용, 파일 경로, 등록번호와 인증 정보를 제외한다',()=>{
  const initial=baseline();
  initial.codex.note='담당 s@example.org';
  initial.rules[1].drawing='외부 공개 금지';
  const base=amendmentBase(initial);
  assert.equal(validAmendment({title,pages:[{page:1,text:title+qa.quote}],base}),true);
  assert.doesNotMatch(JSON.stringify(base),/example|공개 금지|note|syncedAt|digest|revision/);
  assert.throws(()=>amendmentBase({...initial,version:0}));
  for(const secret of ['010-0000-0000','s@example.org','ZZ-00000.zip','Bearer example']){
    const unsafe=structuredClone(initial);
    unsafe.rules[0].manual=secret;
    assert.throws(()=>amendmentBase(unsafe),e=>!e.message.includes(secret));
    for(const key of ['quote','before','after']){
      const leak={...qa,[key]:qa[key]+' '+secret};
      assert.throws(()=>compare(initial,{changes:[leak]}),e=>!e.message.includes(secret));
    }
  }
  const {draft,record}=compare(initial);
  record.filename='secret.pdf';
  record.pagesText='private content';
  record.changes[0].quote=qa.quote;
  const saved=save(initial,draft);
  const history=JSON.stringify(saved.amendments);
  assert.doesNotMatch(history,/quote|변경합니다|secret|private|pagesText|filename|example.org/);
  assert.equal(saved.codex.note,initial.codex.note);
});

test('동일 문서와 원 지침서를 재반영하지 않고 공모명·근거 쪽·문구·대상을 검증한다',()=>{
  const plan=baseline();
  const saved=save(plan,compare(plan).draft);
  assert.throws(()=>compare(saved),/이미 대조/);
  assert.throws(()=>compare(plan,{digest:plan.codex.pc.digest}),/이미 대조/);
  for(const override of [
    {projectTitle:'다른 도서관 설계공모'},{identity:'도서관'},{identity:'다른 도서관 설계공모'},
    {kind:'unknown'},{changes:[{...qa,page:2}]},{changes:[{...qa,quote:qa.quote.replace('14쪽','15쪽')}]},
    {changes:[{...qa,target:'missing'}]},{changes:[{...qa,field:'__proto__'}]},
    {changes:Array(81).fill(qa)},
  ]) assert.throws(()=>compare(plan,{override}));
  assert.throws(()=>compare(plan,{pages:[{page:1,text:qa.quote}]}),/공모명/);
  assert.throws(()=>compare(plan,{pages:[{page:2,text:title+qa.quote}]}));
});

test('발행일 누락, 잘못된 날짜, 미래 및 이전 판본과 같은 날의 상충 변경을 보류한다',()=>{
  const plan=baseline();
  for(const issued of ['','2026-02-31','2026-06-30','2026-07-16'])
    assert.equal(compare(plan,{issued}).review,true);
  assert.equal(compare(plan,{override:{issued:'2026-07-11'}}).review,true);
  const latest=save(plan,compare(plan,{kind:'correction'}).draft);
  assert.equal(compare(latest).review,true);
  const another={...correction,before:'35',after:'32',quote:'제출 ZIP 최대 용량을 35MB에서 32MB로 변경합니다.'};
  const simultaneous=compare(latest,{kind:'correction',changes:[another],digest:'d'.repeat(64)});
  assert.equal(simultaneous.review,true);
  assert.match(simultaneous.warnings.join(' '),/같은 발행일/);
});

test('확정본, 수동 기준, 근거가 부족한 기존 수기 쪽수는 자동으로 바꾸지 않는다',()=>{
  const plan=baseline();
  const confirmed={...plan,confirmed:true};
  const preview=compare(confirmed);
  assert.equal(preview.review,true);
  assert.equal(preview.draft.confirmed,false);
  assert.equal(confirmed.confirmed,true);
  assert.equal(confirmed.rules[0].maxPages,'12');
  assert.equal(compare({...plan,codex:undefined}).review,true);
  const partial=compare(plan,{changes:[{...qa,quote:'설계설명서 전체 최대 12쪽에서 14쪽으로 변경합니다.'}]});
  assert.equal(partial.review,true);
  assert.equal(partial.draft.rules[0].manual,plan.rules[0].manual);
});

test('시험 문서는 운영 공유와 분리할 수 있게 식별하고 시험 초안에는 변경 수치를 반영한다',()=>{
  for(const prefix of ['시험용 / 공식 자료 아님','가상 질의회신','연습용','모의 자료']){
    const q=compare(baseline(),{prefix,issued:'2027-01-01'});
    assert.equal(q.sample,true);
    assert.throws(()=>save(baseline(),q.draft),/시험/);
    assert.equal(q.draft.rules[0].maxPages,'14');
    assert.equal(inspect(q.draft,14,1000)['rule-report'].status,'ok');
  }
});

test('이전 연결 프로그램에서 불완전한 분석은 공유 저장을 보류한다',()=>{
  const plan=baseline(), base=amendmentBase(plan);
  const pages=[{page:1,text:[title,'질의회신 2026-07-12','질의 설명서는 몇 쪽입니까?','회신 '+qa.quote].join('\n')}];
  assert.equal(mergedPages(title,base,pages).length,2);
  const model={projectTitle:title,rules:[{title:'설계설명서',maxPages:'14'}]};
  const compared=compatibleComparison(model,pages,title,plan,'d'.repeat(64),true);
  assert.equal(compared.review,true);
  assert.equal(compared.corroborated,true);
  assert.equal(compared.draft.rules[0].maxPages,'14');
  assert.equal(compared.warnings.length,0);
  const bad=[{page:1,text:pages[0].text.replace('변경합니다','변경 가능한가요?')}];
  assert.throws(()=>compatibleComparison(model,bad,title,plan,'c'.repeat(64),true));
});

test('이전 버전은 원본과 문서, 기존 기준, 전체 분석까지 일치하는 단일 변경만 자동 반영한다',()=>{
  const plan=baseline(),digest='e'.repeat(64);
  const pages=[{page:1,text:[title,'정정공고 2026-07-12',correction.quote].join('\n')}];
  const merged={projectTitle:title,rules:amendmentBase(plan).rules,zip:true,maxMB:35,pinName:true};
  const run=(data=merged,doc=pages,origin=true)=>compatibleComparison(data,doc,title,plan,digest,origin);
  const proposed=run();
  assert.equal(proposed.review,false);
  assert.equal(save(plan,proposed.draft).archive.maxMB,35);
  assert.equal(run({...merged,maxMB:40}).review,true);
  assert.equal(run({...merged,pinName:false}).review,true);
  assert.equal(run(merged,pages,false).review,true);
  assert.equal(run(merged,[{page:1,text:pages[0].text+'\n별도 파일도 추가 제출한다.'}]).review,true);
  assert.equal(run(merged,[{page:1,text:'시험용\n'+pages[0].text}]).review,true);
});

test('숫자, 단위, 상한, 변경 방향, 질문과 답변의 구분이 맞아야 자동 반영한다',()=>{
  const plan=baseline();
  plan.rules[0].manual='익명성 확인';
  for(const quote of [
    '설계설명서 전체 최대 114쪽으로 변경합니다.',
    '설계설명서 전체 최대 14MB로 변경합니다.',
    '설계설명서 본문 최대 14쪽으로 변경합니다.',
    '설계설명서 전체 13쪽에서 14쪽으로 변경합니다.',
    '설계설명서 전체 최소 14쪽 이상으로 변경합니다.',
    '설계설명서 전체 14쪽에서 12쪽으로 변경합니다.',
    '설계설명서 전체 최대 14쪽으로 변경 가능한지요?',
    '설계설명서 전체 최대 14쪽으로 변경하지 않습니다.',
  ]){
    const output=compare(plan,{changes:[{...qa,quote}]});
    assert.equal(output.review,true,quote);
  }
  for(const quote of [
    '제출 ZIP 최대 35GB로 변경합니다.', '제출 ZIP 최대 7.35MB로 변경합니다.',
    '제출 ZIP 용량을 40MB에서 35MB 미만으로 변경합니다.', '제출 ZIP 최대 35MB 변경 불허',
  ])assert.equal(compare(plan,{kind:'correction',changes:[{...correction,quote}]}).review,true,quote);
});

test('변경 없음은 검사 조건을 유지하고 새 문서의 대조 기록만 남긴다',()=>{
  const plan=baseline();
  const result=compare(plan,{changes:[],prefix:'기존 제출 기준과 동일합니다.',override:{disposition:'unchanged'}});
  assert.equal(result.review,false);
  assert.deepEqual(result.record.changes,[]);
  const saved=save(plan,result.draft);
  assert.deepEqual(saved.rules,plan.rules);
  assert.deepEqual(saved.archive,plan.archive);
  assert.equal(saved.amendments.length,1);
  for(const options of [
    {changes:[]},{changes:[qa,qa]},{override:{disposition:'review'}},{override:{disposition:'unchanged'}},
    {changes:[{...qa,before:'11'}]},{changes:[{...qa,after:'12'}]},
  ])assert.equal(compare(plan,options).review,true);
});

test('사람이 검토할 추가·삭제·직접 확인 사항은 원래 기준을 보존한다',()=>{
  const plan=baseline();
  const extra={target:'new',field:'add',before:'',after:'면적표|PDF',page:1,quote:'면적표 PDF를 별도 파일로 추가 제출합니다.'};
  const add=compare(plan,{changes:[extra]});
  assert.equal(add.review,true);
  assert.equal(add.draft.rules.at(-1).title,'면적표');
  assert.equal(add.draft.rules.at(-1).formats,'PDF');
  const remove=compare(plan,{changes:[{...extra,target:'image',field:'remove',before:'대표이미지',after:'',quote:'대표이미지 필수 제출 요건을 삭제합니다.'}]});
  assert.equal(remove.review,true);
  assert.deepEqual(remove.draft.rules,plan.rules);
  const note=compare(plan,{changes:[{...extra,target:'report',field:'manual',after:'날인 확인',quote:'설계설명서 제출 시 날인 확인이 필요합니다.'}]});
  assert.equal(note.review,true);
  assert.ok(note.draft.rules[0].manual.startsWith(plan.rules[0].manual));
  assert.match(note.draft.rules[0].manual,/날인 확인/);
  assert.equal(plan.rules.length,2);
});

test('저장 시 이전 탭의 초안, 중복·불완전한 이력과 근거 쪽 범위를 거부하고 기존 이력을 보존한다',()=>{
  const plan=baseline();
  const {record,draft}=compare(plan);
  const saved=save(plan,draft);
  assert.throws(()=>save(saved,draft),/다른 사용자/);
  assert.throws(()=>save(plan,{...draft,confirmed:true}));
  assert.throws(()=>save(saved,{...saved,amendments:[]}));
  assert.throws(()=>save(plan,{...draft,amendments:[record,record]}));
  assert.throws(()=>save(saved,{...saved,amendments:[record,{...record,baseVersion:saved.version}]}));
  for(const bad of [
    {kind:'guide'},{issued:'2026-04-31'},{checkedAt:'잘못된 시각'},{digest:'bad'},{digest:plan.codex.pc.digest},
    {pages:0},{pages:121},{baseVersion:plan.version+1},{comparedOriginal:1},{changes:Array(81).fill(record.changes[0])},
    ...[{page:0},{page:2},{label:' '},{after:''},{after:'가'.repeat(501)}]
      .map(patch=>({changes:[{...record.changes[0],...patch}]})),
  ])assert.throws(()=>save(plan,{...draft,amendments:[{...record,...bad}]}));
  for(const amendments of [undefined,[{...record,digest:'d'.repeat(64),changes:[]}]]){
    const fromOldTab=save(saved,{...saved,amendments});
    assert.deepEqual(fromOldTab.amendments,saved.amendments);
  }
});
