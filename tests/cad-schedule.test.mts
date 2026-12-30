import assert from 'node:assert/strict';
import test from 'node:test';
import type { CadScan } from '../lib/cad-client';
const { cadSchedule }: typeof import('../lib/cad-schedule') = await import(new URL('../lib/cad-schedule.ts',import.meta.url).href);

type Sample = string | [string, number, number];
function read(...rows: Sample[]) {
  const texts: CadScan['texts'] = rows.map((row,i)=>({
    handle:(i+1).toString(16),layer:'LABEL',
    ...(typeof row==='string' ? {text:row} : {text:row[0],position:[row[1],row[2]]}),
  }));
  return cadSchedule({name:'example.dwg',scope:'model',total:rows.length,units:4,
    texts,shapes:[],skippedOpen:0,failed:0,omitted:0,readAt:'2026-01-01T00:00:00Z'});
}

test('reads explicit metric units and preserves the source',()=>{
  const [row] = read('건 축 면 적 200.5㎡ / 연면적: 1,200.10 m² / 용적률 산정용 연면적(㎡) 980');
  assert.deepEqual([row.footprint,row.gross,row.far],[200.5,1200.1,980]);
  assert.ok(row.notes.every(n=>n.includes('#1')));
});

test('positioned schedule uses the column heading rather than direction or entity order',()=>{
  const rows = read(['기존',200,200],['변경 후',100,200],['면적 ㎡ / 비율 %',270,220],
    ['연면적',0,130],['450',201,129],['500',102,130],['건축면적',0,155],
    ['100',100,155],['100',200,155],['용적률 산정용 면적',0,105],['430',101,105],
    ['350',200,105],['용적률',0,80],['90%',100,80],['70%',200,80]);
  assert.deepEqual(rows.map(r=>[r.footprint,r.gross,r.far]),[[100,500,430],[100,450,350]]);
  assert.match(rows[0].title,/변경 후/);
  assert.match(rows[1].title,/변경 전/);
  assert.ok(rows[0].notes.every(n=>n.includes('#2') && n.includes('#3')));
});

test('does not guess ratios, malformed figures, unrelated totals, or unlabeled alternative columns',()=>{
  assert.deepEqual(read('용적률 170%','용적률 산정용 연면적 120%','건축면적 1,2.2㎡',
    '건축면적(㎡) 12 30','연면적 120㎡ / 3','연면적 100㎡ ÷ 2',
    '대지면적 1000㎡','연면적 -20㎡','전체 123㎡','주차장 제외 연면적 123㎡',
    '연면적 20㎡ + 30㎡ = 50㎡','건축면적 12평'),[]);
  assert.deepEqual(read(['연면적',0,50],['100',100,50]),[]);
  assert.deepEqual(read(['연면적',0,50],['100㎡',100,50],['200㎡',200,50]),[]);
});

test('keeps unrelated sheets apart even when labels share a layer',()=>{
  const rows=read(['건축면적 220㎡',10,40],['연면적 400㎡',5000,40]);
  assert.equal(rows.length,2);
  assert.equal(rows[0].gross,undefined);
  assert.equal(rows[1].footprint,undefined);
});

test('an overview in a drawing note is provisional and includes the extension only once',()=>{
  const rows = read('면적표 기준 증축 13.25㎡, 전체 271.40㎡.');
  assert.equal(rows.length,1);
  assert.equal(rows[0].gross,271.4);
  assert.equal(rows[0].tentative,true);
  assert.equal(rows[0].far,undefined);
  assert.equal(rows[0].footprint,undefined);
  assert.deepEqual(read('증축 13.25㎡, 전체 271.40㎡.'),[]);
});

test('checks existing + extension = total, keeping the extension out of totals',()=>{
  const headers: Sample[] = [['기존',108,200],['증축',165,200],['합계',225,200]];
  const rows=read(...headers,['건축면적',0,170],['80㎡',100,170],['-㎡',160,170],['80㎡',220,170],
    ['연면적',0,140],['200㎡',100,140],['30㎡',160,140],['230㎡',220,140],
    ['용적률 산정용 연면적',-15,110],['150㎡',100,110],['30㎡',160,110],['180㎡',220,110]);
  assert.deepEqual(rows.map(r=>[r.footprint,r.gross,r.far]),[[80,230,180],[80,200,150]]);
  assert.match(rows[0].notes[1],/#2 증축/);
  assert.deepEqual(read(...headers,['연면적',0,170],['200㎡',100,170],['30㎡',160,170],['260㎡',220,170]),[]);
});

test('independent floor columns reconcile a summary and flag inconsistent subtotals',()=>{
  const inspect=(amount:string)=>read(['기존',108,200],['증축',165,200],['합계',225,200],
    ['연면적',0,140],['200㎡',100,140],['30㎡',160,140],['230㎡',220,140],
    ['층별 면적 개요',1000,210],['기존면적',1100,200],['증축건물',1170,195],['면적',1200,200],
    ['M2',1100,190],['M2',1200,190],['지상1층',1000,160],[amount,1100,160],
    ['지상2층',1000,150],['30',1200,150],['총계',1000,140],['200',1100,140],['30',1200,140]);
  assert.match(inspect('200')[0].notes.join(' '),/변경 후 연면적 일치/);
  assert.equal(inspect('190')[0].tentative,true);
});
