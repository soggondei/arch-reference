import { amendmentBase, compareAmendment } from './amendment';
import { ask, pcStatus, pdfDigest, pdfPages } from './pc-client';
import { mergedPages, compatibleComparison } from './pc-compat';
import type { SubmissionPlan } from './submission-check';

export async function analyzeSupplement(file:File,guide:File|undefined,title:string,plan:SubmissionPlan,
  signal:AbortSignal,progress:(label:string)=>void){
  const digest=await pdfDigest(file);
  signal.throwIfAborted();
  if(plan.codex?.pc?.digest===digest)return {type:'guide' as const};
  if(plan.amendments?.some(entry=>entry.digest===digest))return {type:'duplicate' as const};
  const base=amendmentBase(plan);
  const pages=await pdfPages(file,signal,progress);
  const primary=guide && await pdfDigest(guide)===plan.codex?.pc?.digest ? guide:undefined;
  if(guide&&!primary)throw new Error('선택한 원본이 기존 지침서와 다릅니다. 등록된 원본을 다시 선택하세요.');
  const original=primary?await pdfPages(primary,signal,n=>progress('원본 지침서 · '+n)):undefined;
  const body={title,pages,base,original};
  if(new TextEncoder().encode(JSON.stringify(body)).length>600000)
    throw new Error('비교할 문서가 너무 큽니다. 원본 연결을 해제하고 현재 등록된 기준과 비교하세요.');
  signal.throwIfAborted();
  const {legacy}=await pcStatus(signal);
  progress('내 PC Codex 비교 중 · '+(original?'지침서 '+original.length+'쪽 + ':'')+'추가 문서 '+pages.length+'쪽');
  if(legacy){
    const job={title,pages:mergedPages(title,base,pages,original)};
    const {result}=await (await ask('analyze',job,signal,true)).json();
    signal.throwIfAborted();
    return {type:'result' as const,comparison:compatibleComparison(result,pages,title,plan,digest,!!original)};
  }
  const {result}=await (await ask('amend',body,signal)).json();
  signal.throwIfAborted();
  return {type:'result' as const,comparison:compareAmendment(result,pages,title,plan,digest,!!original)};
}
