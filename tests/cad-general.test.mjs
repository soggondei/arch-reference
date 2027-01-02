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

function nestedModel(){
  const s=model();
  const rows=[
    'LV612|1|2|1|1|1|3|5',
    'LV612P|C2|xref|A1:42:B3|실명|room',
    'LV612P|E0|xref|A1:42:B4|참조/A-ROOM|boundary',
    'LV612P|B1|model|81|A-WALL|wall',
    'LV612P|E1|block|A2:55:8A|A-GLAZ|window',
    'LV612P|C4|block|A2:55:89|D-NOTE|note'
  ];
  marker(s,'LV611R|c1').text='LV611R|c1|curve|12|D1';
  marker(s,'LV611L|boundary').text='LV611L|boundary|참조/A-ROOM|1';
  s.texts[1].layer=s.texts[3].layer='LV612-REF-TEXT';
  s.shapes[2].layer='LV612-REF-BOUNDARY';
  s.openPaths[0].layer='LV612-WALL';
  // 1250 x 100 frame at atan(3/4), deliberately narrower in projection.
  s.shapes[3]={handle:'E1',layer:'LV612-REF-BOUNDARY',type:'polyline',area:125000,
    bounds:[-60,3000,1000,3830],ring:[[0,3000],[1000,3750],[940,3830],[-60,3080]]};
  s.texts.push(...rows.map((text,i)=>({handle:'F'+i,layer:sync,text})));
  return s;
}

test('06-12 maps one nested instance per handle path, checks true frame widths and reports held references',()=>{
  const scan=nestedModel();
  const row=readGeneral(scan);
  const ext=row.extension;
  assert.deepEqual([ext.blocks,ext.xrefs,ext.skipped,ext.curves,ext.slopes,ext.references.length],[2,1,1,1,3,5]);
  assert.equal(ext.references[1].path,'A1:42:B4');
  assert.equal(ext.references[1].layer,'참조/A-ROOM');
  assert.equal(row.rooms[0].method,'curve');
  assert.equal(row.openings[1].width,1250);
  assert.ok(row.warnings.some(w=>w.includes('근삿값')));
  assert.ok(row.warnings.some(w=>w.includes('검토를 보류')));
  assert.ok(row.warnings.some(w=>w.includes('시점의 사본')));
  const csv=generalCsv(row);
  for(const phrase of ['#A1:42:B3','참조/A-ROOM','외부참조','곡선·경사 추적','원본 객체 경로'])assert.ok(csv.includes(phrase));
  marker(scan,'LV611O|window').text='LV611O|window|1060|E1';
  assert.throws(()=>readGeneral(scan),/LVSYNC/);
});

test('06-12 keeps a nested insert with no measured width as a candidate only',()=>{
  const s=nestedModel();
  s.shapes.splice(3,1);
  s.texts.push({handle:'E1',layer:'LV612-REF-TEXT',text:'LV612-INSERT',position:[150,3000]});
  assert.throws(()=>readGeneral(s),/LVSYNC/);
  marker(s,'LV611O|window').text='LV611O|window|0|E1';
  const row=readGeneral(s);
  assert.equal(row.windows,1);
  assert.ok(row.warnings.some(w=>w.includes('폭이 기록되지 않은')));
  s.texts.at(-1).text='OFFICE';
  assert.throws(()=>readGeneral(s),/LVSYNC/);
});

test('06-12 rejects incomplete proxy sets, malformed paths, stale geometry and mismatched layers or roles',()=>{
  for(const edit of [
    s=>s.texts.splice(-6,1),s=>s.texts.pop(),s=>s.texts.push({...marker(s,'LV612|'),handle:'FF'}),
    s=>marker(s,'LV612|').text='LV612|1|2|1|1|1|3|4',
    s=>marker(s,'LV612|').text='LV612|1|2|0|1|1|3|5',
    s=>marker(s,'LV612P|E0').text='LV612P|E0|xref|A1:42:B3|참조/A-ROOM|boundary',
    s=>marker(s,'LV612P|C2').text='LV612P|C2|xref|A1::B3|실명|room',
    s=>marker(s,'LV612P|C2').text='LV612P|C2|xref|A1:42:B3|LV611-SYNC|room',
    s=>marker(s,'LV612P|C2').text='LV612P|C2|xref|A1:42:B3|실명|note',
    s=>marker(s,'LV612P|C2').text='LV612P|C2|xref|A1:42:B3|기타|room',
    s=>marker(s,'LV612P|B1').text='LV612P|B1|model|81|A-WALL|room',
    s=>s.texts[1].layer='실명',s=>s.shapes[2].layer='참조/A-ROOM',
    s=>s.openPaths[0].points[0][0]++,s=>s.shapes[2].ring[0][0]++,
    s=>s.texts.push({handle:'AA',layer:'LV612-REF-TEXT',text:'LOBBY',position:[43,15]})
  ]){
    const s=nestedModel();
    edit(s);
    assert.throws(()=>readGeneral(s),/LVSYNC/,String(edit));
  }
});

