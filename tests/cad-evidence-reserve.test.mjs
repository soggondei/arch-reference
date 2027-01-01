import assert from 'node:assert/strict';
import {test} from 'node:test';
import {reserveFields,reserveRows,reserveSummary} from '../lib/cad-evidence-reserve.ts';

// Fictional, independently authored review sheet and PDF extracts.
const r={address:'가상동 88-1',revision:'Rev.07'};
const docs=[{name:'example.pdf',pages:[
  {page:1,text:'WX8 4F P-5 LC_2 전단 kN 64 80 105 100 상관비 비 0.9 1 0.95'},
  {page:2,text:'WX8 4F P-5 LC_2 전단 kN 64 80 72 90'},
  {page:3,text:'WX8 4F P-5 LC_2 전단 kN 64 80 105 100',issue:'이미지'},
  {page:4,text:'WX8 4F P-5 LC_2 정착 kN 64 80 105 100 지압 MPa 0.9 1 0.95 지지력 kPa 0 80 72 90'}
]}];
const verified={matched:true,pages:4,barMismatch:false,revisionMismatch:false,siteMismatch:false,incomplete:false};
const shifts={A:720,B:640};
const header='현장,개정,안,A2이동mm,부재,층,패널,조합,검토항목,단위,변경전요구,변경전내력,변경후요구,변경후내력,PDF,쪽,검토자,확인';
const line=['가상동 88-1','Rev.07','A','720','WX8','4F','P-5','LC_2','전단','kN','64','80','105','100','example.pdf','1','검토자','확인'];
const row=fields=>line.map((v,i)=>fields?.[i]??v).join(',');
const csv=(...lines)=>[header,...lines].join('\r\n');
const read=(text,change={})=>reserveRows(text,change.register??r,change.docs??docs,{...verified,...change.check},change.shifts??shifts);
const reject=(fields,pattern)=>assert.throws(()=>read(csv(row(fields))),pattern);

test('same-panel checks retain negative reserve, compare governing ratios separately, and keep plans distinct',()=>{
  assert.equal(reserveFields.join(','),header);
  const rows=read('\uFEFF'+csv(row(),row({8:'상관비',9:'비',10:'0.9',11:'1',12:'0.95',13:'1'}),
    row({2:'B',3:'640',12:'72',13:'90',15:'2',16:'"검토자"'})));
  assert.deepEqual(rows[0],{plan:'A',key:'WX8 · 4F · P-5 · LC_2 · 전단',file:'example.pdf',page:1,
    reviewer:'검토자',unit:'kN',before:.8,after:1.05,beforeLeft:16,afterLeft:-5,values:[64,80,105,100]});
  assert.deepEqual(reserveSummary(rows,'A'),[2,.9,1.05]);
  assert.deepEqual(reserveSummary(rows,'B'),[1,.8,.8]);
  assert.deepEqual(reserveSummary(rows.slice(0,2),'B'),[]);
  assert.equal(rows[2].afterLeft,18);
});

test('supported units for anchorage, bearing stress and soil pressure keep quantities separate',()=>{
  const rows=read(csv(row({8:'정착',15:'4'}),
    row({8:'지압',9:'MPa',10:'0.9',11:'1',12:'0.95',13:'1',15:'4'}),
    row({8:'지지력',9:'kPa',10:'0',11:'80',12:'72',13:'90',15:'4'})));
  assert.deepEqual(rows.map(r=>r.unit),['kN','MPa','kPa']);
  assert.equal(rows[2].before,0);
  assert.deepEqual(reserveSummary(rows,'A'),[3,.9,1.05]);
});

test('structure and PDF conflicts block all margins until the review set matches',()=>{
  for(const check of [{matched:false},{pages:0},{incomplete:true},{siteMismatch:true},{revisionMismatch:true},{barMismatch:true}])
    assert.throws(()=>read(csv(row()),{check}),/보류/);
  assert.throws(()=>read(csv(row()),{register:{...r,revision:''}}),/보류/);
  for(const fields of [{0:'가상동 88-11'},{1:'Rev.08'},{2:'C'},{2:'B'},{3:'721'},{3:'720.0'}])
    reject(fields,/이동량/);
  for(const fields of [{16:'X'},{16:'1234'},{17:'미확인'},{15:'1.5'}])reject(fields,/검토자/);
});

test('require a single readable PDF page, exact member, panel, floor, combination and literal values',()=>{
  for(const fields of [{4:'WX'},{5:'3F'},{6:'P-55'},{7:'LC_3'},{14:'other.pdf'},{15:'3'},{15:'9'}])
    reject(fields,/PDF/);
  for(const files of [[],[...docs,...docs]])assert.throws(()=>read(csv(row()),{docs:files}),/PDF/);
  for(const fields of [{10:'64.0'},{12:'72'},{13:'10'},{15:'2'}])reject(fields,/수치 표기/);
  for(const fields of [{},{4:'wx8'},{6:'ｐ-5'},{7:'lc_2'}])
    assert.throws(()=>read(csv(row(),row(fields))),/중복/);
});

test('reject unsupported actions, wrong units, invalid denominators and malformed input',()=>{
  for(const fields of [{8:'휨'},{8:'상관비'},{8:'지압'},{9:'MPa'},{8:'정착',9:'비'},{8:'지지력',9:'N'}])
    reject(fields,/단위/);
  for(const fields of [{11:'0'},{13:'0'},{11:'0.00001'},{12:'Infinity'},{10:'1e2'},{10:'1000000001'},{8:'상관비',9:'비'}])
    reject(fields,/내력/);
  for(const fields of [{8:'=SUM(A1)'},{12:'-3'},{11:'@name'},{15:''},{16:'검토\t자'},{10:'1,000'}])
    reject(fields,/문자/);
  assert.throws(()=>read('a'.repeat(2000001)),/2MB/);
  for(const table of [header,csv(row()).replace('현장','건축주'),csv(...Array(5001).fill(row()))])
    assert.throws(()=>read(table),/양식/);
});
