import test,{after,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(s,c,n)=>n(
  s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {prepareRedlines,checkRedlineReply,writeRedlines}=await import('../lib/cad-redlines.ts');
const {crossWindows}=await import('../lib/cad-cross-windows.ts');
const {labelsOf}=await import('../lib/cad-cross-multilevel.ts');
const {compareFacts}=await import('../lib/cad-cross-engine.ts');
hooks.deregister();

// Route the real PC client to an isolated in-process stub for every test.
const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),fetcher=globalThis.fetch;
const browser='b'.repeat(64),unexpected=()=>assert.fail('unexpected POST');
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>browser}});
globalThis.fetch=unexpected;
afterEach(()=>{globalThis.fetch=unexpected;});
after(()=>{
  globalThis.fetch=fetcher;
  if(storage)Object.defineProperty(globalThis,'localStorage',storage);
  else delete globalThis.localStorage;
});
function records(text,content='application/x-ndjson; charset=utf-8'){
  return new Response(text,{headers:{'Content-Type':content}});
}
const reply=files=>({kind:'redlines',files:files.map((f,i)=>({
  source:f.name,name:'LV-LAB_Redline_20260423_111122_bbab3333_0'+(i+1)+'.dwg',count:f.ids.length,verified:true,
}))});
const stream=files=>records(JSON.stringify(reply(files))+'\n');

function fixture(){
  const page=(name,key)=>({name,units:4,stamp:key.repeat(64),scope:'model',texts:[],shapes:[],openPaths:[],failed:0});
  const ref=page('기준도.dwg','a'),plan=page('기존도.dwg','c');
  const labels=[['X0',0,5400],['X2500',2500,5400],['X6200',6200,5400],['Y0',-600,0],
    ['Y4300',-600,4300],['S-890',6000,5750],['창호 구간 2,800 | X1,200~4,000',1200,-600],
    ['D8′ | X2500 · Y0',2000,-1100],['9·10층 기준 X1200~4000 창호',2010,-1550]];
  ref.texts=labels.map(([text,x,y],i)=>({text,layer:'A-TEXT',position:[x+40000,y-20000],handle:String(40+i)}));
  function gap(s,x,y,a,b){
    function line(u,v,w,h){
      s.openPaths.push({points:[[x+u,y+v],[x+w,y+h]],layer:'WAL',handle:String(10+s.openPaths.length)});
    }
    line(a,-90,a,90);line(b,90,b,-90);
    for(const j of [-90,90]){line(a,j,a-800,j);line(b,j,b+600,j);}
    s.total=s.openPaths.length+s.texts.length;
  }
  gap(ref,40000,-20000,1200,4000);
  gap(plan,-15000,9000,1400,3700);
  gap(plan,23000,51000,1350,3950);
  const plans=[['9F',-15000,9000],['10F',23000,51000]].map(([floor,ox,oy],i)=>
    ({floor,ox,oy,span:6200,depth:4300,sheet:{code:'A-'+(930+i)}}));
  const facts=crossWindows([{s:ref,labels:labelsOf(ref),plans:[]},{s:plan,labels:[],plans}]);
  const scans=[plan,ref];
  const report={facts,rows:compareFacts(facts,3),warnings:[],files:scans.map(s=>s.name),tolerance:3};
  return {plan,ref,report,scans,make:(reverse=false)=>prepareRedlines(scans,report,reverse)};
}

test('two translated plans and one shared reference produce four paired marks in numeric floor order',()=>{
  const {plan,ref,report,make}=fixture();
  report.rows.reverse();
  for(const row of report.rows)row.facts.reverse();
  const set=make();
  assert.deepEqual(set.skipped,[]);
  assert.deepEqual(set.files,[plan,ref].map(s=>({name:s.name,ids:[1,2,3,4]})));
  assert.deepEqual(set.issues.map(i=>[i.id,i.floor,i.metric,i.before.mm,i.after.mm]),[
    [1,'9F','폭',2800,2300],[2,'9F','X',2600,2550],[3,'10F','폭',2800,2600],[4,'10F','X',2600,2650],
  ]);
  assert.deepEqual(set.issues[0].beforeRange,[1200,4000]);
  assert.deepEqual(set.issues[0].afterRange,[1400,3700]);
  const reversed=make(true);
  assert.deepEqual(reversed.issues.map(i=>i.after),set.issues.map(i=>i.before));
  assert.deepEqual(reversed.issues.map(i=>i.beforeRange),set.issues.map(i=>i.afterRange));
});

