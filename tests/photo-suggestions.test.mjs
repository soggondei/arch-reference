import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSheet, newFinding, newSheet, readSheet } from '../lib/photo-sheet.ts';
import { blockedField, photoDraft, selectedSuggestions, sortFindings, suggestionFields } from '../lib/photo-suggestions.ts';

const sample = {
  location:' 2층   로비 ', part:'창호 하부', trade:'창호', description:'마감 이음부에\n틈이 보임',
  action:'이음부 상태 확인 요청', uncertain:'틈의 깊이는 현장 확인 필요',
};
const photo = { id:'picture', name:'photo.jpg', projectId:'demo', archived:false, kind:'image' };
const finding = () => ({...newFinding(), before:{fileId:photo.id,date:'2026-12-01'}});

test('inspection drafts only fill explicitly selected, still-empty fields on the same before image', () => {
  const row = finding();
  const draft = photoDraft(photo.id, {...sample, taskId:'irrelevant', after:{fileId:'fake'}, url:'ignore'});
  assert.deepEqual(selectedSuggestions(row,draft,[]),{});
  assert.deepEqual(selectedSuggestions(row,draft,['location','description','taskId']),{
    location:'2층 로비', description:'마감 이음부에 틈이 보임',
  });
  row.location = '사용자 입력';
  row.description = ' ';
  assert.deepEqual(selectedSuggestions(row,draft,suggestionFields),{part:'창호 하부',action:'보완 제안 · 이음부 상태 확인 요청'});
  assert.equal(row.part,'');
  assert.equal(row.action,'');
  row.before.fileId = 'other';
  assert.deepEqual(selectedSuggestions(row,draft,suggestionFields),{});
});

test('proposed work keeps an explicit draft label on the established sheet and print path', () => {
  const row = finding();
  const draft = photoDraft(photo.id,{...sample,trade:'마감'});
  Object.assign(row,selectedSuggestions(row,draft,suggestionFields));
  const sheet = {...newSheet('demo'),rows:[row]};
  assert.equal(row.part,'마감 · 창호 하부');
  assert.equal(row.action,'보완 제안 · 이음부 상태 확인 요청');
  assert.deepEqual(checkSheet(sheet,'demo',[photo],[],true),sheet);
  assert.deepEqual(readSheet(JSON.parse(JSON.stringify(sheet)),'demo'),sheet);
  assert.equal(row.after.fileId,'');
  assert.equal(row.taskId,'');
  assert.equal(Object.hasOwn(row,'uncertain'),false);
});

test('empty, oversized or malformed results cannot damage a saved sheet or silently truncate a warning', () => {
  const issue = 'x'.repeat(161);
  const draft = photoDraft(photo.id,{...sample,location:'',part:'창'.repeat(40),action:'이'.repeat(160),description:issue});
  assert.equal(draft.values.description,issue);
  assert.match(blockedField(finding(),draft,'description'),/160자 초과/);
  assert.deepEqual(selectedSuggestions(finding(),draft,suggestionFields),{part:'창'.repeat(40)});
  for (const item of [null,'',{}, {...sample,description:'\u0000'}, {...sample,part:1}, {...sample,trade:'\u202e텍스트'}])
    assert.throws(()=>photoDraft(photo.id,item));
  assert.throws(()=>photoDraft('',sample));
});

test('location and work sorting handles numeric floors, empty fields, ties and action links without mutating input', () => {
  const rows = [['10층','창호'],['2층','배관'],['2층','가설'],['','조명'],['2층','가설'],['2층','']]
    .map(([location,part],i)=>({...finding(),location,part,taskId:String(i)}));
  const sorted = sortFindings(rows);
  assert.deepEqual(sorted.map(r=>r.taskId),['2','4','1','5','0','3']);
  assert.equal(rows[0].location,'10층');
  assert.equal(sorted[0],rows[2]);
});
