import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import childProcess from 'node:child_process';
import { analyze, validAmendment, PcError } from '../scripts/pc-codex/analysis.mjs';

const title='가상 도서관 설계공모';
const source='제1조 작품 제출';
const quote='설계설명서 전체 최대 쪽수를 15쪽에서 17쪽으로 변경한다.';
const pages=[{page:1,text:title+' 질의회신 2027-01-14\n'+quote}];
const original=[{page:1,text:title+' 공모 지침서\n'+source+'\n작품 제출물 중 설계설명서는 PDF 15쪽 이내로 한다.'}];
const row={id:'book',title:'설계설명서',formats:'PDF',filename:'',maxPages:'15',a3Landscape:true,manual:'익명성 확인',source};
const base={basis:'공모 지침서',archive:{maxMB:30,pinName:true},rules:[row]};
const job={title,pages,base};
const expected={
  projectTitle:title,kind:'qa',issued:'2027-01-14',disposition:'changes',identity:title,
  changes:[{target:'book',field:'maxPages',before:'15',after:'17',page:1,quote}],
};

test('최신 등록 기준과 원본 PDF를 별도로 받고 불필요한 메타데이터를 차단한다',()=>{
  assert.equal(validAmendment(job),true);
  assert.equal(validAmendment({...job,original}),true);
  assert.equal(validAmendment({...job,base:{...base,archive:null}}),true);
  for(const invalid of [
    null,{}, {...job,title:''}, {...job,pages:[]}, {...job,original:[]},
    {...job,original:[{...original[0],page:2}]}, {...job,original:[{...original[0],text:'가'.repeat(40001)}]},
    {...job,pages:[{...pages[0],url:'hidden'}]}, {...job,original:[{...original[0],name:'file.pdf'}]},
    {...job,token:'secret'}, {...job,base:null}, {...job,base:{...base,note:'secret'}},
    {...job,base:{...base,basis:' '}}, {...job,base:{...base,basis:'가'.repeat(301)}},
  ])assert.equal(validAmendment(invalid),false);
});

test('기존 규칙·압축파일의 범위·중복·모호한 대상·과대 요청을 거부한다',()=>{
  const check=patch=>validAmendment({...job,base:{...base,...patch}});
  for(const archive of [undefined,{}, {pinName:1,maxMB:30}, {pinName:true,maxMB:1.5},
    {pinName:true,maxMB:-1}, {pinName:false,maxMB:100000},{...base.archive,extra:1}]){
    assert.equal(check({archive}),false);
  }
  for(const patch of [
    {id:'archive'},{id:'new'},{id:'__proto__'},{id:'constructor'},{id:'a'.repeat(81)},
    {title:' '},{title:'가'.repeat(161)},{formats:'a'.repeat(81)},{formats:''},
    {maxPages:'0'}, {maxPages:'12쪽'}, {maxPages:'100000'},{filename:'a'.repeat(241)},
    {a3Landscape:1},{manual:'가'.repeat(501)},{source:'가'.repeat(241)},{digest:'hidden'},
  ])assert.equal(check({rules:[{...row,...patch}]}),false);
  assert.equal(check({rules:[row,row]}),false);
  assert.equal(check({rules:[]}),false);
  const rules=Array.from({length:80},(_,i)=>({...row,id:'r'+i}));
  assert.equal(check({rules}),true);
  assert.equal(check({rules:[...rules,row]}),false);
  assert.equal(check({rules:rules.map(r=>({...r,manual:'가'.repeat(500),source:'가'.repeat(240),
    filename:'a'.repeat(240),title:'가'.repeat(160)}))}),false);
});

// No real executable, subscription or network required. Exercise the entire
// login and output-schema branch with a simulated stdin/stdout conversation.
function fakeCli(t,login='Logged in using ChatGPT'){
  const previous=process.env.LV_CODEX_EXE;
  process.env.LV_CODEX_EXE='mock-only';
  const calls=[];
  const mock=t.mock.method(childProcess,'spawn',(exe,args,options)=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    const call={exe,args,options,input:''};
    calls.push(call);
    child.stdin.setEncoding('utf8');
    child.stdin.on('data',chunk=>{call.input+=chunk;});
    child.stdin.on('end',()=>{
      child.stdout.end(args[0]==='login'?login:JSON.stringify(expected));
      child.emit('close',0,null);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.after(()=>{
    mock.mock.restore();
    syncBuiltinESMExports();
    if(previous===undefined)delete process.env.LV_CODEX_EXE;
    else process.env.LV_CODEX_EXE=previous;
  });
  return calls;
}

test('추가 문서와 최초 지침서는 구독 로그인 확인 뒤 도구 없는 별도 스키마로 대조한다',async t=>{
  const calls=fakeCli(t);
  const full={...job,original};
  assert.deepEqual(await analyze(full,undefined,'amend'),expected);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].args,['login','status']);
  const {exe,args,options,input}=calls[1];
  assert.equal(exe,'mock-only');
  assert.equal(options.shell,false);
  assert.equal(options.env.OPENAI_API_KEY,undefined);
  assert.ok(args.includes('forced_login_method="chatgpt"'));
  for(const option of ['--ephemeral','--ignore-user-config','--no-subagents','read-only','--no-read-memories'])assert.ok(args.includes(option));
  for(const tool of ['shell_tool','unified_exec','apps','plugins','view_image'])assert.equal(args[args.indexOf(tool)-1],'--disable');
  assert.equal(args[args.indexOf('--web-search')+1],'disabled');
  assert.equal(args.join(' ').includes(title),false);
  assert.deepEqual(JSON.parse(input.split('\n').at(-1)),full);
  const path=args[args.indexOf('--output-schema')+1];
  assert.match(path,/amendment\.schema\.json$/);
  const schema=JSON.parse(await readFile(path,'utf8'));
  assert.deepEqual(schema.required,Object.keys(expected));
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.properties.changes.items.required,Object.keys(expected.changes[0]));
  assert.equal(schema.properties.changes.items.additionalProperties,false);
  await analyze(job);
  const normal=calls[3];
  assert.match(normal.args[normal.args.indexOf('--output-schema')+1],/analysis\.schema\.json$/);
  assert.deepEqual(JSON.parse(normal.input.split('\n').at(-1)),{title,pages});
});

test('기준 없는 대조와 API 키 사용은 분석 전에 중단한다',async t=>{
  const calls=fakeCli(t,'Logged in using an API key');
  await assert.rejects(analyze({title,pages},undefined,'amend'),PcError);
  assert.equal(calls.length,0);
  await assert.rejects(analyze(job,undefined,'amend'),/API 키/);
  assert.equal(calls.length,1);
});
