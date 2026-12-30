import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFindings, addFindings, conflicts, sameFile, validPages, pageBatches, consolidate} from '../lib/guideline.ts';
import {newPlan, newRule, blankInputs, updateSubmissionPlan, evaluateSubmission} from '../lib/submission-check.ts';

const book={page:2,quote:'설계설명서 PDF, 15쪽 이내 (표지 포함)',title:'설계설명서',formats:'PDF',filename:'',maxPages:'15',manual:''};
const cad={page:3,quote:'도면 원본 DWG 파일명 A-101_R2.dwg',title:'도면 원본',formats:'DWG',filename:'A-101_R2.dwg',maxPages:'',manual:''};
const pages=[{page:2,text:book.quote.replace(' PDF', '\tPDF')},{page:3,text:cad.quote}];
const checked=(items,src=pages)=>validateFindings({items,warnings:[]},src);

test('Codex 근거 → 기존 기준에 추가 → 공유 → 1단계 누락 및 PDF 초과 확인',()=>{
  const previous={...newPlan(),area:false,confirmed:true,version:3,basis:'기존 공고',rules:[newRule('패널','JPG')]};
  const result=checked([book,cad]);
  assert.deepEqual(result.warnings,[]);
  const next=addFindings(previous,result.items,'2판');
  assert.equal(next.version,3);
  assert.equal(next.confirmed,false);
  assert.equal(next.basis,'기존 공고');
  assert.equal(next.rules[1].source,'2판 · PDF 2쪽');
  assert.equal(next.rules[2].filename,'A-101_R2.dwg');
  assert.equal(next.rules[0].id,previous.rules[0].id);
  assert.equal(previous.rules.length,1);
  const stored=updateSubmissionPlan({submissionPlan:previous},{...next,confirmed:true}).submissionPlan;
  assert.equal(stored.version,4);
  assert.ok(!JSON.stringify(stored).includes('표지 포함'));
  const rows=evaluateSubmission(stored,[{id:'pdf',name:'설계설명서.pdf',size:220,pages:17},{id:'jpg',name:'패널.jpg',size:300}],blankInputs());
  assert.match(rows[1].detail,/2쪽 초과/);
  assert.match(rows[2].detail,/누락/);
});
test('다른 쪽수, 조작된 인용과 임의 필드는 적용하지 않는다',()=>{
  const result=checked([{...book,page:3},{...book,quote:'지정된 사항 없음'},{...book,maxPages:'5',formats:'PDF, ZIP',id:'bad',confirmed:true}]);
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].formats,'PDF');
  assert.equal(result.items[0].maxPages,'');
  assert.equal(result.items[0].id,undefined);
  assert.ok(result.warnings.length);
});
test('표지 제외는 직접 확인으로 보내고 인용을 공유 기준에 복사하지 않는다',()=>{
  const quote='설계설명서 PDF 15쪽 이내 (표지 제외)';
  const [item]=checked([{...book,quote}],[{page:2,text:quote}]).items;
  assert.equal(item.maxPages,'');
  assert.match(item.manual,/직접 확인/);
  assert.ok(!JSON.stringify(addFindings(newPlan(),[item],'1판')).includes(quote));
});
test('스캔은 육안 대조가 필요하고 파일명의 대소문자·일부분을 추정하지 않는다',()=>{
  assert.equal(checked([book],[{page:2,text:'',image:'/9j/ABCD'}]).items[0].visual,true);
  for(const filename of ['a-101_r2.dwg','R2.dwg','A-101_R2.PDF','../A-101_R2.dwg'])
    assert.equal(checked([{...cad,filename}]).items[0].filename,'');
});
test('동일 파일 중복·기준 충돌을 방지하고 서로 다른 형식은 분리한다',()=>{
  const plan=addFindings(newPlan(),[cad,book],'1판');
  assert.equal(conflicts({...cad,title:'CAD파일'},plan,[]),true);
  assert.equal(sameFile({...book,title:'설계 설명서 PDF'},book),true);
  assert.equal(sameFile({...book,formats:'HWP'},book),false);
  assert.equal(consolidate([cad,book,{...book,page:4}]).length,2);
  assert.throws(()=>addFindings(plan,[book],'2판'),/겹칩니다/);
  assert.throws(()=>addFindings(newPlan(),Array(81).fill(cad),'1판'),/80/);
});
test('배치 전송 시 빈 페이지, 크기, 순서, 이미지 수 및 형식을 확인한다',()=>{
  const many=Array.from({length:120},(_,i)=>({page:i+1,text:'x'.repeat(2100),...(i%2?{image:'/9j/AAAA'}:{})}));
  assert.deepEqual(pageBatches(many).flat(),many);
  assert.ok(pageBatches(many).every(validPages));
  for(const bad of [null,[],many,[{page:0,text:'a'}],[{page:1,text:''}],[{page:1,text:'a'.repeat(40001)}],pages.slice().reverse(),[{page:2,text:'',image:'https://example.org'}]])
    assert.equal(validPages(bad),false);
});
