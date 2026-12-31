import { readGuidelinePdf } from './guideline-pdf';
import { pcDraft, sameRequirements } from './pc-guideline';
import { planError, type SubmissionPlan } from './submission-check';

const endpoint='http://127.0.0.1:43877/v1/';
const drawingEndpoint='http://127.0.0.1:43878/v1/';
const previousEndpoint='http://127.0.0.1:43876/v1/';
const pairing='lv-local-guide-browser-v1';

function browserId(){
  let id=localStorage.getItem(pairing);
  if(!id || !/^[a-f0-9]{64}$/.test(id)){
    id=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    localStorage.setItem(pairing,id);
  }
  return id;
}
export async function ask(path:'analyze'|'amend'|'status'|'pending'|'cad'|'visual',body:object,signal:AbortSignal,previous=false):Promise<Response> {
  if(previous&&path==='visual')throw new Error('이미지 작업을 지원하는 최신 PC 연결 프로그램을 실행하세요.');
  if(previous&&path==='cad')throw new Error('DWG 연결 기능을 지원하는 PC 프로그램이 필요합니다.');
  if(previous&&path==='amend')throw new Error('추가 문서 전용 연결 프로그램이 필요합니다.');
  const timeout=AbortSignal.timeout(path==='cad'?930000:path==='visual'?510000:path==='analyze'||path==='amend'?270000:15000);
  let response:Response;
  try{
    response=await fetch((path==='cad'?drawingEndpoint:previous?previousEndpoint:endpoint)+path,{
      method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json','X-LV-Browser':browserId()},
      body:JSON.stringify(body),signal:AbortSignal.any([signal,timeout]),
    });
  }catch(e){
    signal.throwIfAborted();
    // A failed status probe has no side effects. Never retry analysis or send
    // the job twice after a timeout, pairing rejection or Codex error.
    if(path==='status'&&!previous&&!timeout.aborted&&e instanceof TypeError)return ask(path,body,signal,true);
    if(path==='cad')throw new Error('이 PC에서 LV LAB DWG 연결 앱을 실행하세요. 기존에 연결한 회사 사이트와 같은 브라우저에서 로컬 연결을 확인하세요.');
    throw new Error(timeout.aborted?'PC 응답 시간이 초과됐습니다. 연결 상태를 확인하세요.':'이 PC의 연결 프로그램을 실행하고 브라우저의 로컬 네트워크 접근을 허용하세요.');
  }
  if(!response.ok){
    const data=await response.json().catch(()=>null);
    throw new Error(typeof data?.error==='string'?data.error.slice(0,180):path==='cad'?'DWG 연결 프로그램 버전과 기기 접근 권한을 확인하세요.':'기기 접근 권한과 지침서를 확인하세요.');
  }
  return response;
}

export async function pcStatus(signal:AbortSignal){
  const result=await (await ask('status',{},signal)).json();
  if(result.version!==1)throw new Error('연결 프로그램 버전을 확인하세요.');
  return {busy:result.busy===true,pending:result.pending===true,legacy:result.amendments!==true};
}
export async function pendingPdf(signal:AbortSignal){
  const {legacy}=await pcStatus(signal);
  const data=await (await ask('pending',{},signal,legacy)).blob();
  return new File([data],'guideline.pdf',{type:'application/pdf'});
}
export async function pdfDigest(file:File){
  if(!file.size||file.size>40*1024*1024)throw new Error('40MB 이하 지침서 PDF를 선택하세요.');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
}
export async function pdfPages(file:File,signal:AbortSignal,progress:(s:string)=>void){
  const doc=await readGuidelinePdf(file,signal,(n,total)=>progress('PDF 읽는 중 · '+n+' / '+total+'쪽'));
  const pages=doc.pages;
  doc.close();
  if(doc.warnings.length)throw new Error(doc.warnings.join(' ')+' 온전한 본문이 필요해 등록을 중단했습니다.');
  if(pages.reduce((n,p)=>n+p.text.length,0)>125000)throw new Error('본문이 12만 5천 자를 초과합니다. 제출 기준이 있는 부분을 분리하세요.');
  if(!pages.some(p=>p.text.trim().length>=40))throw new Error('문자를 추출할 수 없습니다. OCR로 문자를 인식한 PDF를 올리세요.');
  return pages;
}
export async function pcAnalyze(file:File,title:string,plan:SubmissionPlan,signal:AbortSignal,progress:(s:string)=>void,force=false){
  const digest=await pdfDigest(file);
  signal.throwIfAborted();
  if(!force&&plan.codex?.pc?.digest===digest)return {kind:'duplicate' as const};
  const pages=await pdfPages(file,signal,progress);
  if(plan.amendments?.some(row=>row.digest===digest)||pages.some(p=>/시험용\s*\/\s*공식 자료 아님/.test(p.text)))
    throw new Error('추가 문서는 질의회신·정정공고에서 비교하세요.');
  progress('내 PC Codex 분석 중 · '+pages.length+'쪽 · 창을 열어 두세요');
  const {legacy}=await pcStatus(signal);
  const {result}=await (await ask('analyze',{title,pages},signal,legacy)).json();
  signal.throwIfAborted();
  progress('제출물별 근거와 기존 기준 대조 중');
  const draft=pcDraft(result,pages,title,plan);
  const invalid=planError(draft);
  if(invalid)throw new Error(invalid);
  const pc={digest,pages:pages.length,checkedAt:new Date().toISOString()};
  draft.codex={...draft.codex!,pc};
  const sparse=pages.filter(p=>p.text.replace(/\s/g,'').length<20||/[\uFFFD\uE000-\uF8FF]{3,}/u.test(p.text)).map(p=>p.page);
  if(sparse.length)return {kind:'review' as const,draft,why:'본문이 적거나 깨진 페이지가 있습니다. '+sparse.slice(0,15).join(', ')+'쪽을 원문에서 확인하세요.'};
  if(!plan.version&&!plan.rules.length)return {kind:'new' as const,draft};
  if(plan.codex&&!plan.confirmed&&sameRequirements(plan,draft)&&(!plan.amendments?.length||plan.codex.pc?.digest===digest)){
    // Keep all human edits, note and original citations. Store only the new cross-check.
    return {kind:'matched' as const,draft:{...plan,codex:{...plan.codex,pc}}};
  }
  return {kind:'review' as const,draft,why:'기존 기준이 확정됐거나 직접 작성됐거나 새 분석과 다릅니다. 기존 기준을 유지했습니다.'};
}
