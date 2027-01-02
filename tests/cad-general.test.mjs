import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-union'?s+'.ts':s,c)});
const {isGeneral,readGeneral,generalCsv}=await import('../lib/cad-general.ts');
hook.deregister();

const sync='LV611-SYNC',trace='LV611-TRACE-BOUNDARY';
function box(handle,layer,x,y,r,t){
  return {handle,layer,type:'polyline',area:(r-x)*(t-y),bounds:[x,y,r,t],ring:[[x,y],[r,y],[r,t],[x,t]]};
}
function model(){
  const rows=[
    'LV611|1|427.12|2|3|1|1|1|1',
    'LV611L|room|실명|3','LV611L|wall|A-WALL|3','LV611L|boundary|A-ROOM|1','LV611L|window|A-GLAZ|2',
    'LV611R|c1|walls|12.000000|D1','LV611R|C2|closed|7.5|D2',
    'LV611E|B1|0|0|1000|0|2|1000|0','LV611E|B2|1800|0|4000|0|2|5800|0',
    'LV611E|b3|0|-100|4000|0|5|8000|-300',
    'LV611O|door|800|B1,b2,C4','LV611O|window|1250|E1','LV611O|unknown|0|E2'
  ];
  const texts=[
    {layer:'실명',handle:'C1',text:' 회의실 ',position:[2000,1500]},
    {layer:'실명',handle:'C2',text:'OFFICE',position:[4500,1500]},
    {layer:'실명',handle:'C3',text:'홀',position:[8500,8500]},
    {layer:'NOTE',handle:'C4',text:'출입문',position:[1400,0]},
    ...rows.map((text,i)=>({handle:(0x100+i).toString(16),layer:sync,text}))
  ];
  const shapes=[
    box('D1',trace,0,0,4000,3000),box('D2',trace,4000,0,6500,3000),
    box('E0','a-room',4000,0,6500,3000),box('E1','A-GLAZ',0,3000,1250,3100),
    box('B3','A-Wall',0,-100,4000,0)
  ];
  shapes[2].ring.reverse();
  const openPaths=[
    {handle:'B1',layer:'A-WALL',points:[[0,0],[1000,0]]},
    {handle:'b2',layer:'A-WALL',points:[[1800,0],[4000,0]]}
  ];
  return {name:'검토.dwg',scope:'model',units:4,total:40,failed:0,omitted:0,openPathSkipped:0,skippedOpen:0,
    readAt:'2026-01-01T00:00:00Z',texts,shapes,openPaths};
}
const marker=(s,prefix='LV611|')=>s.texts.find(t=>t.layer===sync&&t.text.startsWith(prefix));
function rejectAll(...edits){
  for(const edit of edits){
    const s=model();
    edit(s);
    assert.throws(()=>readGeneral(s),/LVSYNC/,String(edit));
  }
}

test('06-11 remeasures adjacent rooms and checks open and closed wall fingerprints',()=>{
  const s=model();
  assert.equal(isGeneral(s),true);
  const data=readGeneral(s);
  assert.equal(data.token,'427.12');
  assert.equal(data.excluded,0);
  assert.equal(data.totalArea,19.5);
  assert.deepEqual(data.rooms.map(r=>[r.name,r.label,r.method,r.area,r.trace]),[
    ['회의실','C1','walls',12,'D1'],['OFFICE','C2','closed',7.5,'D2']
  ]);
  assert.deepEqual(data.rooms[0].ring,s.shapes[0].ring);
  assert.deepEqual(data.openings[0],{kind:'door',width:800,handles:['B1','B2','C4']});
  assert.deepEqual([data.walls,data.windows,data.doors,data.unknown,data.unmatched],[3,1,1,1,1]);
  assert.deepEqual(data.unverified,['E2']);
  assert.ok(data.warnings.some(w=>w.includes('종류')));
  assert.ok(data.warnings.some(w=>w.includes('실명')));
  s.texts=s.texts.filter(t=>t.layer!==sync);
  s.texts.push({layer:'LV610-SYNC',handle:'A',text:'LV610|1|1|1|0|0|0|2'});
  assert.equal(isGeneral(s),false);
  assert.throws(()=>readGeneral(s),/LVSYNC/);
});

test('rejects malformed, duplicate, missing and inconsistent evidence',()=>{
  rejectAll(s=>s.units=1,s=>s.scope='selection',s=>s.omitted=1,s=>s.failed=1,s=>s.openPathSkipped=1,
    s=>s.texts.push({...marker(s),handle:'F1'}),s=>marker(s).text+='|extra',
    s=>marker(s).text=marker(s).text.replace('427.12','12e1'),s=>marker(s).text=marker(s).text.replace('|1|','|2|'),
    s=>marker(s).text=marker(s).text.replace('|2|3|','|1|3|'),
    s=>marker(s).text=marker(s).text.replace('|3|1|1|','|3|2|0|'),
    s=>marker(s,'LV611E|B2').text=marker(s,'LV611E|B1').text,
    s=>marker(s,'LV611L|room').text='LV611L|room|실명|2',
    s=>marker(s,'LV611L|wall').text='LV611L|wall|A-WALL|4',
    s=>s.texts.push({handle:'41',layer:sync,text:'LV611L|wall|a-wall|1'}),
    s=>s.texts.push({handle:'42',layer:sync,text:'LV611X|extra'}),
    s=>marker(s,'LV611O|unknown').text='LV611O|unknown|0|C4,b1,B2',
    s=>marker(s,'LV611O|door').text='LV611O|door|800|B1,B1',
    s=>marker(s,'LV611O|door').text='LV611O|door|800|C1',
    s=>marker(s,'LV611O|window').text='LV611O|window|-1|E1',
    s=>s.shapes.push(box('33',trace,0,0,1000,500)),s=>s.shapes[0].handle='c1');
});

