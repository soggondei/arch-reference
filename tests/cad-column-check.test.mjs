import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyColumnCopies} from '../lib/cad-column-check.ts';
import {columnLink,linkPayload,checkedLink} from '../lib/cad-column-link.ts';

const structure={seat:[2,1],walls:[[],[],[],[],[1.2,4,0,2.8,4.4,1]]};
const layout={columns:[{},{},{x0:1.9,x1:2.1,y0:1.5,y1:1.7},{x0:1.9,x1:2.1,y0:4.1,y1:4.3}]};
const evidence={axis:[5,3.2,1.5,1,1,1,1],flags:[0,0,0,0,5,1],reserve:[2,.8,.91],prior:[10,12]};
const record={revision:'REV3',approval:'STR_033-1'};
const info=(e=evidence)=>columnLink('A',structure,e,layout);
test('common WCS origin, independent displacements and clear span',()=>{
  const q=info();
  assert.deepEqual(q.axes,[2000,1000,1600,6000,4200]);
  assert.deepEqual([q.shiftA,q.shiftB,q.span],[600,-1800,2600]);
  assert.equal(linkPayload(q).mode,'review');
  assert.equal(checkedLink(q,linkPayload(q,record),true).mode,'approved');
  assert.throws(()=>columnLink('B',structure,evidence,{columns:[{},{},layout.columns[2],{...layout.columns[3],y0:4.101}]}));
});
test('conflicting or unconfirmed documents cannot activate approval records',()=>{
  for(const overrides of [{flags:[1,0,0,0,3,0]},{flags:[0,0,0,1,0,0]},{prior:[]},{reserve:[]},
    {reserve:[1,.9,1.001]},{reserve:[1,1.01,.8]}]){
    const q=info({...evidence,...overrides});
    assert.ok(q.holds.length);
    assert.equal(checkedLink(q,linkPayload(q),false).mode,'review');
    assert.throws(()=>linkPayload(q,record));
    assert.throws(()=>checkedLink(q,linkPayload(info(),record),true));
  }
  for(const approval of ['','..','a/b','a\nb','=', 'd'.repeat(33)])
    assert.throws(()=>linkPayload(info(),{...record,approval}));
  assert.throws(()=>checkedLink(info(),linkPayload(info(),record),false));
  const p=linkPayload(info());p.axes[2]+=.4;
  assert.throws(()=>checkedLink(info(),p,true));
});

function drawing(plan='A'){
  const name='LV-LAB_Link_20260101_110300_abcdef01_'+plan+'.dwg';
  const scan={name,scope:'model',units:4,stamp:'e'.repeat(64),openPaths:[],texts:[],shapes:[]};
  let id=0;
  for(const [index,view] of ['PLAN','SECTION','DETAIL'].entries()){
    const layer='LV620-'+view;
    const base=-index*15000;
    const path=(layer,x,y,a,b)=>scan.openPaths.push({layer,points:[[x,base+y],[a,base+b]],handle:String(++id)});
    const label=(k,text)=>scan.texts.push({layer:'LV620-'+k,text,position:[12000,base]});
    const box=(x,y,r,t)=>scan.shapes.push({layer,type:'polyline',area:(r-x)*(t-y),bounds:[x,base+y,r,base+t],
      ring:[[x,y],[x,t],[r,t],[r,y]].map(([x,y])=>[x,y+base])});
    box(-100,-5000,16000,5000);
    if(!index)box(100,-2400,8000,2400);
    path(layer,0,0,7600,0);
    path(layer,8000,4500,8000,-4500);
    for(const t of ['A2','A2*','B2','B2′','실척 1:1'])label('DIM',t);
    label('NOTE','기둥 외곽');label('NOTE','기존은 축선만 표시');
    for(const x of [1600,4200])box(x-100,index===1?0:-100,x+100,index===1?3000:100);
    label('NOTE','06-20 / '+plan+'안 / '+['평면','단면','이설 지점 상세'][index]+' L20-'+plan+'-02 / 0'+(index+1));
    label('NOTE','L20-'+plan+'-02 / WCS / 2축 X 2000');
    label('OLD','기존 A2 Y 1000 / B2 Y 6000');
    label('NEW','변경 A2* Y 1600 / B2′ Y 4200');
    label('DIM','기존 경간 5000 / 변경 경간 2600 mm');
    label('DIM','이동량 A2 ΔY 600 / B2 ΔY -1800 mm');
    label('HOLD','검토 보류');label('HOLD','구조자료 대조 필요');label('HOLD','시공용 사용 금지');
    for(const [layer,x,u,h] of [['LV620-OLD',1000,6000,4000],['LV620-NEW',1600,4200,-4000]]){
      path('LV620-DIM',x,h,u,h);
      for(const v of [x,u])path('LV620-DIM',v-65,h-65,v+65,h+65);
      for(const v of [x,u])path(layer,v,h,v,Math.sign(h)*20);
    }
  }
  return scan;
}
test('three persisted projections carry distinct witnesses for both options',()=>{
  const copies=verifyColumnCopies([drawing('B'),drawing()]);
  assert.deepEqual(copies.map(c=>[c.plan,c.recorded,c.views,c.witnesses,c.span]),
    [['A',false,3,12,2600],['B',false,3,12,2600]]);
});
test('reopening rejects tampered axis, dimension, geometry, warning, missing paths and mixed batches',()=>{
  for(const change of [s=>s.openPaths.find(t=>t.layer==='LV620-NEW').points[0][0]++,
    s=>s.openPaths.find(t=>t.layer==='LV620-DIM').points[0][0]++,
    s=>s.shapes.at(-1).bounds[0]++,s=>s.texts.pop(),s=>s.openPathSkipped=1,
    s=>s.texts.find(q=>q.text.includes('WCS')).text+='2',
    s=>{const t=s.texts.find(q=>q.text.includes('이동량'));t.text=t.text.replace('600','500');}]){
    const scan=drawing();change(scan);assert.throws(()=>verifyColumnCopies([scan]));
  }
  const b=drawing('B');b.name=b.name.replace('abcdef01','abcdef02');
  const incomplete={...drawing(),omitted:2,openPathSkipped:2};
  assert.equal(verifyColumnCopies([incomplete])[0].skipped,2);
  incomplete.openPaths.pop();
  assert.throws(()=>verifyColumnCopies([incomplete]));
  assert.throws(()=>verifyColumnCopies([drawing(),b]));
  assert.throws(()=>verifyColumnCopies([drawing(),drawing()]));
});
