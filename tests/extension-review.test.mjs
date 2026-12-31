import assert from 'node:assert/strict';
import test from 'node:test';
import { authorities, discrepancies, evaluateExtension, planningScope } from '../lib/extension-review.ts';

// These are fictional inputs to the review engine, not records or local regulations.
function example(){
  const building={
    purpose:'근린생활시설 및 다중주택',lotArea:200,footprint:120,gross:500,farArea:470,above:5,height:15,parking:3,
    floors:[1,2,3,4,5].map(i=>({label:'지상 '+i+'층',area:100,use:i<3?'근린생활시설':'다중주택'})),
  };
  const site={lot:{sigunguCd:'11999',address:'서울특별시 가상구 예시동 9001-2'},
    land:{area:200,zones:'도시지역, 준공업지역(모의 구역)'},buildings:[building]};
  const plan={title:'합성 면적표',address:site.lot.address,lotArea:200,
    before:{gross:500,footprint:120,far:470,above:5,height:15},
    after:{gross:550,footprint:120,far:520,above:6,height:18},
    floor:6,use:'창고',added:50,notes:[],warnings:[]};
  return {site,building,plan};
}
function run(ctx,overrides={}){
  return evaluateExtension(ctx,{area:200,category:'unknown',...ctx.plan?.after,...overrides});
}
function row(result,name){
  const match=result.rows.filter(item=>item.name===name);
  assert.equal(match.length,1,name+' / '+result.errors.join(' '));
  return match[0];
}
function blocked(result){
  assert.ok(result.errors.length);
  assert.equal(result.metrics,undefined);
  assert.deepEqual(result.rows,[]);
}

test('reconciles DWG prior with ledger and keeps FAR area distinct from gross',()=>{
  const ctx=example();
  ctx.plan.address=ctx.plan.address.replaceAll(' ','  ');
  assert.deepEqual(discrepancies(ctx),[]);
  const result=run(ctx);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.metrics.delta,50);
  assert.equal(result.metrics.farRate,260);
  assert.equal(result.metrics.coverage,60);
  assert.equal(result.metrics.coverageSpare,0);
  assert.equal(result.metrics.farSpare,280);
  assert.equal(row(result,'건폐율').state,'수치 이내');
  assert.equal(row(result,'최고높이').state,'산정 보류');
  assert.match(result.summary,/보류/);
  for(const item of result.rows)for(const ref of item.refs)assert.ok(Object.hasOwn(authorities,ref));
});

test('a different parcel, unresolved buildings, inconsistent dimensions or a failed scan block all numerical findings',()=>{
  for(const change of [
    c=>c.plan.address+='0', c=>c.site.land.area++, c=>c.plan.lotArea++, c=>c.site.buildings.push({...c.building}),
    c=>c.plan.before.gross++, c=>c.plan.before.footprint++, c=>c.plan.before.far++, c=>c.plan.before.above++,
    c=>c.plan.before.height++, c=>c.plan.warnings.push('입력 대조 필요'), c=>delete c.building.gross,
  ]){
    const ctx=example();
    change(ctx);
    blocked(run(ctx));
  }
});

test('no automatic industrial limits in another Seoul zone, mixed zones or another municipality',()=>{
  for(const [sigunguCd,zones] of [['11999','일반상업지역'],['11999','준공업지역, 일반주거지역'],
    ['11999','준공업지역예정지'],['11999',undefined],['41999','준공업지역']]){
    const ctx=example();
    ctx.site.lot.sigunguCd=sigunguCd;
    ctx.site.land.zones=zones;
    assert.equal(planningScope(ctx).quasi,false);
    const result=run(ctx);
    for(const name of ['건폐율','용적률','최고높이'])assert.equal(row(result,name).state,'산정 보류');
    if(sigunguCd==='41999')assert.equal(row(result,'부설주차장').state,'산정 보류');
    const manual=run(ctx,{coverageLimit:55,farLimit:250,heightLimit:17});
    for(const name of ['건폐율','용적률','최고높이'])assert.equal(row(manual,name).state,'기준 초과');
  }
});

test('special or unclassified uses and missing area prevent an unsupported FAR comparison',()=>{
  const ctx=example();
  for(const change of [{category:'other'},{far:undefined}])
    assert.equal(row(run(ctx,change),'용적률').state,'산정 보류');
  ctx.building.floors[0].use='오피스텔';
  assert.equal(row(run(ctx),'용적률').state,'산정 보류');
  assert.equal(row(run(ctx,{farLimit:260}),'용적률').state,'수치 이내');
});

