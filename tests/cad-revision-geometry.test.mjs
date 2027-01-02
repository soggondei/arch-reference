import test from 'node:test';
import assert from 'node:assert/strict';
import {distance,extractParts,geometry,limits,matchGeometry,sameShape} from '../lib/cad-revision-geometry.ts';

const world=[-100000,-100000,100000,100000];
const aligned={dx:0,dy:0};
const path=(handle,layer,x,y=0,length=800)=>({handle,layer,points:[[x,y],[x+length,y]]});
const extract=(openPaths=[],shapes=[],box=world,rooms=[])=>extractParts({openPaths,shapes},box,new Set(rooms));
const line=(...args)=>extract([path(...args)]).parts[0];
const poly=(handle,ring,area=10000)=>extract([],[{type:'polyline',handle,ring,area,layer:'A-FURN'}]).parts[0];
const match=(a,b,t=3,f=aligned)=>matchGeometry(a,b,f,t);

test('revision parts use the nominated floor and skip dimensions, review marks and room boundaries',()=>{
  const {parts}=extract([
    path('1','A-WALL',500),path('2','a-win',500),path('3','A-DOR',500),
    path('4','A-FURN',500),path('5','LV615-PIN',500),path('6','a-dim',500),
    path('7','LV616-NEW',500),path('8','A-WALL',500,4000),path('9','도곽',500)
  ],[{handle:'A',type:'polyline',layer:'실경계',area:10000,ring:[[0,0],[100,0],[100,100],[0,100]]}],
    [-100,-100,2000,2000],['A']);
  assert.deepEqual(parts.map(p=>[p.handle,p.kind]),[['1','벽체'],['2','창'],['3','문'],['4','도형']]);
});

test('revision layer names in Korean identify walls, windows and doors',()=>{
  const {parts}=extract([path('1','기존RC',0),path('2','창호',100),path('3','방화문',200),path('4','중심선',300)]);
  assert.deepEqual(parts.map(p=>p.kind),['벽체','창','문']);
});

test('circle extents, bounded-only shapes and missing evidence remain distinguishable',()=>{
  const {parts,missing}=extract([],[
    {handle:'1',layer:'A-FURN',type:'circle',circle:[300,-500,10],area:Math.PI*100},
    {handle:'2',layer:'A-FURN',type:'region',bounds:[900,800,1000,950],area:12400},
    {handle:'3',layer:'A-FURN',type:'ellipse',area:900}
  ]);
  assert.equal(missing,1);
  assert.equal(parts.length,2);
  assert.deepEqual(limits(parts[0].pts),[290,-510,310,-490]);
  assert.deepEqual(geometry(parts[1].pts),{width:100,height:150,center:[950,875]});
  assert.ok(parts[1].boxOnly);
  assert.ok(!parts[0].boxOnly);
});

test('a translated floor and reversed wall path do not cause a local move',()=>{
  const a=line('10','A-WALL',-65000,36000),b=line('AB','a-wall',-8000,1000);
  b.pts.reverse();
  assert.deepEqual(match([a],[b],0,{dx:57000,dy:-35000}),[]);
  assert.equal(distance(a.center,b.center,57000,-35000),0);
});

test('cyclic vertices and winding are ignored for closed paths but changed outlines are retained',()=>{
  const a=poly('1',[[0,0],[100,0],[100,100],[0,100]]);
  const b=poly('2',[[600,100],[600,0],[500,0],[500,100]]);
  const c=poly('3',[[0,0],[100,0],[100,100],[10,100]],9500);
  assert.ok(sameShape(a,b,0));
  assert.ok(!sameShape(a,c,3));
  assert.ok(!sameShape(a,{...a,closed:false},0));
  assert.ok(!sameShape(a,{...a,area:5000},0));
});

test('axis shift is removed before applying the inclusive Euclidean tolerance',()=>{
  const a=line('A','A-WALL',0);
  const b=line('B','A-WALL',4003,50),c=line('C','A-WALL',4003,51);
  const f={dx:4000,dy:50};
  assert.deepEqual(match([a],[b],3,f),[]);
  assert.deepEqual(match([a],[c],3,f),[{a,b:c}]);
});

test('unchanged shapes survive swapped object handles without false movement',()=>{
  const a=line('1','FURN',500),b=line('2','FURN',1800);
  assert.deepEqual(match([a,b],[{...a,handle:'2'},{...b,handle:'1'}]),[]);
});

test('a new handle may safely identify a unique wall move after floor alignment',()=>{
  const a=line('A','내벽',50,500),b=line('F','내벽',12050,-4250);
  const f={dx:12000,dy:-5000};
  assert.deepEqual(match([a],[b],3,f),[{a,b}]);
  assert.equal(distance(a.center,b.center,f.dx,f.dy),250);
});

test('a resized opening is paired on its own layer despite a handle change',()=>{
  const a=line('1','A-WINDOW',500,80,1000),b=line('2','A-WINDOW',400,80,1200);
  assert.ok(!sameShape(a,b,3));
  assert.deepEqual(match([a],[b]),[{a,b}]);
});

test('unrelated reuse of a handle across layers yields a deletion and an addition',()=>{
  const a=line('A','A-DOOR',100),b=line('A','A-WIN',100);
  const pairs=match([a],[b]);
  assert.equal(pairs.length,2);
  assert.ok(pairs.some(p=>p.a===a&&!p.b&&!p.held));
  assert.ok(pairs.some(p=>p.b===b&&!p.a&&!p.held));
});

test('without shared drawing evidence a distant, unrelated same-handle part is not a move',()=>{
  const a=line('A','A-FURN',0),b=line('A','A-FURN',25000,0,1500);
  const pairs=match([a],[b]);
  assert.equal(pairs.length,2);
  assert.ok(pairs.every(p=>!p.held&&!!p.a!==!!p.b));
});

test('strong unchanged-handle evidence allows tracing a distant object change',()=>{
  const one=line('1','A-WALL',0),two=line('2','A-WALL',1200);
  const a=line('3','A-FURN',5000),b=line('3','A-FURN',30000);
  assert.deepEqual(match([one,two,a],[{...two},{...one},b]),[{a,b}]);
});

test('one-to-many and many-to-one wall matches are held instead of fabricated moves',()=>{
  const a=line('1','A-WALL',300),b=line('2','A-WALL',200),c=line('3','A-WALL',400);
  for(const pairs of [match([a],[b,c]),match([b,c],[a])]){
    assert.equal(pairs.length,3);
    assert.ok(pairs.every(p=>p.held&&!!p.a!==!!p.b));
    assert.equal(new Set(pairs.map(p=>p.a??p.b)).size,3);
  }
});

test('an unchanged match consumes exactly one duplicate, preserving the remaining addition',()=>{
  const a=line('1','A-WALL',500),b={...a,handle:'2'},c={...a,handle:'3'};
  const pairs=match([a],[b,c]);
  assert.equal(pairs.length,1);
  assert.ok(!pairs[0].a&&pairs[0].b&&!pairs[0].held);
});
