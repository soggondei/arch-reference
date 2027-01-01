import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const deps=/^\.\/(extension-budget|cad-union|facade-cost|facade-design|facade-series|building-mesh|design-mass)$/;
const hook=registerHooks({resolve:(s,c,n)=>n(deps.test(s)?s+'.ts':s,c)});
const {editDesigns,windowList,priceDesigns,editReport}=await import('../lib/cad-edit.ts');
const {parseCadCommand}=await import('../lib/cad-edit-command.ts');
const {facadePair}=await import('../lib/facade-series.ts');
const {exampleRates}=await import('../lib/facade-cost.ts');
const {extensionBudget,editedBudget,budgetDefaults}=await import('../lib/extension-budget.ts');
hook.deregister();

function sample(front=true){
  const pose={front,corner:0};
  const building=(id,add,w)=>({id,add,floors:[{role:'addition',floor:3,bottom:7,top:11,
    ring:[[0,0],[w,0],[w,5],[4,5],[4,5.1],[0,5.1]],handles:['abc'],basis:'test',openings:[]}]});
  const study={count:2,models:[{id:'Before',floors:[]},building('A',32,8),building('B',33,8.2)]};
  const base=facadePair(study,pose,{finish:'white',pattern:'vertical'}).designs;
  const edit=(current,text)=>editDesigns(study,pose,current,parseCadCommand(text));
  const price=(current,rates=exampleRates,p=budgetDefaults)=>priceDesigns(study,current,rates,p);
  return {study,pose,base,edit,price};
}

test('cumulative edits preserve centres, mm sections, the source model and every undo state',()=>{
  const {study,base,edit,price}=sample();
  const source=structuredClone([study,base]),history=[base];
  const first=edit(base,'두 안 창턱 900mm, 창 높이 2000mm');
  const snapshot=structuredClone(first);
  history.push(first);
  const second=edit(first,'A안 창 폭을 100mm 줄이고 창턱을 10cm 올려줘');
  history.push(second);
  const third=edit(second,'B안 창 높이를 0.2m 줄여줘');
  history.push(third);
  const rows=price(third);
  assert.deepEqual(rows[0].windows[0],{id:'W01',wall:1,from:590,width:820,height:2000,sill:1000,head:3000,fins:0,area:1.64});
  assert.deepEqual(rows[0].windows.map(w=>w.from+w.width/2),[1000,3000,5000,7000]);
  assert.equal(rows[0].cost.windows,6.56);
  assert.equal(rows[1].windows[0].height,1800);
  assert.equal(rows[1].windows[0].sill,900);
  assert.equal(rows[1].windows[0].head,2700);
  assert.deepEqual(third[0],second[0]);
  assert.deepEqual(second[1],first[1]);
  for(const [i,r] of rows.entries()){
    assert.deepEqual(r.design.model.floors.at(-1).ring,base[i].model.floors.at(-1).ring);
    assert.equal(r.budget.add,base[i].model.add);
    assert.equal(r.cost.gross,price(base)[i].cost.gross);
  }
  history.pop();history.pop();
  assert.deepEqual(history.at(-1),snapshot);
  assert.deepEqual(price(history.at(-1)),price(snapshot));
  assert.deepEqual([study,base],source);
});

test('unilateral finish pricing only adjusts its wall line and downstream markups',()=>{
  const {study,base,edit,price}=sample();
  const rates={...exampleRates,waste:5,metal:180000,other:9700,common:78000,overhead:3};
  const changed=edit(base,'A안 외장재를 징크로 바꿔줘');
  const before=price(base,rates),after=price(changed,rates);
  const [a,b]=after.map(x=>x.budget);
  assert.deepEqual(after[1],before[1]);
  assert.deepEqual(after[0].windows,before[0].windows);
  const original=before[0].budget.lines.find(l=>l.id==='wall');
  const wall=a.lines.find(l=>l.id==='wall');
  assert.equal(wall.price,rates.metal);
  assert.equal(wall.amount,Math.round(after[0].cost.clad*1.05*rates.metal));
  assert.equal(a.direct-before[0].budget.direct,wall.amount-original.amount);
  const indirect=Math.round(a.direct/10),reserve=Math.round((a.direct+indirect)/10);
  assert.equal(a.total,a.direct+indirect+reserve+Math.round((a.direct+indirect+reserve)/10));
  assert.ok(a.total>before[0].budget.total);
  const costs=after.map(x=>x.cost);
  assert.deepEqual(editedBudget(study,costs,rates,budgetDefaults),[a,b]);
  assert.throws(()=>editedBudget(study,costs.toReversed(),rates,budgetDefaults));
  assert.throws(()=>editedBudget(study,[costs[0]],rates,budgetDefaults));
  assert.throws(()=>extensionBudget(study,costs,rates,budgetDefaults));
  assert.deepEqual(price(changed,{...rates,metal:rates.white}).map(r=>r.budget.total),before.map(r=>r.budget.total));
});

