import test from 'node:test';
import assert from 'node:assert/strict';
import {massRing, massSvg} from '../lib/design-mass.ts';

const outer=[[0,0],[8,0],[8,4.17],[3,4.17],[3,4.2],[0,4.2]];
const base=[[-1,-1],[9,-1],[9,5],[-1,5]];
const settings={outer,base,height:15,lower:12,material:'brick',view:0,light:'day'};
const render=changes=>massSvg({...settings,...changes});
const top=svg=>svg.match(/<polygon points="([^"]+)" fill="url\(#top\)"/)[1]
  .split(' ').map(x=>x.split(',').map(Number));

test('cad ring and drawing are invariant to winding, starting point, closure and coordinate offset',()=>{
  const input=structuredClone(settings);
  const svg=render();
  const reversed=[...outer.slice(2),...outer.slice(0,2)].reverse();
  assert.deepEqual(massRing([...reversed,reversed[0]]),outer);
  assert.equal(render({outer:reversed,base:base.slice().reverse()}),svg);
  const shift=points=>points.map(([x,y])=>[x+600000,y-320000]);
  assert.equal(render({outer:shift(outer),base:shift(base)}),svg);
  assert.deepEqual(settings,input);
});

test('four orthographic views preserve the actual step and relative lengths in roof plane',()=>{
  const roofs=new Set();
  for(const view of [0,1,2,3]) {
    const points=top(render({view}));
    roofs.add(JSON.stringify(points));
    assert.equal(points.length,6);
    const edge=(a,b)=>Math.hypot(points[b][0]-points[a][0],(points[b][1]-points[a][1])/Math.sin(29*Math.PI/180));
    const scale=edge(0,1)/8;
    assert.ok(Math.abs(edge(2,3)/scale-5)<.00001);
    assert.ok(Math.abs(edge(3,4)/scale-.03)<.00001);
    assert.ok(points.every(([x,y])=>x>0&&y>0&&x<1280&&y<900));
  }
  assert.equal(roofs.size,4);
});

test('materials and lighting change rendering but do not alter geometry or add text or dependencies',()=>{
  const variants=new Set();
  for(const material of ['brick','stone','metal','white']) for(const light of ['day','evening']){
    const svg=render({material,light});
    variants.add(svg);
    assert.match(svg,/^<svg .*width="1280" height="900" viewBox="0 0 1280 900">/);
    assert.doesNotMatch(svg,/<text|<script|href=|<image|url\((?!#)|foreignObject|NaN|Infinity|undefined|\son\w+=/i);
    assert.deepEqual(top(svg),top(render()));
  }
  assert.equal(variants.size,8);
});

test('zero lower height isolates the addition; missing lower plan uses a footprint proxy',()=>{
  assert.equal(render({lower:0,height:4}),render({lower:0,height:4,base:undefined}));
  assert.equal(render({base:outer}),render({base:undefined}));
  assert.notEqual(render({base:outer}),render());
  assert.doesNotMatch(render({lower:0,height:4}),/clip-path=/);
});

test('a courtyard with a re-entrant opening renders from every side',()=>{
  const u=[[0,0],[10,0],[10,8],[7,8],[7,3],[3,3],[3,8],[0,8]];
  for(const view of [0,1,2,3]) {
    const svg=render({outer:u,lower:0,height:3,view});
    assert.equal(top(svg).length,8);
    assert.equal((svg.match(/<g transform="matrix/g)||[]).length,[3,5,5,3][view]);
  }
});

test('rejects invalid extents, malformed rings, self intersections, backtracks and non-enum options',()=>{
  for(const bad of [
    {outer:[]},{outer:[[0,0],[1,0],[0,1/1000]]},{outer:[[0,0],[1,0],[Infinity,2]]},
    {outer:[[0,0],[1,0],[1,0],[0,1]]},{outer:[[0,0],[4,0],[2,3],[1,-1]]},
    {outer:[[0,0],[1,0],[.8,0],[1,1],[0,1]]},{outer:[[0,0],[2,0],[2,1],[1,0],[0,1]]},
    {outer:new Array(130).fill([1,2])},{outer:[[0,0],['1',0],[1,1]]},{base:null},
    {view:4},{material:'<script/>'},{light:'url(http://example.com/)'},{height:NaN},{height:12},
    {lower:Infinity},{lower:-1},{height:1001},{height:'15'},{lower:'0'}
  ]) assert.throws(()=>render(bad),/외곽선/,JSON.stringify(bad));
});
