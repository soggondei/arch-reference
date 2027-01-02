import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {parsePlanCommand} from '../lib/cad-plan-command.ts';

const hooks=registerHooks({resolve:(s,c,n)=>n(
  s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {cadPlanDwg}=await import('../lib/cad-plan-dwg.ts');
const {columnLink,linkPayload}=await import('../lib/cad-column-link.ts');
const {cadScan}=await import('../lib/cad-client.ts');
const {initialPlans,revisePlans}=await import('../lib/cad-plan.ts');
hooks.deregister();

// Keep the production pairing and HTTP client in the path. Never touch local CAD.
const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),fetcher=globalThis.fetch;
const key='f'.repeat(64);
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>key}});
after(()=>{
  globalThis.fetch=fetcher;
  if(previous)Object.defineProperty(globalThis,'localStorage',previous);
  else delete globalThis.localStorage;
});

const source='가상 기본평면도.dwg',stamp='a1'.repeat(32);
const model=(id,y,add)=>({id,add,floors:[{role:'addition',floor:3,bottom:7,top:10.5,
  ring:[[0,y],[12,y],[12,7.8],[6,7.8],[6,8],[0,8]]}]});
const interior={room:{x0:8.7,y0:.3,x1:11.7,y1:2.3},shell:.3,t:.15,door:{x:9.4,width:1},
  stair:{x0:.15,y0:5,x1:5.4,y1:7.85},entry:{x:2.5,width:1.2},handles:[],columns:[]};
const base=initialPlans({count:2,models:[model('A',.8,66),model('B',.2,73)],interior});
const [a,b]=revisePlans(base,interior,parsePlanCommand('두 안 화장실 크기를 3.2m × 2.25m로 바꾸고 문을 왼쪽으로 10cm 옮겨줘'));
const file=plan=>({plan,name:'LV-LAB_Plan_20260423_100112_00aaaa23_'+plan+'.dwg',verified:true});
const ok={kind:'dwg',files:[file('A'),file('B')]};
const stream=(...records)=>new Response(records.map(x=>JSON.stringify(x)+'\n').join(''),
  {headers:{'Content-Type':'application/x-ndjson; charset=utf-8'}});
const write=(plans=[a,b],signal=new AbortController().signal)=>cadPlanDwg(source,stamp,interior,plans,signal);

test('coordinated requests allow only numeric layout fields and require matching coordinated drawings',async()=>{
  const rect={x0:1,y0:2,x1:1.15,y1:2.15,layer:'untrusted'};
  const layout={columns:Array(8).fill(rect),fixtures:[rect,rect],windows:[rect],risers:[[1,2],[2,2],[5,6],[6,6]],
    pipes:[[[1,2],[1,3]],[[2,2],[2,3]]],notes:'untrusted'};
  const send=items=>cadPlanDwg(source,stamp,interior,[a,b],new AbortController().signal,items);
  const coord={kind:'dwg',files:ok.files.map(f=>({...f,name:f.name.replace('_Plan_','_Coord_')}))};
  let calls=0;
  globalThis.fetch=async(_,opts)=>{
    calls++;
    assert.doesNotMatch(opts.body,/untrusted/);
    assert.equal(JSON.parse(opts.body).plans[1].coordination.columns.length,8);
    return stream(calls===1?coord:ok);
  };
  assert.deepEqual(await send([layout,layout]),coord);
  await assert.rejects(send([layout,layout]),/확인할 수 없/);
  await assert.rejects(send([layout]));
  await assert.rejects(send([layout,{...layout,pipes:[[[1,NaN],[2,3]],layout.pipes[1]]}]));
  assert.equal(calls,2);
  globalThis.fetch=async()=>stream(coord);
  await assert.rejects(write(),/확인할 수 없/);
});

