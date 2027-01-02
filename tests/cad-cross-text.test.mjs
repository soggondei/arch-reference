import assert from 'node:assert/strict';
import {test} from 'node:test';
import {extractCrossText} from '../lib/cad-cross-text.ts';

const read=(arr,name='test.dwg')=>extractCrossText({name,units:4,texts:arr.map((r,i)=>({
  handle:(i+10).toString(16),layer:'A-TEXT',...(typeof r==='string'?{text:r}:r)
}))});
const compact=arr=>arr.map(x=>[x.floor,x.view,x.category,x.member,x.metric,x.datum,x.mm]);

test('typed plan tags keep member marks, axes and section sizes distinct',()=>{
  assert.deepEqual(compact(read(['A-103 6F 평면 기둥 C1 X=3,300 Y=3600 폭=150 높이=200 기준=A1'])),[
    ['6F','평면','기둥','C1','X','A1',3300],
    ['6F','평면','기둥','C1','Y','A1',3600],
    ['6F','평면','기둥','C1','폭','단면치수',150],
    ['6F','평면','기둥','C1','높이','단면치수',200],
  ]);
  const [tag]=read(["S-301 지하1층 단면 기둥 B2' X=−3.30m 기준=WCS"]);
  assert.deepEqual([tag.file,tag.sheet,tag.handle,tag.floor,tag.member,tag.mm],
    ['test.dwg','S-301','a','B1F','B2′',-3300]);
});

test('floor heights and distinct GL/EL/FL values convert signed m/mm to mm',()=>{
  const tags=read(['5F 단면 층고=3500','옥탑층 상세도 층고=2.8m','RF SECTION G.L. +22.3 m',
    'B1F FLOOR PLAN EL-4,825','1층 평면 FL ±0.000','지상2층 단면도 GL+4500mm']);
  assert.deepEqual(tags.map(v=>[v.floor,v.metric,v.datum,v.mm]),[
    ['5F','층고','층간',3500],['PH1F','층고','층간',2800],['RF','레벨','GL',22300],
    ['B1F','레벨','EL',-4825],['1F','레벨','FL',0],['2F','레벨','GL',4500],
  ]);
  assert.ok(tags.every(t=>!t.hold));
});

test('grid spacing and grid coordinates use different datums',()=>{
  assert.deepEqual(compact(read(['3F 평면 X2~X1 간격 3,600','3F SECTION GRID X1-X2=3.6m',
    '3층 상세 축선 Y2 Y=0 원점=A1','3층 평면 Y1-X1 간격 5200'])),[
    ['3F','평면','축선','X1-X2','간격','축간',3600],
    ['3F','단면','축선','X1-X2','간격','축간',3600],
    ['3F','상세','축선','Y2','Y','A1',0],
  ]);
});

test('typed dimensions and unambiguous member schedules support common window and beam marks',()=>{
  const r=read(['4F DETAIL | WINDOW AW-1 W1200 × H1800','4층 평면도 AW-1 1.20x1.80 m',
    '4층 단면 보 G1 폭 300 춤 600 길이 5,000','4F PLAN BEAM G1 WIDTH=300 HEIGHT=600 THK=25']);
  assert.deepEqual(r.map(v=>[v.category,v.member,v.metric,v.mm]),[
    ['창호','AW-1','폭',1200],['창호','AW-1','높이',1800],
    ['창호','AW-1','폭',1200],['창호','AW-1','높이',1800],
    ['보','G1','폭',300],['보','G1','높이',600],['보','G1','길이',5000],
    ['보','G1','폭',300],['보','G1','높이',600],['보','G1','두께',25],
  ]);
});

test('clear title context covers a nearby record, ties and conflicting floors are excluded',()=>{
  const r=read([
    {text:'A-101 1층 평면도',position:[0,100]},
    {text:'A-202 2층 단면도',position:[10000,100]},
    {text:'C1 W300 H600',position:[1000,0]},
    {text:'층고 3200',position:[9000,0]},
    {text:'층고 3500',position:[5000,0]},
    {text:'3층 층고 3600',position:[10000,0]},
    {text:'2층 단면도 GL+4500',layer:'LV611-ROOM'},
  ]);
  assert.deepEqual(r.map(v=>[v.sheet,v.floor,v.view,v.mm]),[
    ['A-101','1F','평면',300],['A-101','1F','평면',600],['A-202','2F','단면',3200],
  ]);
  assert.equal(read(['C2 X=3300 기준=A1'],'6F_평면도.dwg')[0].mm,3300);
});

test('ambiguous origin or unit is held and alternative dimensions never become facts',()=>{
  const held=read(['2F SECTION C1 X=1400','2F 평면 C1 Y=0 원점=A1 기준=B2','2F 단면 GL+4','3F 평면 층고 3.5']);
  assert.equal(held.length,4);
  assert.ok(held.every(r=>r.hold));
  for(const s of ['3층 평면 단면 층고 3200','2층 3층 평면 C1 W=200','4층~5층 단면도 층고=3200',
    '3F 평면 C1 150x150 → 200x200','4층 단면도 C1 150x150 / 200x200','4층 단면 W1 W=1,20',
    '3F PLAN C1 WIDTH=350 WIDTH=600','5층 단면 기둥 C1 Y=100~200 기준=Y0','3층 단면 C1 W=−150',
    '4층 평면 층고=3500 시공 전 확인','2F SECTION GL ±1.5','3F PLAN 2026.1.1','3F SECTION AW1 X=0 Rev-11',
    'C1 150x150','단면도 층고=3400','2F 층고 3300','2층 단면 층고=3ft']){
    assert.deepEqual(read([s]),[],s);
  }
});
