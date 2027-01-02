import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(s,c,n)=>n(s==='./cad-revision-geometry'?s+'.ts':s,c)});
const {openingChanges}=await import('../lib/cad-revision-openings.ts');
hooks.deregister();

const box=[-1000,-1000,12000,12000];
const same={floor:'2F',before:box,after:box,dx:0,dy:0};
const line=(layer,handle,x,y,u,v)=>({layer,handle,points:[[x,y],[u,v]]});
const wall=(...args)=>line('A-WALL',...args);
function plan(a=600,b=3000,y=1000,inset=20){
  return {shapes:[],openPaths:[
    wall('1',a,y+90,a,y-90),wall('2',b,y-90,b,y+90),
    wall('3',a-100,y-90,a,y-90),wall('4',a,y+90,a-100,y+90),
    wall('5',b+100,y-90,b,y-90),wall('6',b,y+90,b+100,y+90),
    line('WID','7',b-inset,y+90,a+inset,y+90)
  ]};
}
function map(scan,fn){
  return {...scan,openPaths:scan.openPaths.map(e=>({...e,points:e.points.map(([x,y])=>fn(x,y))}))};
}
const diff=(a,b,t=3,f=same)=>openingChanges(a,b,f,t);

test('matching wall returns measure the opening rather than the inset window frame',()=>{
  const a=plan(),b=plan(500,3400);
  b.openPaths[0].handle='B';
  b.openPaths.push(line('WID','8',510,915,3390,915));
  const rows=diff(a,b);
  assert.equal(rows.length,1);
  const r=rows[0];
  assert.deepEqual(r.a.pts,[[600,1000],[3000,1000]]);
  assert.deepEqual(r.b.pts,[[500,1000],[3400,1000]]);
  assert.equal(r.a.handle,'1');
  assert.equal(r.b.handle,'B');
  assert.equal(r.a.kind,'창');
  assert.match(r.before,/2400/);assert.match(r.after,/2900/);
  assert.match(r.delta,/\+500.*ΔX \+150.*ΔY 0/);
  assert.match(r.note,/^[0-9A-Za-z가-힣 /+.>-]{1,42}$/);
});

test('aligned WCS shift alone is ignored and actual interval endpoints stay in their drawing',()=>{
  const dx=58000,dy=-34000;
  const shift=p=>map(p,(x,y)=>[x+dx,y+dy]);
  const f={...same,dx,dy,after:[dx,dy,dx+5000,dy+3000]};
  assert.equal(diff(plan(),shift(plan()),3,f).length,0);
  const [r]=diff(plan(),shift(plan(750,3000)),3,f);
  assert.deepEqual(r.b.pts,[[58750,-33000],[61000,-33000]]);
  assert.match(r.delta,/-150.*ΔX \+75.*ΔY 0/);
});

test('vertical openings report movement along Y while preserving WCS coordinates',()=>{
  const swap=p=>map(p,(x,y)=>[y,x]);
  const [r]=diff(swap(plan()),swap(plan(550,2900)));
  assert.deepEqual(r.b.pts,[[1000,550],[1000,2900]]);
  assert.match(r.delta,/-50.*ΔX 0.*ΔY -75/);
});

test('a shift exactly at tolerance is ignored and a larger shift is retained',()=>{
  assert.equal(diff(plan(),plan(603,3003)).length,0);
  const [r]=diff(plan(),plan(604,3004));
  assert.match(r.delta,/폭 0 .*ΔX \+4/);
});

test('require independent full-span window evidence on both sides of a revision',()=>{
  for(const layer of ['A-DOOR','A-WIN-DIM','LV616-WID','기타']){
    const a=plan(),b=plan(500,3250);
    b.openPaths[6].layer=layer;
    assert.equal(diff(a,b).length,0);
    assert.equal(diff(b,a).length,0);
  }
  assert.equal(diff(plan(),plan(500,3100,1000,800)).length,0);
});

test('reject a missing jamb, a missing return, an intervening wall or an unrelated frame',()=>{
  for(const i of [0,1,2,3,4,5]){
    const b=plan(500,3500);
    b.openPaths.splice(i,1);
    assert.equal(diff(plan(),b).length,0);
  }
  const blocked=plan(500,3500);
  blocked.openPaths.push(wall('F',500,1000,3500,1000));
  assert.equal(diff(plan(),blocked).length,0);
  const crossed=plan(500,3500);
  crossed.openPaths.push(wall('E',2000,920,2000,1080));
  assert.equal(diff(plan(),crossed).length,0);
  const offset=plan(500,3500);
  offset.openPaths[6].points=[[500,1600],[3500,1600]];
  assert.equal(diff(plan(),offset).length,0);
});

test('a split opening is not misreported as a unique window resizing',()=>{
  const a=plan(500,3500),b=plan(500,2500);
  b.openPaths.push(...plan(2700,3500).openPaths.map(p=>({...p,handle:'B'+p.handle})));
  assert.equal(diff(a,b).length,0);
  assert.equal(diff(b,a).length,0);
});

test('another floor, a parallel wall or nonoverlapping windows do not form a pair',()=>{
  const a=plan();
  assert.equal(diff(a,plan(500,3100,1800)).length,0);
  assert.equal(diff(a,plan(4500,6200)).length,0);
  assert.equal(diff(a,plan(500,3100),3,{...same,after:[22000,23000,28000,30000]}).length,0);
});

test('equal jambs do not change when window layers are renamed or glazing lines move',()=>{
  const b=plan(600,3000,1000,35);
  b.openPaths[6].layer='창호';
  assert.equal(diff(plan(),b).length,0);
  b.openPaths[6].points.reverse();
  assert.equal(diff(plan(600,2700),b).length,1);
});