test('spatial writes strip unknown fields, validate XYZ and only accept verified volume pairs',async()=>{
  const rect={x0:1,y0:2,x1:1.15,y1:2.15};
  const layout={columns:Array(8).fill(rect),fixtures:[rect,rect],windows:[rect],risers:[[1,2],[2,2],[5,6],[6,6]],
    pipes:[[[1,2],[1,3]],[[2,2],[2,3]]]};
  const v={tops:Array(8).fill(3),height:3,slab:.15,floor:.25,rises:[.1],beams:[[1,2,2.4,2,3,2.9]],
    lines:[[[1,2,.08],[1,3,.1]],[[2,2,.05],[2,3,.07]]],diameters:[.1,.05],grades:[.02,.02],extra:'untrusted'};
  const res={kind:'dwg',files:ok.files.map(f=>({...f,name:f.name.replace('_Plan_','_Volume_')}))};
  let calls=0;
  globalThis.fetch=async(_,opts)=>{
    calls++;
    assert.doesNotMatch(opts.body,/untrusted/);
    assert.deepEqual(JSON.parse(opts.body).plans[1].volume.lines,v.lines);
    return stream(calls===1?res:ok);
  };
  const send=vol=>cadPlanDwg(source,stamp,interior,[a,b],new AbortController().signal,[layout,layout],vol);
  assert.deepEqual(await send([v,v]),res);
  await assert.rejects(send([v,v]),/결과를 확인/);
  for(const bad of [[v],[v,{...v,lines:[[[1,2,NaN],[1,3,.1]],v.lines[1]]}],
    [v,{...v,grades:[.02]}],[v,{...v,tops:[1]}],[v,{...v,rises:[Infinity]}]])await assert.rejects(send(bad));
  assert.equal(calls,2);
  globalThis.fetch=async()=>stream(res);
  await assert.rejects(write(),/결과를 확인/);
});

// 06-6 extends each 06-5 plan. Only the measured geometry may enter the job.
const rect={x0:1,y0:2,x1:1.15,y1:2.15};
const layout={columns:Array(8).fill(rect),fixtures:[rect,rect],windows:[rect],risers:[[1,2],[2,2],[5,6],[6,6]],
  pipes:[[[1,2],[1,3]],[[2,2],[2,3]]]};
const volume={tops:Array(8).fill(3),height:3,slab:.15,floor:.25,rises:[.1],beams:[[1,2,2.4,2,3,2.9]],
  lines:[[[1,2,.08],[1,3,.1]],[[2,2,.05],[2,3,.07]]],diameters:[.1,.05],grades:[.02,.02]};
const support={walls:Array.from({length:5},(_,i)=>[1,2,3*i-15,1.6,2.2,3*i-12]),
  cap:[.6,.5,.18,.1,.285,.015],plate:[.32,.32,.02],grid:[.22,.22,.016],reference:[90,18,20],seat:[1,-1.2]};
const supports=[support,{...support,seat:[1,-1.3]}];
const supportFile=plan=>({...file(plan),name:file(plan).name.replace('_Plan_','_Support_')});
const supported={kind:'dwg',files:[supportFile('A'),supportFile('B')]};
const pair={plans:[a,b],layouts:[layout,layout],volumes:[volume,volume],supports};
function saveSupport(parts={}){
  const job={...pair,source,...parts};
  return cadPlanDwg(job.source,stamp,interior,job.plans,new AbortController().signal,job.layouts,job.volumes,job.supports);
}

