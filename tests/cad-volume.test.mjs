import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {coordinate,validServicePlan} from '../lib/cad-coordinate.ts';
const hooks=registerHooks({resolve:(s,c,n)=>n(s==='./cad-coordinate'?s+'.ts':s,c)});
const {solidHit,checkVolume,reviewVolume,defaultVolume,volumeLimits}=await import('../lib/cad-volume.ts');
hooks.deregister();
const box=(x0,y0,x1,y1)=>({x0,y0,x1,y1});
const post=(x,y)=>box(x-.075,y-.075,x+.075,y+.075);

// Synthetic room and offset plan. Run the real 2D checks before coordinating
// in 3D, using a support grid deliberately wider than the edited footprint.
function scene(){
  const plan={outer:[[0,0],[12,0],[12,7],[0,7]],inner:[[.3,.3],[11.7,.3],[11.7,6.7],[.3,6.7]],
    t:.2,shell:.3,stair:box(.2,5,5.2,6.9),entry:{x:2.3,width:1},
    room:box(7.4,.3,11.7,2.8),door:{x:9.2,width:.9},
    walls:[box(7.2,.3,7.4,3),box(7.4,2.8,9.2,3),box(10.1,2.8,11.7,3)]};
  const source={room:box(8,-.7,11.7,1.5),columns:[1,4,6.9,11.4].flatMap(x=>[post(x,-.7),post(x,6.8)])};
  const equipment={proposed:true,fixtures:[box(8.1,-.6,8.6,0),box(11.2,-.4,11.6,.1)],
    risers:[[6.3,1.95],[6.6,1.95],[10,6.75],[10.3,6.75]]};
  const windows=[{kind:'window',a:[1.5,0],b:[2.5,0],section:{sill:.8,head:2}}];
  return {plan,result:coordinate(plan,source,equipment,windows)};
}
const run=(s,set={},frame)=>reviewVolume(s.plan,s.result,{...defaultVolume,...set},frame);
const frame={name:'sample.dwg',post:post(4,3.6),top:4.2,depth:.32,beamWidth:.22,thickness:.17,datum:15.75,span:7.5,slope:.08,refs:['F']};
const kinds=rows=>rows.map(h=>h.kind).sort();
const has=(rows,kind,line)=>rows.some(h=>h.kind===kind&&h.line===line);
const close=(value,target)=>assert.ok(Math.abs(value-target)<1e-6,value+' ≠ '+target);

test('solid clipping respects beam slope, finite segments and parallel limits',()=>{
  const beam=[1,0,2,2,4,2.5];
  // The member rises one metre along Y. Its low-end Z range is clear at Y=3.
  assert.equal(solidHit([0,3,2.25],[3,3,2.25],beam,0,1),undefined);
  assert.deepEqual(solidHit([0,3,3],[3,3,3],beam,0,1),[1.5,3,3]);
  assert.deepEqual(solidHit([3,3,3],[0,3,3],beam,0,1),[1.5,3,3]);
  assert.deepEqual(solidHit([1.5,0,2.25],[1.5,4,3.25],beam,0,1),[1.5,2,2.75]);
  assert.equal(solidHit([1.5,0,2.7],[1.5,4,3.7],beam,.1,1),undefined);
  assert.deepEqual(solidHit([1.5,2,0],[1.5,2,4],beam,0,-1),[1.5,2,1.75]);
  assert.equal(solidHit([0,1,2.1],[.89,1,2.1],beam,.1),undefined);
  assert.deepEqual(solidHit([0,1,2.1],[.9,1,2.1],beam,.1),[.9,1,2.1]);
  assert.deepEqual(solidHit([2,4,3.5],[3,4,3.5],beam,0,1),[2,4,3.5]);
  assert.throws(()=>solidHit([0,2,3],[3,2,3],beam,-.05));
  assert.throws(()=>solidHit([0,2,3],[3,2,3],beam,0,NaN));
  assert.throws(()=>solidHit([0,2,3],[3,2,3],[1,1,0,1,2,1],0));
});

// Independent direct-check fixture with one elbow at the branch midpoint.
function branches(d=1){
  const layout={columns:[],risers:[[0,0],[0,d]],fixtures:[post(2,0),post(2,d)]};
  const volume={slab:.15,floor:.3,height:4,beams:[],rises:[],tops:[],diameters:[.1,.06],
    grades:[.02,.02],lines:[[[0,0,.08],[1,0,.1],[2,0,.12]],[[0,d,.08],[2,d,.12]]]};
  return {layout,volume};
}
const check=({layout,volume})=>checkVolume(volume,layout,.02);

