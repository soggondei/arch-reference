import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-cross-types'?s+'.ts':s,c)});
const {architectural,labelsOf}=await import('../lib/cad-cross-multilevel.ts');
const {compareFacts}=await import('../lib/cad-cross-engine.ts');
hook.deregister();

function drawing(){
  let id=10;
  const scan={name:'예시.dwg',scope:'model',units:4,texts:[],shapes:[]};
  function text(value,x,y){
    scan.texts.push({text:value,position:[x,y],layer:'A-TEXT',handle:(++id).toString(16)});
  }
  function bubble(mark,x,y,r=200){
    scan.shapes.push({type:'circle',layer:'A-GRID',bounds:[x-r,y-r,x+r,y+r],circle:[x,y,r],
      area:Math.PI*r*r,handle:(++id).toString(16)});
    if(typeof mark==='string')text(mark,x,y);
    else {text(mark[1],x+60,y);text(mark[0],x-60,y);}
  }
  function sheet(code,title,x=0){text(code,x,0);text(title,x-800,0);}
  function floor(mark,gl,y,x=0){text(mark,x,y);if(gl)text(gl,x+600,y);}
  function read(){return architectural(scan,labelsOf(scan));}
  return {scan,text,bubble,sheet,floor,read};
}

test('multi-floor plan and section keep local origins and compare split grid bubbles by floor',()=>{
  const d=drawing();
  d.sheet('A-101','지상 2층~3층 평면도');
  d.bubble(['X','1'],-8000,12000);d.bubble('X2',-3900,12000);
  d.bubble('Y1',-9200,2000);d.bubble('Y 2',-9200,6500);
  d.sheet('A-201','종단면도',20000);
  d.floor('지상 2층','G.L.+3.600m',3000,20000);
  d.floor('지상 3층','GL+6,800 mm',6200,20000);
  d.bubble('X1',22100,10000);d.bubble('X2',26215,10000);
  const {plans,facts}=d.read();
  assert.deepEqual(plans.map(p=>[p.floor,p.ox,p.oy,p.span,p.depth]),[['2F',-8000,2000,4100,4500],['3F',-8000,2000,4100,4500]]);
  assert.deepEqual(facts.filter(f=>f.metric==='층고').map(f=>[f.floor,f.mm]),[['2F',3200]]);
  const rows=compareFacts(facts,3);
  const conflicts=rows.filter(r=>r.status==='불일치');
  assert.deepEqual(conflicts.map(r=>[r.floor,r.member,r.delta]),[['2F','X1-X2',15],['3F','X1-X2',15]]);
  assert.deepEqual(conflicts[0].facts.map(f=>[f.sheet,f.view,f.mm]),[['A-101','평면',4100],['A-201','단면',4115]]);
  assert.ok(conflicts.every(r=>r.facts.every(f=>f.handle)));
  assert.deepEqual(rows.filter(r=>r.member==='Y1-Y2').map(r=>[r.status,r.facts[0].mm]),[['보류',4500],['보류',4500]]);
});

test('section Y bubbles project horizontally and never carry roof data down to the principal floor',()=>{
  const d=drawing();
  d.sheet('A-202','횡단면도');
  d.floor('지상 4층','GL +14.200 m',2000);
  d.floor('옥탑층','GL +17200mm',5000);
  d.floor('옥탑지붕','GL +19.800m',7600);
  d.bubble('Y1',3200,8800);d.bubble(['Y','2'],8000,8800);
  const {facts}=d.read();
  assert.deepEqual(facts.filter(f=>f.member==='Y1-Y2').map(f=>[f.floor,f.mm]),[['4F',4800]]);
  assert.deepEqual(facts.filter(f=>f.metric==='층고').map(f=>[f.floor,f.mm]),[['4F',3000],['PH1F',2600]]);
  assert.deepEqual(facts.filter(f=>f.metric==='레벨').map(f=>f.floor),['4F','PH1F','RF']);
});

test('missing elevations require two independent checks of vertical scale before pitch estimation',()=>{
  const d=drawing();
  d.sheet('A-203','단면도');
  d.floor('지상 1층','GL +0',1000);
  d.floor('지상 2층','GL +3.2m',4200);
  d.floor('지상 3층',null,7400);
  const heights=()=>d.read().facts.filter(f=>f.metric==='층고');
  assert.deepEqual(heights().map(f=>f.mm),[3200]);
  d.floor('지상 4층','GL +9.6m',10600);
  assert.deepEqual(heights().map(f=>[f.floor,f.mm]),[['1F',3200],['2F',3200],['3F',3200]]);
  d.floor('지상 5층','GL +13.100m',13800);
  const discrepancy=compareFacts(heights(),3).find(r=>r.floor==='4F');
  assert.equal(discrepancy.status,'보류');
  assert.equal(discrepancy.delta,300);
});

test('dots in G.L. are not a decimal point in a small integer mm value',()=>{
  const d=drawing();
  d.sheet('A-204','단면도');
  d.floor('지상 1층','G.L. +250',2600);
  d.floor('지상 2층','GL +3.450m',5800);
  assert.deepEqual(d.read().facts.map(f=>[f.metric,f.mm]),[['레벨',250],['층고',3200],['레벨',3450]]);
});

test('absolute zero is valid but malformed commas or a nonzero ± datum are not elevations',()=>{
  const d=drawing();
  d.sheet('A-210','주단면도');
  d.floor('지상 1층','G.L. ±0.000',2000);
  d.floor('지상 2층','GL +3,4',5400);
  d.floor('지상 3층','GL ±6.800',8800);
  assert.deepEqual(d.read().facts.map(f=>[f.metric,f.mm]),[['레벨',0]]);
});

test('ambiguous titles, non-contiguous grids and repeated level labels do not create evidence',()=>{
  const d=drawing();
  d.sheet('A-105','4층 평면도');d.text('8층 평면도',800,0);
  d.bubble('X1',-10000,12000);d.bubble('X2',-6100,12000);
  assert.deepEqual(d.read().facts,[]);
  const g=drawing();
  g.sheet('A-106','4층 평면도');
  g.bubble('X1',-10000,12000);g.bubble('X3',-6100,12000);
  g.bubble('Y1',-11000,2000);g.bubble('Y2',-11000,6600);g.text('Y3',-11000,6600);
  assert.deepEqual(g.read(),{facts:[],plans:[]});
  const t=drawing();
  t.sheet('A-205','단면도');
  t.floor('지상 1층','GL +0',1500);t.floor('지상 1층','GL +3300',4800);
  assert.deepEqual(t.read().facts,[]);
});
