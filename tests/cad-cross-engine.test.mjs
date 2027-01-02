import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hook=registerHooks({resolve:(s,c,n)=>n(s==='./cad-cross-types'?s+'.ts':s,c)});
const {compareFacts,deriveFloorHeights,parseCrossCsv,crossTemplate,crossCsv}=await import('../lib/cad-cross-engine.ts');
hook.deregister();
const plan={file:'A.dwg',sheet:'A101',view:'평면',floor:'6F',category:'기둥',member:'C2′',metric:'X',datum:'A1',mm:3000,handle:'10',note:''};
const sect={...plan,sheet:'A201',view:'단면',handle:'20'};
const detail={...plan,sheet:'A301',view:'상세',handle:'30'};

const level=(floor,mm,extra={})=>({...sect,category:'층고',member:'바닥',metric:'레벨',datum:'GL',handle:floor,floor,mm,...extra});
test('다층 대조 · 인접층의 바닥 레벨에서 층고를 산출하고 평면도 표기와 대조',()=>{
  const facts=[level('지하 2층',-6200),level('B1F',-3100),level('1F',150),level('2층',3550),level('4F',10200),level('RF',14000)];
  const heights=deriveFloorHeights(facts);
  assert.deepEqual(heights.map(f=>[f.floor,f.mm]),[['B2F',3100],['B1F',3250],['1F',3400]]);
  const p={...plan,floor:'1F',member:'층고',category:'층고',metric:'층고',datum:'층간',mm:3450};
  const [r]=compareFacts([...heights,p],3);
  assert.equal(r.status,'불일치');
  assert.equal(r.delta,50);
  assert.match(r.facts[0].note,/GL.*150 mm.*3550 mm/);
});
test('다층 대조 · 기준이 다르거나 층 표기가 불완전한 레벨은 혼용하지 않음',()=>{
  const start=level('5F',10000),end=level('6F',13500);
  for(const change of [{datum:'EL'},{member:'슬래브'},{hold:'확인 필요'},{file:'Z.dwg'},{sheet:'A202'},{view:'상세'},{mm:NaN}]){
    assert.deepEqual(deriveFloorHeights([start,{...end,...change}]),[]);
  }
  assert.deepEqual(deriveFloorHeights([start,end,level('6F',13600)]),[]);
  assert.equal(deriveFloorHeights([start,end,{...end,handle:'8B'}]).length,1);
  const reversed=deriveFloorHeights([start,level('6F',9300)]);
  assert.match(reversed[0].hold,/위층/);
  assert.equal(compareFacts(reversed,3)[0].status,'보류');
});

