import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(name,context,next) {
    return name==='next/headers' || name==='@/app/api/_personal' || name==='@vercel/oidc'
      ? {shortCircuit:true,url:'mock:access'} : next(name,context);
  },
  load(url,context,next) {
    if(url!=='mock:access')return next(url,context);
    return {shortCircuit:true,format:'module',source:
      "export const cookieName='device',deviceKeyFormat=/^[a-f0-9]{64}$/;"+
      "export const state={paired:false,key:'',token:''};"+
      "export const cookies=()=>({get:()=>({value:state.key})});"+
      "export async function getVercelOidcToken(){if(!state.token)throw Error('unavailable');return state.token;}"+
      "export const database=()=>({rpc:async()=>state.paired?{data:[{internal:'private-task'}]}:{error:{code:'42501'}}});"
    };
  }
});
const {state}=await import('next/headers');
const {openAIText}=await import('../lib/openai-server.ts');
const request=()=>openAIText({instructions:'도면 확인',input:[{type:'input_text',text:'공모 지침'}],maxTokens:2000});
const calls=[];
for(const key of ['OPENAI_API_KEY','AI_GATEWAY_API_KEY','VERCEL','VERCEL_OIDC_TOKEN'])delete process.env[key];
globalThis.fetch=async (url,opts)=>{
  calls.push({url,opts,body:JSON.parse(opts.body)});
  return Response.json({status:'completed',output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'검토 완료'}]}]});
};

test('연결 전 기기와 인증 설정 누락 시 파일을 보내지 않는다',async()=>{
  await assert.rejects(request(),{status:403});
  state.key='a'.repeat(64);
  await assert.rejects(request(),{status:403});
  state.paired=true;
  await assert.rejects(request(),{status:503});
  assert.equal(calls.length,0);
});
test('서버 배포 인증과 직접 연결 모두 Codex를 사용하며 모델에 기기·업무 정보를 넘기지 않는다',async()=>{
  state.paired=true;state.key='c'.repeat(64);
  state.token='test-deployment';process.env.VERCEL='1';
  assert.equal(await request(),'검토 완료');
  const gateway=calls.at(-1);
  assert.equal(gateway.url,'https://ai-gateway.vercel.sh/v1/responses');
  assert.equal(gateway.body.model,'openai/gpt-5.3-codex');
  assert.equal(gateway.opts.headers.Authorization,'Bearer test-deployment');
  process.env.OPENAI_API_KEY='test-direct';
  assert.equal(await request(),'검토 완료');
  assert.equal(calls.at(-1).url,'https://api.openai.com/v1/responses');
  assert.equal(calls.at(-1).body.model,'gpt-5.3-codex');
  for(const c of calls){
    assert.equal(c.body.store,false);
    assert.doesNotMatch(c.opts.body,/test-deployment|test-direct|private-task|c{64}/);
    assert.equal(c.opts.redirect,'error');
  }
});
test('사용량 한도와 불완전한 응답은 성공 처리하지 않고 공급자 오류를 노출하지 않는다',async()=>{
  state.key='b'.repeat(64);state.paired=true;process.env.OPENAI_API_KEY='test-key';
  globalThis.fetch=async()=>new Response('private-content',{status:429});
  await assert.rejects(request(),error=>error.status===429&&!error.message.includes('private-content'));
  globalThis.fetch=async()=>Response.json({error:{code:'insufficient_quota'}},{status:429});
  await assert.rejects(request(),error=>error.status===402&&error.message.includes('크레딧'));
  globalThis.fetch=async()=>Response.json({status:'incomplete',output:[]});
  await assert.rejects(request(),{status:502});
});
