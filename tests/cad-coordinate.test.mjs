import test from 'node:test';
import assert from 'node:assert/strict';
import {coordinate} from '../lib/cad-coordinate.ts';

const box=(x0,y0,x1,y1)=>({x0,y0,x1,y1});
const post=(x,y)=>box(x-.075,y-.075,x+.075,y+.075);
const win=(a,b)=>({kind:'window',a,b,section:{sill:.8,head:2}});
const south=(x0,x1)=>win([x0,0],[x1,0]);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' ≠ '+b);
function scene(){
  // A fictitious room, projected shafts and optional posts on a two-row grid.
  const plan={outer:[[0,0],[12,0],[12,7],[0,7]],inner:[[.3,.3],[11.7,.3],[11.7,6.7],[.3,6.7]],
    t:.2,shell:.3,stair:box(.2,5,5.2,6.9),entry:{x:2.3,width:1},
    room:box(7.4,.3,11.7,2.8),door:{x:9.2,width:.9},
    walls:[box(7.2,.3,7.4,3),box(7.4,2.8,9.2,3),box(10.1,2.8,11.7,3)]};
  const source={room:box(8,-.7,11.7,1.5),columns:[1,4,6.9,11.4].flatMap(x=>[post(x,-.7),post(x,6.8)])};
  const equipment={proposed:true,fixtures:[box(8.1,-.6,8.6,0),box(11.2,-.4,11.6,.1)],
    risers:[[6.3,1.95],[6.6,1.95],[10,6.75],[10.3,6.75]]};
  const windows=[south(1.5,2.5),south(3.3,4.3),south(7.45,8.65),win([12,4.2],[12,2.8])];
  return {plan,source,equipment,windows};
}
const run=({plan,source,equipment,windows})=>coordinate(plan,source,equipment,windows);

const has=(rows,group)=>rows.some(row=>row.group===group);

test('rearrangement is deterministic, keeps the edited plan and preserves count, size and facade',()=>{
  const s=scene(),snapshot=structuredClone(s);
  const result=run(s),{before,after,issues,remaining}=result;
  assert.deepEqual(s,snapshot);
  assert.deepEqual(run(s),result);
  assert.deepEqual(new Set(issues.map(row=>row.group)),new Set(['기둥','창호','위생기구','배관']));
  assert.deepEqual(remaining,[]);
  assert.deepEqual(before.columns,s.source.columns);
  assert.deepEqual(before.fixtures,s.equipment.fixtures);
  for(const k of ['columns','fixtures','windows']){
    assert.equal(after[k].length,before[k].length);
    assert.notDeepEqual(after[k],before[k]);
    after[k].forEach((b,i)=>{
      const a=before[k][i];
      near(b.x1-b.x0,a.x1-a.x0);
      near(b.y1-b.y0,a.y1-a.y0);
    });
  }
  assert.deepEqual(after.windows[0],before.windows[0]);
  const [first,second,third,east]=after.windows;
  for(const w of [first,second,third])near(w.y0,0);
  near(east.x1,12);
  assert.ok(first.x1+.10<=second.x0 && second.x1+.10<=third.x0);
  for(const f of after.fixtures){
    const r=s.plan.room;
    assert.ok(r.x0<f.x0 && r.y0<f.y0 && r.x1>f.x1 && r.y1>f.y1);
  }
});

test('two separate orthogonal branches pass once through the west partition with all projections fixed',()=>{
  const s=scene(),{before,after}=run(s),wall=s.plan.walls[0];
  assert.deepEqual(before.risers,s.equipment.risers);
  assert.deepEqual(after.risers,s.equipment.risers);
  assert.equal(after.pipes.length,2);
  const sleeves=after.pipes.map((path,i)=>{
    const f=after.fixtures[i],[x,y]=path.at(-1);
    assert.deepEqual(path[0],s.equipment.risers[i]);
    assert.ok(f.x0<=x && f.x1>=x && f.y0<=y && f.y1>=y);
    const crossings=[];
    path.slice(1).forEach(([u,v],k)=>{
      const [a,b]=path[k];
      assert.notEqual(a===u,b===v);
      if(a<wall.x0 && u>wall.x1){
        assert.equal(b,v);
        assert.ok(b>wall.y0 && b<wall.y1);
        crossings.push(b);
      }
    });
    assert.equal(crossings.length,1);
    return crossings[0];
  });
  assert.ok(Math.abs(sleeves[0]-sleeves[1])>=.12-1e-6);
});

test('partition clearance flags 99 mm and accepts exactly 100 mm',()=>{
  for(const gap of [.099,.100]){
    const s=scene(),edge=s.plan.walls[0].x1;
    s.windows=[south(edge+gap,edge+gap+1)];
    const {issues,remaining,before,after}=run(s);
    assert.equal(has(issues,'창호'),gap<.1);
    assert.deepEqual(remaining,[]);
    assert.ok(after.windows[0].x0-edge>=.1-1e-6);
    if(gap===.1)assert.deepEqual(after.windows,before.windows);
  }
});

test('existing or unsupported posts, incomplete projections and invalid facade openings stop the solve',()=>{
  for(const change of [
    s=>s.equipment.proposed=false,
    s=>s.source.columns.pop(),
    s=>s.source.columns[0].x1+=.01,
    s=>s.equipment.fixtures.pop(),
    s=>s.equipment.risers.pop(),
    s=>s.equipment.risers[0][0]=NaN,
    s=>s.windows=[],
    s=>s.windows=Array(13).fill(s.windows[0]),
    s=>s.windows[0].kind='door',
    s=>delete s.windows[0].section,
    s=>s.windows[0]=win([1,0],[2,1]),
    s=>s.windows[0]=win([12,4],[NaN,2]),
    s=>s.windows[0]=win([1,1],[2,1]),
  ]){
    const s=scene();
    change(s);
    assert.throws(()=>run(s),/기둥|입상관|창호/,String(change));
  }
});

test('corner clearance cannot be dropped when the stair precludes a shift',()=>{
  const s=scene();
  s.windows=[win([0,0],[0,4.9])];
  assert.ok(run(s).remaining.some(x=>x.group==='창호'&&x.message.includes('모서리')));
});

for(const [group,change] of [
  ['기둥',s=>s.source.columns[0]=post(-1,.5)],
  ['창호',s=>s.windows=[south(0,11.95)]],
  ['위생기구',s=>s.equipment.fixtures[0]=box(8.1,-.6,8.6,2.7)],
  ['배관',s=>s.equipment.risers[1]=[6.4,1.95]],
]){
  test('unresolvable geometry remains flagged for '+group,()=>{
    const s=scene();
    change(s);
    const {remaining,after}=run(s);
    assert.ok(has(remaining,group));
    assert.deepEqual(after.risers,s.equipment.risers);
    assert.equal(after.windows.length,s.windows.length);
    assert.equal(after.fixtures.length,2);
    assert.equal(after.columns.length,8);
  });
}
