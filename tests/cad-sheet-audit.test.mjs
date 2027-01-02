import assert from 'node:assert/strict';
import {test} from 'node:test';
import {auditSheets,defaultSheets,parseSheetCsv,sheetFields} from '../lib/cad-sheet-audit.ts';

const site='가상동 87-19',header=sheetFields.join(',');
function block(id,{x=0,y=0,w=1200,address=site,rev='',title='구조 평면'}={}){
  const out=[];
  function cell(text,a,b,layer='표기'){
    out.push({text,layer,position:[x+a*w,y+b*w],handle:(out.length+1).toString(16)});
  }
  cell('LV LAB ARCHITECTS   /   '+address,0,0);
  if(title)cell(title,0,-.051,'표제');
  cell(id,1,-.05);
  if(rev)cell(rev,.82,-.01,'개정');
  cell('A-299 참고',.8,-.07);
  cell('Rev.21 / PDF 인용',1,-.104,'개정');
  cell('Rev.32',1,-.15,'개정');
  cell('S-301',.7,-.6);
  return out;
}
const scan=(texts,name='test.dwg')=>({name,texts});
const set=(...rows)=>parseSheetCsv([header,...rows].join('\n'));
const ref=set('A-101,구조 평면,Rev.01');

test('the default sheet list measures coverage without assigning approved revisions',()=>{
  const texts=defaultSheets.flatMap(({id},i)=>block(id,{x:i*1600,w:i%2?250:1200,rev:i===0?'개정번호 01':''}));
  const result=auditSheets([scan(texts.reverse())],site);
  assert.equal(result.template,true);
  assert.equal(result.expected,10);
  assert.equal(result.found,10);
  assert.equal(result.missing+result.extra+result.duplicates+result.titleMismatch,0);
  assert.equal(result.revisionUnknown,10);
  assert.deepEqual(result.rows.map(t=>t.flags),Array(10).fill(128));
  assert.equal(result.rows[0].revision,'01');
  assert.equal(result.rows[9].revision,'');
  assert.match(result.rows[0].issues[0],/기준/);
});

test('geometrically distinct sheets use their own address, title, handle and revision',()=>{
  const input=set('a101,구조 평면,Rev.01','S-011,계단 상세,2');
  const first=block('A-101',{rev:'개정번호 1',address:'가상동 87 - 19'});
  const next=block('S-011',{rev:'Rev.03',title:'다른 상세',address:'다른동 87-19',x:1540,y:-300,w:280});
  const result=auditSheets([scan([...next,...first].reverse())],site,input);
  assert.equal(result.template,false);
  assert.deepEqual(result.rows.map(t=>t.flags),[0,8|32|64]);
  assert.equal(result.rows[0].handle,'3');
  assert.equal(result.rows[1].file,'test.dwg');
  assert.equal(result.addressMismatch,1);
  assert.equal(result.titleMismatch,1);
  assert.equal(result.revisionMismatch,1);
  assert.equal(result.revisionUnknown,0);
});

test('missing, extra and duplicate numbers are counted per ID with every drawing occurrence preserved',()=>{
  const a=block('S-010',{address:'미상'}),b=block('S-010',{address:'미상'});
  const result=auditSheets([scan(a,'a.dwg'),scan(b,'b.dwg')],site,ref);
  assert.equal(result.found,2);
  assert.equal(result.missing,1);
  assert.equal(result.extra,1);
  assert.equal(result.duplicates,1);
  assert.equal(result.revisionUnknown,1);
  assert.equal(result.addressUnknown,1);
  assert.deepEqual(result.rows.map(t=>t.flags),[1,150,150]);
  assert.deepEqual(result.rows.map(t=>t.file),['','a.dwg','b.dwg']);
});

test('an ID in notes, an isolated revision, a filename or a cited revision cannot complete a title block',()=>{
  const body=block('A-101',{rev:'Rev.01 / 2000.02.01 · PDF 쪽수'});
  body.push({text:'Rev.01',handle:'ff',layer:'표기'});
  const result=auditSheets([scan(body,'A-101_Rev.01.dwg')],site,ref);
  assert.equal(result.found,1);
  assert.equal(result.rows[0].revision,'');
  assert.equal(result.rows[0].flags,128);
  const missing=auditSheets([scan(body.slice(1))],site,ref);
  assert.equal(missing.missing,1);
  assert.equal(missing.found,0);
});

test('ambiguous revisions and competing site headers are unresolved without double counting the ID',()=>{
  const samples=block('A-101',{rev:'Rev.01',title:''});
  samples.push({...samples[0],text:'LV LAB ARCHITECTS / 다른동 1-1',handle:'c'});
  samples.push({text:'R02',layer:'개정',position:[1000,0],handle:'d'});
  const result=auditSheets([scan(samples)],site,ref);
  assert.equal(result.found,1);
  assert.equal(result.rows[0].flags,16|32|128);
  assert.equal(result.rows[0].revision,'');
});

test('quoted CSV, BOM, Unicode dashes, escaped quotes and explicitly blank revisions',()=>{
  const input=parseSheetCsv('\ufeff"도면번호","도면명","개정번호"\r\n"A–101","창호, ""평면""",\r\nM-120,평면,R01\r\n');
  assert.deepEqual(input,[{id:'A-101',title:'창호, "평면"',revision:''},{id:'M-120',title:'평면',revision:'01'}]);
});

test('refuse malformed, oversized and ambiguous lists',()=>{
  for(const bad of ['A-101,명칭','A-101,명칭,01,','A-101,"명칭,01','A-101,"명칭"x,01',
    'A-101,명칭,01\na101,명칭,02','A-101,=수식,01','A-101,,1','A-101,명칭,Rev.01 / 2000',
    'A-101,\ufffd,01','A-101,\0,01','A-101,'+'문'.repeat(1025)+',1','잘못된 번호,명칭,01',
    Array(501).fill('A-101,명칭,01').join('\n')])assert.throws(()=>set(bad));
  assert.throws(()=>parseSheetCsv('번호,제목,개정\nA-102,명칭,01'));
  assert.throws(()=>parseSheetCsv(header));
  assert.throws(()=>auditSheets([],site,[]));
});
