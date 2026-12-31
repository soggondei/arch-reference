import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(/^\.\/(building-mesh|design-mass)$/.test(s)?s+'.ts':s,c)});
const {designStorey}=await import('../lib/facade-design.ts');
const {buildMesh}=await import('../lib/building-mesh.ts');
hook.deregister();

const level={role:'addition',bottom:9,top:12.5,floor:4,basis:'test',handles:['A1'],openings:[],
  ring:[[0,0],[2,0],[9,0],[9,4],[6,4],[6,4.03],[0,4.03]]};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);
const coordinates=(mesh,surface,k)=>{
  const {start,count}=mesh.groups.find(g=>g.surface===surface);
  return mesh.positions.slice(start*3,(start+count)*3).filter((_,i)=>i%3===k);
};

test('gross opening totals, sections, preserved plan and recessed fins match the generated mesh',()=>{
  const before=structuredClone(level);
  for(const [pattern,expected] of [['ribbon',1],['vertical',5],['screen',2]]){
    const {storey,count,area,sill,head}=designStorey(level,0,true,pattern);
    assert.deepEqual(storey.ring,before.ring);
    assert.equal(count,expected);
    close(area,storey.openings.reduce((n,{a,b})=>n+(b[0]-a[0])*(head-sill),0));
    for(const finish of ['brick','metal','stone','white']){
      const mesh=buildMesh([storey],finish);
      const z=coordinates(mesh,'frame',2);
      close(Math.min(...z),sill+level.bottom);
      close(Math.max(...z),head+level.bottom);
      const depth=coordinates(mesh,'frame',1);
      close(Math.min(...depth),pattern==='screen'?.012:.11);
      close(Math.max(...depth),pattern==='screen'?.18:.11);
      assert.ok(coordinates(mesh,'glass',1).every(y=>y>0&&y<=.18));
      assert.ok(coordinates(mesh,'wall',1).some(y=>y===4.03));
    }
  }
  assert.deepEqual(level,before);
});

test('wall orientation follows the photo, keeps 30 mm returns and ignores CAD winding or closure',()=>{
  const reversed={...level,ring:[...level.ring.toReversed(),level.ring.at(-1)]};
  for(const [side,expected] of [1,1,2,1].entries()){
    const one=designStorey(level,side,true,'ribbon');
    const two=designStorey(level,side,false,'ribbon');
    assert.equal(one.count,expected);
    assert.equal(two.count,expected+[1,1,1,2][side]);
    assert.deepEqual(two.storey.openings,designStorey(reversed,side,false,'ribbon').storey.openings);
    buildMesh([two.storey],'brick');
  }
  const left=designStorey(level,3,true,'vertical');
  assert.ok(left.storey.openings.every(o=>o.a[0]===0&&o.b[0]===0));
});

test('recesses stay inside oblique and narrow footprints',()=>{
  const ring=[[0,0],[8,2],[7.96,2.16],[-.04,.16]];
  const {storey}=designStorey({...level,ring},0,true,'screen');
  const mesh=buildMesh([storey],'stone');
  const x=coordinates(mesh,'frame',0),y=coordinates(mesh,'frame',1);
  x.forEach((u,i)=>assert.ok(y[i]-u*.25>0&&y[i]-u*.25<.085));
});

test('invalid selections, insufficient wall length and non-addition floors fail closed',()=>{
  for(const args of [[level,4,true,'screen'],[level,0,false,'other'],[{...level,role:'existing'},0,true,'ribbon'],
    [{...level,top:9.3},2,false,'vertical'],[{...level,ring:[[0,0],[1,0],[1,5],[0,5]]},0,true,'vertical']])
    assert.throws(()=>designStorey(...args));
  const {storey}=designStorey(level,1,true,'vertical');
  storey.openings[0].section.head=10;
  assert.throws(()=>buildMesh([storey],'white'));
});