test('rejects stale geometry, labels on boundaries, intersecting or overlapping loops',()=>{
  rejectAll(s=>s.texts[0].position=[0,50],s=>s.texts[0].position=[-1,300],
    s=>s.texts[0].position=undefined,s=>s.texts[0].text='',s=>s.texts[0].layer='Other',
    s=>s.shapes[0].area++,s=>s.shapes[0].ring[0][0]++,s=>s.shapes[0].ring=undefined,
    s=>s.shapes[2].ring[0][1]++,s=>s.shapes[1].layer='Other',
    s=>marker(s,'LV611R|c1').text='LV611R|c1|walls|12.01|D1',
    s=>marker(s,'LV611R|C2').text='LV611R|C1|closed|7.5|D2',
    s=>s.shapes[0].ring=[[0,0],[4000,3000],[4000,0],[0,3000]],
    s=>{s.shapes[0]=box('D1',trace,1000,0,5000,3000);},
    s=>s.openPaths[0].points[1][0]++,s=>s.openPaths[1].layer='A-NEW',
    s=>s.shapes[4].ring[0][0]++,s=>s.shapes[4].bounds[2]++,
    s=>s.shapes[3].bounds[2]++,
    s=>marker(s,'LV611E|B1').text='LV611E|B1|0|0|1000|0|3|1000|0',
    s=>marker(s,'LV611E|B2').text='LV611E|B2|1800|0|4000|0|2|5800.1|0');
});

test('opening widths require facing ends on the same wall line without any extra symbols',()=>{
  const s=model();
  marker(s,'LV611O|door').text='LV611O|door|800|B1,B2';
  assert.equal(readGeneral(s).doors,1);
  for(const width of [0,799,801,1000,1800]){
    marker(s,'LV611O|door').text='LV611O|door|'+width+'|B1,B2';
    assert.throws(()=>readGeneral(s),/개구부 폭/);
  }
  marker(s,'LV611O|door').text='LV611O|door|800|B1,B2';
  s.openPaths[0].points=[[0,1000],[0,0]];
  s.openPaths[1].points=[[0,1800],[0,4000]];
  marker(s,'LV611E|B1').text='LV611E|B1|0|0|0|1000|2|0|1000';
  marker(s,'LV611E|B2').text='LV611E|B2|0|1800|0|4000|2|0|5800';
  assert.equal(readGeneral(s).doors,1);
  s.openPaths[1].points=[[50,1800],[50,4000]];
  marker(s,'LV611E|B2').text='LV611E|B2|50|1800|50|4000|2|100|5800';
  assert.throws(()=>readGeneral(s),/개구부 폭/);
  s.openPaths.pop();
  assert.ok(readGeneral(s).warnings.some(w=>w.includes('폭 검토를 보류')));
});

test('missing connector evidence is held, absent window detections do not certify a zero quantity',()=>{
  const s=model();
  s.openPaths=undefined;
  marker(s).text='LV611|1|817|2|3|0|1|2|1|4';
  marker(s,'LV611O|window').text='LV611O|unknown|0|E1';
  const row=readGeneral(s);
  assert.deepEqual(row.unverified,['B1','B2','E2']);
  assert.equal(row.windows,0);
  assert.equal(row.unknown,2);
  assert.equal(row.excluded,4);
  assert.ok(row.warnings.some(w=>w.includes('보조 도면')));
  assert.ok(row.warnings.some(w=>w.includes('창 미검출')));
  assert.ok(row.warnings.some(w=>w.includes('보류')));
});

test('CSV preserves Korean text and neutralizes formula-like file, layer and room names',()=>{
  const s=model();
  s.name=' =formula,"A".dwg';
  s.texts[0].text='+cmd';
  const row=readGeneral(s);
  row.layers[0].name='@calc';
  row.rooms[0].area=12.00000000000001;
  const csv=generalCsv(row);
  assert.ok(csv.includes(',12,"#C1"'));
  assert.ok(csv.startsWith('\uFEFF'));
  for(const text of ['"\' =formula,""A"".dwg"','"\'+cmd"','"\'@calc"','면적(㎡)','벽체','폭(mm)','형상 미대조','#E2','1250'])
    assert.ok(csv.includes(text),text);
});
