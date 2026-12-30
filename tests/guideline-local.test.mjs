import test from 'node:test';
import assert from 'node:assert/strict';
import {extractGuidelineLocally} from '../lib/guideline-local.ts';
import {blankInputs, evaluateSubmission, newRule, ruleError} from '../lib/submission-check.ts';

const extract=text=>extractGuidelineLocally([{page:2,text}]);
const compact=s=>s.replace(/\s/g,'');

test('로컬 추출 기준으로 PDF 쪽수와 도면 원본 파일명을 실제 점검한다',()=>{
  const page='제출물 형식 제출 기준\n설계설명서   PDF 15쪽 이내 (표지 포함)\n도면 원본 DWG 파일명 A-101_R2.dwg\n2. 익명성 유지\n설계설명서와 도면 원본에 설계자 성명, 회사명, 로고를 표시하지 않는다.';
  const {items,warnings}=extract(page);
  assert.deepEqual(warnings,[]);
  assert.equal(items.length,2);
  for(const item of items){
    assert.equal(item.page,2);
    assert.ok(compact(page).includes(compact(item.quote)));
  }
  assert.equal(items[0].maxPages,'15');
  assert.equal(items[1].filename,'A-101_R2.dwg');
  const rules=items.map(v=>({...newRule(),...v}));
  const files=[{id:'1',name:'설계설명서.pdf',size:500,pages:17},{id:'2',name:'A-101_R2.dwg',size:150}];
  const rows=evaluateSubmission({rules,basis:'2쪽',confirmed:true,version:1,area:false},files,blankInputs());
  assert.match(rows[0].detail,/2쪽 초과/);
  assert.equal(rows[1].status,'ok');
});

test('행과 목록을 복원하고 페이지를 넘어서 합치지 않는다',()=>{
  const pages=[
    {page:7,text:'② 설 계 설 명 서\nPDF\n최대 12페이지\n③ 설계도판 JPG 또는 PNG, ④ 발표자료 PPTX\n면적표'},
    {page:8,text:'PDF 10쪽 이내\n설계설명서 PDF 최대 12페이지\n공사비내역서 xlsx'},
  ];
  const {items}=extractGuidelineLocally(pages);
  assert.deepEqual(items.map(v=>[v.page,v.title,v.formats,v.maxPages]),[
    [7,'설계설명서','PDF','12'],[7,'설계도판','JPG, PNG',''],[7,'발표자료','PPTX',''],[8,'공사비내역서','XLSX',''],
  ]);
  for(const item of items) assert.ok(compact(pages.find(v=>v.page===item.page).text).includes(compact(item.quote)));
});

test('형식별 필수 제출은 각각 생성하고 선택 형식은 합치며 모호하면 경고한다',()=>{
  const {items,warnings}=extract('도면은 PDF 및 DWG 각각 1부 제출\n대표 이미지 JPEG 또는 PNG\n면적표 XLSX / PDF');
  assert.deepEqual(items.map(v=>v.formats),['PDF','DWG','JPEG, PNG']);
  for(const item of items) assert.equal(ruleError({...newRule(),...item}),'');
  assert.match(warnings.join(' '),/면적표/);
  const missing=extract('설계설명서 전자파일 제출');
  assert.equal(missing.items[0].formats,'');
  assert.match(missing.warnings[0],/형식/);
});

test('서로 다른 제출물의 형식을 섞지 않고 묶음 제출이 모호하면 확인을 요청한다',()=>{
  const {items,warnings}=extract('설계설명서 PDF 12쪽 이내 및 도면 원본 DWG\n평면도 및 배치도 PDF');
  assert.deepEqual(items.map(v=>[v.title,v.formats]),[['설계설명서','PDF'],['도면원본','DWG']]);
  assert.match(warnings[0],/파일 구성/);
});

test('본문·표지 제외·정확한 매수·최소 분량을 PDF 상한으로 판단하지 않는다',()=>{
  for(const condition of ['본문 10쪽 이하','12쪽 이내 (표지 제외)','제본 10페이지','15쪽 이상','최대 10면 (양면)']){
    const item=extract('설계설명서 PDF '+condition).items[0];
    assert.equal(item.maxPages,'');
    assert.match(item.manual,/쪽수/);
  }
  assert.equal(extract('작품설명서 PDF 20페이지 이하').items[0].maxPages,'20');
  assert.equal(extract('설계설명서 PDF 10쪽 이내\n표지 제외').items[0].maxPages,'');
});

test('선택·금지·종이 서류·예시를 제외하고 파일명 서식은 고정 이름으로 쓰지 않는다',()=>{
  const {items}=extract('조감도 JPG 선택 제출\n배치도 PDF 제출 금지\n설계설명서 A3 10부\n예시 도면 DWG\n서약서 PDF 파일명: 접수번호_서약서.pdf');
  assert.equal(items.length,1);
  assert.equal(items[0].filename,'');
  assert.match(items[0].manual,/파일명/);
});
