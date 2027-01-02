import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(s,c,n)=>n(
  s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.includes('/lib/')?s+'.ts':s,c)});
const {cadScan,cadRevisionScan}=await import('../lib/cad-client.ts');
hooks.deregister();

// Exercise the real PC client with synthetic streamed responses, never a live DWG.
const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),fetcher=globalThis.fetch;
const key='c'.repeat(64),stamp='b1'.repeat(32),name='가상 주각 상세.dwg',total=1674;
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>key}});
after(()=>{
  globalThis.fetch=fetcher;
  if(previous)Object.defineProperty(globalThis,'localStorage',previous);
  else delete globalThis.localStorage;
});
const begin={kind:'begin',name,total};
const scan={kind:'result',name,scope:'model',total,units:4,stamp,skippedOpen:0,failed:0,omitted:0,
  readAt:'2026-04-23T00:00:00Z',openPathSkipped:0,
  shapes:[{type:'polyline',layer:'기둥',handle:'A1',area:22500}],
  texts:[{layer:'문자',handle:'A2',text:'B2′',position:[100,200]}],
  openPaths:[{layer:'벽체',handle:'A3',points:[[0,0],[300,0]]}]};
const stable={...scan,revalidated:true,revalidationReason:'seed'};
const stream=(...records)=>new Response(records.map(x=>JSON.stringify(x)+'\n').join(''),
  {headers:{'Content-Type':'application/x-ndjson; charset=utf-8'}});
const read=(scope='model',progress=()=>{})=>cadScan(name,scope,new AbortController().signal,progress);

test('revision scans broaden path limits only for complete model geometry',async()=>{
  const jobs=[],signal=new AbortController().signal;
  const paths=Array.from({length:3501},(_,i)=>({handle:(0x100+i).toString(16),layer:i%2?'WID':'DOR',points:[[0,0],[12,4]]}));
  const reply=openPaths=>{
    const total=openPaths.length+2;
    globalThis.fetch=async(url,opts)=>{
      jobs.push(JSON.parse(opts.body));
      return stream({...begin,total},{...scan,total,openPaths});
    };
  };
  reply(paths);
  assert.equal((await cadRevisionScan(name,signal)).openPaths.length,3501);
  assert.deepEqual(jobs[0],{op:'revisionScan',name,scope:'model'});
  await assert.rejects(read());
  reply([...paths,paths[1]]);
  await assert.rejects(cadRevisionScan(name,signal));
  reply(paths.map(v=>({...v,points:Array.from({length:35},(_,i)=>[i,4])})));
  await assert.rejects(cadRevisionScan(name,signal));
  await assert.rejects(cadRevisionScan('../other.dwg',signal));
});

test('a complete recheck keeps the drawing stamp, entity evidence and monotonic progress in one request',async()=>{
  for(const revalidationReason of ['seed','dbmod']){
    const jobs=[],progress=[];
    globalThis.fetch=async(url,opts)=>{
      jobs.push([url,opts.headers['X-LV-Browser'],JSON.parse(opts.body)]);
      return stream(begin,{kind:'progress',processed:1200},{kind:'progress',processed:total,verifying:0},
        {kind:'progress',processed:total,verifying:1200},{...stable,revalidationReason});
    };
    const result=await read('model',(...args)=>progress.push(args));
    assert.deepEqual(jobs,[['http://127.0.0.1:43878/v1/cad',key,{op:'scan',name,scope:'model'}]]);
    assert.deepEqual(progress,[[0,total],[1200,total],[total,total],[total,total]]);
    assert.equal(result.revalidated,true);
    for(const field of ['stamp','shapes','texts','openPaths','total'])assert.deepEqual(result[field],scan[field]);
  }
});

test('a normal or legacy scan is never presented as revalidated',async()=>{
  for(const fields of [{},{revalidated:false,revalidationReason:null},{stamp:null,scope:'selection'}]){
    globalThis.fetch=async()=>stream(begin,{...scan,...fields});
    const result=await read(fields.scope);
    assert.notEqual(result.revalidated,true);
    assert.equal(result.stamp,fields.stamp===null?undefined:stamp);
  }
});

test('revalidation requires a complete model, a valid stamp and an exact metadata reason',async()=>{
  const bad=[
    {scope:'selection'},{stamp:null},{stamp:'bad'},{failed:1},{omitted:1},
    {openPathSkipped:1},{name:'other.dwg'},{total:total-1},{revalidated:'true'},{revalidated:1},
    ...[undefined,null,'source','data','selection','DBMOD',['seed'],['dbmod']].map(revalidationReason=>({revalidationReason}))
  ];
  for(const fields of bad){
    globalThis.fetch=async()=>stream(begin,{...stable,...fields});
    await assert.rejects(read(fields.scope),/읽지 못했습니다/,JSON.stringify(fields));
  }
  globalThis.fetch=async()=>stream(begin,{...stable,openPaths:[{...scan.openPaths[0],handle:'a1'}]});
  await assert.rejects(read(),/바뀌었습니다/);
});

test('a second pass cannot reset progress or turn an interrupted stream into a certified result',async()=>{
  const start={kind:'progress',processed:total,verifying:0};
  for(const records of [[start],[start,{kind:'progress',processed:1200},stable],
    [stable,{kind:'error',code:'changed',reason:'source'}],[stable,stable]]){
    globalThis.fetch=async()=>stream(begin,...records);
    await assert.rejects(read(),/읽지 못했습니다/);
  }
});

test('changed diagnostics distinguish all reader guard failures without echoing untrusted reasons or retrying',async()=>{
  const hints={count:/객체 수/,units:/단위/,name:/대상 도면이/,selection:/선택 객체/,saved:/저장 상태/,
    source:/파일 또는 활성 도면/,identity:/순서나 고유번호/,data:/도형·문자/,incomplete:/모두 읽지/,
    seed:/객체 번호/,dbmod:/수정 상태/};
  const fallback=/읽는 동안 도면 또는 선택/;
  for(const [reason,pattern] of [...Object.entries(hints),
    ...[undefined,'__proto__','constructor','untrusted',['count']].map(x=>[x,fallback])]){
    let calls=0;
    globalThis.fetch=async()=>{
      calls++;
      return stream(begin,{kind:'progress',processed:1200},{kind:'error',code:'changed',reason});
    };
    await assert.rejects(read(),err=>{
      assert.match(err.message,pattern);
      assert.doesNotMatch(err.message,/untrusted|__proto__|constructor/);
      return true;
    });
    assert.equal(calls,1);
  }
});
