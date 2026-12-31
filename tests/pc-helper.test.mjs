import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { helperServer } from '../scripts/pc-codex/helper.mjs';
import { PcError, validJob } from '../scripts/pc-codex/analysis.mjs';

const origin = 'https://arch-reference.vercel.app';
const browser = 'a'.repeat(64);
const job = {
  title:'가상 도서관 설계공모',
  pages:[{page:1, text:'가상 도서관 설계공모 시험 문서. 설계 설명서는 PDF 15쪽 이내로 하고 설계 도판은 JPG로 제출한다.'}],
};
const result = {projectTitle:job.title, rules:[{title:'설계 설명서', formats:'PDF'}]};
const supplement = {...job,base:{basis:'공모 지침서',archive:null,
  rules:[{id:'book',title:'설계 설명서',formats:'PDF',filename:'',maxPages:'15',a3Landscape:true,source:'제출물',manual:''}]}};

// Always supply both test doubles. No Codex executable, pairing file or installed port is used.
async function fixture(t, {check = async key => key === browser, run = async () => result} = {}) {
  const calls = {checks:0, runs:0};
  const server = helperServer({
    check(key) { calls.checks++; return check(key); },
    runVisual(body,signal) { calls.runs++; return run(body,signal,'visual'); },
    run(body,signal,mode) { calls.runs++; return run(body,signal,mode); },
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  function send({method='POST', path='/v1/analyze', headers={}, body=job}={}) {
    const data = method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : '';
    return new Promise((resolve,reject) => {
      const req=request({hostname:'127.0.0.1', port:server.address().port, agent:false, method, path,
        headers:{ Host:'127.0.0.1:43877', Origin:origin, 'Content-Type':'application/json',
          'Content-Length':Buffer.byteLength(data), 'X-LV-Browser':browser, ...headers },
      }, res => {
        let raw='';
        res.setEncoding('utf8');
        res.on('data',part => { raw+=part; });
        res.on('error',reject);
        res.on('end',() => resolve({status:res.statusCode, headers:res.headers, raw}));
      });
      req.setTimeout(5000, () => req.destroy(new Error('Local test server timed out')));
      req.on('error',reject);
      req.end(data);
    });
  }
  return {send,calls};
}

test('이미지 요청은 동일 기기와 구독 실행 대기열을 사용하고 도구·경로·URL을 받지 않는다',async t=>{
  const job={mode:'photo',image:testImage()};
  const path='/v1/visual';
  const {send,calls}=await fixture(t,{run:async(body,signal,mode)=>{
    assert.equal(mode,'visual');assert.ok(signal instanceof AbortSignal);
    return {received:body.mode};
  }});
  const render={...job,mode:'render',style:'model',material:'brick',light:'day'};
  for(const body of [null,{...render,extra:'xyz'},{...job,image:'file:///xyz'},{...job,command:'run'},
    {...render,style:'__proto__'},{...render,material:'wood'},{...job,mode:'generate'}])
    assert.equal((await send({path,body})).status,400);
  for(const headers of [{'X-LV-Browser':'c'.repeat(64)},{Origin:origin+'.other'}])
    assert.equal((await send({path,headers,body:job})).status,403);
  assert.equal(calls.runs,0);
  for(const body of [job,render]){
    const reply=await send({path,body});assert.equal(reply.status,200);
    assert.deepEqual(JSON.parse(reply.raw).result,{received:body.mode});
  }
  assert.equal(calls.runs,2);
});

function testImage(){
  // Minimum JPEG framing for transport checks only. No real photos.
  return Buffer.from([255,216,255,219,0,67,...Array(65).fill(1),255,192,0,11,8,0,1,0,1,1,1,17,0,
    255,218,0,8,1,1,0,0,63,0,12,255,217]).toString('base64');
}

test('validJob은 공모명·쪽 순서·본문 유무와 각 분량 제한을 검증한다', () => {
  assert.equal(validJob(job),true);
  const batch = lengths => lengths.map((n,i) => ({page:i+1, text:'가'.repeat(n)}));
  assert.equal(validJob({title:'가'.repeat(350), pages:batch([40000,40000,40000,5000])}),true);
  for (const body of [
    null, {}, {...job,title:' '}, {...job,title:'가'.repeat(351)}, {...job,pages:[]},
    {...job,pages:[null]}, {...job,pages:[{page:1,text:42}]},
    {...job,pages:[...job.pages,...job.pages]}, {...job,pages:batch([39])},
    {...job,pages:batch([40001])}, {...job,pages:batch([40000,40000,40000,5001])},
    {...job,pages:batch(Array(121).fill(40))},
  ]) assert.equal(validJob(body),false);
});

test('허용된 출처의 사전 요청만 통과하고 다른 출처·Host·직접 GET은 거부한다', async t => {
  const {send,calls}=await fixture(t);
  const preflight=await send({method:'OPTIONS'});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers['access-control-allow-origin'],origin);
  assert.equal(preflight.headers['access-control-allow-private-network'],'true');
  for (const method of ['OPTIONS','POST']) {
    const blocked=await send({method,headers:{Origin:origin+'.example.invalid'}});
    assert.equal(blocked.status,403);
    assert.equal(blocked.headers['access-control-allow-origin'],undefined);
  }
  for (const options of [
    {headers:{Host:'localhost:43877'}}, {headers:{Host:'127.0.0.1:43876'}}, {headers:{'X-LV-Browser':'invalid'}},
    {headers:{'Content-Type':'text/plain'}}, {method:'GET'}, {method:'GET',path:'/v1/status'},
    {path:'/'},
  ]) assert.equal((await send(options)).status,403);
  assert.deepEqual(calls,{checks:0,runs:0});
});

test('손상되거나 불완전한 분석 요청과 60만 바이트 초과 요청은 기기 연결 전에 차단한다', async t => {
  const {send,calls}=await fixture(t);
  for (const body of ['{"pages":', 'null', {}, {title:job.title}, {pages:job.pages}, {...job,pages:[]}]) {
    assert.equal((await send({body})).status,400);
  }
  assert.equal((await send({body:'가'.repeat(200001)})).status,413);
  assert.deepEqual(calls,{checks:0,runs:0});
});

test('연결 검사 실패 시 분석과 상태 조회를 모두 거부하고 내부 오류를 숨긴다', async t => {
  const {send,calls}=await fixture(t,{check:async key => {
    if (key === browser) return false;
    throw new Error('local-test-private-path:/fake/browser');
  }});
  for (const path of ['/v1/analyze','/v1/status']) assert.equal((await send({path})).status,403);
  const failed=await send({headers:{'X-LV-Browser':'b'.repeat(64)}});
  assert.equal(failed.status,400);
  assert.doesNotMatch(failed.raw,/local-test-private-path|fake|browser/);
  assert.deepEqual(calls,{checks:3,runs:0});
});

test('추가 문서 요청도 회사 사이트·기기 등록·문서 크기·공통 분석 한도를 적용한다', async t => {
  const {send,calls}=await fixture(t,{run:async (body,signal,mode)=>({mode,title:body.title})});
  const amend={path:'/v1/amend',body:supplement};
  const state=JSON.parse((await send({path:'/v1/status',body:{}})).raw);
  assert.equal(state.version,1);
  assert.equal(state.amendments,true);
  assert.equal((await send({...amend,method:'OPTIONS'})).status,204);
  assert.equal((await send({...amend,headers:{Origin:origin+'.invalid'}})).status,403);
  assert.equal((await send({...amend,body:job})).status,400);
  assert.equal((await send({...amend,body:'가'.repeat(200001)})).status,413);
  assert.equal((await send({...amend,headers:{'X-LV-Browser':'b'.repeat(64)}})).status,403);
  assert.equal(calls.runs,0);
  for(let i=0;i<20;i++){
    const reply=await send(i%2?amend:{});
    assert.equal(reply.status,200);
    assert.deepEqual(JSON.parse(reply.raw).result,{mode:i%2?'amend':'analyze',title:job.title});
  }
  assert.equal((await send(amend)).status,429);
  assert.equal(calls.runs,20);
});

test('분석 오류에서 명시한 안내문만 노출하고 다음 분석 잠금을 해제한다', async t => {
  const safe='Windows에서 Codex 실행 권한을 확인하세요.';
  const failures=[new Error('C:\\fake\\private-test\\secret.txt'),new Error('테스트 번호 123456'), new PcError(safe)];
  const {send,calls}=await fixture(t,{run:async () => {
    if (failures.length) throw failures.shift();
    return result;
  }});
  for (let i=0;i<2;i++) {
    const error=await send();
    assert.equal(error.status,422);
    assert.doesNotMatch(error.raw,/fake|private-test|secret|123456/);
  }
  assert.equal(JSON.parse((await send()).raw).error,safe);
  assert.equal((await send()).status,200);
  assert.equal(calls.runs,4);
});

test('동시에 한 건만 실행하고 완료 시 고유 ID와 결과를 반환한다', {timeout:7000}, async t => {
  const entered=Promise.withResolvers();
  const finish=Promise.withResolvers();
  const {send,calls}=await fixture(t,{run:async (body,signal) => {
    entered.resolve({body,signal});
    return finish.promise;
  }});
  const first=send();
  const status=async () => JSON.parse((await send({path:'/v1/status',body:{}})).raw);
  try {
    const started=await Promise.race([entered.promise,first.then(() => assert.fail('분석을 시작하지 못했습니다.'))]);
    assert.deepEqual(started.body,job);
    assert.equal(started.signal.aborted,false);
    assert.equal((await status()).busy,true);
    assert.equal((await send()).status,409);
    assert.equal((await send({path:'/v1/amend',body:supplement})).status,409);
    assert.equal(calls.runs,1);
  } finally { finish.resolve(result); }
  const response=await first;
  assert.equal(response.status,200);
  assert.equal(response.headers['cache-control'],'no-store');
  const parsed=JSON.parse(response.raw);
  assert.match(parsed.id,/^[0-9a-f-]{36}$/);
  assert.deepEqual(parsed.result,result);
  assert.equal((await status()).busy,false);
});
