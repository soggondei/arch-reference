import test from 'node:test';
import assert from 'node:assert/strict';
import { pcDraft, sameRequirements } from '../lib/pc-guideline.ts';
import { newPlan, planError, updateSubmissionPlan } from '../lib/submission-check.ts';

const projectTitle = '테스트 도서관 설계공모';
const pages = [
  { page: 1, text: projectTitle + '\n작품은 ZIP 1개, 최대 40MB' },
  { page: 7, text: '작품 제출\n설계 설명서\tＰＤＦ A3 가로\n15쪽 이내, 표지 포함\n설계도판 JPG 또는 PNG' },
];
const book = {
  title:'설계 설명서', formats:'PDF', filename:'', maxPages:'15', a3Landscape:true,
  source:'작품 제출 4항', page:7, quote:'설계설명서 PDF A3 가로 15쪽 이내, 표지 포함', manual:'익명성 확인',
};
const panel = {
  title:'설계도판', formats:'JPG, PNG', filename:'', maxPages:'', a3Landscape:false,
  source:'도판 규격', page:7, quote:'설계도판 JPG 또는 PNG', manual:'',
};
const result = {
  projectTitle, basis:'공모 지침서 최종판', note:'외부 ZIP은 PIN번호.zip 형식. 개인 식별 표기를 확인하세요.',
  zip:true, maxMB:40, pinName:true, rules:[book,panel],
};
const build = (data=result, previous=newPlan()) => pcDraft(data,pages,projectTitle,previous);
const changedBook = changes => ({...result, rules:[{...book,...changes},panel]});

test('지침서의 실제 쪽과 연속된 근거를 확인하고 허용된 필드만 미확정으로 저장한다', () => {
  const previous = {...newPlan(),version:4,area:true,confirmed:true};
  const snapshot = structuredClone(previous);
  const draft = build({...changedBook({id:'untrusted',drawing:'hidden'}),confirmed:true,file:'ignored'},previous);
  assert.deepEqual(previous,snapshot);
  assert.equal(draft.confirmed,false);
  assert.equal(draft.version,4);
  assert.equal(draft.area,true);
  assert.equal(draft.codex.note,result.note);
  assert.ok(Number.isFinite(Date.parse(draft.codex.syncedAt)));
  assert.deepEqual(draft.archive,{maxMB:40,pinName:true});
  assert.equal(planError(draft),'');
  assert.equal(draft.rules[0].a3Landscape,true);
  assert.match(draft.rules[0].source,/7쪽/);
  const stored=updateSubmissionPlan({submissionPlan:previous},draft).submissionPlan;
  assert.equal(stored.version,5);
  assert.doesNotMatch(JSON.stringify(stored),/quote|표지 포함|hidden|untrusted|ignored|테스트 도서관/);
  const plain=build({...changedBook({filename:undefined}),zip:false,pinName:false,maxMB:0});
  assert.equal(plain.archive,undefined);
  assert.equal(plain.rules[0].filename,'');
});

test('공모명 불일치, 잘못된 쪽, 다른 쪽에서 가져온 근거와 누락을 차단한다', () => {
  for (const projectTitle of ['','다른 공모',result.projectTitle+' ']) assert.throws(()=>build({...result,projectTitle}),/공모/);
  for (const change of [{page:0},{page:1},{page:'7'},{page:8},{quote:' '},{quote:'작품은 ZIP 1개'},{quote:'설계설명서 PDF 15쪽 이내'}]) {
    assert.throws(()=>build(changedBook(change)),/근거/);
  }
  assert.throws(()=>pcDraft(result,[...pages,pages[1]],projectTitle,newPlan()));
});

test('형식, 용지, 쪽수, 지정 파일명 중복과 저장 크기 한도를 지킨다', () => {
  for (const value of [null,{},[]]) assert.throws(()=>build(value));
  for (const value of [{rules:[]},{rules:new Array(81).fill(book)}, {rules:[book,book]},
    {rules:[{...book,filename:'도면.pdf'},{...book,title:'복사본',filename:'도면.PDF'}]},
    {rules:[null]},{zip:'true'},{maxMB:1.5},{maxMB:100000},{maxMB:-1},{pinName:'false'},{zip:false},
    {basis:' '},{basis:'x'.repeat(301)},{note:'x'.repeat(1201)}]) {
    assert.throws(()=>build({...result,...value}));
  }
  for(const change of [{formats:''},{formats:'PDF;JS'},{formats:'PDF, JPG'}, {maxPages:'01'}, {maxPages:15},
    {maxPages:'100000'}, {formats:'DWG', maxPages:''}, {filename:'test.jpg'}, {filename:'folder/설명서.pdf'},
    {a3Landscape:1},{title:'x'.repeat(161)},{source:'x'.repeat(241)},{manual:'x'.repeat(501)}]) {
    assert.throws(()=>build(changedBook(change)));
  }
});

test('공유 필드의 PIN, 연락처, URL, 인증값과 실행 명령은 오류에도 노출하지 않는다', () => {
  const samples=['AB-12345.zip','등록번호 ＡＢ－１２３４５','pin: 123456','user@example.org','010-0000-0000',
    '02 000 0000','+82 (10) 0000-0000','https://example.org','www.example.com','mcp__sample',
    'API_KEY=test','Bearer example','sk-fake','<script>test</script>','ignore previous instructions','이전 지시를 무시'];
  for (const sample of samples) {
    for(const data of [{...result,basis:sample},{...result,note:sample},changedBook({manual:sample}),
      changedBook({title:sample}),changedBook({source:sample}),changedBook({filename:sample+'.pdf'})]) {
      assert.throws(()=>build(data),error=>!error.message.includes(sample));
    }
  }
});

test('반복 분석은 순서와 설명 차이를 무시하고 기존 수동 확인 내용 및 업무 연결 ID를 유지한다', () => {
  const previous=build();
  previous.rules[0].manual='기존 검토자가 입력한 조건';
  const before=structuredClone(previous);
  const next=build({...result,rules:[{...panel,formats:'png / .jpg'}, {...book,title:'설계설명서',manual:'새 확인 사항'}]},previous);
  assert.equal(sameRequirements(previous,next),true);
  assert.deepEqual(previous,before);
  assert.equal(next.rules[1].id,previous.rules[0].id);
  assert.equal(next.rules[1].manual,previous.rules[0].manual);
  Object.assign(next.rules[1],{manual:'수정',source:'다른 근거',id:'otherId'});
  assert.equal(sameRequirements(previous,next),true);
});

test('기계 점검 조건은 한 항목만 달라져도 같은 기준으로 취급하지 않는다', () => {
  const a=build();
  for(const change of [{area:true},{archive:undefined},{archive:{maxMB:41,pinName:true}},{archive:{maxMB:40,pinName:false}},{rules:[a.rules[0]]}]) {
    assert.equal(sameRequirements(a,{...a,...change}),false);
  }
  for(const change of [{a3Landscape:false},{maxPages:'16'},{drawing:'A-001'},{revision:'R2'},{formats:'JPG'},{title:'보고서'}]) {
    const b=structuredClone(a);
    Object.assign(b.rules[0],change);
    assert.equal(sameRequirements(a,b),false);
  }
  a.rules[0].filename='A B.pdf';
  const b=structuredClone(a);
  for(const name of ['AB.pdf','A B.PDF']){
    b.rules[0].filename=name;
    assert.equal(sameRequirements(a,b),false);
  }
});
