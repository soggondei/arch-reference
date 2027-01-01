import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readRegister,readPrior,reactions,comparePlan,encodeEvidence} from '../lib/cad-evidence.ts';

// Fictional geometry, title and force values. Labels belong to the supported
// sheet conventions. Reverse the CAD table traversal to test spatial matching.
const address='가상동 88-1';
const axis=[6,3.2,2.5,1,1.25,2.5,1.5];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' differs from '+b);
function sample(){
  let index=0;
  const cell=(text,position)=>({handle:(++index).toString(16),layer:'T',text,position});
  const header='LV LAB ARCHITECTS / '+address;
  const notes=[header,'A-204','수평 지점간 3,200 + 내민길이 2,800 mm','프레임 부담폭 2.5 m',
    '수평투영 면하중 D 1.0 Lr','S 1.25 / 2.5 및 W 1.5 kPa',
    '[1] 1.2D + 1.6S. 후경간 S 1.25 + 내민부 S 2.5 kPa',
    '[2] 1.2D + 1.6S + 0.5W. 내민부 S 2.5 및 후경간 상향 W 1.5 kPa',
    '[3] 0.9D + W. 전 지붕 상향 W 1.5 kPa',
    '지점 A2와 B2′에서 수직변위 0, 회전 허용. 보 연속'].map(t=>cell(t));
  notes.push(cell('각관 8T',[20,500]),cell('H형강',[220,500]));
  for(const [label,y,box,h] of [
    ['B2′ 보 반력 [1]',400,61.1,60.5],['B2′ 주각 압축 [1]',300,65,63.5],
    ['A2 인발 [2]',200,15.6,15.96],['B2′ 인발 [3]',100,14.8,15]
  ])notes.push(cell(label,[-45,y]),cell(String(h),[220,y]),cell(String(box),[20,y]));
  notes.reverse();
  const frame={notes,span:6};
  const base=[header,'A-207','A2 20 / 16','Rev.07 / 참고','MIDAS Pu Mc Vu'].map(t=>cell(t));
  const detail={post:[2,2.7],seat:[2,-.5],reference:[65,15,18]};
  const find=text=>notes.find(n=>n.text.startsWith(text));
  return {frame,base,detail,notes,find,read:()=>readRegister(frame,detail,base)};
}

test('drawings bind both steel columns and separate load cases by title, support axes and aligned cells',()=>{
  const s=sample(),r=s.read();
  assert.equal(r.address,address);assert.equal(r.revision,'Rev.07');
  assert.equal(r.memberNote,'MIDAS Pu Mc Vu');assert.deepEqual(r.axis,axis);
  assert.deepEqual(r.bearing,[65,63.5]);assert.deepEqual(r.beam,[61.1,60.5]);
  assert.deepEqual(r.uplift,[14.8,15]);assert.deepEqual(r.forces,[20,16,15.6,15.96]);
  assert.ok(r.refs.includes('이설 #'+s.find('61.1').handle));assert.equal(r.refs.length,new Set(r.refs).size);
  assert.ok(r.refs.includes('하부 #'+s.base[2].handle));
  s.base.push({...s.base[3],text:'Rev.08'});
  assert.equal(s.read().revision,'');
});

test('inconsistent titles, points, columns, cases and envelopes cannot populate a register',()=>{
  for(const change of [
    s=>s.frame.notes=[],s=>s.base[0].text+='9',s=>s.notes.push({...s.find('LV'),text:'LV LAB ARCHITECTS / 가상동 89-2'}),
    s=>s.notes.push({...s.find('61.1')}),s=>s.find('각관').position=undefined,s=>s.find('H형강').position[1]+=4,
    s=>s.find('A2 인발').position[0]+=500,s=>s.find('15.96').position[0]+=4,s=>s.find('15.96').text='NaN',
    s=>s.find('61.1').text='68',s=>s.detail.reference[1]=12,s=>s.base[2].text='A2 20 / 15.90',
    s=>s.detail.seat[1]-=.1,s=>s.frame.span=6.5,s=>s.find('프레임').text='프레임 부담폭 0 m',
    s=>s.find('[1]').text=s.find('[1]').text.replace('1.25','1.55'),
    s=>s.find('[2]').text=s.find('[2]').text.replace('1.5','1.8'),
    s=>s.find('[3]').text=s.find('[3]').text.replace('1.5','1.8'),
    s=>s.find('[3]').text='다른 조합',s=>s.find('지점').text='단면 미확인'
  ]){
    const s=sample();change(s);
    assert.throws(s.read,/근거/,String(change));
  }
});

