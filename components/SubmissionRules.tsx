import { useState } from 'react';
import type { CompetitionData } from '@/lib/types';
import { newRule, suggestions, type SubmissionRule, type SubmissionPlan } from '@/lib/submission-check';
import s from './SubmissionWorkspace.module.css';

interface Props {
  data: CompetitionData; plan: SubmissionPlan; change: (plan: SubmissionPlan) => void;
}
const examples = [['설계설명서','PDF'],['설계 패널','PDF'],['도면 원본','DWG']];
export default function SubmissionRules({data,plan,change}:Props) {
  const [removed,setRemoved]=useState<{rule:SubmissionRule; index:number}>();
  const imported=suggestions(data);
  const linked=(title:string)=>plan.rules.some(r=>r.title.trim().toLowerCase()===title.trim().toLowerCase());
  const drawings=(data.feedback??[]).flatMap(f=>f.resultDrawing?[f.resultDrawing]:[]).reverse();
  const edits=(items:SubmissionRule[])=>change({...plan,rules:items,confirmed:false});
  function amend(index:number, patch:Partial<SubmissionRule>) {
    edits(plan.rules.map((item,n)=>n===index?{...item,...patch}:item));
  }
  function add(rule:SubmissionRule){
    edits([...plan.rules,rule]);
    requestAnimationFrame(()=>document.getElementById('rule-'+rule.id)?.focus());
  }
  return <div className={s.stack}>
    <div className={s.row}><h3>제출 기준</h3><span>필수 파일 1개당 기준 1개</span></div>
    <label>지침서 · 정정 공고 · 질의회신 판본
      <input maxLength={300} value={plan.basis} placeholder="예: 설계공모 지침서 2판 8~9쪽, 12월 20일 질의회신" onChange={e=>change({...plan,basis:e.target.value,confirmed:false})}/>
    </label>
    <div className={s.rule}>
      <label className={s.check}><input type="checkbox" checked={!!plan.archive} onChange={e=>change({...plan,confirmed:false,archive:e.target.checked?{maxMB:0,pinName:false}:undefined})}/>필수 파일을 ZIP 1개로 묶어 제출</label>
      {plan.archive && <div className={s.pair}>
        <label>ZIP 최대 용량 (MB, 1MB = 1,000,000 B)<input type="number" min="0" max="99999" placeholder="제한 없음" value={plan.archive.maxMB||''} onChange={e=>change({...plan,confirmed:false,archive:{...plan.archive!,maxMB:Number(e.target.value)}})}/></label>
        <label className={s.check}><input type="checkbox" checked={plan.archive.pinName} onChange={e=>change({...plan,confirmed:false,archive:{...plan.archive!,pinName:e.target.checked}})}/>PIN 파일명 검사 (영문 대문자 2자-숫자 5자리.zip)</label>
      </div>}
    </div>
    {imported.length>0 && <div className={s.suggestions}>
      <strong>공고와 업무에서 가져오기</strong>
      <p>같은 이름은 한 번만 표시합니다. 업무의 수동 완료 여부는 자동 검사 결과에 반영하지 않습니다.</p>
      <div className={s.buttons}>{imported.map(item=><button type="button" key={item.title} disabled={linked(item.title)}
        onClick={()=>add({...newRule(item.title.slice(0,160),item.formats),source:item.source.slice(0,240),manual:item.manual.slice(0,500)})}>
        {linked(item.title)?'추가됨 · ':'+ '}{item.title}</button>)}</div>
    </div>}
    {!plan.rules.length && <div className={s.empty}>
      <strong>첫 제출물을 추가하세요</strong>
      <p>설계설명서 PDF, 설계 패널 PDF, 도면 원본 DWG를 예시로 불러온 뒤 실제 지침에 맞게 편집할 수 있습니다.</p>
      <button type="button" onClick={()=>edits(examples.map(([name,ext])=>newRule(name,ext)))}>예시 3종 불러오기</button>
    </div>}
    {plan.rules.map((r,i)=><fieldset key={r.id} className={s.rule}>
      <div className={s.row}><strong>필수 제출물 {i+1}</strong><button type="button" className={s.textButton} onClick={()=>{setRemoved({rule:r,index:i});edits(plan.rules.filter(v=>v.id!==r.id));}}>기준 삭제</button></div>
      <div className={s.fields}>
        <label>제출물 이름<input id={'rule-'+r.id} maxLength={160} placeholder="설계설명서" value={r.title} onChange={e=>amend(i,{title:e.target.value})}/></label>
        <label>허용 형식<input maxLength={80} placeholder="PDF 또는 JPG, PNG" value={r.formats} onChange={e=>amend(i,{formats:e.target.value})}/></label>
        <label>PDF 최대 쪽수<input inputMode="numeric" maxLength={5} placeholder="제한 없음" value={r.maxPages} onChange={e=>amend(i,{maxPages:e.target.value})}/></label>
      </div>
      <div className={s.pair}>
        <label>지정 파일명 (선택)<input value={r.filename} maxLength={240} placeholder="확장자까지 정확하게 입력" onChange={e=>amend(i,{filename:e.target.value})}/></label>
        <label>근거 쪽 · 조항 (선택)<input value={r.source} maxLength={240} placeholder="지침서 8쪽 제3항" onChange={e=>amend(i,{source:e.target.value})}/></label>
      </div>
      {r.manual&&<p>직접 확인 · {r.manual}</p>}
      {(r.a3Landscape || /^\.?pdf$/i.test(r.formats.trim())) && <label className={s.check}><input type="checkbox" checked={!!r.a3Landscape} onChange={e=>amend(i,{a3Landscape:e.target.checked})}/>전 페이지 A3 가로 검사 (420 × 297 mm, 측정 허용차 ±1 mm)</label>}
      <details className={s.more}>
        <summary>도면번호 · 승인 버전 · 직접 확인 항목{(r.drawing||r.manual)?'  /  입력됨':''}</summary>
        <p>제출 파일명에서 도면번호와 버전을 대조합니다. 예시는 A-101_R2.dwg입니다. 기준을 확정하면 도면 검토에서도 이 번호와 버전을 선택할 수 있습니다.</p>
        <div className={s.pair}>
          <label>도면번호<input maxLength={64} value={r.drawing} placeholder="A-101" onChange={e=>amend(i,{drawing:e.target.value})}/></label>
          <label>승인 버전<input maxLength={32} value={r.revision} placeholder="R2" onChange={e=>amend(i,{revision:e.target.value})}/></label>
        </div>
        {!!drawings.length && <label>수정 도면에서 후보 선택 (승인 여부 별도 확인)
          <select value="" onChange={e=>{ const d=drawings[Number(e.target.value)];if(d)amend(i,{drawing:d.number,revision:d.version}); }}>
            <option disabled value="">선택하세요</option>{drawings.map((d,k)=><option key={k} value={k}>{d.number} · {d.version}</option>)}
          </select></label>}
        <label>점검 때 직접 확인할 내용<textarea rows={2} maxLength={500} value={r.manual} placeholder="예: 익명 표기, 패널 규격 확인" onChange={e=>amend(i,{manual:e.target.value})}/></label>
      </details>
    </fieldset>)}
    <div className={s.buttons}>
      <button type="button" disabled={plan.rules.length>=80} onClick={()=>add(newRule())}>+ 필수 제출물 추가</button>
      {removed && <button type="button" onClick={()=>{const next=[...plan.rules];next.splice(removed.index,0,removed.rule);edits(next);setRemoved(undefined);}}>삭제 취소 · {removed.rule.title||'기준'}</button>}
    </div>
    <label className={s.check}><input type="checkbox" checked={plan.area} onChange={e=>change({...plan,area:e.target.checked,confirmed:false})}/>도면과 설계설명서의 연면적 대조 (DWG 도형 산출, PDF·DXF 표기 선택 또는 직접 입력)</label>
    <label className={s.check}><input type="checkbox" checked={plan.confirmed} onChange={e=>change({...plan,confirmed:e.target.checked})}/>지침서와 정정 사항을 대조하고 위 필수 기준을 확정했습니다.</label>
  </div>;
}
