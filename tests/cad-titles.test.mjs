import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(s,c,n)=>n(s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {prepareTitles,checkTitles,writeTitles}=await import('../lib/cad-titles.ts');
hooks.deregister();

const prev=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),fetcher=globalThis.fetch;
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=> 'a'.repeat(64)}});
after(()=>{
  globalThis.fetch=fetcher;
  if(prev)Object.defineProperty(globalThis,'localStorage',prev);
  else delete globalThis.localStorage;
});

function frame(){
  return {name:'표준 A3.dwg',scope:'model',units:4,total:1,stamp:'a'.repeat(64),shapes:[],texts:[],failed:0,omitted:0};
}
function base(count=2){
  const model={...frame(),name:'시험동_건축.dwg',stamp:'b'.repeat(64)};
  let id=0;
  const handle=()=>(++id).toString(16);
  const text=(text,x,y)=>model.texts.push({handle:handle(),text,position:[x,y],layer:'TEXT'});
  for(let i=0;i<count;i++){
    const x=i*31000;
    text('A-'+(101+i),x+14000,-6200);
    text((i+1)+'층 평면도',x+13000,-5350);
    text('1:100',x+2300,-5350);
    for(const [name,u,v] of [['X1',x,10000],['X2',x+7200,10000],['Y1',x-4800,0],['Y2',x-4800,5000]]){
      model.shapes.push({type:'circle',handle:handle(),layer:'AXIS',bounds:[u-200,v-200,u+200,v+200]});
      text(name,u,v);
    }
    model.shapes.push({type:'polyline',handle:handle(),layer:'ROOM',ring:[[x,0],[x+4000,0],[x+4000,3000],[x,3000]]});
  }
  model.total=id;
  return model;
}
const koreaToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const reply=(obj,type='application/x-ndjson; charset=utf-8',end='\n')=>new Response(JSON.stringify(obj)+end,{headers:{'Content-Type':type}});
const ok={kind:'titles',name:'LV-LAB_Sheet_20270102_121314_fedcba09.dwg',source:base().name,template:frame().name,verified:true,count:1};

