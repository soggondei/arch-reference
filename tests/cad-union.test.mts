import test from 'node:test';
import assert from 'node:assert/strict';
const {unionArea}:typeof import('../lib/cad-union') = await import('../lib/cad-union'+'.ts');

type Ring = [number,number][];
const box = (x:number,y:number,w:number,h:number):Ring =>
  [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];

test('coincident, contained, touching and disjoint boundaries count their union once',()=>{
  const outer=box(-2,-3,5,6);
  const input=[outer,[...outer,outer[0]].reverse(),box(0,0,1,1),
    box(3,-3,2,6),box(5,3,1,1),box(10,10,2,3)];
  const before=structuredClone(input);
  assert.equal(unionArea(input),49);
  assert.deepEqual(input,before);
  assert.equal(unionArea([outer]),30);
});

test('partial overlap, shared collinear sides and triple coverage',()=>{
  const parts=[box(0,0,4,3),box(2,0,4,3),box(1,1,4,3)];
  assert.equal(unionArea(parts),22);
  assert.equal(unionArea(parts.reverse()),22);
});

test('sloped edges swap at a non-vertex x coordinate',()=>{
  const a:Ring=[[0,0],[4,0],[0,4]];
  const b:Ring=[[0,0],[4,0],[4,8]];
  // Overlap is a triangle with base 4 and height 8/3.
  const expected=8+16-16/3;
  const actual=unionArea([a,b]);
  assert.ok(actual !== undefined && Math.abs(actual-expected)<1e-12);
  const moved=[a,b].map(r=>r.map(([x,y]):[number,number]=>[x+1e12,y-1e12]));
  assert.equal(unionArea(moved),actual);
});

test('concave outlines can give several intervals and leave uncovered space between them',()=>{
  const c:Ring=[[0,0],[4,0],[4,1],[1,1],[1,3],[4,3],[4,4],[0,4]];
  assert.equal(unionArea([c]),10);
  assert.equal(unionArea([c,box(2,0.5,3,3)]),17);
});

test('deterministic rectangle sets agree with a unit-cell coverage oracle',()=>{
  let seed=12345;
  const next=(n:number)=>((seed=(seed*16807)%2147483647)%n);
  for(let i=0;i<30;i++){
    const rings:Ring[]=[];
    const cells=new Set<string>();
    for(let j=0;j<20;j++){
      const x=next(15), y=next(15), w=next(6)+1, h=next(6)+1;
      rings.push(box(x,y,w,h));
      for(let a=x;a<x+w;a++) for(let b=y;b<y+h;b++) cells.add(a+','+b);
    }
    assert.equal(unionArea(rings),cells.size);
  }
});

test('rejects empty, nonfinite, degenerate, self-crossing and over-budget groups completely',()=>{
  assert.equal(unionArea([]),undefined);
  const valid=box(0,0,4,4);
  const bad:Ring[]=[[],[[0,0],[1,1]],[[0,0],[1,1],[2,2]],
    [[0,0],[1,0],[1,0],[0,1]],[[0,0],[3,0],[2,0],[1,1]],
    [[0,0],[4,3],[0,3],[2,0]],[[0,0],[1,0],[NaN,1]],box(Infinity,0,1,1)];
  for(const ring of bad) assert.equal(unionArea([valid,ring]),undefined);
  assert.equal(unionArea([box(1e16,0,4,4),box(0,0,3,4)]),undefined);
  assert.equal(unionArea(Array(300).fill(valid)),undefined);
  // A dense set of mutually crossing triangles fits the vertex budget
  // but would exceed the number of affordable intersection slabs.
  const dense:Ring[]=Array.from({length:160},(_,i)=>[[0,i],[1000,300-i*i/100],[0,i+0.1]]);
  assert.equal(unionArea(dense),undefined);
});
