import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankInputs, evaluateSubmission, extension, formatsOf, newPlan, newRule,
  planError, ruleError, suggestions, updateSubmissionPlan,
} from '../lib/submission-check.ts';

const book = { ...newRule('설계설명서', 'PDF'), id:'book', maxPages:'15', source:'지침 8쪽' };
const planDrawing = { ...newRule('평면도', 'PDF'), id:'floor', drawing:'A-101', revision:'R2' };
const original = { ...newRule('편집용 원본', 'DWG'), id:'cad', filename:'원본.dwg', source:'지침 9쪽' };
const plan = (...rules) => ({ ...newPlan(), rules, confirmed:true, basis:'지침 2판 · 질의회신 반영' });
const file = (id, name, extra = {}) => ({ id, name, size:500, ...extra });
const pdf = file('doc','설계설명서.pdf',{ pages:15 });
const check = (rules, files, input = {}) => evaluateSubmission(rules, files, { ...blankInputs(), ...input });
const areas = { drawingArea:'2,030', reportArea:'2030', drawingSource:'A-001', reportSource:'설명서 3쪽' };

test('가상 공모 초안 → 1차 수정본 → 2차 수정본의 재확인 항목은 4 → 1 → 0건', () => {
  const rules = { ...plan(book, planDrawing, original), area:true };
  const draft = [
    { ...pdf, pages:17 },
    file('d1','A-101_R1.pdf',{ pages:1 }),
  ];
  const revised = [
    pdf,
    file('d2','A-101_R2.pdf',{ pages:1 }),
    file('o2','원본.dwg'),
  ];
  const discrepancy = { ...areas, reportArea:'2050' };
  const issues = (files, input) => check(rules,files,input).filter(row=>row.status!=='ok');
  const first = issues(draft, discrepancy);
  assert.equal(first.length, 4);
  assert.ok(first.every(row=>row.status==='issue'));
  assert.match(first[0].detail,/2쪽 초과/);
  assert.match(first[1].detail,/R2/);
  assert.match(first[2].detail,/누락/);
  assert.match(first[3].detail,/20㎡/);
  assert.deepEqual(issues(revised,discrepancy).map(row=>row.key),['area']);
  assert.deepEqual(issues(revised,areas),[]);
});

test('지침 미확정, 근거 누락, 수동 검토 미완료, PDF 미확인은 모두 미확인으로 남긴다', () => {
  const rules = plan({ ...book, manual:'익명 표기 확인' });
  const verified = { verified:{book:true} };
  assert.equal(check(newPlan(),[])[0].status,'unknown');
  for (const change of [{ confirmed:false },{ basis:'' }]) {
    assert.equal(check({ ...rules,...change },[pdf],verified).find(r=>r.key==='basis').status,'unknown');
  }
  assert.equal(check(rules,[pdf])[0].status,'unknown');
  assert.equal(check(rules,[pdf],verified)[0].status,'ok');
  for (const change of [{ pages:undefined },{ pages:0 },{ pages:1.1 },{ pages:NaN },{ error:'읽기 실패' },{ pending:true }]) {
    assert.equal(check(rules,[{ ...pdf, ...change }],verified)[0].status,'unknown');
  }
  for (const size of [0, -1, NaN, Infinity, 1.5]) {
    assert.equal(check(rules,[{ ...pdf,size }],verified)[0].status,'issue');
  }
});

test('여러 후보는 직접 지정하고 사라진 연결과 미연결 파일을 구분한다', () => {
  const files = [pdf, { ...pdf,id:'next',name:'설계설명서_v2.pdf' }];
  const rules = plan(book);
  assert.equal(check(rules,files)[0].status,'unknown');
  const chosen = check(rules,files,{selected:{book:'next'}});
  assert.equal(chosen[0].file.id,'next');
  assert.equal(chosen[0].status,'ok');
  assert.equal(chosen[1].status,'unknown');
  assert.equal(chosen[1].file.id,'doc');
  const stale = check(rules,[pdf],{selected:{book:'next'}});
  assert.equal(stale[0].status,'issue');
  assert.match(stale[0].detail,/사라/);
});

test('한 파일 중복 사용, 동일한 파일명 중복, 서로 다른 확장자와 잘못된 지정 파일명을 차단한다', () => {
  const shared = check(plan(book,original),[pdf],{selected:{book:'doc',cad:'doc'}});
  assert.ok(shared.every(row=>row.status==='issue' && row.detail.includes('같은 파일')));
  const dup = check(plan(book),[pdf,{...pdf,id:'same',name:'설계설명서.PDF'}],{selected:{book:'doc'}});
  assert.equal(dup[0].status,'issue');
  assert.match(dup[0].detail,/중복/);
  const mapped = name => check(plan(original),[file('f',name)],{selected:{cad:'f'}})[0];
  assert.equal(mapped('원본.dwg'.normalize('NFD')).status,'ok');
  assert.match(mapped('원본.DWG').detail,/파일명/);
  assert.match(mapped('원본.dwg.zip').detail,/형식/);
  assert.match(mapped('설명서.dwg').detail,/파일명/);
  assert.deepEqual(formatsOf('JPG, .jpg / PNG'),['jpg','png']);
  assert.equal(extension('제출물.v2.HWPX'),'hwpx');
  assert.equal(extension('.pdf'),'');
});

