import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const url=new URL('../lib/extension-cad.ts',import.meta.url);
const hook=registerHooks({
  resolve(id,context,next){
    return next(context.parentURL===url.href&&id==='./cad-schedule'?id+'.ts':id,context);
  },
});
const { extensionPlans }=await import(url.href);
hook.deregister();

// Synthetic entities only, including the fictional parcel.
function inspect(rows,extra={}){
  const texts=rows.map(([text,x,y],i)=>({text,handle:(i+1).toString(16),layer:'SCHEDULE',
    position:x===undefined?undefined:[x,y]}));
  return extensionPlans({name:'sample.dwg',scope:'model',total:texts.length,units:null,shapes:[],texts,
    skippedOpen:0,failed:0,omitted:0,readAt:'2025-01-01T00:00:00Z',...extra});
}
const summary=[
  ['기존',108,200],['증축',165,200],['합계',225,200],
  ['건축면적',0,170],['80㎡',100,170],['-㎡',160,170],['80㎡',220,170],
  ['연면적',0,140],['80㎡',100,140],['30㎡',160,140],['110㎡',220,140],
  ['용적률 산정용 연면적',-15,110],['70㎡',100,110],['30㎡',160,110],['100㎡',220,110],
  ['층수',0,80],['1층',100,80],['1층',160,80],['2층',220,80],
  ['높이',0,50],['4.1m',100,50],['3.2m',160,50],['7.3m',220,50],
];
const site=[
  ['대 지 위 치',500,240],['가상시 가상구 예시동 90-1',610,242],
  ['대지 면적',500,210],['1,300.6 m²',610,209],
];
const levels=[
  ['층별 면적 개요',1000,210],['기존면적',1100,200],['증축건물',1170,195],['면적',1200,200],
  ['M2',1100,190],['M2',1200,190],['용도',1170,180],
  ['지상1층',1000,160],['80',1100,160],['지상2층',1000,150],['창고',1170,150],['30',1200,150],
  ['총계',1000,140],['80',1100,140],['30',1200,140],
];

test('links only an explicit after schedule to its own prior, row, floor and parcel evidence',()=>{
  const [plan,...rest]=inspect([...levels,...site,...summary].reverse());
  assert.equal(rest.length,0);
  assert.deepEqual(plan.before,{gross:80,far:70,footprint:80,above:1,height:4.1});
  assert.deepEqual(plan.after,{gross:110,far:100,footprint:80,above:2,height:7.3});
  assert.deepEqual([plan.added,plan.floor,plan.use],[30,2,'창고']);
  assert.deepEqual([plan.lotArea,plan.address],[1300.6,'가상시 가상구 예시동 90-1']);
  assert.match(plan.notes.join('\n'),/#\w+ 7.3m/);
  assert.deepEqual(plan.warnings,[]);
});

test('refuses plain, existing, provisional, arithmetically broken and unreconciled schedules',()=>{
  assert.deepEqual(inspect([['변경전 연면적 120㎡'],['연면적 140㎡'],['면적표 기준 증축 20㎡, 전체 140㎡.']]),[]);
  assert.deepEqual(inspect(summary.map(([s,x,y])=>[s==='110㎡'?'160㎡':s,x,y])),[]);
  assert.deepEqual(inspect([...summary,...levels,['1',1200,160]]),[]);
});

test('two alternatives do not share prior areas, address, use or floor across drawings',()=>{
  const second=summary.map(([s,x,y])=>[y===140?({'80㎡':'200㎡','110㎡':'230㎡'}[s]??s):s,x+5000,y]);
  const plans=inspect([...summary,...second,...levels,...site]);
  assert.deepEqual(plans.map(p=>[p.before.gross,p.after.gross,p.added]),[[80,110,30],[200,230,30]]);
  for(const plan of plans){
    assert.equal(plan.floor,undefined);
    assert.equal(plan.address,undefined);
    assert.equal(plan.use,undefined);
    assert.match(plan.warnings.join(' '),/면적표가 여러 개/);
  }
});

test('several extension rows and missing rows do not imply a top-floor addition',()=>{
  const split=levels.map(([s,x,y])=>[x===1200&&y===150?'15':s,x,y]);
  const [multi]=inspect([...summary,...split,['15',1200,160]]);
  assert.equal(multi.floor,undefined);
  assert.equal(multi.use,undefined);
  assert.match(multi.warnings.join(' '),/여러 층/);
  const [missing]=inspect([...summary,['가상구 예시동 90-1'],['창고'],['2층'],['3.2m']]);
  assert.equal(missing.floor,undefined);
  assert.equal(missing.address,undefined);
  assert.equal(missing.use,undefined);
});

test('rejects heights without explicit units or consistent sums and reports failed reads',()=>{
  for(const text of ['7.3','73mm','7.5m','7.3㎡']){
    const [plan]=inspect(summary.map(([s,x,y])=>[s==='7.3m'?text:s,x,y]),{failed:2});
    assert.equal(plan.after.height,undefined);
    assert.match(plan.warnings.join(' '),/높이/);
    assert.match(plan.warnings.join(' '),/객체 2개/);
  }
});

test('an unlabeled site value or a second address cannot identify the subject parcel',()=>{
  const [plan]=inspect([...summary,...site.filter(r=>r[0]!=='대지 면적'),
    ['대지위치',500,270],['가상시 가상구 예시동 90-2',610,270]]);
  assert.equal(plan.address,undefined);
  assert.equal(plan.lotArea,undefined);
  assert.match(plan.warnings.join(' '),/대지 위치/);
});
