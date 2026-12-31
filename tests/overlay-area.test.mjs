import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(specifier,ctx,next)=>next(
  /^\.\/(overlay-geometry|overlay-outline|overlay-revision|extension-review)$/.test(specifier)
    ?specifier+'.ts':specifier,ctx)});
const {studyArea,recalculate}=await import('../lib/overlay-area.ts');
hook.deregister();

// Synthetic 8 by 6 m column grid. The original total, FAR area and outer
// perimeter all differ, so confusing these bases will fail the assertions.
function context(){
  const lot={address:'가상시 가상동 1',sigunguCd:'11000'};
  const building={gross:250,farArea:200,above:5,footprint:50,lotArea:100,height:15,parking:1,
    purpose:'창고시설',floors:[...Array.from({length:5},(_,i)=>({label:(i+1)+'층',use:'창고',area:50})),
      {label:'옥탑1층',use:'계단실',area:4,excluded:true}]};
  const before={gross:250,far:200,footprint:50,above:5,height:15};
  const after={gross:298,far:248,footprint:50,above:6,height:18};
  const plan={address:lot.address,lotArea:100,before,after,added:48,floor:6,use:'창고',warnings:[]};
  const site={lot,land:{area:100,zones:'준공업지역'},buildings:[building]};
  return {ctx:{site,building,plan},scenario:{...after,area:100,category:'storage'}};
}
const line=(handle,points,layer='WALL',kind='벽체선')=>({handle,layer,kind,points});
const post=(id,x,y)=>line(id,[[x-.1,y-.1],[x+.1,y-.1],[x+.1,y+.1],[x-.1,y+.1],[x-.1,y-.1]],'COL','기둥');
function layout(revised=false,step=false){
  const y=revised?1:0,u=revised&&step?5.6:6;
  // The exterior step occurs at 4. The fixed wall axis is at 3.7.
  const shell=[[-.2,y-.2],[8.2,y-.2],[8.2,u+.2],[4,u+.2],[4,6.2],[-.2,6.2],[-.2,y-.2]];
  if(u===6)shell.splice(3,2);
  return [line('S',shell),line('RC1',[[3.6,4],[3.6,6.05]],'기존RC'),
    line('RC2',[[3.8,4],[3.8,6.05]],'기존RC'),line('P',[[8,1],[9,1]],'외부부속'),
    post('C1',0,y),post('C2',8,y),post('C3',8,u),post('C4',0,6)];
}
const study=(items=layout(true),original=layout(),ctx=context())=>studyArea(original,{items,axis:1},ctx);
const finding=(review,name)=>review.rows.find(r=>r.name===name);

test('area study keeps register, floor, footprint and finish envelope separate',()=>{
  const ctx=context(),source=layout(),items=layout(true),snapshot=structuredClone({ctx,source,items});
  const r=study(items,source,ctx);
  assert.equal(r.reason,'');
  assert.equal(r.sourceOuter,53.76);
  assert.equal(r.outerArea,45.36);
  assert.equal(r.floor.area,40);
  assert.equal(r.floor.sourceArea,48);
  assert.deepEqual(r.floor.parts,[{length:8,width:5}]);
  assert.equal(r.floor.ring.length,4);
  assert.deepEqual(r.handles,['S']);
  assert.ok(r.notes.some(s=>s.includes('부속')));
  assert.equal(r.review.scenario.gross,290);
  assert.equal(r.review.scenario.far,240);
  assert.equal(r.review.metrics.coverage,50);
  assert.equal(r.review.metrics.farRate,240);
  assert.equal(r.prior.scenario.gross,298);
  assert.equal(r.stress.scenario.gross,295.36);
  assert.match(finding(r.review,'피난·내화').text,/90\.00㎡/);
  assert.match(finding(r.review,'계단실·옥탑 면적').text,/4\.00㎡/);
  assert.match(finding(r.review,'부설주차장').text,/40\.00㎡/);
  assert.equal(finding(r.review,'구조안전').state,'절차 확인');
  assert.equal(finding(r.review,'소방·진입창').state,'절차 확인');
  assert.deepEqual({ctx,source,items},snapshot);
});

