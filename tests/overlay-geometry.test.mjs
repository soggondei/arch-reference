import test from 'node:test';
import assert from 'node:assert/strict';
import { alignLots, evidence, reviewOverlay, ringArea, statusOf } from '../lib/overlay-geometry.ts';

// Invented pentagon. Drawing metres, deliberately unrelated to a real survey.
const parcel=[[0,0],[12,0],[12,10],[4,14],[0,12]];
const road={pnu:'B',label:'8도',ring:[[12,0],[16,0],[16,10],[12,10]]};
const adjacent={pnu:'C',label:'9대',ring:[[0,0],[0,6],[0,12],[-8,12],[-8,0]]};
const eastern={id:'line',points:[[11,10],[11,0]]};
const across={id:'other-block',points:[[17,0],[17,10]]};
const map=(args={})=>({pnu:'A',ring:parcel,near:[road,adjacent],limits:[across,eastern],warnings:[],checkedAt:'',...args});
const polygon=(ring,handle='F')=>({ring,area:ringArea(ring),handle,layer:'TEST'});
const site=(ring=parcel)=>({...polygon(ring),outlines:[],supports:[],walls:[],warnings:[]});
const wall=(points,handle='C1')=>({points,handle,layer:'WALL',kind:'벽체선'});
const face=(x,y=3)=>wall([[x,y],[x,y+2]]);
test('a segment passing through a concavity flags the boundary even with both endpoints inside',()=>{
  const ring=[[0,0],[10,0],[10,8],[5,3],[0,9]];
  const out=checked(map({ring,near:[],limits:[]}),site(ring),[wall([[1,6],[9,6]])]);
  assert.equal(out.boundaryAlert,true);
  assert.equal(out.rows.filter(r=>r.crosses).length,2);
});
function checked(...args){
  const {message,output}=reviewOverlay(...args);
  assert.ok(output,message);
  return output;
}
function side(result,direction){
  const rows=result.rows.filter(row=>row.direction===direction);
  assert.equal(rows.length,1);
  return rows[0];
}
function close(value,expected,tol=1e-7){
  assert.ok(Math.abs(value-expected)<tol,String(value)+' vs '+expected);
}

test('rigid fit recovers a rotated, translated and re-indexed CAD ring in either winding',()=>{
  const angle=37*Math.PI/180;
  const cad=([x,y])=>[1300+x*Math.cos(angle)-y*Math.sin(angle),-620+x*Math.sin(angle)+y*Math.cos(angle)];
  const gps=([x,y])=>[x+200000,y+550000];
  const boundary=parcel.map(gps);
  const shape=parcel.slice(2).concat(parcel.slice(0,2)).map(cad);
  for(const points of [shape,[...shape].reverse()]){
    const result=checked(map({ring:boundary,near:[],limits:[]}),site(points),[wall([[2,3],[3,8]].map(cad))]);
    close(result.fit.rms,0);
    close(result.fit.max,0);
    close(result.fit.angle,-37);
    close(result.mapped[0].points[0][0],200002);
    close(result.mapped[0].points[0][1],550003);
    close(side(result,'서').drawing.value,2);
    close(side(result,'서').actual.value,2);
    assert.equal(result.outside,false);
  }
});

test('incompatible scale, mirror image or changed corner count cannot be silently fitted',()=>{
  for(const ring of [parcel.map(([x,y])=>[x*1000,y*1000]),parcel.map(([x,y])=>[-x,y]),parcel.slice(0,-1)]){
    const result=reviewOverlay(map(),site(ring),[face(1)]);
    assert.equal(result.output,undefined);
    assert.ok(result.message);
    assert.ok(result.choices.every(c=>!reviewOverlay(map(),site(ring),[face(1)],c.shift).output));
  }
  assert.deepEqual(alignLots(parcel,[[1,1],[2,2],[3,3]]),[]);
});

test('ambiguous symmetric alignment requires a chosen rotation and rejects unknown indices',()=>{
  const rectangle=[[0,0],[12,0],[12,10],[0,10]];
  const args=[map({ring:rectangle}),site(rectangle),[face(3)]];
  const auto=reviewOverlay(...args);
  assert.equal(auto.output,undefined);
  assert.match(auto.message,/회전|방향/);
  assert.equal(auto.choices.filter(c=>c.max<1e-7).length,2);
  const first=checked(...args,auto.choices[0].shift);
  close(first.fit.rms,0);
  assert.equal(reviewOverlay(...args,12345).output,undefined);
});

test('one intermediate cadastral mark is removed only for fitting, not for distances',()=>{
  const ring=parcel.concat([[.005,6]]);
  const result=checked(map({ring}),site(),[face(.5,5)]);
  assert.equal(result.rows.length,5);
  const west=side(result,'서');
  assert.equal(west.side.edge.length,2);
  assert.equal(west.neighbor,'9대');
  close(result.fit.rms,0);
  close(west.actual.value,.495);
  close(west.drawing.value,.5);
  close(west.actual.foot[1],6);
});

