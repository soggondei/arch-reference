import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const deps=/^\.\/(cad-union|facade-cost|facade-design|facade-series|building-mesh|design-mass)$/;
const hook=registerHooks({resolve:(s,c,n)=>n(deps.test(s)?s+'.ts':s,c)});
const {extensionBudget,budgetDefaults,budgetCsv}=await import('../lib/extension-budget.ts');
const {measureLooks,estimate,exampleRates}=await import('../lib/facade-cost.ts');
hook.deregister();

const pose={front:true,corner:0};
function example(facade={}){
  const level=y=>({role:'addition',floor:3,bottom:6,top:9.5,openings:[],handles:[],basis:'test',
    ring:[[1,y],[10,y],[10,6],[4,6],[4,6.1],[1,6.1]]});
  const study={count:2,models:[{id:'Before',floors:[]},{id:'A',add:34,floors:[level(1)]},
    {id:'B',add:36,floors:[level(.8)]}]};
  const rates={...exampleRates,...facade};
  const costs=estimate(measureLooks(study,pose),rates);
  return {study,rates,costs,run:values=>extensionBudget(study,costs,rates,{...budgetDefaults,...values})};
}

test('eight estimates preserve roof steps and separate roof, floor, outer and inner wall quantities',()=>{
  const {study,costs,run}=example({waste:5});
  const original=structuredClone([study,costs]);
  const rows=run({intensity:40,slope:75});
  assert.deepEqual([study,costs],original);
  assert.deepEqual(rows.map(r=>r.key),['1A','1B','2A','2B','3A','3B','4A','4B']);
  for(const [i,r] of rows.entries()){
    const f=costs[i],a=r.plan==='A';
    // A 3 m wide step adds 0.3 m² to both roof projections.
    assert.equal(r.roofPlan,a?45.3:47.1);
    assert.equal(r.roofArea,a?56.625:58.875);
    assert.equal(r.steelKg,a?1812:1884);
    const expected={steel:r.steelKg,roof:r.roofArea,floor:r.add,wall:f.order,window:f.windows,
      fin:f.finLength,lining:f.net,ceiling:r.add,finish:r.add,partition:1,electric:r.add,
      mechanical:r.add,sanitary:1,site:1,reinforce:1,extras:1};
    assert.equal(r.lines.length,16);
    assert.deepEqual(Object.fromEntries(r.lines.map(l=>[l.id,l.qty])),expected);
    assert.equal(r.lines.filter(l=>['wall','window','fin'].includes(l.id)).reduce((s,l)=>s+l.amount,0),f.facadeCost);
  }
});

test('steel overrides are plan specific, independent of pitch and reversible',()=>{
  const {run}=example();
  const flat=run({slope:0,intensity:35});
  const one=run({slope:10,intensity:35,steelB:2100.25});
  const two=run({slope:10,intensity:90,steelA:1800.5,steelB:2100.25});
  for(const [i,r] of flat.entries()){
    assert.equal(r.roofArea,r.roofPlan);
    assert.ok(one[i].roofArea>r.roofArea);
    assert.equal(one[i].steelKg,r.plan==='A'?1585.5:2100.25);
    assert.equal(two[i].steelKg,r.plan==='A'?1800.5:2100.25);
  }
  assert.deepEqual(run({slope:0,intensity:35,steelB:0}),flat);
});

test('facade extras and markups never enter the extension subtotal, each budget uplift rounds once',()=>{
  const base=example({waste:4.5});
  const custom=example({waste:4.5,common:700000,other:240000,overhead:23,vat:18});
  const p={overhead:8.25,reserve:7.5,vat:10,reinforce:1200000,extras:12345,steelA:2100.25,steel:4010};
  const rows=custom.run(p);
  assert.deepEqual(rows,base.run(p));
  for(const r of rows){
    const direct=r.lines.reduce((s,l)=>s+Math.round(l.qty*l.price),0);
    const indirect=Math.round(direct*825/10000);
    const reserve=Math.round((direct+indirect)*75/1000);
    const supply=direct+indirect+reserve,tax=Math.round(supply/10);
    assert.deepEqual([r.direct,r.indirect,r.reserve,r.supply,r.tax,r.total,r.perArea],
      [direct,indirect,reserve,supply,tax,supply+tax,Math.round((supply+tax)/r.add)]);
  }
});

test('estimate changes track revised rates, quantity bases and optional lump sums',()=>{
  const opts={overhead:0,reserve:0,vat:0};
  const {run}=example(),before=run(opts);
  const after=run({...opts,electric:budgetDefaults.electric+1500,reinforce:2100000,extras:10000});
  const brick=example({brick:exampleRates.brick+50000}).run(opts);
  for(const [i,r] of before.entries()){
    assert.equal(r.total,r.direct);
    assert.equal(after[i].total-r.total,r.add*1500+2110000);
    if(r.key.startsWith('2'))assert.ok(brick[i].total>r.total);
    else assert.deepEqual(brick[i],r);
  }
});

test('missing, stale or invalid inputs stop totals instead of returning partial costs',()=>{
  const {study,costs,rates,run}=example();
  for(const patch of [{intensity:0},{steelA:-1},{steelB:Infinity},{slope:100.01},{steel:0},
    {roof:1.5},{mechanical:NaN},{electric:undefined},{site:0},{reinforce:-100},{extras:1e13},
    {overhead:7.555},{reserve:-1},{vat:101}])assert.throws(()=>run(patch));
  const calculate=(f,r=rates)=>extensionBudget(study,f,r,budgetDefaults);
  assert.throws(()=>calculate([]));
  assert.throws(()=>calculate(costs.slice(1)));
  assert.throws(()=>calculate([...costs,costs[0]]));
  assert.throws(()=>calculate(costs,{...rates,window:rates.window+5000}));
  assert.throws(()=>calculate(costs,{...rates,waste:3}));
  study.models[1].add+=1;
  assert.throws(()=>run());
  study.models[1].add-=1;
  study.models[2].floors[0].ring=[[0,0],[2,2],[0,2],[2,0]];
  assert.throws(()=>run());
});

test('CSV reconciles pair deltas, totals and all 128 item rows even in reverse order',()=>{
  const {run}=example();
  const rows=run().reverse(),csv=budgetCsv(rows,budgetDefaults,pose);
  assert.equal(csv.charCodeAt(0),0xfeff);
  assert.match(csv,/창호 한 면 · 평면 아래/);
  const records=csv.split('\r\n');
  const index=records.findIndex(l=>l.includes('B − A 원'));
  const start=records.findIndex(l=>l.includes('산출 근거'));
  assert.ok(index>0&&start>index);
  const detail=records.slice(start+1);
  assert.equal(detail.length,128);
  for(const [i,r] of rows.entries()){
    const summary=records[index+1+i].split(',');
    assert.equal(summary[0],'"'+r.key+'"');
    assert.equal(+summary.at(-3),r.total);
    assert.equal(+summary.at(-2),r.perArea);
    if(r.plan==='B')assert.equal(+summary.at(-1),r.total-rows[i+1].total);
    const lines=detail.filter(l=>l.startsWith('"'+r.key+'",'));
    assert.equal(lines.length,16);
    assert.equal(lines.reduce((n,l)=>n+Number(l.split(',')[7]),0),r.direct);
  }
});