test('support saves whitelist the measured data and pair each plan with its verified Support DWG',async()=>{
  const jobs=[];
  globalThis.fetch=async(url,opts)=>{
    const job=JSON.parse(opts.body);
    jobs.push({url,key:opts.headers['X-LV-Browser'],job});
    return stream({kind:'dwg',files:job.plans.map(p=>({...supportFile(p.plan),path:'untrusted'}))});
  };
  const marked=supports.map(s=>({...s,name:'untrusted',commands:['untrusted'],notes:'untrusted',refs:['untrusted']}));
  assert.deepEqual(await saveSupport({supports:marked}),supported);
  for(const [i,plan] of pair.plans.entries()){
    const one={plans:[plan],layouts:[layout],volumes:[volume],supports:[marked[i]]};
    assert.deepEqual(await saveSupport(one),{kind:'dwg',files:[supportFile(plan.plan)]});
  }
  assert.equal(jobs.length,3);
  for(const [i,request] of jobs.entries()){
    assert.equal(request.url,'http://127.0.0.1:43878/v1/cad');
    assert.equal(request.key,key);
    const {job}=request;
    assert.equal(job.op,'planDwg');
    assert.equal(job.source,source);
    assert.doesNotMatch(JSON.stringify(job),/untrusted/);
    assert.deepEqual(job.plans.map(p=>p.plan),i?[pair.plans[i-1].plan]:['A','B']);
    for(const p of job.plans){
      assert.equal(p.stamp,stamp);
      assert.deepEqual(p.coordination,layout);
      assert.deepEqual(p.volume,volume);
      assert.deepEqual(p.support,supports[p.plan==='A'?0:1]);
    }
  }
});

test('support saves require matching plans, coordination, volumes and correctly sized finite vectors before sending',async()=>{
  let calls=0;
  globalThis.fetch=async()=>{calls++;return stream(supported);};
  for(const parts of [{layouts:undefined},{volumes:undefined},{volumes:[volume]},{supports:[support]},
    {supports:null},{supports:[support,null]},{supports:[...supports,support]},{plans:[b,a]}])
    await assert.rejects(saveSupport(parts),/치수/);
  const {walls}=support;
  const bad=[{walls:walls.slice(1)},{walls:[...walls,walls[0]]},
    {walls:[walls[0].slice(1),...walls.slice(1)]},{walls:[...walls.slice(0,4),[1,2,3,4,5,NaN]]}];
  for(const field of ['cap','plate','grid','reference','seat']){
    const values=support[field];
    bad.push({[field]:values.slice(1)},{[field]:[...values,1]},{[field]:[Infinity,...values.slice(1)]});
  }
  for(const fields of bad)
    await assert.rejects(saveSupport({supports:[support,{...support,...fields}]}),/치수/);
  assert.equal(calls,0);
});

test('support replies reject other stages, path names, source collisions and mixed, partial or unverified pairs',async()=>{
  const [first,second]=supported.files;
  const otherName=name=>[first,{...second,name}];
  for(const files of [[first],[second,first],[first,first],[first,{...second,verified:false}],
    otherName(first.name),otherName('../'+second.name),otherName(second.name.replace('00aaaa23','ffabcd01')),
    otherName(second.name.replace('100112','100113')),otherName(second.name.replace('.dwg','.dxf')),
    ...['Plan','Coord','Volume'].map(stage=>supported.files.map(f=>({...f,name:f.name.replace('Support',stage)})))]){
    globalThis.fetch=async()=>stream({kind:'dwg',files});
    await assert.rejects(saveSupport(),/결과를 확인/);
  }
  globalThis.fetch=async()=>stream(supported);
  await assert.rejects(saveSupport({source:first.name.toUpperCase()}),/결과를 확인/);
  await assert.rejects(saveSupport({supports:undefined}),/결과를 확인/);
  await assert.rejects(write(),/결과를 확인/);
  globalThis.fetch=async()=>stream(supported,{kind:'error',code:'partial'});
  await assert.rejects(saveSupport(),/결과를 확인/);
});

test('support job errors identify the required connector and never retry a failed pairing',async()=>{
  let calls=0;
  globalThis.fetch=async()=>{calls++;return stream({kind:'error',code:'invalid'});};
  await assert.rejects(saveSupport(),/06-6/);
  assert.equal(calls,1);
  globalThis.fetch=async()=>{calls++;return Response.json({error:'기기 연결을 확인하세요.'},{status:403});};
  await assert.rejects(saveSupport(),/기기 연결/);
  assert.equal(calls,2);
});

