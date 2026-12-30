'use client';

import { useEffect, useRef, useState } from 'react';
import { analyzeSupplement } from '@/lib/amendment-client';
import { pdfDigest } from '@/lib/pc-client';
import { kindName, type Comparison } from '@/lib/amendment';
import type { SubmissionPlan, AmendmentRecord } from '@/lib/submission-check';
import type { Reference } from '@/lib/types';
import { savePcSubmission } from '@/lib/store';
import SubmissionTrial from './SubmissionTrial';
import s from './SubmissionWorkspace.module.css';

type Props={
  project:Reference; plan:SubmissionPlan; disabled:boolean; dirty:boolean; original?:File;
  bind:(active:boolean)=>void; saved:(project:Reference)=>void; setOriginal:(file?:File)=>void;
  stage:(plan:SubmissionPlan)=>void;
};
function Summary({entry,quotes}:{entry:AmendmentRecord;quotes?:string[]}){
  return <div className={s.result}>
    <div className={s.row}>
      <strong>{kindName[entry.kind]} · {entry.issued||'발행일 확인 필요'}</strong>
      <span>PDF {entry.pages}쪽 · {entry.comparedOriginal?'지침서 원문 및 기준':'저장 기준'} 대조</span>
    </div>
    {!entry.changes.length&&<p>확인된 제출 기준 변경 없음</p>}
    {entry.changes.map((c,i)=><div className={s.diffLine} key={i}>
      <div className={s.row}><strong>{c.label}</strong><span>근거 {c.page}쪽</span></div>
      <div className={s.diffValue}><span>{c.before}</span> → <b>{c.after}</b></div>
      {quotes?.[i]&&<blockquote>{quotes[i]}</blockquote>}
    </div>)}
  </div>;
}
type Preview={version:number;trial?:SubmissionPlan;latest?:Comparison;name?:string};
export default function AmendmentUpload({project,plan,disabled,dirty,original,setOriginal,bind,saved,stage}:Props){
  const [state,setState]=useState<Preview>();
  const [test,setTest]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [running,setRunning]=useState(false);
  const [saving,setSaving]=useState(false);
  const [drag,setDrag]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const guidePicker=useRef<HTMLInputElement>(null);
  const current=useRef<AbortController|null>(null);
  const blocked=running||disabled||dirty;
  const view=state?.version===plan.version&&!dirty?state:undefined;
  const trial=view?.trial;
  const active=trial??plan;
  const last=view?.latest;
  useEffect(()=>()=>current.current?.abort(),[]);
  useEffect(()=>{
    if(!running)return;
    const stop=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',stop);
    return ()=>window.removeEventListener('beforeunload',stop);
  },[running]);

  function reset(){
    setState(undefined);setStatus('');setError('');setTest(false);
  }
  async function accept(files:FileList,linkOnly=false){
    if(blocked||current.current)return;
    setError('');setStatus('');
    if(files.length!==1||!/[.]pdf$/i.test(files[0].name)){
      setError(linkOnly?'처음 등록한 지침서 PDF 한 개를 선택하세요.':'질의회신 또는 정정공고 PDF 한 개를 선택하세요.');return;
    }
    const file=files[0];
    const controller=new AbortController();
    current.current=controller;
    const {signal}=controller;
    setState({version:plan.version,trial,name:file.name});
    setRunning(true);bind(true);setStatus(linkOnly?'지침서 원본 확인 중':'추가 문서 확인 중');
    try{
      if(linkOnly){
        const digest=await pdfDigest(file);
        signal.throwIfAborted();
        if(digest!==plan.codex?.pc?.digest)throw new Error('등록한 원본과 다른 PDF입니다. 최초 분석에 사용한 지침서를 선택하세요.');
        setOriginal(file);setStatus('지침서 원본을 연결했습니다. 이제 추가 문서를 올리세요.');return;
      }
      const output=await analyzeSupplement(file,original,project.title,active,signal,setStatus);
      signal.throwIfAborted();
      if(output.type==='guide'){
        setOriginal(file);setStatus('기존 지침서와 동일한 원본을 연결했습니다. 이제 질의회신 또는 정정공고를 올리세요.');return;
      }
      if(output.type==='duplicate'){setStatus('이미 비교한 문서입니다. Codex를 다시 실행하지 않았습니다.');return;}
      const latest=output.comparison;
      const preview={version:plan.version,latest,trial,name:file.name};
      setState(preview);
      if(latest.warnings.length){
        setStatus('반영 보류 · 기존 기준을 유지했습니다.');return;
      }
      if(latest.sample&&!test&&!trial){
        setStatus('시험 문서는 공유 기준에 반영할 수 없습니다. 공식 PDF를 올리세요.');return;
      }
      if(test||trial){
        setTest(true);
        setState({...preview,trial:{...latest.draft,trialOnly:true}});
        setStatus('시험 기준에 반영했습니다. 공유 기준에는 저장되지 않습니다.');return;
      }
      if(latest.review){
        setStatus('자동 저장 보류 · 확정본, 수동 기준, 별도 확인이 필요한 변경은 검토 후 적용하세요.');return;
      }
      signal.throwIfAborted();
      setSaving(true);setStatus('공유 기준 저장 중');
      const next=await savePcSubmission(project,latest.draft);
      const shared=next.competitionData?.submissionPlan;
      if(!shared||shared.version!==plan.version+1||shared.amendments?.at(-1)?.digest!==latest.record.digest)
        throw new Error('등록 결과를 확인하지 못했습니다. 새로고침 후 이력을 확인하세요.');
      if(!signal.aborted){
        setState({...preview,version:shared.version});saved(next);
        setStatus((latest.record.changes.length?'변경 사항을 자동 반영했습니다.':'변경 없이 대조 이력을 저장했습니다.')+' · 공유 기준 v'+shared.version+' · 미확정');
      }
    }catch(e){
      setStatus(signal.aborted?'비교를 취소했습니다.':'');
      if(!signal.aborted)setError(e instanceof Error?e.message:'비교에 실패했습니다. 기존 기준을 확인하세요.');
    }finally{setRunning(false);setSaving(false);current.current=null;bind(false);}
  }
  const previous=active.amendments?.filter(entry=>entry.digest!==last?.record.digest)??[];
  return <section className={s.guide} aria-label="질의회신 및 정정공고 비교">
    <div className={s.row}><h3>질의회신 · 정정공고</h3>
      <span className={s.tag} data-status={test?'unknown':'ok'}>{test?'시험 모드 · 저장 안 함':'공유 기준 v'+plan.version+'과 비교'}</span>
    </div>
    <p>발행일 순서로 공식 PDF를 한 개씩 올리세요. Codex가 본문과 기존 기준을 대조합니다. PDF 원본과 인용문은 공모에 저장하지 않습니다.</p>
    {!test&&<p>{plan.confirmed||!plan.codex?.pc
      ?'확정했거나 PC 분석 기록이 없는 기준입니다. 변경안은 검토 후 직접 저장하세요.'
      :'근거가 명확한 변경과 대조 이력은 미확정 기준에 자동 저장합니다. 충돌·삭제 등은 보류합니다.'}</p>}
    {original?<div className={s.buttons}><strong>지침서 원문 연결 · {original.name} · {plan.codex?.pc?.pages}쪽</strong>
      <button type="button" disabled={blocked} onClick={()=>{setOriginal();setStatus('원본 연결을 해제했습니다. 다음 문서는 기준만 대조합니다.');}}>원본 연결 해제</button></div>:
      plan.codex?.pc?<div className={s.buttons}>
        <input hidden ref={guidePicker} type="file" aria-label="기존 지침서 원본 PDF" accept="application/pdf,.pdf"
          onChange={e=>{if(e.target.files?.length)void accept(e.target.files,true);e.target.value='';}}/>
        <button type="button" disabled={blocked} onClick={()=>guidePicker.current?.click()}>지침서 원본 연결</button>
        <p>선택 사항 · 처음 등록한 PDF를 연결하면 이 화면에서 원문도 함께 비교합니다. 연결하지 않으면 기준만 대조합니다.</p>
      </div>:<p>현재 등록한 점검 기준과 비교합니다.</p>}
    <div className={s.buttons}>
      <input hidden ref={input} type="file" aria-label="추가 문서 PDF" accept="application/pdf,.pdf"
        onChange={e=>{if(e.target.files?.length)void accept(e.target.files);e.target.value='';}}/>
      <button type="button" className={s.primary} disabled={blocked} onClick={()=>input.current?.click()}>질의회신·정정공고 PDF 추가</button>
      {test&&<button type="button" disabled={blocked} onClick={reset}>시험 종료</button>}
      {running&&!saving&&<button type="button" onClick={()=>current.current?.abort()}>비교 취소</button>}
    </div>
    <div role="group" aria-label="추가 문서 PDF 붙여넣기" className={s.paste} data-drag={drag}
      tabIndex={blocked?-1:0} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)}
      onDrop={e=>{e.preventDefault();setDrag(false);void accept(e.dataTransfer.files);}}
      onPaste={e=>{e.preventDefault();void accept(e.clipboardData.files);}}>
      <strong>추가 문서 붙여넣기</strong>　PDF를 여기로 끌어 놓거나 탐색기에서 복사 후 이곳을 클릭해 Ctrl+V를 누르세요.
    </div>
    {dirty&&<p>수정 중인 기준을 먼저 저장하거나 취소하세요.</p>}
    {view?.name&&<p>선택한 파일 · {view.name}</p>}
    {status&&state?.version===plan.version&&<strong role="status">{status}</strong>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {last&&<>
      <Summary entry={last.record} quotes={last.quotes}/>
      {last.legacy&&<p>기존 연결 프로그램 · 쪽수·용량 변경만 대조했습니다. {last.corroborated?'Codex 분석과 수치가 일치합니다.':'문서에서 직접 읽은 수치입니다. Codex가 같은 값을 확인하지 못했습니다.'} Windows에 다시 로그인하면 전체 비교 기능이 켜집니다.</p>}
      {last.warnings.length>0?<div className={s.warnings} role="alert">{last.warnings.map(w=><div key={w}>{w}</div>)}</div>
        :!test&&last.review&&!last.sample&&<div className={s.buttons}><button type="button" disabled={blocked}
          onClick={()=>{stage(last.draft);reset();}}>변경안을 편집 화면에 적용</button><p>내용을 확인한 후 공유 기준 저장을 눌러야 등록됩니다.</p></div>}
    </>}
    {!!previous.length&&<details className={s.more}>
      <summary>{test?'대조 내역':'이전 대조 내역'} · {previous.length}건</summary>
      {previous.slice().reverse().map(entry=><Summary entry={entry} key={entry.digest}/>)}
    </details>}
    {!test&&<details className={s.more}>
      <summary>비교 옵션</summary>
      <p>공유 기준에 영향을 주지 않고 비교하려면 PDF를 올리기 전에 시험 모드를 선택하세요. Codex 구독 한도는 사용됩니다.</p>
      <button type="button" disabled={blocked} onClick={()=>{reset();setTest(true);}}>저장 없이 시험</button>
    </details>}
    {trial&&<div className={s.rule}>
      <strong>시험 기준 · 공유되지 않음</strong>
      <p>{[trial.archive&&('ZIP '+(trial.archive.maxMB?trial.archive.maxMB+'MB 이하':'용량 미지정')),
        ...trial.rules.map(r=>[r.title,r.formats,r.a3Landscape&&'A3 가로',r.maxPages&&r.maxPages+'쪽 이내'].filter(Boolean).join(' '))].filter(Boolean).join(' · ')}</p>
      <SubmissionTrial plan={trial} checkZipLimit/>
    </div>}
  </section>;
}