test('the road across the block, a perpendicular crossing and a short parallel line are not the subject setback',()=>{
  const bad=[across,{id:'far',points:[[-2,1],[13,8]]},{id:'short',points:[[11,2],[11,6]]}];
  const east=side(checked(map({limits:bad}),site(),[face(11.5)]),'동');
  assert.equal(east.neighbor,'8도');
  assert.equal(east.road,true);
  assert.equal(east.limit,undefined);
  assert.equal(statusOf(east,.01),'도로 기준 확인');
  const ambiguous=side(checked(map({limits:[eastern,{id:'other',points:[[10,0],[10,10]]}]}),site(),[face(11.5)]),'동');
  assert.equal(ambiguous.limit,undefined);
});

test('signed clearances use the most protruding point and preserve orientation independently of line winding',()=>{
  for(const points of [eastern.points,[...eastern.points].reverse()]){
    const m=map({limits:[across,{...eastern,points}]});
    const eastOf=x=>side(checked(m,site(),[wall([[8,2],[x,5]])]),'동');
    const red=eastOf(11.22);
    assert.equal(red.limit.id,'line');
    close(red.limit.offset,1);
    close(red.actual.value,.78);
    close(red.clear.value,-.22);
    close(red.clear.foot[0],11);
    assert.equal(statusOf(red,.02),'침범 의심');
    assert.equal(statusOf(red,.25),'오차 범위 내');
    assert.equal(statusOf(eastOf(11),.01),'오차 범위 내');
    assert.equal(statusOf(eastOf(10.8),.02),'선 안쪽 후보');
  }
});

test('does not extend a finite setback segment past the surveyed end',()=>{
  const m=map({limits:[{id:'clip',points:[[11,.1],[11,9.99]]}]});
  const east=side(checked(m,site(),[wall([[11.5,.01],[11.3,.09]])]),'동');
  assert.ok(east.limit);
  assert.equal(east.clear,undefined);
  assert.equal(statusOf(east,.01),'한계선 범위 확인');
});

test('checks the 0.5 m reference only for matched adjacent land and respects the uncertainty band',()=>{
  for(const [x,status] of [[.34,'0.5m 미만 추정'],[.491,'0.5m 경계 확인'],[.5,'0.5m 경계 확인'],
    [.509,'0.5m 경계 확인'],[.53,'0.5m 이상 추정']]){
    const west=side(checked(map(),site(),[face(x)]),'서');
    assert.equal(west.road,false);
    close(west.actual.value,x);
    assert.equal(statusOf(west,.01),status);
  }
  const unknown=side(checked(map({near:[road]}),site(),[face(.1)]),'서');
  assert.equal(statusOf(unknown,.01),'인접 필지 확인');
});

test('touches, overlaps and true crossings are flagged, not rounded up to a positive distance',()=>{
  for(const points of [[[.5,3],[0,6]],[[0,3],[0,6]],[[2,3],[-2,5]]]){
    const result=checked(map(),site(),[wall(points)]);
    const row=side(result,'서');
    assert.equal(row.crosses,true);
    close(row.actual.value,0);
    assert.equal(statusOf(row,.2),'경계 접촉·교차 확인');
    assert.equal(result.outside,points[1][0]<0);
  }
});

test('closed support and outline contours keep their handles and closing edges in the evidence',()=>{
  const lot=site();
  lot.supports.push(polygon([[2,1],[3,1],[3,2],[2,2]],'A1'));
  lot.outlines.push(polygon([[1,1],[8,1],[8,9],[1,9]],'A2'));
  lot.walls.push({points:[[2,3],[11.5,4]],handle:'A3',layer:'WALL'});
  const items=evidence(lot);
  assert.deepEqual(items.map(p=>p.kind),['기둥','외곽','벽체선']);
  assert.deepEqual(items[0].points.at(-1),items[0].points[0]);
  assert.deepEqual(items[1].points.at(-1),items[1].points[0]);
  assert.equal(items[2].points.length,2);
  const result=checked(map(),lot,items);
  assert.equal(side(result,'동').clear.source.handle,'A3');
  assert.equal(side(result,'서').actual.source.handle,'A2');
});

test('no drawing evidence, malformed coordinates and excessive point counts fail closed',()=>{
  for(const items of [[],[wall([[1,2]])],[face(NaN)],[face(Infinity)],[wall(Array(15001).fill([1,1]))]]){
    const result=reviewOverlay(map(),site(),items);
    assert.equal(result.output,undefined);
    assert.ok(result.message);
  }
});