test('one step uses the retained wall pair, not the outer corner or the post midpoint, on either axis',()=>{
  const swap=items=>items.map(e=>({...e,points:e.points.map(([x,y])=>[y,x])}));
  const a=layout(),b=layout(true,true);
  for(const r of [study(b,a),studyArea(swap(a),{axis:0,items:swap(b)},context())]){
    assert.equal(r.reason,'');
    assert.equal(r.outer.length,6);
    assert.equal(r.outerArea,43.68);
    assert.equal(r.floor.ring.length,6);
    assert.deepEqual(r.floor.joint,['RC1','RC2']);
    assert.deepEqual(r.floor.parts,[{length:3.7,width:5},{length:4.3,width:4.6}]);
    assert.equal(r.floor.area,38.28);
    assert.equal(r.review.scenario.gross,288.28);
    assert.equal(r.review.scenario.far,238.28);
  }
});

test('manual limits, height, land and parking carry are respected without reusing stale totals',()=>{
  const ctx=context();
  Object.assign(ctx.scenario,{height:26,area:125,carried:.4,coverageLimit:39,farLimit:193,heightLimit:25,
    gross:700,far:650,footprint:123,above:9});
  const {review,notes,prior}=study(layout(true),layout(),ctx);
  assert.equal(review.scenario.above,6);
  assert.equal(review.metrics.coverage,40);
  assert.equal(review.metrics.farRate,192);
  assert.equal(finding(review,'건폐율').state,'기준 초과');
  assert.equal(finding(review,'최고높이').state,'기준 초과');
  assert.equal(finding(prior,'용적률').state,'기준 초과');
  assert.equal(finding(review,'용적률').state,'수치 이내');
  assert.match(finding(review,'부설주차장').text,/추가 1대/);
  assert.ok(notes.some(s=>s.includes('대지면적')));
});

test('a partially excluded or missing FAR schedule does not silently use the gross increase',()=>{
  for(const far of [undefined,232,200]){
    const ctx=context();
    ctx.ctx.plan.after.far=far;
    const {review,notes}=study(layout(true),layout(),ctx);
    assert.equal(review.scenario.gross,290);
    assert.equal(review.scenario.far,undefined);
    assert.equal(review.metrics.farRate,undefined);
    assert.equal(finding(review,'용적률').state,'산정 보류');
    assert.ok(notes.some(s=>s.includes('용적률')&&s.includes('보류')));
  }
});

test('missing perimeter, stale objects, ambiguous core and mismatched schedule stop the review',()=>{
  const broken=layout(true);
  broken[0].points.pop();
  assert.equal(study(broken).outer,undefined);
  const ctx=context();
  ctx.ctx.plan.added=49;
  const stale=layout(true);stale[1].handle='replaced';
  const extra=line('RC3',[[3.95,4],[3.95,6]],'기존RC');
  const shifted=layout(true);shifted[4]=post('C1',.5,1);
  const invalid=layout(true);invalid[2].points[0][0]=NaN;
  for(const result of [
    study(stale),study(shifted),study(invalid),study(layout(true),layout(),ctx),
    study(layout(true,true).slice(2),layout().slice(2)),
    study([...layout(true,true),extra],[...layout(),extra]),
    study(layout(true,true).filter(e=>e.handle!=='RC2'),layout().filter(e=>e.handle!=='RC2')),
    studyArea(layout(),{axis:1,items:layout(true)}),
  ]){
    assert.ok(result.reason);
    assert.equal(result.review,undefined);
    assert.equal(result.floor,undefined);
  }
});

test('no double counting across buildings, multiple storeys, changed footprints or invalid additions',()=>{
  for(const n of [0,-1,NaN,Infinity,49])assert.equal(recalculate(context(),n),undefined);
  assert.equal(recalculate(context(),52,true).scenario.gross,302);
  for(const change of [
    c=>c.site.buildings.push(c.building),c=>c.plan.after.footprint++,
    c=>c.plan.before.gross--,c=>c.plan.after.gross++,c=>c.plan.floor++,
    c=>c.plan.after.above++,c=>c.plan.address='가상시 다른동 2',c=>c.plan.warnings.push('검토 보류'),
  ]){
    const input=context();
    change(input.ctx);
    assert.equal(recalculate(input,40),undefined);
    assert.equal(study(layout(true),layout(),input).review,undefined);
  }
});