test('평면별 6개 항목, 한국 작성일 및 제외된 객체 경고',()=>{
  const a=base(),t=frame(),today=koreaToday();
  a.omitted=2;
  const original=structuredClone(a);
  const report=prepareTitles(a,t);
  assert.deepEqual(a,original);
  assert.equal(report.sheets.length,2);
  const [first,second]=report.sheets;
  assert.deepEqual([first.number,first.title,first.project,first.scale,first.revision],['A-101','1층 평면도','시험동','1:100','R00']);
  assert.equal(second.number,'A-102');
  assert.ok([today,koreaToday()].includes(first.date));
  assert.match(report.warnings.join(' '),/제외 2개/);
  assert.deepEqual(checkTitles(report,report.sheets),[]);
});
test('잘못된 도면 쌍, 사본 재사용, 단위·파일 식별값·도곽 불일치 차단',()=>{
  for(const bad of [{scope:'selection'},{stamp:''},{stamp:'C'.repeat(64)},{units:1},{name:'sub/f.dwg'},
    {name:'LV-LAB_Sheet_recursion.dwg'},{name:'표준 a3.DWG'},{total:100001}])
    assert.throws(()=>prepareTitles({...base(),...bad},frame()));
  for(const bad of [{scope:'selection'},{total:2},{units:0},{stamp:'z'.repeat(64)},{texts:[{}]},{failed:1},{omitted:1}])
    assert.throws(()=>prepareTitles(base(),{...frame(),...bad}));
});
test('선택 개수, 번호 중복, 축척 및 필드 형식 검증',()=>{
  const report=prepareTitles(base(13),frame()),rows=report.sheets;
  const [a,b]=rows;
  assert.equal(rows.length,13);
  assert.ok(checkTitles(report,[]).length);
  assert.ok(checkTitles(report,rows).length);
  assert.deepEqual(checkTitles(report,rows.slice(0,12)),[]);
  assert.match(checkTitles(report,[a,{...b,number:a.number.toLowerCase()}]).join(' '),/중복/);
  assert.ok(checkTitles(report,[a,{...a,number:'A-199'}]).length);
  for(const bad of [{number:'A 101'},{number:'A'.repeat(25)},{title:'도면\n명'},{title:'가'.repeat(61)},
    {project:'시험동 '},{project:'가'.repeat(81)},{project:'   '},{revision:'r/1'},{revision:'1'.repeat(13)},
    {date:'2025-02-29'},{date:'0000-01-01'},{scale:'1:2001'},{scale:'1:0'},{scale:'1:100.0001'},{scale:'100'}])
    assert.ok(checkTitles(report,[{...a,...bad}]).length,JSON.stringify(bad));
  assert.match(checkTitles(report,[{...a,scale:'1:20'}]).join(' '),/A3/);
  for(const scale of ['NTS','1:100.125','1:2000'])
    assert.deepEqual(checkTitles(report,[{...a,title:'[평면] (1층) · 검토',project:'시험동_증축',scale,date:'2024-02-29',revision:'R02'}]),[]);
});
test('인식 당시의 원본·도곽 식별값과 객체 위치 보존 및 선택한 장만 전송',async()=>{
  const a=base(),t=frame(),report=prepareTitles(a,t);
  let payload;
  globalThis.fetch=async(url,options)=>{payload=JSON.parse(options.body);return reply(ok);};
  const second={...report.sheets[1],project:'시험동 증축',number:'A-205',revision:'R03'};
  a.name=t.name='변경.dwg';a.stamp=t.stamp='e'.repeat(64);
  const result=await writeTitles(report,[second]);
  assert.deepEqual(result,{name:ok.name,count:1,verified:true});
  assert.equal(payload.op,'titleDwg');assert.equal(payload.source,ok.source);assert.equal(payload.plans.length,2);
  const [source,template]=payload.plans;
  assert.ok(!Object.hasOwn(source,'korean'));
  assert.deepEqual(template,{name:ok.template,stamp:'a'.repeat(64),total:1,bounds:[0,0,420,297]});
  assert.equal(source.stamp,'b'.repeat(64));assert.equal(source.name,ok.source);
  assert.deepEqual(source.bounds,[-5000,-6200,45000,10200]);
  assert.deepEqual(source.sheets,[[second.number,second.title,second.project,second.scale,second.date,second.revision,
    second.handle,second.x,second.y,...second.bounds]]);
  assert.ok(Buffer.byteLength(JSON.stringify(payload))<=32768);
  payload=undefined;
  await assert.rejects(writeTitles({...report},[second]));
  for(const replacement of [{x:0},{y:0},{handle:'FFFF'},{bounds:[0,0,1,1]}])
    await assert.rejects(writeTitles(report,[{...second,...replacement}]));
  report.sheets[1].bounds[0]++;
  await assert.rejects(writeTitles(report,[second]));
  assert.equal(payload,undefined);
});
test('한글 글꼴 보정은 선택한 출력 영역 안 한글 객체 번호만 원본 사본 작업에 전달',async()=>{
  const a=base();
  const label=(handle,text,position)=>a.texts.push({handle,text,position,layer:'NOTE'});
  label('AB01','거실',[1000,2000]);label('ab01','거실',[1000,2000]);
  label('AB02','전기실',[32000,2000]);label('AB03','외부',[0,50000]);
  label('AB04','ROOM',[2000,1500]);label('AB05','누락',undefined);
  label('not-hex','제외',[1000,2000]);label('FF'.repeat(9),'제외',[1000,2000]);
  a.total=a.shapes.length+a.texts.length;
  const report=prepareTitles(a,frame()),[one,two]=report.sheets;
  const item=a.texts.find(t=>t.handle==='AB01');
  item.position[0]=32000;item.text='none';item.handle='AB99';
  let payload;
  globalThis.fetch=async(url,options)=>{payload=JSON.parse(options.body);return reply(ok);};
  await writeTitles(report,[one],false);
  assert.ok(!Object.hasOwn(payload.plans[0],'korean'));
  await writeTitles(report,[one],true);
  assert.deepEqual(payload.plans[0].korean,['AB01']);
  assert.ok(!Object.hasOwn(payload.plans[1],'korean'));
  assert.ok(!JSON.stringify(payload).includes('거실'));
  await writeTitles(report,[two],true);
  assert.deepEqual(payload.plans[0].korean,['AB02']);
});
test('한글 글꼴 보정 한도는 사본 전체 512개',async()=>{
  const a=base();
  for(let i=0;i<515;i++)a.texts.push({handle:(0xab00+i).toString(16),text:'사무실',layer:'NOTE',position:[100+i%2*31000,1500]});
  a.total=a.shapes.length+a.texts.length;
  const report=prepareTitles(a,frame());
  let payload;
  globalThis.fetch=async(url,options)=>{payload=JSON.parse(options.body);return reply({...ok,count:2});};
  await writeTitles(report,report.sheets,true);
  const {korean}=payload.plans[0];
  assert.equal(korean.length,512);assert.equal(new Set(korean).size,512);
  assert.equal(korean[0],'ab00');assert.equal(korean[511],'acff');
});
test('응답의 원본·도곽·사본명·검증 결과와 단일 NDJSON 확인',async()=>{
  const report=prepareTitles(base(),frame()),one=[report.sheets[0]];
  for(const bad of [{verified:false},{name:'../outside.dwg'},{count:2},{source:'other.dwg'},{template:'other.dwg'},
    {kind:'revision'},{kind:'error',code:'unexpected'}]){
    globalThis.fetch=async()=>reply({...ok,...bad});
    await assert.rejects(writeTitles(report,one));
  }
  for(const r of [reply(ok,'application/json'),reply(ok,undefined,''),reply(ok,undefined,'\n{}\n'),reply({...ok,pad:'a'.repeat(4200)})]){
    globalThis.fetch=async()=>r;
    await assert.rejects(writeTitles(report,one));
  }
  for(const [code,pattern] of [['stale',/변경/],['fit',/축척/],['template',/블록/],['partial',/저장 폴더/],['verify',/검증/]]){
    globalThis.fetch=async()=>reply({kind:'error',code});
    await assert.rejects(writeTitles(report,one),pattern);
  }
});
test('동시 저장 요청 차단 및 완료 후 잠금 해제',async()=>{
  const report=prepareTitles(base(),frame()),one=[report.sheets[0]];
  let finish,calls=0;
  globalThis.fetch=()=>new Promise(resolve=>{calls++;finish=resolve;});
  const pending=writeTitles(report,one);
  await assert.rejects(writeTitles(report,one),/저장하고 있습니다/);
  assert.equal(calls,1);finish(reply(ok));await pending;
  globalThis.fetch=async()=>reply(ok);
  assert.equal((await writeTitles(report,one)).verified,true);
});
