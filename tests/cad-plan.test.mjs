import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {parsePlanCommand as parse} from '../lib/cad-plan-command.ts';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/(design-mass|cad-union)$/.test(s)?s+'.ts':s,c)});
const {initialPlans,revisePlans,width,depth,windowConflicts}=await import('../lib/cad-plan.ts');
hook.deregister();

// The north side of this synthetic storey steps inward by 0.2 m to the
// east. Both revised south edges are north of the original room.
const box=(x0,y0,x1,y1)=>({x0,y0,x1,y1});
function study(){
  const model=(id,south,add)=>({id,add,floors:[{
    role:'addition',floor:3,bottom:7,top:10.5,
    ring:[[0,south],[12,south],[12,7.8],[6,7.8],[6,8],[0,8]]
  }]});
  return {count:2,models:[{id:'Before'},model('B',.2,73),model('A',.8,66)],
    interior:{room:box(8.7,.3,11.7,2.3),shell:.3,t:.15,door:{x:9.4,width:1},
      stair:box(.15,5,5.4,7.85),entry:{x:2.5,width:1.2},handles:[],columns:[]}};
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-6,actual+' ≠ '+expected);
function closed(p){
  const {room,walls,t,door}=p;
  near(width(room)*depth(room),p.roomArea);
  near(t*door.width,p.thresholdArea);
  near(walls.reduce((sum,r)=>sum+width(r)*depth(r),0),p.wallArea);
  near((width(room)+t)*(depth(room)+t),p.wallArea+p.thresholdArea+p.roomArea);
  near(p.roomArea+p.wallArea+p.thresholdArea+p.storageArea,p.usableArea);
  assert.equal(walls[1].x1,door.x);
  near(walls[2].x0,door.x+door.width);
  assert.equal(walls[0].x1,room.x0);
  assert.equal(walls[1].y0,room.y1);
}

test('source room tracks each interior southeast corner, preserving the stair and stepped ceiling outline',()=>{
  const source=study(),snapshot=structuredClone(source);
  const [a,b]=initialPlans(source);
  assert.deepEqual(source,snapshot);
  assert.deepEqual(a.room,box(8.7,1.1,11.7,3.1));
  assert.deepEqual(b.room,box(8.7,.5,11.7,2.5));
  assert.deepEqual([a.plan,b.plan],['A','B']);
  assert.deepEqual([a.add,b.add],[66,73]);
  // Independently sum three strips, excluding the RC overlap.
  near(a.usableArea,5.1*3.9+.3*6.6+6*6.4);
  near(b.usableArea,a.usableArea+11.4*.6);
  for(const p of [a,b]){
    assert.deepEqual(p.stair,source.interior.stair);
    assert.deepEqual(p.entry,source.interior.entry);
    near(p.roomArea,6);near(p.wallArea,.6225);near(p.thresholdArea,.15);closed(p);
  }
});

test('combined wall, clear-depth and opening edits update both copies with no mutation or area drift',()=>{
  const source=study(),start=initialPlans(source),before=structuredClone(start);
  const cmd=parse('두 안 서측 벽을 왼쪽으로 250mm 옮기고 깊이를 225cm로 바꾸고 출입문을 왼쪽으로 150mm 이동해줘');
  const next=revisePlans(start,source.interior,cmd);
  assert.deepEqual(start,before);
  for(const [i,p] of next.entries()){
    const old=start[i];
    assert.deepEqual(p.door,{x:9.25,width:1});
    assert.equal(p.room.x0,8.45);assert.equal(depth(p.room),2.25);
    near(p.roomArea,7.3125);near(p.wallArea,.6975);near(p.storageArea,old.storageArea-1.3875);
    for(const k of ['outer','inner','usable','usableArea','entry','stair','floor','add'])assert.deepEqual(p[k],old[k]);
    closed(p);
  }
  const undo=revisePlans(next,source.interior,parse('두 안 화장실 크기 3m × 2m, 문을 우측으로 15cm 이동'));
  assert.deepEqual(undo,before);
});