function dxf(){
  const text=['LV LAB ARCHITECTS / '+address,'S-601 부재표','L/H 순서 중력',address+' / 지상 6층 창고',
    'R1 수평경간 6000.','B측 내부기둥 예비 압축 24.5 / 24.6 kN 기둥 자중 가새 제외'];
  const entity=(t,i)=>['0','TEXT','5',(i+10).toString(16),'1',t];
  return ['0','SECTION','2','BLOCKS',...entity(text[2],50),'0','ENDSEC','0','SECTION','2','ENTITIES',
    ...text.flatMap(entity),...entity(text[1],51),'67','1','0','ENDSEC','0','EOF',''].join('\r\n');
}

test('a prior DXF contributes traceable model-space pairs only for one matching parcel and original span',()=>{
  const r=sample().read(),file=dxf(),read=text=>readPrior('origin.DXF',text,r);
  const prev=read('\uFEFF'+file);
  assert.deepEqual(prev.values,[24.5,24.6]);assert.equal(prev.name,'origin.DXF');
  assert.equal(prev.refs.length,5);
  for(const bad of [file.replace('EOF',''),file+'\0',file.replace(address,'가상동 98-1'),
    file.replace('88-1 / 지상','88-11 / 지상'),file.replace('6000.','6100.'),
    file.replace('24.6','-2'),file.replace('가새 제외','가새 포함'),
    file.replace('67\r\n1','67\r\n0'),file.replace('ENTITIES','OBJECTS')])
    assert.throws(()=>read(bad),/근거/);
  assert.throws(()=>readPrior('origin.dwg',file,r),/텍스트 DXF/);
});

test('reactions keep vertical force and moment balanced for all support positions and both signs of load',()=>{
  const groups=reactions(axis,.72);
  assert.equal(groups.length,3);
  const expected=[[8,13],[1.125,13],[-1.5,-1.5]];
  for(const [i,{back,outer,rows}] of groups.entries()){
    const [p,q]=expected[i];
    near(back,p);near(outer,q);
    const total=p*3.2+q*2.8,moment=p*3.2*1.6+q*2.8*4.6;
    assert.equal(rows.length,3);
    for(const [j,r] of rows.entries()){
      const x=j===2?.72:0,y=j?3.2:6;
      near(r.span,y-x);near(r.total,total);near(r.moment,moment);
      near(r.a+r.b,total);near(x*r.a+y*r.b,moment);
    }
  }
  near(groups[0].rows[1].a,-3.125);
  near(groups[2].rows[0].a,-4.5);
  assert.ok(groups[1].rows[2].a<groups[1].rows[1].a);
});

test('only the selected A2 uplift case uses the split-axis lever arm sensitivity',()=>{
  const r=sample().read();
  const support={originalSpan:3.2,span:2.48,shift:.72};
  const result=comparePlan(r,support);
  near(result.sensitivity[0],15.6*3.2/2.48);near(result.sensitivity[1],15.96*3.2/2.48);
  assert.deepEqual(result.cases,reactions(axis,.72));
  const unshifted=comparePlan(r,{originalSpan:3.2,span:3.2,shift:0});
  near(unshifted.sensitivity[0],15.6);
  assert.throws(()=>comparePlan(r,{...support,span:3}),/변경 경간/);
  assert.throws(()=>comparePlan(r,{...support,originalSpan:4}),/변경 경간/);
  for(const shift of [-.001,3.1,3.2,5,Infinity,NaN])assert.throws(()=>reactions(axis,shift),/반력/);
  for(const invalid of [[3.2,...axis.slice(1)],axis.slice(1),[...axis.slice(0,6),NaN]])
    assert.throws(()=>reactions(invalid,.4),/반력/);
});

test('reserve summaries reach CAD only when all evidence checks are satisfied',()=>{
  const r=sample().read(),prev=readPrior('file.dxf',dxf(),r);
  const good={matched:true,siteMismatch:false,revisionMismatch:false,barMismatch:false,incomplete:false,pages:18};
  const reserve=[4,.8,1.2];
  assert.deepEqual(encodeEvidence(r,good,prev,reserve),{axis,forces:r.forces,prior:prev.values,reserve,flags:[0,0,0,0,18,1]});
  for(const issue of [{siteMismatch:true},{barMismatch:true},{revisionMismatch:true},{incomplete:true},{matched:false},{pages:0}]){
    const out=encodeEvidence(r,{...good,...issue},undefined,reserve);
    assert.deepEqual(out.reserve,[]);assert.deepEqual(out.prior,[]);assert.equal(out.flags[5],0);
    if(issue.pages===0)assert.equal(out.flags[3],1);
  }
});