// 06-7 pairs the audited numeric evidence with the corresponding 06-6 overlay.
const pendingEvidence={flags:[1,0,1,1,0,0],axis:[6,3.2,2.5,1,1.25,2.5,1.5],forces:[20,16,15.6,15.96],prior:[],reserve:[]};
const matchedEvidence={...pendingEvidence,flags:[0,0,0,0,42,1],prior:[24.5,24.6],reserve:[5,.7,.91]};
const evidenceFile=plan=>({...file(plan),name:file(plan).name.replace('_Plan_','_Evidence_')});
const audited={kind:'dwg',files:[evidenceFile('A'),evidenceFile('B')]};
test('linked column plans use fresh geometry, mode restrictions and a verified Link reply',async()=>{
  const support20={...support,seat:[1.3,-1.1]};
  const geometry={...layout,columns:layout.columns.map((p,i)=>i===2||i===3?
    {x0:1.2,x1:1.4,y0:i===2?-.6:2,y1:i===2?-.4:2.2}:p)};
  const ev=matchedEvidence;
  const link=linkPayload(columnLink('A',support20,ev,geometry));
  const verify={revision:'REC-1',approval:'ID-1'};
  const record=linkPayload(columnLink('A',support20,ev,geometry),verify);
  const send=(links,plans=[a,b])=>cadPlanDwg(source,stamp,interior,plans,new AbortController().signal,
    plans.map(()=>geometry),plans.map(()=>volume),plans.map(()=>support20),plans.map(()=>ev),undefined,undefined,links);
  let received;
  globalThis.fetch=async(_,opts)=>{
    received=JSON.parse(opts.body);
    return stream({kind:'dwg',files:received.plans.map(q=>({...file(q.plan),name:file(q.plan).name.replace('_Plan_','_Link_')}))});
  };
  for(const invalid of [[],[link],[link,record],[link,{...link,approval:'wrong'}],[link,{...link,axes:[0,1,2,3,4]}]])
    await assert.rejects(send(invalid));
  assert.equal(received,undefined);
  assert.equal((await send([{...link,command:'ignored'},link])).files.length,2);
  assert.deepEqual(received.plans.map(q=>q.link),[link,link]);
  await send([record],[a]);
  assert.deepEqual(received.plans[0].link,record);
  globalThis.fetch=async()=>stream(audited);
  await assert.rejects(send([link,link]),/결과/);
});
function saveEvidence(parts={}){
  const job={...pair,source,evidence:[pendingEvidence,pendingEvidence],...parts};
  return cadPlanDwg(job.source,stamp,interior,job.plans,new AbortController().signal,job.layouts,job.volumes,job.supports,job.evidence);
}

test('structural jobs carry only numeric evidence with the correct plan, never the uploaded documents or annotations',async()=>{
  const jobs=[];
  globalThis.fetch=async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:43878/v1/cad');
    assert.equal(opts.headers['X-LV-Browser'],key);
    assert.doesNotMatch(opts.body,/untrusted/);
    const job=JSON.parse(opts.body);
    jobs.push(job);
    return stream({kind:'dwg',files:job.plans.map(p=>({...evidenceFile(p.plan),path:'untrusted'}))});
  };
  const items=[matchedEvidence,{...matchedEvidence,reserve:[6,.72,1.06]}];
  const extra={command:'untrusted',file:'untrusted.pdf',pages:[{text:'untrusted'}],sourcePath:'untrusted',refs:['untrusted']};
  assert.deepEqual(await saveEvidence({evidence:items.map(item=>({...item,...extra}))}),audited);
  assert.deepEqual(jobs[0].plans.map(p=>p.evidence),items);
  for(const [i,plan] of pair.plans.entries()){
    const parts={plans:[plan],layouts:[layout],volumes:[volume],supports:[supports[i]],evidence:[{...pendingEvidence,...extra}]};
    assert.deepEqual(await saveEvidence(parts),{kind:'dwg',files:[evidenceFile(plan.plan)]});
    const job=jobs[i+1];
    assert.equal(job.op,'planDwg');assert.equal(job.source,source);
    assert.equal(job.plans.length,1);assert.equal(job.plans[0].plan,plan.plan);
    assert.deepEqual(job.plans[0].support,supports[i]);
    assert.deepEqual(job.plans[0].evidence,pendingEvidence);
  }
  assert.equal(jobs.length,3);
});

