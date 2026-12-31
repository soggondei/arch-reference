import test from 'node:test';
import assert from 'node:assert/strict';
import {buildingFinish,existingLevels} from '../lib/building-levels.ts';

const tag=(handle,text,x,y,layer='TEX')=>({handle,text,position:[x,y],layer});
const scan=texts=>({units:4,texts,shapes:[],openPaths:[]});
// Invented two-storey sections. The first storey uses an implicit GL datum.
function section(x=0,rise=3300){
  const p=(id,text,u,v)=>tag(x+'-'+id,text,x+u,v-18000);
  return [
    p(1,'지상 1층',0,0),p(2,'지상2층',0,rise),p(3,'옥탑층',70,6700),
    p(4,'옥탑 지붕',-80,9200),p(5,'G.L. +'+rise,50,rise-320),
    p(6,'GL +6.70 M',50,6380),p(7,'GL +9,200mm',50,8880),
    p(8,'주 단 면 도',8000,-5200),p(9,'벽돌 마감',2500,4800),
    p(10,'벽돌마감',12000,5400),p(11,'THK70 단열재',2500,5200),
  ];
}
function detail(){
  const cad=scan([
    tag('a','계단실',1800,850),tag('b','3,600',1900,2550,'치수'),
    tag('c','1,500',-900,850,'치수'),tag('d','경사보 상단',-2200,5300),
  ]);
  const edge=(handle,x,y,u,v)=>({handle,layer:'원도-기존RC',points:[[x,y],[u,v]]});
  cad.openPaths=[
    edge('a1',0,0,0,1700),edge('a2',200,200,200,1500),
    edge('b1',3800,1700,3800,0),edge('b2',3600,200,3600,1500),
    edge('c1',0,1700,3800,1700),edge('c2',3600,1500,200,1500),
    edge('d1',0,0,2400,0),edge('d2',200,200,2400,200),
    edge('d3',3200,0,3800,0),edge('d4',3200,200,3600,200),
    edge('e1',2400,0,2400,200),edge('e2',3200,0,3200,200),
  ];
  return cad;
}
const read=(texts,d)=>existingLevels(scan(texts),2,6.7,.001,d);

test('levels follow the labelled rises across independent sections, not a constant floor height',()=>{
  const all=[...section(),...section(30000),tag('datum','GL ± 0',30100,-18320)];
  const result=read(all.reverse(),detail());
  assert.deepEqual(result.z,[0,3.3,6.7]);
  assert.equal(result.handles.length,11);
  assert.ok(result.handles.includes('datum'));
  assert.deepEqual(result.stair.ring,[[0,0],[3.8,0],[3.8,1.7],[0,1.7]]);
  assert.equal(result.stair.height,2.5);
  assert.match(result.stair.basis,/3.6 × 1.5 m \(5.4㎡\)/);
  assert.ok(result.stair.handles.includes('d4')&&result.stair.handles.includes('30000-7'));
  assert.match(result.notes.join(' '),/경사보/);
});

test('a partial column, different datum, mismatched register and conflicting sections are rejected',()=>{
  assert.deepEqual(read(section().filter(t=>t.handle!=='0-5')).z,[]);
  assert.deepEqual(read([...section(),tag('x','GL +100',50,-18320)]).z,[]);
  assert.deepEqual(read([...section(),tag('x','GL +3400',50,-15000)]).z,[]);
  assert.deepEqual(read([...section(),...section(30000,3700)]).z,[]);
  assert.deepEqual(existingLevels(scan(section()),2,6.9,.001).z,[]);
  assert.deepEqual(existingLevels(scan(section()),3,6.7,.001).z,[]);
  assert.deepEqual(existingLevels(scan(section()),2,6.7,1).z,[]);
  const split=section();
  split[4].position[0]+=22000;
  assert.deepEqual(read(split).z,[]);
});

test('no stair solid without a matching roof, wall, opening and stair dimensions',()=>{
  const noWall=detail(),badDims=detail(),wrongUnits=detail(),shift=detail();
  noWall.openPaths.splice(3,1);
  badDims.texts[1].text='3,500';
  wrongUnits.units=6;
  shift.openPaths[2].points[0][0]+=80;
  for(const d of [undefined,noWall,badDims,wrongUnits,shift]){
    const result=read(section(),d);
    assert.equal(result.stair,undefined);
    assert.match(result.notes.join(' '),/옥탑/);
    assert.deepEqual(result.z,[0,3.3,6.7]);
  }
  assert.equal(read(section().filter(t=>t.handle!=='0-7'),detail()).stair,undefined);
});

test('brick requires a valid section, repeated notes and insulation evidence inside the section',()=>{
  const finish=buildingFinish(scan(section()));
  assert.equal(finish.material,'brick');
  assert.ok(finish.handles.includes('0-9')&&finish.handles.includes('0-10'));
  for(const id of [1,6,8,9,11]){
    const invalid=section().filter(t=>t.handle!=='0-'+id);
    invalid.push(tag('remote','벽돌마감',45000,-14000));
    assert.deepEqual(buildingFinish(scan(invalid)),{material:'unknown',handles:[]});
  }
});

test('roof finish stays tied to a table row, while EL offsets stay separate from GL',()=>{
  const d=detail();
  d.texts.push(tag('a9','EL +7.20',0,1200),tag('aa','E.L. +6.95',200,200));
  const notes=[tag('c8','지 붕',-5000,0),tag('c9','지정징크마감',-3400,15)];
  const result=read([...section(),...notes],d);
  assert.deepEqual(result.z,[0,3.3,6.7]);
  assert.match(result.notes.join(' '),/징크 마감\(#c9\)/);
  assert.match(result.notes.join(' '),/EL \+6.95 \/ \+7.20/);
  notes[1].position[1]=1000;
  assert.doesNotMatch(read([...section(),...notes],d).notes.join(' '),/징크/);
});