test('new patterns regenerate the bays first, then apply dimensions, including on a second face',()=>{
  const {base,edit,price}=sample(false);
  const first=edit(base,'A안 창 폭 500mm, 창턱 850mm');
  const changed=edit(first,'A안 창호를 수직 루버창으로 바꾸고 창 높이를 2m로 바꿔줘');
  const rows=price(changed),ws=rows[0].windows;
  assert.equal(new Set(ws.map(w=>w.wall)).size,2);
  assert.ok(ws.every(w=>w.width!==500&&w.sill===560&&w.height===2000&&w.fins>0));
  assert.equal(rows[0].cost.finLength,ws.reduce((s,w)=>s+2*w.fins,0));
  assert.deepEqual(rows[1].windows,windowList(base[1]));
  const retained=edit(first,'A안 창호를 세로 분절창으로 바꾸고 창턱을 5cm 올려줘');
  assert.ok(windowList(retained[0]).every(w=>w.width===500&&w.sill===900));
});

test('rejects unspecified targets, no-ops, invalid bounds and overlaps without partial updates',()=>{
  const {base,edit}=sample();
  const original=structuredClone(base);
  for(const text of ['창턱 500mm','두 안 창턱 760mm','A안 외장재 백색 미장',
    'B안 창턱 3500mm','두 안 창턱 1m 내려줘','두 안 창 높이 199mm','A안 창 폭 199mm',
    'A안 창 폭 3m','B안 창 높이 5m','A안 창 높이를 3m 줄여줘'])
    assert.throws(()=>edit(base,text),/[가-힣]/,text);
  assert.deepEqual(base,original);
  const shifted=structuredClone(base);
  const opening=shifted[1].model.floors.at(-1).openings[1];
  for(const p of [opening.a,opening.b])p[0]-=.85;
  const snapshot=structuredClone(shifted);
  assert.throws(()=>edit(shifted,'두 안 창 폭을 300mm 늘려줘'),/겹/);
  assert.deepEqual(shifted,snapshot);
});

test('minimum dimensions and floor-to-ceiling boundaries remain measurable',()=>{
  const {base,edit,price}=sample();
  // In binary floating point, 1.0 - 0.8 falls slightly short of 0.2.
  const narrow=edit(base,'두 안 창턱 800mm, 창 높이 200mm, 창 폭 200mm');
  for(const r of price(narrow)){
    assert.ok(r.windows.every(w=>w.width===200&&w.height===200&&w.area===.04));
    assert.equal(r.cost.windows,.16);
  }
  const full=edit(narrow,'두 안 창턱 0mm, 창 높이 4000mm');
  assert.ok(windowList(full[0]).every(w=>w.sill===0&&w.head===4000));
  assert.throws(()=>edit(full,'두 안 창턱 1mm 올려줘'));
  const level=structuredClone(base);
  level[0].model.floors.at(-1).top=10.7;
  const atCeiling=edit(level,'A안 창턱 1m, 창 높이 2.7m');
  assert.ok(windowList(atCeiling[0]).every(w=>w.head===3700));
});

test('CSV contains both schedules, 32 line items, totals, signed change and literal history',()=>{
  const {base,pose,edit,price}=sample();
  const command='B안 외장재를 벽돌로 변경하고 창 높이를 2m로 변경해줘';
  const before=price(base),after=price(edit(base,command));
  const report=editReport(before,after,pose,budgetDefaults,[command,'=1+1']);
  assert.equal(report.charCodeAt(0),0xfeff);
  assert.ok(report.includes(command));
  assert.ok(report.includes("\"'=1+1\""));
  const rows=report.split('\r\n');
  for(const [i,{budget:b,windows}] of after.entries()){
    const p=before[i].budget,plan='"'+b.plan+'"';
    assert.ok(rows.some(line=>line.startsWith(plan+',"수정",')&&line.endsWith(','+b.total+','+(b.total-p.total))));
    for(const w of windows)assert.ok(rows.includes([plan,'"수정"','"'+w.id+'"',w.wall,w.from,w.width,w.height,
      w.sill,w.head,w.fins,w.area].join(',')));
    for(const [j,line] of b.lines.entries()){
      const was=p.lines[j];
      const prefix=[plan,'"'+line.label+'"','"'+line.unit+'"',was.qty,line.qty,was.price,line.price,
        was.amount,line.amount,line.amount-was.amount].join(',')+',';
      assert.equal(rows.filter(s=>s.startsWith(prefix)).length,1);
    }
  }
});
