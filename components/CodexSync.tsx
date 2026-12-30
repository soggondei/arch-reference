'use client';

import { useState } from 'react';
import type { Reference } from '@/lib/types';
import type { SubmissionPlan } from '@/lib/submission-check';
import s from './SubmissionWorkspace.module.css';

export default function CodexSync({project,plan,syncFailed}:{project:Reference;plan:SubmissionPlan;syncFailed:boolean}) {
  const [copied,setCopied]=useState('');
  const text=[
    '첨부한 지침서와 정정·질의회신을 구독 중인 Codex에서 분석해 이 공모의 제출물 점검 기준에 자동 연동해 줘.',
    'LV LAB 업무관리 사이트의 프로젝트 ID '+project.id+' / 현재 기준 v'+plan.version+'.',
    'soggondei/arch-reference 저장소 main의 docs/codex-analysis.md와 scripts/sync-guideline.mjs를 사용해 프로젝트 제목을 원문과 대조해 줘.',
    '유료 AI API는 호출하지 말고 Supabase 연결로 공개 가능한 기준만 미확정으로 반영해 줘. 기존 수동 수정이나 충돌이 있으면 보존해 줘. 저장 후 실제 사이트에서 결과를 확인해 줘.',
  ].join('\n');
  const stamp=plan.codex?.syncedAt;
  return <section className={s.guide} aria-label="Codex 기준 연동">
    <div className={s.row}>
      <h3>{stamp?'Codex 분석 반영':'다른 분석 방법'}</h3>
      <span>{stamp&&Number.isFinite(Date.parse(stamp))?new Date(stamp).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST':'별도 AI API 호출 없음'}</span>
    </div>
    {plan.codex&&<>
      {!!plan.amendments?.length&&<strong>현재 기준 · 추가 문서 {plan.amendments.length}건 반영</strong>}
      {plan.amendments?.length?<details className={s.more}><summary>최초 분석 메모 · 변경 전 내용 포함</summary><p style={{whiteSpace:'pre-line'}}>{plan.codex.note}</p></details>:<p style={{whiteSpace:'pre-line'}}>{plan.codex.note}</p>}
      <div className={s.buttons}>
        {plan.archive&&<strong>ZIP 1개{plan.archive.maxMB?' · '+plan.archive.maxMB+'MB 이하':''}{plan.archive.pinName?' · PIN번호.zip':''}</strong>}
        {plan.rules.map(r=><span key={r.id}>{[r.title,r.formats,r.a3Landscape&&'A3 가로',r.maxPages&&r.maxPages+'쪽 이내'].filter(Boolean).join(' ')}</span>)}
      </div>
    </>}
    {syncFailed&&<p role="alert">새 기준을 확인하지 못했습니다. 연결이 복구되면 자동으로 다시 확인합니다.</p>}
    <details className={s.more}>
      <summary>한글 원문·질의회신을 Codex 대화에서 검토</summary>
      <p>요청문을 복사해 GitHub와 Supabase가 연결된 Codex 대화에 지침서와 함께 보내세요. 분석이 끝나면 이 화면에 새 기준이 자동 반영됩니다. 수정 중인 기준은 유지됩니다.</p>
      <p>분석에는 본인의 Codex 구독 한도가 사용됩니다. 아래 PDF 기본 추출은 이 기기에서만 실행됩니다.</p>
      <div className={s.buttons}><button type="button" onClick={async()=>{
        try{await navigator.clipboard.writeText(text);setCopied('요청문을 복사했습니다.');}
        catch{setCopied('아래 요청문을 복사하세요.');}
      }}>Codex 요청문 복사</button><span role="status">{copied}</span></div>
      {copied&&<textarea readOnly rows={5} aria-label="Codex 요청문" value={text} onFocus={e=>e.currentTarget.select()}/>}
    </details>
  </section>;
}
