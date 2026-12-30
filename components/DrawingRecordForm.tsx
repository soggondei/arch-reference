'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { projectHref } from '@/lib/workspace-navigation';
import { statusName, type Comparison, type ReviewDocument } from '@/lib/drawing-review';
import type { ProjectActivityChange, Reference } from '@/lib/types';
import s from './DrawingReview.module.css';

export type ReviewProps = {
  project: Reference; today: string; member: string;
  onActivity: (id:string, change:ProjectActivityChange)=>Promise<void>;
};

export default function DrawingRecordForm({project,today,member,onActivity,rows,drawing,planVersion,lock}:ReviewProps & {
  rows: Comparison[]; drawing: ReviewDocument; planVersion?:number; lock:(value:boolean)=>void;
}) {
  const [future,setFuture] = useState(false);
  const [identify,setIdentify] = useState(false);
  const [shareArea,setShareArea] = useState(false);
  const [note,setNote] = useState('');
  const [taskId,setTaskId] = useState('');
  const [saved,setSaved] = useState('');
  const [error,setError] = useState('');
  const submitting = useRef(false);
  const ids = useRef<{id:string;follow:string} | null>(null);
  const data = project.competitionData!;
  const tasks = data.schedules?.filter(t=>t.status!=='cancelled')??[];
  const task = tasks.find(t=>t.id===taskId);
  const number = drawing.fields.number.value.trim(), version = drawing.fields.version.value.trim();
  const text = rows.map(row=>row.label+' '+statusName[row.status]).join(' · ');
  const area = drawing.fields.area;
  const summary = area.details ? '\nDWG 도형 면적 산출'+(shareArea?' · '+area.value+' ㎡ · '+area.source:' · 수치 비공개') : '';
  const body = '[도면 검토] '+text+(planVersion?' / 공모 기준 v'+planVersion:'')+summary+(note.trim()?'\n'+note.trim():'');
  const reviewedDrawing = identify && (number||version) ? {number,version,url:''} : undefined;
  const duplicate = data.feedback?.find(f=>f.taskId===taskId && f.date===today && f.body===body &&
    (f.reviewedDrawing?.number??'')===(reviewedDrawing?.number??'') && (f.reviewedDrawing?.version??'')===(reviewedDrawing?.version??''));
  const issues = rows.filter(r=>r.status==='issue').map(r=>r.label);
  const allClear = rows.every(r=>r.status==='ok');
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!task || submitting.current || duplicate) return;
    const form = new FormData(event.currentTarget);
    const get = (key:string)=>String(form.get(key)??'').trim();
    const author = get('author');
    if(!author) {setError('검토자 이름을 입력하세요.');return;}
    if(future && (!get('title') || !get('due'))) {setError('보완 업무명과 마감일을 입력하세요.');return;}
    ids.current ??= {id:crypto.randomUUID(),follow:crypto.randomUUID()};
    const pair = ids.current;
    submitting.current=true; setError(''); lock(true);
    try {
      await onActivity(project.id,{type:'drawingReview',planVersion,
        feedback:{id:pair.id,taskId,taskName:task.taskName,date:today,author,body,reviewedDrawing},
        followUp:future?{id:pair.follow,category:'design',taskName:get('title'),status:'planned',endDate:get('due'),assignee:get('assignee')}:undefined});
      setSaved(future?pair.follow:taskId);
    } catch(e) {setError(e instanceof Error?e.message:'저장하지 못했습니다. 연결 상태를 확인하세요.');}
    finally {submitting.current=false;lock(false);}
  }

  if(!tasks.length) return <p>검토를 기록하려면 먼저 <Link href={projectHref(project.id,'schedule')}>업무 목록</Link>에 업무를 등록하세요.</p>;
  if(saved) return <p role="status">검토를 기록했습니다. <Link href={projectHref(project.id,'schedule',saved)}>
    {future?'보완 업무에서 반영본 등록':'업무에서 검토 내역 보기'} →</Link></p>;

  return <details className={s.share}>
    <summary>업무에 기록 · 보완 업무 연결</summary>
    <form className={s.stack} onSubmit={save}>
      <div className={s.grid}>
        <label>연결할 기존 업무<select required value={taskId} onChange={e=>setTaskId(e.target.value)}>
          <option value="">업무 선택</option>
          {tasks.map(t=><option key={t.id} value={t.id}>{t.taskName} · {t.endDate}</option>)}
        </select></label>
        <label>검토자<input name="author" list="lv-members" defaultValue={member} required maxLength={80}/></label>
      </div>
      <label>검토 의견 (선택)<textarea rows={2} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="팀에 공유할 내용만 적어 주세요."/></label>
      {(number||version)&&<label className={s.check}><input type="checkbox" checked={identify} onChange={e=>setIdentify(e.target.checked)}/>검토 도면번호·개정번호도 공유</label>}
      {area.details&&<label className={s.check}><input type="checkbox" checked={shareArea} onChange={e=>setShareArea(e.target.checked)}/>DWG 산출 면적과 단위·도형 수·조회 시각도 공유</label>}
      <div className={s.notes}><strong>업무에 저장될 내용</strong><p style={{whiteSpace:'pre-line'}}>{body}</p>
        {reviewedDrawing&&<p>검토 도면 · {[number,version].filter(Boolean).join(' · ')}</p>}
        <p>프로젝트와 같은 공개 범위로 저장됩니다. 파일과 객체별 원자료는 전송하지 않습니다.</p>
      </div>
      {!allClear&&<label className={s.check}><input type="checkbox" checked={future} onChange={e=>setFuture(e.target.checked)}/>설계작업에 보완 업무도 등록</label>}
      {future&&<>
        <label>보완 업무명<input required name="title" maxLength={160} defaultValue={'도면 검토 · '+(issues.length?issues.join('·')+' 불일치 보완':'미확인 항목 확인')}/></label>
        <div className={s.grid}>
          <label>담당자<input name="assignee" list="lv-members" placeholder="미배정" maxLength={80}/></label>
          <label>마감일<input type="date" name="due" required/></label>
        </div>
      </>}
      {duplicate?<p>이 업무에 오늘 같은 검토가 기록되어 있습니다. <Link href={projectHref(project.id,'schedule',duplicate.followUpTaskId||duplicate.taskId)}>기록 열기 →</Link></p>
        : <div className={s.actions}><button type="submit" className={s.primary} disabled={!task}>{future?'검토 저장 및 업무 등록':'검토 기록 저장'}</button></div>}
      {error&&<p role="alert" className={s.error}>{error}</p>}
    </form>
  </details>;
}