test('structural jobs require a complete support overlay and reject malformed arrays or unsubstantiated matches before writing',async()=>{
  let calls=0;
  globalThis.fetch=async()=>{calls++;return stream(audited);};
  for(const parts of [{supports:undefined},{supports:[support]},{evidence:null},{evidence:[pendingEvidence]},
    {evidence:[pendingEvidence,null]},{evidence:[pendingEvidence,pendingEvidence,pendingEvidence]}])
    await assert.rejects(saveEvidence(parts),/치수/);
  const bad=[{flags:[0,0,0,0,0,1]},{flags:[0,0,0,0,12,0]},{flags:[0,0,0,0,2001,1]},
    {flags:[0,0,0,0,.5,1]},{flags:[0,0,0,0,-1,1]},{flags:[0,0,0,0,42,2]},
    {flags:[2,0,0,0,42,0],reserve:[]},{flags:[false,0,0,0,42,1]}];
  for(let i=0;i<4;i++){
    const flags=[...matchedEvidence.flags];flags[i]=1;
    bad.push({flags,reserve:[]},{flags:[...flags.slice(0,5),0]});
  }
  for(const reserve of [[0,.5,.7],[.5,.5,.7],[100001,.5,.7],[4,-.1,.7],[4,.5,-.1],[4,.5,100001]])
    bad.push({reserve});
  for(const [key,values] of Object.entries(matchedEvidence)){
    for(const value of [null,Array(values.length),values.slice(1),[...values,1],[NaN,...values.slice(1)],
      [Infinity,...values.slice(1)],['1',...values.slice(1)]])bad.push({[key]:value});
  }
  for(const fields of bad)
    await assert.rejects(saveEvidence({evidence:[matchedEvidence,{...matchedEvidence,...fields}]}),/치수/);
  assert.equal(calls,0);
});

test('only verified Evidence names from one batch can confirm a structural save',async()=>{
  const [first,second]=audited.files;
  for(const files of [supported.files,ok.files,[first,supported.files[1]],[first],[second,first],
    [first,{...second,verified:false}],[first,{...second,name:first.name}],
    [first,{...second,name:second.name.replace('00aaaa23','ef123abc')}],[first,{...second,name:'../'+second.name}]]){
    globalThis.fetch=async()=>stream({kind:'dwg',files});
    await assert.rejects(saveEvidence(),/결과를 확인/);
  }
  globalThis.fetch=async()=>stream(audited);
  await assert.rejects(saveEvidence({source:first.name.toUpperCase()}),/결과를 확인/);
  await assert.rejects(saveSupport(),/결과를 확인/);
  globalThis.fetch=async()=>stream(audited,{kind:'error',code:'partial'});
  await assert.rejects(saveEvidence(),/결과를 확인/);
});

test('structural rejection identifies the 06-7 connector and never queues a second write',async()=>{
  let calls=0;
  globalThis.fetch=async()=>{calls++;return stream({kind:'error',code:'invalid'});};
  await assert.rejects(saveEvidence(),/06-7/);
  assert.equal(calls,1);
});

test('open model scan preserves a valid stamp, accepts older connectors and rejects malformed identifiers',async()=>{
  const scan=async value=>{
    globalThis.fetch=async()=>stream({kind:'begin',name:source,total:1},{kind:'result',scope:'model',name:source,total:1,
      units:4,shapes:[],texts:[],skippedOpen:0,failed:0,omitted:0,readAt:'2026-04-23T00:00:00Z',stamp:value});
    return cadScan(source,'model',new AbortController().signal,()=>{});
  };
  assert.equal((await scan(stamp)).stamp,stamp);
  for(const old of [null,undefined])assert.equal((await scan(old)).stamp,undefined);
  for(const bad of [true,'f',stamp.toUpperCase(),'0'.repeat(65)])await assert.rejects(scan(bad),/읽지 못했습니다/);
});