test('disqualifying one anchor or incomplete evidence never publishes only the other side',()=>{
  for(const props of [{scope:'selection'},{units:6},{failed:1},{stamp:undefined},{stamp:'g'.repeat(64)},
    {name:'LV-LAB_Redline_unapproved.dwg'},{name:'../file.dwg'}]){
    const {plan,report,make}=fixture();
    Object.assign(plan,props);
    for(const f of report.facts)if(!f.opening.reference)f.file=plan.name;
    assert.deepEqual(make().files,[]);
  }
  for(const change of [f=>{f.hold='기준 불명';},f=>{f.note='보조 CSV 1행';},
    f=>{f.opening.jambs='FF / 11';},f=>{f.opening.baseline+=15;},f=>{f.mm+=10;},f=>{f.opening.origin+=30;}]){
    const {report,make}=fixture(),row=report.rows.find(r=>r.floor==='9F'&&r.metric==='폭');
    report.rows=[structuredClone(row)];
    change(report.rows[0].facts[0]);
    const {files,issues,skipped}=make();
    assert.equal(files.length+issues.length,0);
    assert.equal(skipped.length,1);
  }
});

test('ambiguous numbers, unsupported identifiers, held rows and already matching rows are not marked',()=>{
  const {report,make}=fixture(),row=report.rows[0];
  report.rows=[{...row,status:'보류'},{...row,status:'일치'},{...row,member:'test|extra'},
    {...row,facts:[...row.facts,{...row.facts[0],mm:99}]}];
  assert.equal(make().skipped.length,2);
  assert.deepEqual(make().issues,[]);
});

test('case-insensitive duplicates, excess files and marks beyond the limit are rejected',()=>{
  const {scans,report,make}=fixture();
  assert.throws(()=>prepareRedlines([...scans,{...scans[0],name:scans[0].name.toUpperCase()}],report));
  assert.throws(()=>prepareRedlines(Array.from({length:9},(_,i)=>({...scans[0],name:i+'.dwg'})),report));
  report.rows=Array.from({length:25},(_,i)=>({...report.rows[0],member:'C'+i}));
  const set=make();
  assert.equal(set.issues.length,24);
  assert.equal(set.skipped.length,1);
  assert.ok(set.files.every(f=>f.ids.length===24));
});

test('an oversized eight-file job fails before contacting the adapter',()=>{
  const {plan,report}=fixture();
  const scans=Array.from({length:8},(_,i)=>({...plan,name:'검토도'+i+'.dwg'}));
  report.rows=Array.from({length:24},(_,i)=>{
    const field={floor:'7F',category:'보',member:'지붕보 위치 대조 항목 '+i,metric:'높이',datum:'단면치수'};
    const facts=scans.map((s,j)=>({...field,file:s.name,sheet:'S-690',view:'단면',mm:j%2?230:250,handle:'10',note:''}));
    return {...field,status:'불일치',delta:20,facts};
  });
  assert.throws(()=>prepareRedlines(scans,report),/요청이 큽니다/);
});

test('paired POST uses per-file WCS, fixed numeric geometry and no arbitrary source note or raw CAD',async()=>{
  const {plan,ref,report,make}=fixture();
  for(const f of report.facts)f.note+=' not-for-transfer';
  const set=make(),calls=[];
  globalThis.fetch=async(url,opts)=>{calls.push({url,...opts});return stream(set.files);};
  await assert.rejects(writeRedlines(structuredClone(set)));
  assert.deepEqual(await writeRedlines(set),reply(set.files).files);
  await assert.rejects(writeRedlines(set));
  assert.equal(calls.length,1);
  const [call]=calls;
  assert.equal(call.url,'http://127.0.0.1:43878/v1/cad');
  assert.equal(call.method,'POST');
  assert.equal(call.headers['X-LV-Browser'],browser);
  assert.equal(call.redirect,'error');
  assert.equal(call.credentials,'omit');
  assert.doesNotMatch(call.body,/not-for-transfer|openPaths|WAL|창호 구간/);
  const job=JSON.parse(call.body),[a,b]=job.plans;
  assert.equal(job.op,'redlineDwg');
  assert.equal(job.source,plan.name);
  assert.deepEqual(job.plans.map(p=>[p.name,p.total,p.stamp]),[plan,ref].map(s=>[s.name,s.total,s.stamp]));
  assert.deepEqual(a.marks[0],[1,'9F','창호','D8′ 하부 개구','폭','A-930',2800,2300,false,2800,2600,2300,2550,'10','11',-15000,9000]);
  assert.deepEqual(a.marks[2].slice(-4),['16','17',23000,51000]);
  assert.deepEqual(b.marks[0].slice(-4),['10','11',40000,-20000]);
  assert.ok(b.marks.every(m=>m[8]===true));
});