test('plan-specific edits accumulate, moving a door alone preserves all areas and changes both jambs',()=>{
  const s=study(),start=initialPlans(s);
  const first=revisePlans(start,s.interior,parse('A안 문 왼쪽으로 300mm 이동'));
  assert.deepEqual(first[1],start[1]);assert.notDeepEqual(first[0].walls,start[0].walls);
  for(const k of ['roomArea','wallArea','thresholdArea','storageArea','usableArea','add'])assert.equal(first[0][k],start[0][k]);
  const second=revisePlans(first,s.interior,parse('B안 북측벽 위쪽으로 20cm 이동'));
  assert.deepEqual(second[0],first[0]);near(second[1].roomArea,6.6);
  const final=revisePlans(second,s.interior,parse('두 안 화장실 폭 3.2m'));
  assert.equal(final[0].door.x,9.1);assert.equal(final[1].door.x,9.4);
  near(final[0].roomArea,6.4);near(final[1].roomArea,7.04);
  final.forEach(closed);
});

test('block misplaced openings, tiny or oversized rooms, stair and door clearance encroachment',()=>{
  const s=study(),p=initialPlans(s);
  for(const [text,reason] of [
    ['A안 출입문 왼쪽으로 700mm 이동',/개구/],
    ['B안 서측벽 오른쪽으로 1m 이동',/개구/],
    ['두 안 화장실 깊이 90cm',/회전/],
    ['A안 화장실 크기 9m × 3m',/계단 출입문/],
    ['A안 화장실 크기 8m × 4m',/계단실/],
    ['A안 화장실 깊이 6m',/화장실 문 앞/],
    ['A안 화장실 깊이 8m',/경계/],
    ['A안 화장실 폭 3m',/같은 치수/]
  ])assert.throws(()=>revisePlans(p,s.interior,parse(text)),reason,text);
});

test('reject column contact at wall, swing and approach even when only the second copy fails',()=>{
  for(const column of [box(8.19,.6,8.28,.78),box(9.17,1.8,9.29,1.95),box(9.12,2.95,9.26,3.05)]){
    const s=study();
    // Shift A far enough north to isolate B's wall, swing and approach.
    const ring=s.models[2].floors[0].ring;
    ring[0][1]=ring[1][1]=1.85;
    s.interior.columns=[column];
    const p=initialPlans(s),snapshot=structuredClone(p);
    assert.throws(()=>revisePlans(p,s.interior,parse('두 안 서측벽 왼쪽 400mm 이동, 출입문 왼쪽 300mm 이동')),/B안.*기둥/);
    assert.deepEqual(p,snapshot);
  }
  const s=study();s.interior.columns=[box(1,.3,1.25,.55)];
  const [a,b]=initialPlans(s);
  assert.match(a.notes.join(' '),/기둥/);assert.deepEqual(b.notes,[]);
});

test('report each window junction once, ignoring windows above partitions or tangent to a jamb',()=>{
  const s=study(),p=initialPlans(s);
  const win=(a,b,sill=.7)=>({a,b,kind:'window',section:{sill}});
  const south=win([8.75,.8],[8.5,.8]),east=win([12,3.05],[12,3.3]);
  assert.equal(windowConflicts(p[0],[south,east,south]).length,2);
  assert.deepEqual(windowConflicts(p[1],[south,east]),[]);
  assert.deepEqual(windowConflicts(p[0],[win([8.7,.8],[9,.8]),win([12,3.05],[12,3.3],p[0].wallHeight)]),[]);
  const edited=revisePlans(p,s.interior,parse('A안 화장실 크기 3.4m × 2.5m'));
  assert.deepEqual(windowConflicts(edited[0],[south,east]),[]);
});

test('incomplete or incompatible building studies and invalid plan sets cannot be silently reused',()=>{
  for(const change of [
    s=>{delete s.interior;},s=>s.models.pop(),s=>{s.models[1].floors[0].role='existing';},
    s=>{s.count=4;},s=>{s.interior.room.x1-=.5;},s=>{s.models[2].floors[0].ring[0][0]=.5;},
    s=>{s.models[2].floors[0].top=9;},s=>{s.interior.stair.x0=1;}
  ]){
    const s=study();change(s);assert.throws(()=>initialPlans(s));
  }
  const s=study(),[a,b]=initialPlans(s);
  for(const plans of [[a],[b,a],[b,b]])assert.throws(()=>revisePlans(plans,s.interior,parse('A안 깊이 1.8m')));
});