test('the district rule requires all scope markers and leaves the unresolved street band open',()=>{
  const ctx=example();
  // Jurisdiction selectors only, no parcel number or cadastral record.
  ctx.site.lot={sigunguCd:'11200',address:'성수동1가 가상필지'};
  ctx.plan.address=ctx.site.lot.address;
  ctx.site.land.zones='준공업지역, 지구단위계획구역(2026. 9. 3.)';
  const height=(height,zone)=>row(run(ctx,{height,zone}),'최고높이').state;
  assert.equal(planningScope(ctx).local,true);
  assert.equal(height(70),'수치 이내');
  assert.equal(height(71),'추가 확인');
  assert.equal(height(71,'other'),'기준 초과');
  assert.equal(height(100,'street'),'수치 이내');
  assert.equal(height(101),'기준 초과');
  assert.match(row(run(ctx),'건축한계선·기존 건물').text,/누계/);
  ctx.site.land.zones+=', 특별계획구역';
  assert.equal(planningScope(ctx).local,false);
  assert.equal(height(70,'street'),'산정 보류');
});

test('compares the original values at limits even if the rendered percentages round identically',()=>{
  const ctx=example();
  const at=run(ctx,{gross:830,far:800,heightLimit:18});
  const beyond=run(ctx,{gross:830,far:800.0001,footprint:120.0001,heightLimit:18,height:18.0001});
  for(const name of ['건폐율','용적률','최고높이']){
    assert.equal(row(at,name).state,'수치 이내');
    assert.equal(row(beyond,name).state,'기준 초과');
  }
  assert.match(beyond.summary,/초과/);
});

test('invalid totals, incomplete values, implausible limits and invalid parking carry stop the calculation',()=>{
  for(const change of [{gross:500},{gross:499},{gross:NaN},{area:0},{area:Infinity},{footprint:551},
    {above:4},{above:5.5},{far:551},{far:-1},{height:0},{heightLimit:-1},{coverageLimit:101},
    {farLimit:0},{carried:-.01},{carried:.5},{carried:NaN}]){
    blocked(run(example(),change));
  }
});

test('notice area thresholds are inclusive and never amount to permit approval',()=>{
  for(const [base,storeys,limit] of [[500,3,50],[1000,5,85],[500,2,85]]){
    const ctx=example();
    delete ctx.plan;
    ctx.building.gross=base;
    ctx.building.above=storeys;
    const notice=delta=>row(run(ctx,{gross:base+delta,footprint:120,above:storeys}),'증축 신고·허가');
    assert.equal(notice(limit).state,'절차 확인');
    assert.match(notice(limit).text,/면적 조건 이내/);
    assert.match(notice(limit+.0001).text,/범위 초과/);
  }
});

test('treats the drawing use as provisional and distinguishes a fourth housing floor',()=>{
  const ctx=example();
  for(const category of ['unknown','storage','auxiliary'])
    assert.equal(row(run(ctx,{category}),'다중주택과 증축 용도').state,'추가 확인');
  assert.equal(row(run(ctx,{category:'housing'}),'다중주택과 증축 용도').state,'기준 초과');
  assert.equal(row(run(ctx,{category:'housing',above:5}),'다중주택과 증축 용도').state,'추가 확인');
});

test('warehouse parking preserves unknown carry and rounds only after adding prior fractions',()=>{
  const ctx=example();
  const parking=change=>row(run(ctx,{gross:566.75,category:'storage',...change}),'부설주차장');
  assert.match(parking({}).text,/누계 미확인/);
  assert.doesNotMatch(parking({}).text,/추가 \d+대/);
  assert.match(parking({carried:.24}).text,/추가 0대/);
  assert.match(parking({carried:.25}).text,/추가 1대/);
  assert.equal(parking({carried:.25}).state,'추가 확인');
  assert.doesNotMatch(parking({category:'auxiliary',carried:.25}).text,/267/);
});

test('six-storey procedure flags, excluded rooftop, fire escape aggregate and lift thresholds remain independent',()=>{
  const ctx=example();
  ctx.building.floors.push({label:'옥탑',area:80,excluded:true});
  const result=run(ctx);
  assert.match(row(result,'구조안전').text,/구조기술사/);
  assert.equal(row(result,'소방·진입창').state,'절차 확인');
  assert.equal(row(result,'계단실·옥탑 면적').state,'추가 확인');
  assert.match(row(result,'피난·내화').text,/150\.00㎡/);
  assert.doesNotMatch(row(run(ctx,{above:5}),'구조안전').text,/구조기술사/);
  assert.doesNotMatch(row(run(ctx,{gross:570}),'피난·내화').text,/150\.00㎡/);
  const lift=change=>row(run(ctx,change),'승강기').state;
  assert.equal(lift({height:31,gross:1999.99}),'규모 미달');
  assert.equal(lift({height:31,gross:2000}),'추가 확인');
  assert.equal(lift({height:31.1}),'추가 확인');
  assert.equal(lift({height:undefined}),'추가 확인');
});