test('same-file text and shape anchors generate point marks, duplicate evidence is collapsed',async()=>{
  const {plan,report,make}=fixture();
  plan.texts.push({handle:'AA',layer:'NOTE',position:[230,780],text:'tag'});
  plan.shapes.push({handle:'FE',bounds:[-300,250,-100,550],type:'polyline',layer:'COL'});
  plan.total+=2;
  const t={file:plan.name,sheet:'A-333',floor:'9F',category:'기둥',view:'평면',member:'C8',metric:'폭',datum:'단면치수',mm:150,handle:'AA',note:''};
  report.rows=compareFacts([t,{...t},{...t,sheet:'S-543',view:'상세',mm:180,handle:'FE'}],3);
  const set=make();
  let data;
  globalThis.fetch=async(_,opts)=>{data=JSON.parse(opts.body);return stream(set.files);};
  await writeRedlines(set);
  assert.deepEqual(set.files,[{name:plan.name,ids:[1,1]}]);
  assert.deepEqual(data.plans[0].marks.map(m=>m.slice(-4)),[['AA','',230,780],['FE','',-200,400]]);
});

test('only a complete, ordered and verified reply from one batch satisfies a write',()=>{
  const {files}=fixture().make(),ok=reply(files);
  assert.deepEqual(checkRedlineReply(ok,files),ok.files);
  const [a,b]=ok.files;
  for(const broken of [null,{}, {kind:'dwg',files:ok.files},{...ok,files:[a]}, {...ok,files:[b,a]},
    ...[{count:3},{source:a.source},{verified:false},{name:a.name},{name:'../'+b.name},
      {name:b.name.replace('bbab3333','bbbbbb00')}].map(props=>({...ok,files:[a,{...b,...props}]}))]){
    assert.throws(()=>checkRedlineReply(broken,files),/결과를 확인할 수 없/);
  }
  for(const [code,error] of [['stale',/저장 상태/],['anchor',/원본 객체/],['partial',/일부 파일/],['verify',/재개방/]])
    assert.throws(()=>checkRedlineReply({kind:'error',code},files),error);
});

test('no silent retries, no concurrent write, no success on malformed or interrupted NDJSON',async()=>{
  const set=fixture().make(),ok=JSON.stringify(reply(set.files))+'\n';
  const bad=[()=>records(ok.trim()),()=>records(ok+ok),()=>records(' '.repeat(8200)+ok),()=>records('broken\n'),
    ()=>records(ok,'application/json'),()=>records(ok,'application/x-ndjson-unsupported')];
  let calls=0;
  for(const response of bad){
    globalThis.fetch=async()=>{calls++;return response();};
    await assert.rejects(writeRedlines(set),/결과를 확인할 수 없/);
  }
  assert.equal(calls,bad.length);
  let done;
  globalThis.fetch=()=>new Promise(resolve=>{calls++;done=resolve;});
  const first=writeRedlines(set);
  await assert.rejects(writeRedlines(set),/진행 중/);
  done(records(ok));
  assert.deepEqual(await first,reply(set.files).files);
  assert.equal(calls,bad.length+1);
});

test('old adapter rejection requires update and cannot be mistaken for a verified write',async()=>{
  const set=fixture().make();
  let calls=0;
  globalThis.fetch=async()=>{
    calls++;
    return Response.json({error:'요청 형식을 확인하세요.'},{status:400});
  };
  await assert.rejects(writeRedlines(set),/06-15/);
  assert.equal(calls,1);
});
