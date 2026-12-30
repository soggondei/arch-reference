'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import Link from 'next/link';
import { projectHref } from '@/lib/workspace-navigation';
import { blankDocument, compareDrawing, provenance, reviewText, statusName, type Approval, type ReviewDocument } from '@/lib/drawing-review';
import type { ReviewInputs } from '@/lib/submission-check';
import type { Reference } from '@/lib/types';
import DrawingSource from './DrawingSource';
import CadImport from './CadImport';
import DrawingRecordForm, { type ReviewProps } from './DrawingRecordForm';
import DrawingDetails from './DrawingDetails';
import s from './DrawingReview.module.css';

type AreaValues = Pick<ReviewInputs,'drawingArea'|'reportArea'|'drawingSource'|'reportSource'>;
type Inline = {project: Reference; onUseArea:(values:AreaValues)=>void; onClearArea:(previous:AreaValues)=>void};

export function SubmissionAreaReader(props:Inline) {
  const [open,setOpen] = useState(false);
  return <div className={s.embedded}>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'자료 대조 접기':'도면·설명서에서 연면적 가져오기'}</button>
    {open&&<DrawingReview {...props}/>}
  </div>;
}

export default function DrawingReview(props:ReviewProps|Inline) {
  const {project} = props;
  const compact = 'onUseArea' in props;
  const selected = useSearchParams().get('drawing')??'';
  const data = project.competitionData!;
  const plan = data.submissionPlan;
  const approvals = plan?.confirmed ? plan.rules.filter(r=>r.drawing.trim()) : [];
  const [drawing,setDrawing] = useState(blankDocument);
  const [report,setReport] = useState(blankDocument);
  const [manual,setManual] = useState<Approval>({number:'',version:'',source:''});
  const [ruleId,setRuleId] = useState('');
  const [sameBasis,setSame] = useState(false);
  const [loading,setLoading] = useState(false);
  const [saving,setSaving] = useState(false);
  const [applied,setApplied] = useState<AreaValues>();
  const busy = loading||saving;
  const rule = approvals.find(r=>r.id===ruleId);
  const approval = rule
    ? {number:rule.drawing,version:rule.revision,source:'확정 기준 v'+plan!.version+' · '+rule.title+(rule.source?' · '+rule.source:'')}
    : manual;
  const rows=compareDrawing(approval,drawing,report,sameBasis);
  const visible = compact?rows.slice(-1):rows;
  const read = !!drawing.fields.area.details || rows.some(r=>r.status!=='unknown');
  const a = provenance(drawing,'area'), b = provenance(report,'area');
  const history = (data.feedback??[]).filter(f=>f.body.startsWith('[도면 검토] ')||f.reviewedDrawing||f.resultDrawing).slice().reverse();
  function clearApplied() {
    if (compact && applied) props.onClearArea(applied);
    setApplied(undefined);
  }
  function updateDocument(next:ReviewDocument, isReport=false) {
    if(isReport) setReport(next); else setDrawing(next);
    setSame(false);clearApplied();
  }
  function download() {
    if (compact) return;
    const text = ['LV LAB  /  도면 검토',project.title,props.today,'',reviewText(rows,approval,drawing,report)].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF'+text],{type:'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href=url; link.download='도면검토_'+props.today+'.txt'; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function applyArea() {
    if (!compact || rows[2].status==='unknown') return;
    const values = {drawingArea:drawing.fields.area.value,reportArea:report.fields.area.value,drawingSource:a,reportSource:b};
    props.onUseArea(values);
    setApplied(values);
  }

  return <section className={compact?s.inline:s.panel} aria-label={compact?'두 자료 연면적 추출':'도면 검토'}>
    {!compact&&<header className={s.header}><div><h2>도면 검토</h2>
      <p>도면 표기를 승인 목록과 대조하고, 도형에서 산출한 면적을 설계설명서와 비교합니다.</p></div>
      <Link href="/dwg" target="_blank" rel="noopener">프로젝트 밖에서 DWG 검토 ↗</Link>
      {!data.workspaceKind&&<Link href={projectHref(project.id,'submission')}>제출물 점검 →</Link>}
    </header>}
    <fieldset className={s.stack} disabled={saving}>
      {!compact&&<div className={s.approval}>
        <div className={s.header}><h3>승인 기준</h3>
          {approvals.length>0&&<select aria-label="승인 도면 선택" value={ruleId} disabled={busy} onChange={e=>setRuleId(e.target.value)}>
            <option value="">승인 목록 직접 입력</option>
            {approvals.map(r=><option key={r.id} value={r.id}>{r.drawing} · {r.revision||'개정번호 없음'} · {r.title}</option>)}
          </select>}
        </div>
        {!data.workspaceKind&&!approvals.length&&<p>제출물 점검에서 확정한 도면번호가 있으면 여기서 선택할 수 있습니다.</p>}
        <div className={s.approvalFields}>
          <label>승인 도면번호<input value={approval.number} readOnly={!!rule} maxLength={64} placeholder="A-101" onChange={e=>setManual({...manual,number:e.target.value})}/></label>
          <label>승인 개정번호<input value={approval.version} readOnly={!!rule} maxLength={32} placeholder={rule?'미지정':'03'} onChange={e=>setManual({...manual,version:e.target.value})}/></label>
          <label>승인 근거<input value={approval.source} title={approval.source} readOnly={!!rule} maxLength={160} placeholder="승인 도면 목록과 날짜" onChange={e=>setManual({...manual,source:e.target.value})}/></label>
        </div>
      </div>}
      <section className={s.stack}>
        <CadImport drawing={drawing} change={updateDocument} locked={busy} loading={setLoading}/>
        <div><h3>{compact?'연면적 원문 대조':'도면 및 설명서 표기'}</h3>
          <p>도면 표기 또는 DWG에서 산출한 면적을 설명서와 대조하세요. 문자 기반 PDF 40MB·120쪽, 문자 형식 DXF 50MB까지 지원합니다.</p>
        </div>
        <div className={s.grid}>
          <DrawingSource projectId={project.id} document={drawing} initialId={compact?'':selected} compact={compact}
            change={updateDocument} locked={busy} loading={setLoading}/>
          <DrawingSource projectId={project.id} document={report} isReport compact={compact}
            change={doc=>updateDocument(doc,true)} locked={busy} loading={setLoading}/>
        </div>
        <label className={s.check}><input type="checkbox" checked={sameBasis} disabled={busy||!a||!b||!drawing.fields.area.value||!report.fields.area.value}
          onChange={e=>{setSame(e.target.checked);clearApplied();}}/>두 연면적의 대상 동, 층과 포함·제외 범위가 같은지 원문에서 확인했습니다.</label>
      </section>
      <div className={s.results} aria-live="polite">
        {visible.map(row=><div key={row.label} className={s.line} data-status={row.status}>
          <strong>{row.label}</strong><b>{statusName[row.status]}</b><span>{row.detail}</span>
        </div>)}
      </div>
      {compact?<div className={s.actions}>
        <button type="button" className={s.primary} disabled={busy||rows[2].status==='unknown'} onClick={applyArea}>두 값과 출처를 아래 입력란에 반영</button>
        {applied&&<span role="status">연면적을 옮겼습니다. 자료 변경 시 다시 반영하세요.</span>}
      </div>:<>
        <div className={s.actions}><button type="button" disabled={busy||!(read||drawing.name||report.name)} onClick={download}>근거 포함 검토서 내려받기</button>
          <p>파일명과 객체별 원면적은 이 기기의 검토서에만 포함됩니다. 업무에는 선택한 요약만 저장합니다.</p>
        </div>
        {read&&!loading&&<DrawingRecordForm {...props} key={JSON.stringify([rows,drawing.name,report.name,approval,drawing.fields.area.value,drawing.fields.area.source,drawing.cad?.readAt])}
          rows={rows} drawing={drawing} planVersion={rule?plan?.version:undefined} lock={setSaving}/>}
      </>}
    </fieldset>
    {!compact&&history.length>0&&<div className={s.history}>
      <h3>검토·반영 이력 <small>{history.length}건</small></h3>
      {history.map(f=>{
        const task=data.schedules?.find(t=>t.id===f.followUpTaskId);
        return <details key={f.id}>
          <summary>{f.date} · {f.reviewedDrawing?.number||f.taskName} · {f.author} {task&&(f.resultDrawing?' / 반영본 등록':' / 보완 업무 연결')}</summary>
          <p style={{whiteSpace:'pre-line'}}>{f.body}</p>
          <DrawingDetails item={f} field="reviewedDrawing"/><DrawingDetails item={f} field="resultDrawing"/>
          <div className={s.actions}>
            {data.schedules?.some(t=>t.id===f.taskId)&&<Link href={projectHref(project.id,'schedule',f.taskId)}>검토 업무 열기</Link>}
            {task&&<Link href={projectHref(project.id,'schedule',task.id)}>보완 업무 · {task.taskName} →</Link>}
          </div>
        </details>;
      })}
    </div>}
  </section>;
}
