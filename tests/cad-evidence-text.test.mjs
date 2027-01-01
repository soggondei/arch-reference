import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareEvidence} from '../lib/cad-evidence-text.ts';

const address='테스트시 예시구 예시동1가 12-45';
const doc=(name,...pages)=>({name,pages:pages.map((text,i)=>({page:i+1,text}))});
const calc='구조계산서.pdf',plan='구조도.pdf';
const header='현장명 예시동1가 12-45\nRev. 02 / 2024.03.14\nCW3 벽체';
const note=['Rev.02 / 2024.03.14','PDF 8 · 구조평면','표제에 타지역동 901-2가 적혀 있다.',
  'CW3, W2 및 하부 G1·WG1은 후보','PDF 30 · CW3 벽체 일람','R~3층 수직 HD16@120 / 수평 HD13@145',
  'PDF 31 · W2 벽체 일람','5~4층 수직 HD16@140 / 수평 HD13@145','PDF 86~90 · MIDAS',
  'CW3·W2 5층 출력은 수직 D10@300 / 수평 D10@310','5층 CW3의 Pu -42 kN. 서로 다른 패널이다.'];

test('drawing references are secondary evidence and cannot stand in for the calculation PDF',()=>{
  const c=compareEvidence([],address,note);
  assert.equal(c.matched,false);assert.equal(c.incomplete,true);
  assert.equal(c.siteMismatch,true);assert.equal(c.barMismatch,true);
  assert.equal(c.pages,0);assert.ok(c.rows.every(r=>r.page===0&&r.file==='DWG A-207'));
  assert.deepEqual(c.members,['CW3','W2','G1','WG1']);
  assert.equal(c.rows.filter(r=>r.kind==='bars'&&r.warning).length,3);
  assert.ok(c.rows.some(r=>r.kind==='forces'&&r.warning));
  assert.ok(c.rows.some(r=>r.warning&&r.value.includes('PDF 8')));
});

test('site matching uses explicit parcel references in each document, not file names or substring matches',()=>{
  for(const s of [address,'예시동 1가 12 – 45','예시1가 012-045번지','예 시 동 １ 가 １２－４５']){
    const c=compareEvidence([doc(plan,s+'\nRev.2'),doc(calc,header)],address);
    assert.ok(c.matched,s+JSON.stringify(c.warnings));
  }
  for(const s of ['예시동1가 12-456','예시동1가 산12-45','예시동 12-45','다른구 예시동1가 12-45']){
    const c=compareEvidence([doc(plan,s+'\nRev.2')],address);
    assert.ok(c.siteMismatch&&!c.matched,s);
  }
  assert.ok(compareEvidence([doc(address+'.pdf','대지위치 12-45\nRev.02')],address).incomplete);
});
test('title and revision conflicts retain the conflicting page and file and never clear prior alerts',()=>{
  const c=compareEvidence([doc(calc,header,'표제 타지역동 901-2'),doc(plan,'예시동1가 12-45\nREVISION 3')],address);
  assert.ok(c.siteMismatch&&c.revisionMismatch&&!c.matched);
  assert.ok(c.rows.some(r=>r.kind==='site'&&r.file===calc&&r.page===2&&r.warning));
  assert.ok(c.rows.some(r=>r.kind==='revision'&&r.file===plan&&r.page===1&&r.warning));
  assert.ok(compareEvidence([doc(calc,header)],address,note).siteMismatch);
  assert.ok(compareEvidence([doc(calc,header)],address,['Rev.2 / 2024.04.11']).revisionMismatch);
});
test('only overlapping floors and identical member labels trigger schedule vs design flags',()=>{
  const compare=line=>compareEvidence([doc(plan,header,'CW3 벽체 일람\n5~3층 수평 HD10@150, 수직 HD13@100'),
    doc(calc,header,'MIDAS\n'+line)],address);
  for(const line of ['CW3 2층 수직 D10@300 수평 D10@310','W2 5층 수직 D10@300 수평 D10@310',
    'CW3 5층 수직 D13@100 수평 D10@150','CW31 5층 수직 D10@300 수평 D10@310'])
    assert.equal(compare(line).barMismatch,false,line);
  const c=compare('CW3 5층 수직 D13@120 수평 D10@150');
  assert.ok(c.barMismatch&&!c.matched);
  assert.equal(c.rows.filter(r=>r.kind==='bars'&&r.warning).length,2);
});
test('scanned and failed pages are explicit gaps even in an otherwise matching document',()=>{
  const pdf=doc(calc,header,'','3','내용');
  pdf.pages[3].issue='일부만 읽음';
  const c=compareEvidence([pdf],address);
  assert.equal(c.pages,4);assert.ok(c.incomplete&&!c.matched);
  assert.deepEqual(c.rows.filter(r=>r.kind==='scan').map(r=>r.page),[2,3,4]);
});
test('a secondary-source PDF is always incomplete, regardless of matching title or revision',()=>{
  for(const marker of ['DWG 인용자료','구조계산서 원본 미확인','D W G  인용\n자 료']){
    const c=compareEvidence([doc(plan,header,marker)],address);
    assert.ok(c.incomplete&&!c.matched);
    assert.ok(c.warnings.some(w=>w.includes('인용자료 · 원본 미확인')));
    assert.ok(c.rows.some(r=>r.page===2&&r.warning));
  }
});
test('site and revision alone cannot tie an unlabelled file to the member set',()=>{
  const c=compareEvidence([doc(calc,header)],address,['CW3 · W2 · WG1']);
  assert.ok(c.incomplete&&!c.matched);
  assert.ok(c.warnings.some(w=>w.includes('W2·WG1')));
  assert.ok(!compareEvidence([doc(calc,'예시동1가 12-45\nRev.2')],address).matched);
});
test('a mixed schedule and analysis page distinguishes heading scope and an explicit discrepancy note',()=>{
  const c=compareEvidence([doc(calc,header,'CW3 벽체 4층 HD13@120\nMIDAS 4층 CW3 출력은 일람표와 지름이 다릅니다.\n수직 D10@300 수평 D10@310')],address);
  assert.ok(c.barMismatch&&!c.matched);
  assert.ok(c.rows.find(r=>r.kind==='bars').value.startsWith('배근 후보'));
  assert.ok(c.rows.some(r=>r.kind==='bars'&&r.value.startsWith('출력')));
});