test('counts a support once at an elbow and checks both vertical connectors',()=>{
  const d=branches();
  assert.deepEqual(check(d),[]);
  d.layout.columns=[post(1,0)];
  d.volume.tops=[3.2];
  d.volume.beams=[
    [-.05,-.05,-.35,.05,.05,-.3], // below slab at the riser
    [1.95,.95,.24,2.05,1.05,.28], // above branch at the fixture
    [.9,.9,.4,1.1,1.1,.5], // above the branch
  ];
  d.volume.rises=[0,0,0];
  const hits=check(d);
  assert.deepEqual(kinds(hits),['기둥','보','보'].sort());
  assert.ok(has(hits,'기둥',0)&&has(hits,'보',1)&&has(hits,'보',0));
  assert.ok(hits.some(h=>h.point[2]<-d.volume.slab));
  assert.ok(hits.every(h=>h.point.every(Number.isFinite)));
});

test('checks each leg even when the overall drop is correct, and both ends of the connection',()=>{
  const d=branches();
  d.volume.lines[0][1][2]=.125;
  d.layout.fixtures[0]=post(2.1,0);
  d.layout.risers[1]=[0,1.02];
  const hits=check(d);
  assert.deepEqual(kinds(hits),['구배','연결','연결'].sort());
  assert.ok(has(hits,'구배',0)&&has(hits,'연결',1)&&has(hits,'연결',0));
});

test('outside diameters and gap determine slab, finish and branch clearance',()=>{
  assert.deepEqual(check(branches(.1)),[]);
  assert.deepEqual(kinds(check(branches(.099))),['배관']);
  const d=branches();
  d.volume.floor=.19;
  d.volume.lines[0]=[[0,0,.07],[2,0,.11]];
  assert.deepEqual(check(d),[]);
  d.volume.lines[0]=[[0,0,.069],[2,0,.109]];
  assert.deepEqual(kinds(check(d)),['슬래브']);
  d.volume.lines[0]=[[0,0,.081],[2,0,.121]];
  assert.deepEqual(kinds(check(d)),['마감']);
});

test('branches at different heights can cross in XY until a vertical connector reaches the lower line',()=>{
  const d=branches();
  d.volume.floor=.55;
  d.layout.risers[1]=[1,-1];
  d.layout.fixtures[1]=post(1,1);
  d.volume.lines[1]=[[1,-1,.32],[1,1,.36]];
  assert.deepEqual(check(d),[]);
  d.layout.risers[1]=[1,0];
  d.volume.lines[1][0]=[1,0,.34];
  assert.deepEqual(kinds(check(d)),['배관']);
});

test('lifting from the RC datum satisfies per-branch grades without changing inputs or assuming M2',()=>{
  const s=scene(),copy=structuredClone(s);
  const options={floor:300,wcGrade:1.5,basinGrade:2.5};
  const r=run(s,options);
  assert.deepEqual(s,copy);
  assert.deepEqual(run(s,options),r);
  assert.deepEqual(r.remaining,[]);
  assert.deepEqual(check(r),[]);
  assert.deepEqual(r.layout.columns,s.result.after.columns);
  assert.deepEqual(r.crossings,s.result.after.risers.slice(0,2).map(p=>[...p,0]));
  assert.match(r.m2,/M2/);
  for(let i=0;i<2;i++){
    assert.ok(has(r.issues,'구배',i)&&has(r.issues,'슬래브',i));
    assert.ok(r.before[i].every(p=>p[2]===0));
    const path=r.volume.lines[i],g=[.015,.025][i];
    close(r.runs[i].slope,g);
    close(r.runs[i].rise,r.runs[i].length*g);
    assert.deepEqual(path.map(([x,y])=>[x,y]),r.layout.pipes[i]);
    for(const [j,[x,y,z]] of path.slice(1).entries()){
      const [u,v,w]=path[j];
      assert.ok(z>w);
      close(z-w,Math.hypot(x-u,y-v)*g);
    }
  }
});