test('도면번호와 버전은 완전한 토큰으로 대조하며 R2와 R20을 구별한다', () => {
  const review = name => check(plan(planDrawing),[{...pdf,name}],{ selected:{floor:pdf.id} })[0];
  assert.equal(review('A_101-r2.PDF').status,'ok');
  assert.equal(review('A-1010_R2.pdf').status,'issue');
  assert.equal(review('A-101_R20.pdf').status,'issue');
  assert.equal(review('A-101_R1_R2.pdf').status,'unknown');
  assert.equal(review('A-101_R2.dwg').status,'issue');
});

test('면적은 양쪽 출처가 있는 양수만 소수 넷째 자리까지 대조한다', () => {
  const rules = { ...plan(book),area:true };
  const review = input => check(rules,[pdf],{...areas,...input}).find(r=>r.key==='area');
  assert.equal(review({reportArea:'2030.0000'}).status,'ok');
  assert.match(review({reportArea:'2030.0001'}).detail,/0\.0001㎡/);
  for (const value of ['', '0','-3','2,03','1e2','0.00001','2030㎡']) {
    assert.equal(review({drawingArea:value}).status,'unknown');
  }
  for (const key of ['drawingSource','reportSource']) assert.equal(review({[key]:'  '}).status,'unknown');
  assert.ok(!check(plan(book),[pdf],areas).some(row=>row.key==='area'));
});

test('공고와 업무 제출물 제안은 중복과 취소 작업을 제거하면서 수동 검토 기준을 보존한다', () => {
  const proposal = suggestions({
    submissions:'설계설명서 PDF, 설계 설명서 PDF\n평면도 DWG',
    schedules:[
      {taskName:'도서 제작',status:'done',deliverables:[
        {title:'설계설명서 PDF',criteria:'익명'}, {title:'설계설명서 PDF',criteria:'익명'},
        {title:'설계설명서 PDF',criteria:'A3'}, {title:'모형 사진 JPG',criteria:'정면'},
      ]},
      {taskName:'이전',status:'cancelled',deliverables:[{title:'취소된 도서',criteria:''}]},
    ],
  });
  assert.equal(proposal.length,3);
  assert.deepEqual(proposal.map(row=>row.formats),['PDF','DWG','JPG']);
  assert.equal(proposal[0].manual,'익명 / A3');
  assert.match(proposal[2].source,/도서 제작/);
});

test('필수 규칙, 제한 쪽수, 저장 가능한 파일명과 도면 조건을 검증한다', () => {
  assert.ok(planError(plan()));
  assert.ok(planError(plan(book,book)));
  for (const id of ['constructor','__proto__','toString']) assert.ok(planError(plan({...book,id})));
  assert.ok(planError(plan(original,{ ...original,id:'second',filename:'원본.DWG' })));
  assert.ok(planError(plan(...Array.from({length:81},(_,i)=>({...book,id:String(i)})))));
  assert.equal(ruleError({...book,maxPages:'1'}),'');
  for (const change of [
    { title:'  ' }, { formats:'PDF, JPG' }, { formats:'bad%' }, { maxPages:'0' }, { maxPages:'1.1' },
    { maxPages:'100000' }, { filename:'../sheet.pdf' }, { filename:'도면.dwg' },
    { revision:'R2' }, { drawing:'---' },
  ]) assert.ok(ruleError({...book,...change}));
});

test('점검 기준만 저장하고 프로젝트 상태·도면 이력을 보존하며 오래된 변경과 일반 업무를 거부한다', () => {
  const current = {status:'작업중',scheduleRevision:4,feedback:[{id:'f1'}],files:[{name:'공고.pdf'}]};
  const draft = {
    ...plan({ ...book, signedUrl:'secret', size:11, pages:12 }),
    basis:'  정정 공고  ', selected:{book:'private'}, drawingArea:'2030', verified:{book:true},
  };
  const saved = updateSubmissionPlan(current,draft);
  assert.deepEqual(saved,{...current,submissionPlan:{...plan(book),basis:'정정 공고',version:1}});
  assert.equal(current.submissionPlan,undefined);
  assert.equal(draft.version,0);
  assert.throws(()=>updateSubmissionPlan(saved,draft),/변경/);
  for (const workspaceKind of ['office','project']) {
    assert.throws(()=>updateSubmissionPlan({...current,workspaceKind},draft),/설계공모/);
  }
  for (const change of [{ area:'true' },{ rules:null },{ confirmed:1 },{ basis:'가'.repeat(301) },{ rules:[{...book,manual:'x'.repeat(501)}] }]) {
    assert.throws(()=>updateSubmissionPlan(current,{...draft,...change}));
  }
});
