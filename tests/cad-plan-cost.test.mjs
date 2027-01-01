import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {parsePlanCommand} from '../lib/cad-plan-command.ts';

const deps=/^\.\/(cad-plan|cad-union|extension-budget|facade-cost|facade-design|facade-series|building-mesh|design-mass)$/;
const hook=registerHooks({resolve:(s,c,n)=>n(deps.test(s)?s+'.ts':s,c)});
const {priceDesigns}=await import('../lib/cad-edit.ts');
const {facadePair}=await import('../lib/facade-series.ts');
const {exampleRates}=await import('../lib/facade-cost.ts');
const {budgetDefaults}=await import('../lib/extension-budget.ts');
const {initialPlans,revisePlans}=await import('../lib/cad-plan.ts');
const {pricePlan,planMeasures,planCsv,schedule,planDefaults}=await import('../lib/cad-plan-cost.ts');
hook.deregister();

const p={...budgetDefaults,partition:3100000,finish:42000,overhead:7,reserve:4,vat:10};
const rates={partition:96010,wet:58003,relocate:145000};
function sample(){
  const floor=(id,south,add)=>({id,add,floors:[{role:'addition',floor:3,bottom:7,top:10.5,
    ring:[[0,south],[12,south],[12,7.8],[6,7.8],[6,8],[0,8]],handles:['abc'],basis:'test',openings:[]}]});
  const src={room:{x0:8.7,y0:.3,x1:11.7,y1:2.3},shell:.3,t:.15,door:{x:9.4,width:1},
    stair:{x0:.15,y0:5,x1:5.4,y1:7.85},entry:{x:2.5,width:1.2},handles:['AA','BB'],columns:[]};
  const study={count:2,models:[{id:'Before',floors:[]},floor('A',.8,66),floor('B',.2,73)],interior:src};
  const designs=facadePair(study,{front:true,corner:0},{finish:'white',pattern:'vertical'}).designs;
  const rows=priceDesigns(study,designs,exampleRates,p).map(x=>x.budget);
  const start=initialPlans(study);
  const edit=(plans,text)=>revisePlans(plans,src,parsePlanCommand(text));
  const price=(next,i,r=rates)=>pricePlan(start[i],next[i],rows[i],p,r);
  return {src,start,rows,edit,price};
}

// Recompute from the original bill of quantities, independent of budgetTotals.
function checkTotals(cost,row,delta){
  const direct=row.lines.reduce((s,l)=>s+l.amount,0)+delta;
  const indirect=Math.round(direct*7/100);
  const reserve=Math.round((direct+indirect)*4/100);
  const supply=direct+indirect+reserve;
  const tax=Math.round(supply*10/100),total=supply+tax;
  const expected={direct,indirect,reserve,supply,tax,total,perArea:Math.round(total/row.add),change:total-row.total};
  for(const [k,v] of Object.entries(expected))assert.equal(cost[k],v,k);
}

test('opposite partition edits change only net wall and wet quantities before one set of markups',()=>{
  const {start,rows,edit,price}=sample(),original=structuredClone([start,rows]);
  const wider=edit(start,'A안 서측벽 왼쪽으로 250mm 이동');
  const next=edit(wider,'B안 서측벽 오른쪽으로 250mm 이동');
  for(const [i,sign] of [1,-1].entries()){
    const c=price(next,i);
    for(const k of ['outer','inner','usableArea','add','stair','shell'])assert.deepEqual(next[i][k],start[i][k]);
    assert.deepEqual(planMeasures(start[i]),{length:5.15,face:11.805});
    assert.deepEqual([c.wall,c.wet,c.moved],[sign*.675,sign*.5,false]);
    // Unit prices produce fractional won, including a negative half won.
    assert.deepEqual([c.wallCost,c.wetCost,c.doorCost],[sign*64807,sign*29002,0]);
    checkTotals(c,rows[i],sign*93809);
    assert.equal(Math.sign(c.change),sign);
  }
  assert.deepEqual([start,rows],original);
});