test('an optional section overrides assumed levels and rechecks a transferred support in plan',()=>{
  const s=scene(),copy=structuredClone([s,frame]);
  const r=run(s,{slab:200,roof:3500,depth:200},frame);
  assert.deepEqual(r.remaining,[]);
  assert.deepEqual([s,frame],copy);
  const v=r.volume;
  assert.equal(v.slab,.17);
  assert.equal(v.height,4.2);
  assert.equal(v.tops.length,8);
  assert.deepEqual(r.layout.columns[3],frame.post);
  assert.notDeepEqual(r.layout.columns[3],s.result.after.columns[3]);
  close(v.tops[3],4.2-.32-(6.8-3.6)*.08);
  const b=v.beams[1];
  close(b[3]-b[0],.22);
  close(b[5]-b[2],.32);
  close(b[5]+v.rises[1],4.2);
  assert.ok(run(s,{},{...frame,post:post(4,5.6)}).remaining.some(h=>h.kind==='평면'));
  s.result.remaining.push({group:'배관',message:'unresolved'});
  assert.ok(run(s).remaining.some(h=>h.kind==='평면'));
});

test('a 3D clearance conflict can move an elbow while preserving both endpoints and 2D constraints',()=>{
  const s=scene(),l=s.result.after;
  // Gap to the post is 75 mm. The 2D reservation is 60 mm,
  // but diameter 114 mm plus radial clearance 20 mm needs 77 mm.
  l.columns[4]=post(6.9,.55);
  assert.ok(validServicePlan(s.plan,l));
  const copy=structuredClone(s),r=run(s);
  assert.deepEqual(s,copy);
  assert.ok(has(r.issues,'기둥',0));
  assert.notDeepEqual(r.layout.pipes[0],l.pipes[0]);
  assert.deepEqual(r.layout.pipes[0][0],l.pipes[0][0]);
  assert.deepEqual(r.layout.pipes[0].at(-1),l.pipes[0].at(-1));
  assert.ok(validServicePlan(s.plan,r.layout));
  assert.deepEqual(check(r),[]);
  assert.deepEqual(r.remaining,[]);
});

test('a shallow floor build-up cannot be cleared by flattening the branches',()=>{
  const s=scene(),copy=structuredClone(s);
  const r=run(s,{floor:120});
  assert.deepEqual(s,copy);
  assert.ok(has(r.remaining,'마감',0)&&has(r.remaining,'마감',1));
  assert.deepEqual(check(r),r.remaining);
  assert.ok(r.runs.every(run=>run.slope===.02));
});

test('the comparison height affects only the ungraded baseline',()=>{
  const s=scene(),base=run(s),high=run(s,{start:380});
  assert.ok(high.before.flat().every(p=>p[2]===.38));
  assert.deepEqual(kinds(high.issues),['구배','구배','마감','마감'].sort());
  assert.deepEqual(high.volume,base.volume);
  assert.deepEqual(high.remaining,[]);
});

test('invalid settings, inconsistent reference grid and malformed routes are rejected',()=>{
  const s=scene();
  for(const [key,[lo,hi]] of Object.entries(volumeLimits)){
    for(const value of [NaN,Infinity,lo-.01,hi+.01])assert.throws(()=>run(s,{[key]:value}),/범위/,key);
  }
  for(const override of [
    {span:6.5},{span:NaN},{datum:NaN},{depth:Infinity},{thickness:-1},{thickness:.6},
    {slope:-.01},{slope:.26},{beamWidth:.7},{top:7.5},{depth:.9},
  ])assert.throws(()=>run(s,{},{...frame,...override}),JSON.stringify(override));
  for(const mutate of [
    r=>r.before.columns.pop(),r=>r.after.columns.pop(),r=>r.before.columns[4].y0+=.1,
    r=>r.after.columns[0].x1=r.after.columns[0].x0,r=>r.after.pipes[0]=[],
    r=>r.after.pipes[1].splice(1,0,[...r.after.pipes[1][0]]),
    r=>r.after.pipes[0]=[[1,2],[1,2]],
    r=>r.after.pipes[0][0][0]=NaN,r=>r.after.pipes[1][1].push(0),r=>r.after.risers.pop(),
    r=>r.after.fixtures.pop(),r=>r.after.fixtures[0].y0=Infinity,
  ]){
    const bad=structuredClone(s);
    mutate(bad.result);
    assert.throws(()=>run(bad),String(mutate));
  }
});