test('06-12 only permits a partial wall scan with a transformed curve and an explicit warning',()=>{
  const s=nestedModel();
  s.omitted=s.openPathSkipped=1;
  assert.ok(readGeneral(s).warnings.some(w=>w.includes('열린 선')));
  s.omitted=2;
  assert.throws(()=>readGeneral(s),/LVSYNC/);
  s.omitted=1;
  marker(s,'LV612|').text='LV612|1|2|1|1|0|3|5';
  assert.throws(()=>readGeneral(s),/LVSYNC/);
  const plain=model();
  marker(plain,'LV611R|c1').text='LV611R|c1|curve|12|D1';
  assert.throws(()=>readGeneral(plain),/LVSYNC/);
});

function advancedModel(){
  const s=nestedModel();
  marker(s,'LV612P|E1').text='LV612P|E1|block|A2:B001:55:8A|A-GLAZ|window';
  const rows=[
    'LV613|1|2|1|6|2|3|1|2|2|1',
    'LV613X|a1|reloaded|배치도.dwg',
    'LV613X|A3|relinked|창호 계획, 신설.dwg',
    'LV613X|A4|held|외부 참조.dwg',
    'LV613X|A5|missing|계단실.dwg',
    'LV613X|A6|ambiguous|=중복.dwg'
  ];
  s.texts.push(...rows.map((text,i)=>({handle:'AB'+i,layer:sync,text})));
  return s;
}

test('06-13 reports freeforms, arrays, XCLIP and every recorded XREF disposition',()=>{
  const row=readGeneral(advancedModel()),ext=row.extension;
  assert.equal(ext.references[3].path,'A2:B001:55:8A');
  const {resolutions,...summary}=ext.advanced;
  assert.deepEqual(summary,{splines:2,arrays:1,cells:6,clips:2,hidden:3,partial:1,reloaded:2,missing:2,ambiguous:1});
  assert.deepEqual(resolutions[0],{root:'A1',status:'reloaded',file:'배치도.dwg'});
  assert.equal(resolutions.length,5);
  assert.equal(row.totalArea,19.5);
  for(const part of ['근삿값','잘림 경계','여러 개인 외부참조','연결하지 못한 외부참조','수량이 불완전'])
    assert.ok(row.warnings.some(w=>w.includes(part)),part);
  const csv=generalCsv(row);
  for(const part of ['자유곡선','배열 요소','잘림 경계','숨김 객체','후보 중복','다시 로드','새 경로로 연결','파일 없음',
    '연결 보류','"#A1"','"창호 계획, 신설.dwg"','"\'=중복.dwg"','#A2:B001:55:8A'])assert.ok(csv.includes(part),part);
});

test('06-13 zero counts do not turn a previous-generation drawing into a new scan',()=>{
  const s=nestedModel();
  assert.equal(readGeneral(s).extension.advanced,undefined);
  assert.equal(readGeneral(model()).extension,undefined);
  const empty={handle:'A8',layer:sync,text:'LV613|1|0|0|0|0|0|0|0|0|0'};
  s.texts.push(empty);
  assert.deepEqual(readGeneral(s).extension.advanced.resolutions,[]);
  const old=model();
  old.texts.push(empty);
  assert.throws(()=>readGeneral(old),/LVSYNC/);
  old.texts.push({handle:'A9',layer:sync,text:'LV612|1|0|0|0|0|0|0'});
  const row=readGeneral(old);
  assert.equal(row.extension.references.length,0);
  assert.equal(row.extension.advanced.splines,0);
  assert.equal(row.totalArea,19.5);
});

test('06-13 rejects missing, conflicting, duplicated or malformed file recovery records',()=>{
  for(const edit of [
    s=>s.texts.splice(-6,1),s=>s.texts.pop(),s=>s.texts.push({...marker(s,'LV613|'),handle:'ACA'}),
    s=>marker(s,'LV613|').text+='|0',s=>marker(s,'LV613|').text='LV613|1|1|0|0|0|0|0|1|1|3',
    s=>marker(s,'LV613|').text='LV613|2|2|1|6|2|3|1|2|2|1',
    s=>marker(s,'LV613|').text='LV613|1|2|1|-6|2|3|1|2|2|1',
    s=>marker(s,'LV613X|A3').text='LV613X|A1|relinked|복제.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A:3|relinked|test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|unknown|test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|constructor|test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|missing|test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|relinked|',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|relinked|C:\\drawings\\test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|relinked|../test.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|relinked|0\ntest.dwg',
    s=>marker(s,'LV613X|A3').text='LV613X|A3|relinked|test.dwg|path',
    s=>marker(s,'LV612P|C2').text='LV612P|C2|xref|A5:42:B3|실명|room'
  ]){
    const s=advancedModel();
    edit(s);
    assert.throws(()=>readGeneral(s),/LVSYNC/,String(edit));
  }
});
