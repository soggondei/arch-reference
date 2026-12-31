import assert from 'node:assert/strict';
import test from 'node:test';
import {traceEnvelope} from '../lib/overlay-outline.ts';

const face=(handle,points,layer='A-WALL-DRY',kind='벽체선')=>({handle,points,layer,kind});
const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const title='닫힌 실선 한 개';
const approx=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,x+' != '+y);
const fail=items=>{
  const r=traceEnvelope(items);
  assert.ok(r.reason);
  assert.equal(r.ring,undefined);
  assert.deepEqual(r.handles,[]);
};
function traced(items,size,n){
  const copy=structuredClone(items);
  const r=traceEnvelope(items);
  assert.deepEqual(copy,items);
  assert.equal(r.reason,'');
  const ring=r.ring;
  assert.equal(ring.length,n);
  assert.equal(new Set(ring.map(p=>p.join(','))).size,n);
  const area=ring.reduce((value,[x,y],i)=>{
    const [a,b]=ring[(i+1)%ring.length];
    return value+(x-ring[0][0])*(b-ring[0][1])/2-(y-ring[0][1])*(a-ring[0][0])/2;
  },0);
  approx(area,size); // positive means CCW
  return r;
}
test('real edge splits at a T junction preserve a small exterior step',()=>{
  const parts=[
    face('B',[[0,0],[8,0],[8,3],[4,3]],'상세-외벽'),
    face('C',[[4,1],[4,3.025]],'상세-마감'),
    face('D',[[4,3.025],[0,3.025],[0,0]],'A-FIN'),
    face('E',[[0,1],[4,1]]),
    face('F',[[2,0],[2,3.025]]),
    face('G',[[4,1],[3,2]]),
    face('H',[[5,1],[7,2]]),
  ];
  for(const v of [parts,parts.toReversed().map(e=>({...e,points:e.points.toReversed()}))]){
    const r=traced(v,24.1,6);
    assert.deepEqual(r.handles,['B','C','D']);
    assert.equal(r.omitted,0);
  }
  const rotated=parts.map(e=>({...e,points:e.points.map(([x,y])=>[350000+.8*x-.6*y,470000+.6*x+.8*y])}));
  traced(rotated,24.1,6);
});
test('excludes accessory, structure, support and text layers without inventing a contour from extents',()=>{
  const extras=[
    face('P',box(1,1,.3,.3),'기둥','기둥'),
    face('P1',[[0,0],[0,-2],[1,-2],[1,0]],'부속-외벽'),
    face('P2',[[0,0],[0,7]],'기존RC-마감'),
    face('P3',[[0,0],[0,8]],'A-WALL-DIM'),
    face('P4',[[0,0],[0,9]],'A-WALL-INT'),
  ];
  const outside=face(title,box(0,0,8,5).reverse(),'사용자 정의','외곽');
  const r=traced([outside,...extras],40,4);
  assert.equal(r.omitted,extras.length);
  assert.deepEqual(r.handles,[title]);
  fail(extras);
  fail([outside,face('out',box(10,6,1,1),'POST','기둥')]);
});
test('duplicates, reversed collinear overlaps and internal dangling lines do not add area',()=>{
  const base=face('one',box(0,0,5,6));
  const r=traced([base,face('two',[[5,0],[0,0]]),face('three',[[0,1],[0,4]]),
    face('four',[[0,3],[2,3],[2,5]])],30,4);
  assert.deepEqual(r.handles,['one','three','two']);
});
test('a sub-millimetre gap may snap only to an observed vertex or segment',()=>{
  traced([face('X',[[0,0],[4,0],[4,3],[0,3],[.0005,0]])],12,4);
  fail([face('X',[[0,0],[4,0],[4,3],[0,3],[0,.003]])]);
  fail([face('X',[[0,0],[4,0],[4,3],[0,3]])]);
  fail([face('X',[[0,0],[4,0],[4,3],[0,3],[0,.002]]),face('Y',[[0,.001],[0,1]])]);
});
test('never return a room, detached envelope or intersecting lobes as the full building',()=>{
  const building=face('X',box(0,0,6,6));
  fail([building,face('Y',[[2,0],[2,-.05]])]);
  fail([building,face('Y',box(6,6,2,2))]);
  fail([building,face('Y',box(8,8,3,4))]);
  fail([building,face('Y',box(1,1,3,4))]);
  fail([face('Y',[[0,0],[2,2],[0,2],[2,0],[0,0]])]);
  fail([face('Y',box(0,0,10,8).slice(1)),face('A',box(3,1,4,2))]);
});
test('invalid coordinates and input overload are refused',()=>{
  fail([]);
  fail([face('X',box(0,0,6,6)),face('Z',[[NaN,0],[0,1]])]);
  fail([face('X',box(0,0,6,6)),face('Z',[[1,1]])]);
  fail([face('X',[[0,0],[5,0],[6,0],[0,0]])]);
  fail([face('X',Array(1002).fill([0,0]))]);
});