test('pair and individual saves send only the corresponding geometry in metres and the source stamp',async()=>{
  const jobs=[];
  globalThis.fetch=async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:43878/v1/cad');
    assert.equal(opts.headers['X-LV-Browser'],key);
    assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');
    const job=JSON.parse(opts.body);
    jobs.push(job);
    return stream({kind:'dwg',files:job.plans.map(p=>file(p.plan))});
  };
  const marked={...a,room:{...a.room,annotation:'extra'},notes:['extra'],text:'extra',path:'extra'};
  assert.deepEqual(await write([marked,b]),ok);
  assert.deepEqual((await write([b])).files,[file('B')]);
  assert.deepEqual((await write([a])).files,[file('A')]);
  assert.equal(jobs.length,3);
  assert.deepEqual(jobs[0],{op:'planDwg',source,plans:[a,b].map(p=>({
    plan:p.plan,floor:3,outer:p.outer,inner:p.inner,room:p.room,t:.15,shell:.3,door:p.door,
    stair:p.stair,entry:p.entry,roomArea:p.roomArea,storageArea:p.storageArea,add:p.add,
    reference:interior.room,originalDoor:interior.door,stamp
  }))});
  assert.equal(jobs[0].plans[0].door.x,9.3);
  assert.notEqual(jobs[0].plans[0].room.y1,jobs[0].plans[1].room.y1);
});

test('an absent stamp, invalid source, duplicate target and non-finite geometry never initiate a write',async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;return stream(ok);};
  for(const name of ['../new.dwg','C:\\new.dwg','wrong.dxf','bad|name.dwg',''])
    await assert.rejects(cadPlanDwg(name,stamp,interior,[a],new AbortController().signal),/다시 대조/);
  await assert.rejects(cadPlanDwg(source,undefined,interior,[a],new AbortController().signal),/업데이트/);
  for(const plans of [[],[a,a],[b,a],[a,b,a],[{...a,t:NaN}],[{...a,outer:[[1,Infinity],...a.outer]}],
    [{...a,room:{...a.room,x0:a.room.x1}}],[{...b,door:{x:b.door.x,width:0}}]])
    await assert.rejects(write(plans),/치수/);
  await assert.rejects(write([a],AbortSignal.abort()),{name:'AbortError'});
  assert.equal(calls,0);
});

test('a partial, reordered, unverified or truncated result cannot certify either member of a batch',async()=>{
  const [first,second]=ok.files;
  for(const files of [[first],[second,first],[first,first],[first,{...second,verified:false}],
    [first,{...second,name:second.name.replace('00aaaa23','bbbb0000')}],
    [first,{...second,name:first.name}],[first,{...second,name:'..\\'+second.name}]]){
    globalThis.fetch=async()=>stream({kind:'dwg',files});
    await assert.rejects(write(),/결과를 확인/);
  }
  for(const reply of [()=>stream(ok,{kind:'error',code:'partial'}),()=>new Response(JSON.stringify(ok)),
    ()=>new Response(JSON.stringify(ok),{headers:{'Content-Type':'application/x-ndjson'}})]){
    globalThis.fetch=async()=>reply();
    await assert.rejects(write(),/결과를 확인/);
  }
});