test('door-only fee is optional, paid once per final offset, and fully reversed at baseline',()=>{
  const {start,rows,edit,price}=sample();
  const first=edit(start,'A안 문 오른쪽으로 100mm 이동');
  const next=edit(first,'A안 문 오른쪽으로 200mm 이동');
  const c=price(next,0);
  assert.deepEqual(c,price(first,0));
  assert.deepEqual([c.wall,c.wet,c.moved,c.doorCost],[0,0,true,rates.relocate]);
  checkTotals(c,rows[0],rates.relocate);
  checkTotals(price(next,0,planDefaults),rows[0],0);
  checkTotals(price(next,1),rows[1],0);
  const larger=edit(next,'두 안 화장실 깊이 2.2m');
  assert.equal(price(larger,0).doorCost,rates.relocate);
  assert.equal(price(larger,1).doorCost,0);
  const restored=edit(edit(larger,'두 안 화장실 깊이 2m'),'A안 문 왼쪽으로 300mm 이동');
  for(const i of [0,1]){
    assert.deepEqual(price(restored,i),price(start,i));
    checkTotals(price(restored,i),rows[i],0);
  }
});

test('reject invalid rates, savings beyond the parent cost line, and mismatched estimates',()=>{
  const {start,rows,edit,price}=sample();
  const smaller=edit(start,'두 안 화장실 깊이 1.75m');
  for(const k of Object.keys(rates)){
    for(const v of [-1,.1,NaN,Infinity,k==='relocate'?1e10+1:1e8+1])
      assert.throws(()=>price(smaller,0,{...rates,[k]:v}),/정수/);
  }
  for(const k of ['partition','wet'])assert.throws(()=>price(smaller,0,{...rates,[k]:1e8}),/절감액/);
  checkTotals(price(smaller,0,{partition:0,wet:0,relocate:0}),rows[0],0);
  assert.throws(()=>pricePlan(start[0],smaller[0],rows[1],p,rates),/일치/);
  assert.throws(()=>pricePlan(start[0],smaller[0],{...rows[0],add:67},p,rates),/일치/);
});

test('CSV identifies both plans, CAD evidence, signed changes, review notes and escaped history',()=>{
  const {src,start,rows,edit,price}=sample();
  const history=['두 안 화장실 깊이 1.75m','A안 문 왼쪽으로 100mm 이동'];
  const next=history.reduce(edit,start);
  const results=rows.map((row,i)=>({row,base:start[i],next:next[i],cost:price(next,i),
    conflicts:['수정 검토'],previous:['기준 검토']}));
  const csv=planCsv(results,src,rates,p,[...history,' =SUM("a",1)']);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes('"DWG 근거","#AA","#BB"'));
  assert.ok(csv.includes('"변경 3","\' =SUM(""a"",1)"'));
  assert.ok(csv.includes('"값",96010,58003,145000,7,4,10'));
  assert.equal(schedule(next[0])['문 왼쪽 끝 X mm'],9300);
  assert.equal(schedule(next[1])['화장실 깊이 mm'],1750);
  const lines=csv.split('\r\n');
  for(const {row,cost} of results){
    const prefix='"'+row.plan+'",';
    for(const [label,c,note] of [['기준',row,'기준 검토'],['수정',cost,'수정 검토']]){
      const line=lines.find(l=>l.startsWith(prefix+'"'+label+'",'));
      assert.ok(line.includes([c.direct,c.indirect,c.reserve,c.supply,c.tax,c.total,c.total-row.total].join(',')));
      assert.ok(line.includes(note));
    }
    assert.ok(lines.includes(prefix+'"습식 마감 차액","㎡",-0.75,58003,-43502'));
    assert.ok(lines.includes(prefix+'"문 좌우 이동","식",'+(row.plan==='A'?'1,145000,145000':'0,145000,0')));
  }
});