test('다층 대조 · 층·측정 기준 및 부재 구분, 세 도면의 최대 차이',()=>{
  const facts=[plan,{...sect,member:"Ｃ2'",floor:'06층',mm:3002},{...detail,floor:'지상 6층',mm:3004},
    {...plan,member:'C2'},{...plan,datum:'B1'},{...plan,floor:'B6F'},{...plan,metric:'Y'}];
  const rows=compareFacts(facts,3);
  assert.equal(rows.length,5);
  assert.equal(rows[0].status,'불일치');
  assert.equal(rows[0].delta,4);
  assert.equal(rows[0].facts.length,3);
  assert.ok(rows.slice(1).every(r=>r.status==='보류'&&r.delta===null));
  assert.equal(compareFacts(facts.slice(0,3),4)[0].status,'일치');
});
test('다층 대조 · 같은 도면 중복, 도면번호와 출처가 다른 같은 종류 도면',()=>{
  const repeat={...plan,handle:'11',mm:3001};
  assert.equal(compareFacts([plan,repeat],3)[0].status,'보류');
  const same=compareFacts([plan,{...repeat,sheet:'A102'}],3)[0];
  assert.equal(same.status,'일치');
  assert.match(same.reason,/동일 종류/);
  assert.equal(compareFacts([plan,{...plan,file:'B.dwg',mm:3020}],3)[0].status,'불일치');
  const reuse=compareFacts([plan,{...detail,handle:'#10'}],3);
  assert.equal(reuse.length,1);
  assert.equal(reuse[0].status,'보류');
  assert.match(reuse[0].reason,/객체/);
});
test('다층 대조 · 도면 내 충돌과 제외 근거를 분리해 다른 두 도면의 차이 보존',()=>{
  const facts=[plan,{...plan,mm:1500,handle:'1A'},sect,{...detail,mm:3008},{...detail,mm:900,hold:'승인 대기'}];
  const rows=compareFacts(facts,3);
  assert.deepEqual(rows.map(r=>[r.status,r.delta]),[['불일치',8],['보류',1500],['보류',null]]);
  assert.equal(rows[2].reason,'승인 대기');
  assert.equal(rows.flatMap(r=>r.facts).length,facts.length);
});
test('다층 대조 · 수치와 기준이 불명확하면 보류하며 음수 좌표 또는 레벨은 허용',()=>{
  for(const x of [{floor:'5~7층'},{mm:NaN},{mm:Infinity},{mm:2e9},{datum:'미상'},{member:''},{view:''},
    {metric:'폭',mm:-1},{metric:'높이',mm:0},{hold:'검토 전'}]){
    assert.ok(compareFacts([{...plan,...x},{...sect,...x}],3).every(r=>r.status==='보류'));
  }
  const [signed]=compareFacts([{...plan,mm:-1.2},{...sect,mm:-1.1}],.1);
  assert.equal(signed.status,'일치');
  for(const t of [NaN,-1,101,Infinity])assert.throws(()=>compareFacts([plan],t),/허용차/);
  assert.deepEqual(compareFacts([],3),[]);
});
const line='A.dwg,A101,평면,지하 1층,기둥,C1,X,A1,"3,000",#4B,"설명, ""근거"""';
test('다층 대조 · 엑셀용 머리글과 수동 자료의 단위·층 표기 정규화',()=>{
  const head=crossTemplate();
  assert.equal(head.charCodeAt(0),0xfeff);
  assert.equal(head.trim().split(/\r?\n/).length,1);
  const facts=parseCrossCsv(head+line+'\r\nB.dwg,S101,단면,B1F,기둥,C1,X,A1,3000\r\nA.dwg,A303,상세,RF,층고,바닥,레벨,GL,-1650,,');
  assert.equal(facts.length,3);
  assert.equal(facts[0].floor,'B1F');
  assert.equal(facts[0].handle,'4B');
  assert.equal(facts[0].mm,3000);
  assert.match(facts[0].note,/설명, "근거"/);
  assert.equal(facts[2].mm,-1650);
  assert.equal(compareFacts(facts.slice(0,2),0)[0].status,'일치');
});
test('다층 대조 · 손상된 CSV와 단위 오류, 허용 한도 초과 자료를 거부',()=>{
  const head=crossTemplate();
  for(const bad of [line.replace('평면','정면'),line.replace('기둥','벽'),line.replace(',X,',',?,'),
    line.replace('A1,','미상,'),line.replace('지하 1층',''),line.replace('A.dwg','D:/A.dwg'),
    ...['', 'NaN','"30,00"','3m','0xAB','3e3','1000000001'].map(n=>line.replace('"3,000"',n)),
    line.slice(0,-1),line+',추가',line+'\u0000',line+'\uFEFF']){
    assert.throws(()=>parseCrossCsv(head+bad+'\r\n'+line),/2행/);
  }
  for(const bad of [head,head.replace('부재','항목')+line,head+(line+'\n').repeat(3001),head+'한'.repeat(360000)])
    assert.throws(()=>parseCrossCsv(bad));
});
test('다층 대조 · CSV에 출처·객체·경고를 기록하고 수식 접두사를 무력화',()=>{
  const facts=[{...plan,file:'@x',member:'=CMD()',note:'\u200b+SUM(2,3)'},{...sect,member:'=CMD()'}];
  const text=crossCsv({files:['@x'],warnings:['\uFEFF＝경고','A"\nB'],tolerance:3,facts,rows:compareFacts(facts,3)});
  assert.equal(text.charCodeAt(0),0xfeff);
  for(const part of ['"#10"','"#20"','"일치"',"'@x","'=CMD()","' +SUM(2,3)","' ＝경고",'A"" B'])assert.ok(text.includes(part),part);
});