const summary={template:1,counts:[10,10,0,0,0,0,0,0,0,10],marks:Array(10).fill(128)};
const revised={kind:'dwg',files:audited.files.map(f=>({...f,name:f.name.replace('_Evidence_','_Revision_')}))};
function revision(sheets,evidence=[pendingEvidence,pendingEvidence]){
  return cadPlanDwg(source,stamp,interior,pair.plans,new AbortController().signal,pair.layouts,pair.volumes,
    pair.supports,evidence,sheets);
}
test('06-8 sends one numeric list to both alternatives and requires verified revision filenames',async()=>{
  const jobs=[];
  globalThis.fetch=async(url,o)=>{jobs.push(JSON.parse(o.body));return stream(revised);};
  assert.deepEqual(await revision({...summary,file:'private.csv',rows:['ignored']}),revised);
  assert.deepEqual(jobs[0].plans.map(p=>p.sheets),[summary,summary]);
  assert.deepEqual(jobs[0].plans.map(p=>p.evidence),[pendingEvidence,pendingEvidence]);
  assert.doesNotMatch(JSON.stringify(jobs),/private|ignored/);
  await assert.rejects(saveEvidence(),/결과를 확인/);
  globalThis.fetch=async()=>stream(audited);
  await assert.rejects(revision(summary),/결과를 확인/);
  globalThis.fetch=async()=>stream({kind:'error',code:'invalid'});
  await assert.rejects(revision(summary),/06-8/);
});
test('invalid status codes, wrong counts, or missing evidence cannot request 06-8 CAD access',async()=>{
  let calls=0;
  globalThis.fetch=async()=>{calls++;return stream(revised);};
  for(const patch of [{template:true},{marks:[]},{marks:Array(10).fill(0)},{marks:Array(10).fill(257)},
    {marks:Array(10).fill(128.4)},{marks:Array(10).fill(129)},{counts:summary.counts.slice(1)},
    {counts:[10,10,0,0,0,0,0,1,0,10]},{counts:[10,10,0,0,0,0,0,0,0,0]}]){
    await assert.rejects(revision({...summary,...patch}),/치수/);
  }
  await assert.rejects(cadPlanDwg(source,stamp,interior,pair.plans,new AbortController().signal,
    pair.layouts,pair.volumes,pair.supports,undefined,summary),/치수/);
  assert.equal(calls,0);
});

test('06-9 restricts comparison data to geometry and requires verified Changes files',async()=>{
  const files={kind:'dwg',files:revised.files.map(f=>({...f,name:f.name.replace('_Revision_','_Changes_')}))};
  const save=(data,review=summary)=>cadPlanDwg(source,stamp,interior,pair.plans,new AbortController().signal,
    pair.layouts,pair.volumes,pair.supports,[pendingEvidence,pendingEvidence],review,data);
  const data={bounds:[0,0,10,6,4,4],windows:[{x0:.1,y0:0,x1:1.1,y1:.1}],duplicates:1};
  const calls=[];
  globalThis.fetch=async(url,o)=>{calls.push(JSON.parse(o.body));return stream(files);};
  for(const patch of [{bounds:[0,0,10,6,0,6]},{duplicates:-1},{duplicates:1.2},{windows:Array(65).fill(data.windows[0])}]){
    await assert.rejects(save([data,{...data,...patch}]),/치수/);
  }
  await assert.rejects(save([data]),/치수/);
  assert.equal(calls.length,0);
  assert.deepEqual(await save([{...data,label:'omit'},data]),files);
  assert.deepEqual(calls[0].plans.map(p=>p.changes),[data,data]);
  await assert.rejects(revision(summary),/결과를 확인/);
  globalThis.fetch=async()=>stream(revised);
  await assert.rejects(save([data,data]),/결과를 확인/);
});

test('an in-flight save blocks another save and never automatically retries on errors or timeouts',async()=>{
  let resolve,calls=0;
  globalThis.fetch=async()=>{calls++;return new Promise(done=>{resolve=done;});};
  const pending=write();
  await assert.rejects(write(),/작업/);
  resolve(stream(ok));assert.deepEqual(await pending,ok);assert.equal(calls,1);
  for(const [code,expected] of [['timeout',/지연/],['stale',/대조/],['partial',/일부/],['verify',/검증/]]){
    calls=0;
    globalThis.fetch=async()=>{calls++;return stream({kind:'error',code});};
    await assert.rejects(write(),expected);assert.equal(calls,1);
  }
  globalThis.fetch=async()=>Response.json({error:'열린 도면과 범위를 확인하세요.'},{status:400});
  await assert.rejects(write(),/업데이트/);
});
