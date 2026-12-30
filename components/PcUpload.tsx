'use client';

import { useEffect, useRef, useState } from 'react';
import type { Reference } from '@/lib/types';
import type { SubmissionPlan } from '@/lib/submission-check';
import { pcStatus, pcAnalyze, pendingPdf } from '@/lib/pc-client';
import { savePcSubmission } from '@/lib/store';
import { fileRequest, privateBlob } from '@/lib/project-file-client';
import type { ProjectFile } from '@/lib/project-files';
import s from './SubmissionWorkspace.module.css';

type Props={
  project:Reference; plan:SubmissionPlan; disabled:boolean; dirty:boolean;
  documents:ProjectFile[]|null|undefined; guideId:string;
  bind:(busy:boolean)=>void; saved:(ref:Reference)=>void;
  remember:(file:File,digest:string)=>void;
};
type InputFile=File|ProjectFile|'pending';
export default function PcUpload({project,plan,disabled,dirty,documents,guideId,bind,saved,remember}:Props){
  const [pending,setPending]=useState(false);
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [preview,setPreview]=useState<SubmissionPlan>();
  const [repeat,setRepeat]=useState<{source:InputFile;version:number}>();
  const [selected,setSelected]=useState('');
  const picker=useRef<HTMLInputElement>(null);
  const options=useRef<HTMLDetailsElement>(null);
  const current=useRef<AbortController|null>(null);
  const existing=guideId?documents?.find(d=>d.id===guideId):undefined;
  const block=busy||disabled||dirty;
  const pc=plan.codex?.pc;
  useEffect(()=>()=>current.current?.abort(),[]);
  useEffect(()=>{
    if(!busy)return;
    const onExit=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',onExit);
    return ()=>window.removeEventListener('beforeunload',onExit);
  },[busy]);

  function accept(files:FileList){
    if(block||current.current)return;
    if(files.length!==1 || !/\.pdf$/i.test(files[0].name)){
      setStatus('');setRepeat(undefined);setPreview(undefined);setSelected('');
      setError('지침서 PDF 한 개만 선택하세요.');return;
    }
    void start(files[0]);
  }
  async function start(source:InputFile|'status',force=false){
    if(current.current||block)return;
    setRepeat(undefined);setSelected('');
    const controller=new AbortController();
    current.current=controller;const {signal}=controller;
    bind(true);setBusy(true);setStatus('기기 연결 중');setError('');setPreview(undefined);
    try{
      if(source==='status'){
        const state=await pcStatus(signal);
        setPending(state.pending);
        setStatus(state.busy?'내 PC 연결됨 · 다른 지침서 분석 중':state.legacy?'내 PC 연결됨 · 기존 버전 사용 중. Windows에 다시 로그인하면 추가 문서 전용 버전으로 전환됩니다.':'내 PC 연결됨 · PDF를 선택하면 분석합니다.');
        return;
      }
      let file:File;
      if(source==='pending')file=await pendingPdf(signal);
      else if('projectId' in source){
        const blob=await privateBlob(project.id,source.id,signal);
        const list=await fileRequest<{files?:ProjectFile[]}>(project.id);
        if(blob.size!==source.size||!list.files?.some(x=>!x.archived&&x.projectId===project.id&&x.id===source.id&&x.version===source.version&&x.size===source.size))
          throw new Error('프로젝트 파일이 바뀌었습니다. 새로 선택하세요.');
        file=new File([blob],source.name,{type:'application/pdf'});
      }else file=source;
      signal.throwIfAborted();
      setSelected(file.name);
      const output=await pcAnalyze(file,project.title,plan,signal,setStatus,force);
      signal.throwIfAborted();
      if(output.kind==='duplicate'){
        if(pc)remember(file,pc.digest);
        setRepeat({source,version:plan.version});
        setStatus('이미 대조한 PDF입니다. Codex를 다시 실행하지 않았습니다.');return;
      }
      if(output.kind==='review'){
        setStatus(output.why);setPreview(output.draft);return;
      }
      setSaving(true);setStatus('공유 기준 등록 중');
      const ref=await savePcSubmission(project,output.draft);
      const next=ref.competitionData?.submissionPlan;
      if(!next || next.codex?.pc?.digest!==output.draft.codex?.pc?.digest)throw new Error('저장된 기준과 원본을 다시 확인하세요.');
      if(!signal.aborted){
        if(next.codex?.pc)remember(file,next.codex.pc.digest);
        saved(ref);
        setStatus((output.kind==='matched'?'기존 검사 조건과 일치합니다. 직접 작성한 내용을 보존하고 대조 기록을 저장했습니다.':'미확정 기준을 자동 등록했습니다.')+' · '+next.rules.length+'종 · 공유 기준 v'+next.version);
      }
    }catch(e){
      if(!signal.aborted)setError(e instanceof Error?e.message:'분석을 완료할 수 없습니다.');
      setStatus(signal.aborted?'요청을 취소했습니다.':'');
    }finally{
      current.current=null;setBusy(false);setSaving(false);bind(false);
    }
  }
  const intake=<div className={s.stack}>
    <p>공모 지침서 원본 한 개를 선택하거나 끌어 놓으세요. 추출한 본문을 Codex에 보내고 근거를 대조합니다. 분석이 끝날 때까지 화면을 열어 두세요.</p>
    <p>{plan.version?'기존 기준이 다르거나 이미 확정됐다면 검토용으로만 표시합니다.':'처음 분석한 기준은 이 공모에 미확정으로 자동 등록됩니다. 원문과 대조한 뒤 아래에서 확정하고 저장하세요.'} PDF 원본은 공유하지 않습니다.</p>
    <div className={s.buttons}>
      <input type="file" hidden ref={picker} aria-label="PC Codex 자동 분석 PDF" accept="application/pdf,.pdf" onChange={e=>{
        if(e.target.files?.length)accept(e.target.files);e.target.value='';
      }}/>
      <button className={s.primary} type="button" disabled={block} onClick={()=>picker.current?.click()}>지침서 PDF 올리기</button>
      {existing&&<button type="button" disabled={block} onClick={()=>void start(existing)}>선택한 PDF 자동 분석 · {existing.name}</button>}
      <button type="button" disabled={block} onClick={()=>void start('status')}>내 PC 연결 확인</button>
      {pending&&<button type="button" disabled={block} onClick={()=>void start('pending')}>PC 대기함의 PDF 분석</button>}
    </div>
    <div className={s.paste} role="group" aria-label="지침서 PDF 붙여넣기" tabIndex={block?-1:0}
      onPaste={e=>{
        e.preventDefault();
        if(block||current.current)return;
        accept(e.clipboardData.files);
      }}>
      <strong>PDF 붙여넣기</strong>　탐색기에서 PDF 한 개를 복사하고 이곳을 클릭한 뒤 Ctrl+V를 누르세요.
    </div>
    <details className={s.more}>
      <summary>연결 방법과 자동 등록 범위</summary>
      <p>연결 프로그램이 설치된 PC에서 처음 사용하는 브라우저의 로컬 네트워크 접근을 허용하세요. PDF 40MB, 120쪽, 본문 12만 5천 자까지 지원합니다. 스캔은 문자 인식이 필요합니다.</p>
      <p>공모에는 점검 기준과 대조 기록을 저장합니다. 수동으로 작성한 기준은 자동으로 바꾸지 않습니다. 연결이 끊겨도 유료 API로 전환하지 않습니다.</p>
    </details>
  </div>;
  return <section className={s.guide} aria-label="PC Codex 지침서 자동 분석"
    onDragOver={e=>e.preventDefault()} onDrop={e=>{
      e.preventDefault();
      if(block||current.current)return;
      if(options.current&&!options.current.open){
        options.current.open=true;
        setError('지침서를 다시 분석하려면 원본 PDF를 한 번 더 놓으세요. 질의회신이나 정정공고는 아래 추가 문서 영역에 놓으세요.');
        return;
      }
      accept(e.dataTransfer.files);
    }}>
    <div className={s.row}><h3>지침서 PDF 자동 분석</h3><span>내 PC의 Codex · 구독 한도 사용</span></div>
    {pc&&<p>원본 대조 완료 · PDF {pc.pages}쪽 · {new Date(pc.checkedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} KST</p>}
    {pc&&!guideId?<details ref={options} className={s.more}>
      <summary>지침서 다시 분석 · PC 연결 확인</summary>{intake}
    </details>:intake}
    {selected&&<p>선택한 파일 · {selected}</p>}
    {busy&&!saving&&<div className={s.buttons}><button type="button" onClick={()=>current.current?.abort()}>분석 취소</button></div>}
    {dirty&&<p>수정 중인 기준을 저장하거나 취소한 후 분석하세요.</p>}
    {status&&<strong role="status">{status}</strong>}
    {repeat&&repeat.version===plan.version&&!block&&<div className={s.buttons}>
      <button type="button" onClick={()=>void start(repeat.source,true)}>같은 PDF 다시 분석</button>
      <p>구독 한도를 사용합니다. 기존 기준과 다르면 자동 저장을 보류합니다.</p>
    </div>}
    {error&&<p role="alert" className={s.error}>{error}</p>}
    {preview&&<div className={s.rule}>
      <strong>새 분석 결과 · 자동 저장 보류</strong>
      <p>아래 제출 기준에서 원문과 다른 항목만 직접 고친 뒤 공유 기준을 저장하세요.</p>
      <p>{preview.basis} · {preview.codex?.note}</p>
      {preview.archive&&<p>ZIP 1개 {preview.archive.maxMB?preview.archive.maxMB+'MB 이하':''} {preview.archive.pinName?'PIN 파일명':''}</p>}
      {preview.rules.map(r=><p key={r.id}>{[r.title,r.formats,r.filename,r.maxPages&&r.maxPages+'쪽 이내',r.a3Landscape&&'A3 가로',r.source,r.manual].filter(Boolean).join(' · ')}</p>)}
    </div>}
  </section>;
}
