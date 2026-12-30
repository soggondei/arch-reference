'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ProjectFile } from '@/lib/project-files';
import { fileRequest, privateBlob } from '@/lib/project-file-client';
import type { SubmissionPlan } from '@/lib/submission-check';
import { addFindings, conflicts, sameFile } from '@/lib/guideline';
import { analyzeGuide } from '@/lib/guideline-client';
import s from './SubmissionWorkspace.module.css';

type Props = {
  projectId:string; plan:SubmissionPlan; change:(plan:SubmissionPlan)=>void;
  documents:ProjectFile[] | null | undefined; guideId:string;
};
type Result=Awaited<ReturnType<typeof analyzeGuide>> & {name:string;url:string};
export default function GuidelineImport({projectId,plan,change,documents,guideId}:Props){
  const [choice,setChoice]=useState(guideId);
  const [local,setLocal]=useState(false);
  const [busy,setBusy]=useState('');
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [result,setResult]=useState<Result>();
  const [checked,setChecked]=useState<number[]>([]);
  const [basis,setBasis]=useState('설계공모 지침서');
  const controller=useRef<AbortController|null>(null);
  const picker=useRef<HTMLInputElement>(null);
  const requestedAI=useRef(false);
  const doc=documents?.find(f=>f.id===choice);
  const connected=Array.isArray(documents);
  const ai=connected&&!local;
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{const url=result?.url;return ()=>{if(url)URL.revokeObjectURL(url);};},[result]);

  async function read(file:File|ProjectFile,useAI:boolean){
    if(controller.current)return;
    const ctrl=new AbortController();controller.current=ctrl;
    const signal=ctrl.signal;
    setBusy('PDF 준비 중');setError('');setStatus('');setResult(undefined);
    try{
      if(file.size>40*1024*1024)throw new Error('40MB 이하의 PDF를 선택하세요.');
      const source='projectId' in file?new File([await privateBlob(projectId,file.id,signal)],file.name,{type:'application/pdf'}):file;
      if('projectId' in file){
        const list=await fileRequest<{files?:ProjectFile[]}>(projectId);
        if(source.size!==file.size||!list.files?.some(f=>!f.archived&&f.projectId===projectId&&f.id===file.id&&f.name===file.name&&f.version===file.version&&f.size===file.size)){
          throw new Error('프로젝트 파일이 변경되었습니다. 새로고침 후 다시 선택하세요.');
        }
      }
      signal.throwIfAborted();
      const output=await analyzeGuide(source,useAI,signal,setBusy);
      signal.throwIfAborted();
      setChecked(output.items.flatMap((row,i)=>(
        !row.visual && row.formats && !conflicts(row,plan,[]) && !output.items.some((r,j)=>i!==j&&sameFile(row,r))
      )?[i]:[]));
      setBasis('설계공모 지침서');
      setResult({...output,name:file.name,url:URL.createObjectURL(new Blob([source],{type:'application/pdf'}))});
    }catch(e){
      if(!signal.aborted)setError(e instanceof Error?e.message:'지침서를 읽지 못했습니다.');
    }finally{
      if(controller.current===ctrl){controller.current=null;setBusy('');}
    }
  }
  const chosen=result?.items.filter((r,i)=>checked.includes(i)&&!conflicts(r,plan,[]))??[];
  function apply(){
    if(!basis.trim()){setError('지침서 판본을 입력하세요.');return;}
    try{
      const next=addFindings(plan,chosen,basis);
      change(next);setError('');setResult(undefined);
      setStatus(chosen.length+'개 기준을 추가했습니다. 아래에서 원문과 대조하고 기준을 확정한 후 저장하세요.');
      requestAnimationFrame(()=>document.getElementById('rule-'+next.rules[plan.rules.length].id)?.focus());
    }catch(e){setError(e instanceof Error?e.message:'기준을 반영하지 못했습니다.');}
  }
  return <section className={s.guide} aria-label="지침서 분석">
    <div className={s.row}><h3>공모 지침서로 점검 기준 만들기</h3><span>PDF 1개 · 40MB · 최대 120쪽</span></div>
    <div><Link href="/submission-test" target="_blank" rel="noopener">예제 PDF로 Codex 연결과 점검 테스트 ↗</Link></div>
    {connected?<label className={s.check}><input type="checkbox" checked={!local} disabled={!!busy} onChange={e=>setLocal(!e.target.checked)}/>Codex로 분석 · 스캔본 포함</label>:
      documents===null?<p><Link href="/attendance">내 근태에서 기기를 연결</Link>하면 Codex를 사용할 수 있습니다. 지금은 기기에서 기본 항목을 추출합니다.</p>:
        <p>기기 연결을 확인할 수 없을 때는 기기에서 기본 항목만 추출합니다.</p>}
    <p>{ai?'PDF 선택 시 텍스트와 글자가 적은 쪽의 이미지를 OpenAI 모델로 전송합니다. Vercel AI Gateway를 거칠 수 있습니다. 외부 전송이 허용된 문서만 선택하세요.':'기기에서 PDF 텍스트만 읽습니다. 스캔본과 복잡한 표는 Codex 분석을 이용하세요.'}</p>
    {!busy?<div className={s.importRow}>
      <input ref={picker} hidden aria-label="공모 지침서 PDF" type="file" accept="application/pdf,.pdf" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f,requestedAI.current&&ai);}}/>
      <button type="button" className={s.primary} onClick={()=>{requestedAI.current=ai;picker.current?.click();}}>{ai?'PDF 선택 · Codex 분석':'PDF 선택 · 기기에서 추출'}</button>
      {!!documents?.length&&<>
        <select aria-label="내 프로젝트 지침서" value={choice} onChange={e=>setChoice(e.target.value)}>
          <option value="">프로젝트 PDF 선택</option>
          {documents.map(f=><option key={f.id} value={f.id}>{f.name} · v{f.version}</option>)}
        </select>
        <button type="button" disabled={!doc} onClick={()=>{if(doc)void read(doc,ai);}}>{ai?'선택한 PDF 분석':'선택한 PDF 추출'}</button>
      </>}
    </div>:<div className={s.row}><strong role="status">{busy}</strong>
      <button type="button" onClick={()=>{controller.current?.abort();controller.current=null;setBusy('');setStatus('분석을 취소했습니다.');}}>취소</button></div>}
    {choice&&documents&&!doc&&<p>해당 PDF를 찾을 수 없습니다. 파일 목록과 기기 연결을 확인하세요.</p>}
    {result&&<div className={s.stack}>
      <div className={s.row}><strong>{result.name}</strong><span>Codex 분석 {result.analyzed} / {result.total}쪽 · 후보 {result.items.length}개</span></div>
      {!!result.receipts.length&&<p>{result.receipts[0].model} · {result.receipts[0].via} · 응답 {result.receipts.length}건</p>}
      {!!result.warnings.length&&<ul className={s.warnings}>{result.warnings.map((msg,i)=><li key={i}>{msg}</li>)}</ul>}
      {!result.items.length?<p role="status">제출물 기준을 찾지 못했습니다. 원문의 제출 목록을 확인하고 아래에서 직접 추가하세요.</p>:<>
        <p>근거 쪽을 열어 마감 전 정정 사항과 대조하세요. 기존 기준은 유지됩니다. 충돌하는 기준은 아래에서 직접 수정하세요.</p>
        {result.items.map((r,i)=>{
          const overlap=conflicts(r,plan,[]);
          const competing=result.items.some((other,j)=>i!==j&&sameFile(other,r));
          return <article className={s.rule} key={i}>
            <div className={s.row}>
              <label className={s.check}><input type="checkbox" disabled={overlap} checked={!overlap&&checked.includes(i)} onChange={e=>setChecked(e.target.checked?[...checked,i]:checked.filter(j=>j!==i))}/>
                <strong>{r.title}</strong>{overlap?'기존 기준 있음':competing?'한 가지 선택':''}</label>
              <a href={result.url+'#page='+r.page} target="_blank" rel="noopener noreferrer">원문 {r.page}쪽 열기 ↗</a>
            </div>
            <strong>{[r.formats||'형식 입력 필요',r.maxPages&&'최대 '+r.maxPages+'쪽',r.filename].filter(Boolean).join(' · ')}</strong>
            <blockquote>{r.visual?'이미지 판독 · 직접 대조 필요':'원문'} “{r.quote}”</blockquote>
            {r.manual&&<p>직접 확인 · {r.manual}</p>}
          </article>;
        })}
        <label>근거로 기록할 판본<input value={basis} maxLength={180} onChange={e=>setBasis(e.target.value)} placeholder="예: 공모 지침서 2판"/></label>
        <p>선택 항목과 판본·쪽수를 편집 화면에 넣습니다. 원본과 인용문은 공유하지 않습니다. 공유 전 개인정보를 확인하세요.</p>
      </>}
      <div className={s.buttons}>
        {!!result.items.length&&<button type="button" className={s.primary} disabled={!chosen.length} onClick={apply}>선택 {chosen.length}개 기준 반영</button>}
        <button type="button" onClick={()=>{setResult(undefined);setError('');}}>분석 결과 닫기</button>
      </div>
    </div>}
    {error&&<p role="alert" className={s.error}>{error}</p>}
    {status&&<p role="status" className={s.notice}>{status}</p>}
  </section>;
}
