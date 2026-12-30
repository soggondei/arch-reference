'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { analyzeGuide } from '@/lib/guideline-client';
import { addFindings } from '@/lib/guideline';
import { readSubmissionPdf } from '@/lib/submission-pdf';
import { newPlan, blankInputs, evaluateSubmission, planError, type CheckRow } from '@/lib/submission-check';
import s from '@/components/SubmissionWorkspace.module.css';

const sample='/submission-samples/';
async function file(id:string,name:string,signal:AbortSignal) {
  const res=await fetch(sample+id+'.pdf',{signal});
  if(!res.ok)throw new Error('예제 PDF를 불러올 수 없습니다.');
  return new File([await res.blob()],name+'.pdf',{type:'application/pdf'});
}
type Result=Awaited<ReturnType<typeof analyzeGuide>>;
type Review={title:string;rows:CheckRow[]};
export default function SubmissionTest() {
  const [result,setResult]=useState<Result>();
  const [reviews,setReviews]=useState<Review[]>([]);
  const [verified,setVerified]=useState<number[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const ctrl=useRef<AbortController|null>(null);
  useEffect(()=>()=>ctrl.current?.abort(),[]);
  async function run(action:'ai'|'local'|'draft'|'final'){
    if(ctrl.current)return;
    const ac=new AbortController();ctrl.current=ac;
    const signal=ac.signal;
    setBusy('PDF 읽는 중'); setError('');
    try{
      if(action==='ai'||action==='local'){
        setResult(undefined);setReviews([]);setVerified([]);
        const guide=await file('guide','공모 지침서',signal);
        setResult(await analyzeGuide(guide,action==='ai',signal,setBusy));
        return;
      }
      if(!result)return;
      const plan=addFindings(newPlan(),result.items,'예제 공모 지침서');
      const invalid=planError(plan);
      if(invalid)throw new Error(invalid);
      plan.confirmed=true;
      const inputs=blankInputs();
      for(const n of verified)inputs.verified[plan.rules[n].id]=true;
      const files=[await file(action,'설계설명서',signal)];
      if(action==='final')files.push(await file('panel','설계도판',signal));
      const items=await Promise.all(files.map(async f=>({id:crypto.randomUUID(),name:f.name,size:f.size,pages:await readSubmissionPdf(f)})));
      const rows=evaluateSubmission(plan,items,inputs);
      const review={title:action==='draft'?'초안':'수정본',rows};
      setReviews(prev=>action==='draft'?[review]:[prev[0],review]);
    }catch(e){
      if(!signal.aborted)setError(e instanceof Error?e.message:'검증을 완료하지 못했습니다.');
    }finally{ctrl.current=null;setBusy('');}
  }
  const count=result?.receipts.reduce((sum,r)=>sum+r.tokens,0)??0;
  const complete=result&&result.analyzed===result.total&&!!result.receipts.length;
  return <main className="min-h-screen bg-[#f5f7f6] px-3 py-7 sm:py-12">
    <div className="mx-auto max-w-3xl">
      <nav className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm font-semibold text-teal-900">
        <Link href="/">LV LAB</Link><Link href="/?tab=competitions">공모전 목록 →</Link>
      </nav>
      <section className={s.shell+' rounded-xl border border-[#d5e2dd] bg-white'}>
        <div className={s.stack}>
          <div><h1 className="mb-2 text-xl font-bold">지침서 분석과 제출물 점검 테스트</h1>
            <p>가상 공모 PDF를 실제 분석 API와 점검 기능으로 확인합니다. 회사 프로젝트와 개인 파일에는 저장하지 않습니다.</p></div>
          <div className={s.guide}>
            <h3>01　예제 지침서 분석</h3>
            <p><a href={sample+'guide.pdf'} target="_blank" rel="noopener">공모 지침서 PDF 열기 ↗</a></p>
            <p>Codex 분석 시 예제 지침서만 OpenAI 모델로 전송하며 API 사용량이 발생합니다. 연결된 기기에서 실행하세요.</p>
            <div className={s.buttons}>
              <button type="button" className={s.primary} disabled={!!busy} onClick={()=>run('ai')}>예제 PDF로 Codex 분석</button>
              <button type="button" disabled={!!busy} onClick={()=>run('local')}>기기에서만 추출</button>
              <Link href="/attendance">기기 연결</Link>
            </div>
            {result&&<>
              <strong role="status">{complete?'Codex 응답 확인':result.analyzed?'일부 쪽만 분석':'기기 추출 결과 · Codex 응답 없음'} · {result.analyzed} / {result.total}쪽</strong>
              {result.receipts.length>0&&<p>{result.receipts[0].via} · {result.receipts[0].model} · 응답 {result.receipts.length}건{count>0?' · '+count.toLocaleString('ko-KR')+' 토큰':''}</p>}
              {!!result.warnings.length&&<ul className={s.warnings}>{result.warnings.map((m,i)=><li key={i}>{m}</li>)}</ul>}
            </>}
          </div>
          {result&&<div className={s.stack}>
            <h3>02　추출 기준 {result.items.length}개 확인</h3>
            {result.items.map((r,i)=><div key={i} className={s.rule}>
              <div className={s.row}><strong>{r.title}</strong><a href={sample+'guide.pdf#page='+r.page} rel="noopener" target="_blank">근거 {r.page}쪽 ↗</a></div>
              <div>{[r.formats||'형식 미확인',r.maxPages&&'최대 '+r.maxPages+'쪽',r.filename].filter(Boolean).join(' · ')}</div>
              <p>{r.visual?'이미지 판독':'원문'} “{r.quote}”</p>
              {r.manual&&<label className={s.check}><input type="checkbox" disabled={!!busy} checked={verified.includes(i)} onChange={e=>{
                setReviews([]);setVerified(e.target.checked?[...verified,i]:verified.filter(n=>n!==i));
              }}/>직접 확인 · {r.manual}</label>}
            </div>)}
            {!result.items.length&&<p>기준을 추출하지 못했습니다. 원문과 분석 상태를 확인하세요.</p>}
            <h3>03　제출 파일 점검</h3>
            <p>초안에 <a href={sample+'draft.pdf'} target="_blank" rel="noopener">설계설명서</a>만 넣고, 수정본에는 <a href={sample+'final.pdf'} target="_blank" rel="noopener">수정한 설명서</a>와 <a href={sample+'panel.pdf'} target="_blank" rel="noopener">설계도판</a>을 함께 넣습니다.</p>
            <div className={s.buttons}>
              <button className={s.primary} disabled={!!busy||!result.items.length} onClick={()=>run('draft')}>기준 반영 후 초안 점검</button>
              <button disabled={!!busy||!reviews.length} onClick={()=>run('final')}>수정본 재점검</button>
            </div>
            {reviews.map(({title,rows})=><section className={s.result} key={title}>
              <div className={s.summary} data-clear={rows.every(r=>r.status==='ok')}><strong>{title} · {rows.every(r=>r.status==='ok')?'추출 기준 모두 확인':'재확인 '+rows.filter(r=>r.status!=='ok').length+'건'}</strong></div>
              {rows.map(r=><div key={r.key} className={s.row}><span>{r.title} · {r.detail}</span><strong>{r.status==='ok'?'확인':r.status==='unknown'?'미확인':'보완'}</strong></div>)}
            </section>)}
          </div>}
          {busy&&<p role="status" className={s.notice}>{busy}</p>}
          {error&&<p className={s.error} role="alert">{error}</p>}
        </div>
      </section>
    </div>
  </main>;
}
