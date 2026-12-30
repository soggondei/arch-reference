'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import GuidelineImport from './GuidelineImport';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import type { ProjectFile } from '@/lib/project-files';
import type { Reference, ScheduleItem } from '@/lib/types';
import { fileRequest, privateBlob, sendProjectFile } from '@/lib/project-file-client';
import { deadlineLabel, getDeadlineDate } from '@/lib/competition-dates';
import { projectHref } from '@/lib/workspace-navigation';
import { newerSubmissionProject, saveSubmissionPlan } from '@/lib/store';
import { inspectSubmissionPdf } from '@/lib/submission-pdf';
import { unpackSubmissionZip } from '@/lib/submission-zip';
import CodexSync from './CodexSync';
import PcUpload from './PcUpload';
import AmendmentUpload from './AmendmentUpload';
import { kindName } from '@/lib/amendment';
import { evaluateSubmission, newPlan, blankInputs, extension, planError, type SubmissionPlan, type Candidate, type CheckRow } from '@/lib/submission-check';
import SubmissionRules from './SubmissionRules';
import { SubmissionAreaReader } from './DrawingReview';
import s from './SubmissionWorkspace.module.css';

type Props = {
  project:Reference; today:string; member:string; onSaved:(ref:Reference)=>void;
  onCreateTask:(projectId:string,task:ScheduleItem)=>Promise<string>;
};
const steps = ['점검 기준','제출 파일','점검 결과'];
// Restore unsaved rule edits after in-site navigation only. No files or review inputs are cached.
const drafts = new Map<string, SubmissionPlan>();
const labels = {ok:'확인',issue:'보완',unknown:'미확인'};
type Stored = { files?:ProjectFile[]; connected?:boolean };
type Item = Candidate & { privateId?:string; version?:number };
const message = (e:unknown)=>e instanceof Error ? e.message : '작업을 완료하지 못했습니다. 다시 시도하세요.';

function privateFiles(projectId:string) {
  return fileRequest<Stored>(projectId).then(listing=>{
    if (listing.connected===false) return null;
    if (!Array.isArray(listing.files)) throw new Error('프로젝트 파일을 읽을 수 없습니다.');
    return listing.files.filter(f=>f.projectId===projectId && !f.archived);
  });
}

export default function SubmissionWorkspace({project,today,member,onSaved,onCreateTask}:Props) {
  const data=project.competitionData!;
  const guideId=useSearchParams().get('guide')??'';
  const [plan,setPlan]=useState<SubmissionPlan>(()=>drafts.get(project.id)??data.submissionPlan??newPlan());
  const [dirty,setDirty]=useState(()=>drafts.has(project.id));
  const [step,setStep]=useState(plan.confirmed&&plan.rules.length&&!dirty&&!guideId?1:0);
  const [input,setInput]=useState(blankInputs);
  const [files,setFiles]=useState<Item[]>([]);
  const [archive,setArchive]=useState<Item>();
  const [syncFailed,setSyncFailed]=useState(false);
  const [stored,setStored]=useState<ProjectFile[]|null>();
  const remote=stored?.filter(f=>f.stage==='final')??stored;
  const documents=stored?.filter(f=>extension(f.name)==='pdf')??stored;
  const [loadError,setLoadError]=useState(false);
  const [busy,setBusy]=useState('');
  const [pcBusy,setPcBusy]=useState(false);
  const [comparing,setComparing]=useState(false);
  const [guide,setGuide]=useState<{file:File;digest:string}>();
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [needsOnly,setNeedsOnly]=useState(false);
  const [correction,setCorrection]=useState<CheckRow>();
  const head=useRef<HTMLHeadingElement>(null);
  const filePicker=useRef<HTMLInputElement>(null);
  const lock=useRef(false);
  const ctrl=useRef<AbortController|null>(null);
  const stale=(data.submissionPlan?.version??0)!==plan.version;
  const invalid=planError(plan);
  const rows=evaluateSubmission(plan,files,input,archive);
  const needs=rows.filter(r=>r.status!=='ok');
  const unknown=needs.filter(r=>r.status==='unknown').length;
  const deadline=getDeadlineDate(data.submissionDate);
  const heading=deadlineLabel(data.submissionDate);
  const reportKey=project.id;
  const acceptRemote=useEffectEvent((fresh:Reference)=>{
    setSyncFailed(false);
    const next=fresh.competitionData?.submissionPlan;
    if(lock.current || !next || next.version<=plan.version || (fresh.competitionData?.scheduleRevision??0)<(data.scheduleRevision??0))return;
    onSaved(fresh);
    if(dirty)return;
    setPlan(next);setStep(0);clearChecks();setError('');
    setNotice('새 공유 기준 v'+next.version+'을 불러왔습니다. 근거를 대조한 다음 다시 점검하세요.');
  });
  const version=data.submissionPlan?.version??0;
  useEffect(()=>{
    let active=true, reading=false;
    async function refresh(){
      if(!active || document.hidden || reading || lock.current)return;
      reading=true;
      try{
        const fresh=await newerSubmissionProject(reportKey,version);
        if(active){setSyncFailed(false);if(fresh)acceptRemote(fresh);}
      }catch{if(active)setSyncFailed(true);}
      finally{reading=false;}
    }
    const timer=window.setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    void refresh();
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[reportKey,version]);
  useEffect(()=>{
    const ac=new AbortController(); ctrl.current=ac;
    privateFiles(reportKey).then(v=>{if(!ac.signal.aborted)setStored(v);})
      .catch(()=>{if(!ac.signal.aborted)setLoadError(true);});
    return ()=>ac.abort();
  },[reportKey]);
  useEffect(()=>{
    if(!dirty)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);

  function change(next:SubmissionPlan) {
    drafts.set(project.id,next);
    setPlan(next);setDirty(true);setNotice('');setError('');setInput(blankInputs());setCorrection(undefined);
  }
  function run(label:string,job:()=>Promise<void>) {
    if(lock.current)return;
    lock.current=true;setBusy(label);setError('');setNotice('');
    void job().catch(e=>setError(message(e))).finally(()=>{lock.current=false;setBusy('');});
  }
  function move(n:number) {
    if(n>0 && invalid){setStep(0);setError(invalid);return;}
    const originals=archive?[archive]:files;
    if(n===2 && originals.some(f=>f.privateId)){
      run('최종 결과물 변경 확인 중',async()=>{
        const current=await privateFiles(project.id);
        setStored(current);
        const list=current?.filter(f=>f.stage==='final');
        if(!list || originals.some(f=>f.privateId && !list.some(v=>v.id===f.privateId && v.version===f.version && v.name===f.name && v.size===f.size))){
          setStep(1);setFiles(prev=>archive?[]:prev.filter(f=>!f.privateId));setArchive(undefined);clearChecks();
          throw new Error('최종 결과물이 변경되었거나 권한을 확인할 수 없습니다. 비공개 파일을 다시 선택하세요.');
        }
        showStep(n);
      });
      return;
    }
    showStep(n);
  }
  function showStep(n:number) {
    setError('');setNotice('');setNeedsOnly(false);setCorrection(undefined);setStep(n);
    requestAnimationFrame(()=>{
      const node=head.current;
      if(!node)return;
      node.focus({preventScroll:true});
      if(node.getBoundingClientRect().top<105)node.scrollIntoView({block:'start'});
    });
  }
  function save() {
    if(invalid){setError(invalid);return;}
    run('기준 저장 중',async()=>{
      const updated=await saveSubmissionPlan(project.id,plan);
      drafts.delete(project.id);
      onSaved(updated);setPlan(updated.competitionData!.submissionPlan!);setDirty(false);
      setNotice('프로젝트 공통 기준을 저장했습니다. 파일과 점검 결과는 공유되지 않습니다.');
    });
  }
  function clearChecks() {
    setInput(blankInputs());setCorrection(undefined);setNotice('');
  }
  function remove(id:string) {
    if(archive){setFiles([]);setArchive(undefined);clearChecks();return;}
    setFiles(prev=>prev.filter(f=>f.id!==id));clearChecks();setError('');
  }
  function inspect(batch:(File|ProjectFile)[]) {
    if(!batch.length||lock.current) return;
    const zip=plan.archive&&batch.find(f=>extension(f.name)==='zip');
    if(zip&&batch.length!==1){setError('ZIP 1개만 선택하거나 압축 전 파일만 선택하세요.');return;}
    if(!zip&&!archive&&files.length+batch.length>100){setError('한 번에 최대 100개까지 점검할 수 있습니다.');return;}
    const item=(f:File|ProjectFile)=>({id:crypto.randomUUID(),name:f.name,size:f.size,
      ...('projectId' in f?{privateId:f.id,version:f.version}:{})});
    clearChecks();
    run('파일 확인 중',async()=>{
      if(zip || archive){setFiles([]);setArchive(undefined);}
      if(zip){
        const source='projectId' in zip ? new File([await privateBlob(project.id,zip.id,ctrl.current?.signal)],zip.name) : zip;
        if(source.size!==zip.size)throw new Error('ZIP 크기가 달라졌습니다. 다시 선택하세요.');
        batch=await unpackSubmissionZip(source);
        setArchive(item(zip));
      }
      const entries=batch.map(f=>({...item(f),pending:true}));
      setFiles(prev=>zip||archive?entries:[...prev,...entries]);
      for(let i=0;i<entries.length;i++) {
        if(ctrl.current?.signal.aborted)return;
        const entry:Item={...entries[i],pending:false};
        const file=batch[i];
        try {
          if(extension(file.name)==='pdf') {
            const blob='projectId' in file ? await privateBlob(project.id,file.id,ctrl.current?.signal) : file;
            if(blob.size!==file.size)throw new Error('원본 크기가 달라졌습니다. 파일을 다시 선택하세요.');
            Object.assign(entry,await inspectSubmissionPdf(blob));
          }
        } catch(e){entry.error=message(e);}
        setFiles(prev=>prev.map(f=>f.id===entry.id?entry:f));
      }
    });
  }
  function mapping(row:CheckRow,id:string){
    if(!row.rule)return;
    setInput({...input,selected:{...input.selected,[row.rule.id]:id},verified:{}});
    setCorrection(undefined);setNotice('');
  }
  function report() {
    const lines=['공모 제출물 점검표',project.title,'점검 시각 · '+new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST',
      '제출 마감 · '+(heading||'미입력'),'근거 · '+plan.basis,
      '기준 · '+(dirty?'저장 전':('v'+plan.version))+' / '+(plan.confirmed?'확정':'미확정'),
      '보완 '+(needs.length-unknown)+'건 · 미확인 '+unknown+'건 · 확인 '+(rows.length-needs.length)+'건',''];
    for(const entry of plan.amendments??[]){
      lines.push(kindName[entry.kind]+' · '+entry.issued);
      for(const c of entry.changes)lines.push(c.label+' · '+c.before+' → '+c.after+' · '+c.page+'쪽');
    }
    for(const r of rows){
      lines.push('['+labels[r.status]+'] '+r.title+' · '+r.detail);
      const a=r.rule;
      if(a)lines.push('기준 · '+[a.formats,a.filename,a.maxPages&&('최대 '+a.maxPages+'쪽'),a.a3Landscape&&'A3 가로',a.drawing,a.revision,a.source,a.manual].filter(Boolean).join(' / '));
      if(r.file)lines.push('파일 · '+r.file.name+' / '+r.file.size+' B'+(r.file.pages?' / '+r.file.pages+'쪽':''));
      if(a?.manual)lines.push('직접 확인 · '+(input.verified[a.id]?'확인함':'미확인'));
      lines.push('');
    }
    if(plan.codex)lines.push((plan.amendments?.length?'최초 분석 메모 (추가 문서 반영 전) · ':'지침 검토 메모 · ')+plan.codex.note);
    if(plan.area)lines.push('도면 · '+input.drawingSource+' / '+input.drawingArea+'㎡','설명서 · '+input.reportSource+' / '+input.reportArea+'㎡');
    lines.push('선택한 파일과 입력한 기준에 대한 시점별 기록입니다. 원본 변경 시 다시 점검하세요. 제출 여부는 담당자가 결정합니다.');
    return new File(['\uFEFF'+lines.join('\r\n')],'제출물점검_'+today+'_'+crypto.randomUUID().slice(0,8)+'.txt',{type:'text/plain;charset=utf-8'});
  }
  function download(){
    const f=report(), href=URL.createObjectURL(f);
    const a=document.createElement('a');a.href=href;a.download=f.name;a.click();
    setTimeout(()=>URL.revokeObjectURL(href),30000);
  }
  function storeReport(){
    run('기록 저장 중',async()=>{
      const id=crypto.randomUUID();
      await sendProjectFile(project.id,{id,file:report(),stage:'process',kind:'document',taskId:null});
      await fileRequest(project.id,{action:'finish',id});
      setNotice('내 프로젝트 파일의 과정 자료에 점검표를 새 기록으로 저장했습니다.');
    });
  }
  function followUp(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const taskName=String(form.get('taskName')??'').trim();
    if(!taskName){setError('보완 업무 이름을 입력하세요.');return;}
    if(!correction)return;
    const assignee=String(form.get('assignee')??'').trim();
    if(!assignee){setError('담당자를 입력하세요.');return;}
    run('업무 등록 중',async()=>{
      await onCreateTask(project.id,{id:crypto.randomUUID(),submissionCheckId:correction.key,taskName,category:'design',status:'planned',
        endDate:String(form.get('endDate')),assignee});
      setCorrection(undefined);setNotice('프로젝트 일정과 담당자 업무에 반영했습니다.');
    });
  }
  const available=remote?.filter(f=>!files.some(x=>x.privateId===f.id))??[];
  const issueTitle=(r:CheckRow)=>('제출 보완 · '+r.title+(r.rule?.drawing?' '+r.rule.drawing:'')).slice(0,180);
  return <section aria-label="공모 제출물 점검" className={s.shell}>
    <div className={s.row}>
      <h2 ref={head} tabIndex={-1} style={{scrollMarginTop:112}}>공모 제출물 점검</h2>
      <span>제출 마감 · {heading||'미입력'}</span>
    </div>
    <div className={s.steps} aria-label="점검 순서">{steps.map((name,i)=>
      <button type="button" key={name} aria-current={i===step?'step':undefined} disabled={!!busy||pcBusy} onClick={()=>move(i)}>
        <small>0{i+1}</small>{name}<b>{i===0?plan.rules.length:i===1?files.length:!invalid&&files.length?needs.length+'건':''}</b>
      </button>)}</div>
    <div className={s.context}>
      <span>{dirty?'저장 전 기준':plan.version?'공유 기준 v'+plan.version:'새 점검 기준'} · {plan.confirmed?'확정':'미확정'}</span>
      {step!==0 && <span>{plan.basis}</span>}
    </div>
    {stale && <p role="alert" className={s.error}>공유 기준이 변경되었습니다. 최신 기준을 불러와 다시 점검하세요.
      <button type="button" onClick={()=>{if(!dirty||window.confirm('수정 중인 기준을 버리고 최신 기준을 불러올까요?')){
        drafts.delete(project.id);setPlan(data.submissionPlan??newPlan());setDirty(false);clearChecks();move(0);
      }}}>최신 기준 불러오기</button></p>}
    {step===0&&<PcUpload project={project} plan={plan} disabled={!!busy||stale||comparing} dirty={dirty} guideId={guideId} documents={documents}
      remember={(file,digest)=>setGuide({file,digest})}
      bind={active=>{lock.current=active;setPcBusy(active);}}
      saved={updated=>{onSaved(updated);setPlan(updated.competitionData!.submissionPlan!);clearChecks();setError('');}}/>}
    {step===0&&!!plan.version&&<AmendmentUpload project={project} plan={plan} disabled={!!busy||stale||pcBusy} dirty={dirty}
      original={guide?.digest===plan.codex?.pc?.digest?guide?.file:undefined}
      setOriginal={file=>setGuide(file&&plan.codex?.pc?{file,digest:plan.codex.pc.digest}:undefined)}
      bind={active=>{lock.current=active;setComparing(active);setPcBusy(active);}}
      saved={updated=>{onSaved(updated);setPlan(updated.competitionData!.submissionPlan!);clearChecks();setError('');}}
      stage={change}/>}
    <fieldset className={s.body} disabled={!!busy || stale || pcBusy} style={step===0?{marginTop:'1rem'}:undefined}>
      {step===0 && <>
        <CodexSync project={project} plan={plan} syncFailed={syncFailed}/>
        <GuidelineImport projectId={project.id} guideId={guideId} plan={plan} change={change} documents={documents}/>
        <SubmissionRules data={data} plan={plan} change={change}/>
        <p>저장한 기준은 공모 정보와 같은 범위로 공개됩니다. 개인정보와 비공개 자료는 입력하지 마세요. 개별 파일·측정값은 공유하지 않습니다.</p>
        <div className={s.buttons}><button type="button" disabled={!dirty} onClick={save}>공유 기준 저장</button>
          {dirty && <button type="button" onClick={()=>{
            if(!window.confirm('공유하지 않은 수정 내용을 버릴까요?'))return;
            drafts.delete(project.id);setPlan(data.submissionPlan??newPlan());setDirty(false);clearChecks();setError('');
          }}>수정 취소</button>}
          <button type="button" className={s.primary} onClick={()=>move(1)}>제출 파일 선택 →</button></div>
      </>}
      {step===1 && <>
        <div className={s.drop} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();inspect(Array.from(e.dataTransfer.files));}}>
          <strong>{plan.archive?'최종 ZIP 1개 또는 압축 전 파일을 선택하세요':'제출 파일을 끌어 놓거나 선택하세요'}</strong>
          {plan.archive&&<p>ZIP을 선택하면 기존 목록을 대체합니다. 내부 파일과 압축 전 파일을 섞을 수 없습니다. ZIP 점검 한도 50MB, 해제 후 총 100MB.</p>}
          <p>파일은 브라우저에서 검사하며 서버에 올리지 않습니다. PDF는 파일당 50MB까지 쪽수를 읽습니다.</p>
          <input hidden multiple type="file" ref={filePicker} aria-label="로컬 제출 파일" onChange={e=>{inspect(Array.from(e.target.files??[])); e.currentTarget.value='';}}/>
          <div className={s.buttons}><button type="button" onClick={()=>filePicker.current?.click()}>내 기기에서 선택</button>
            {!!available.length && (!plan.archive?<button type="button" onClick={()=>inspect(available)}>내 최종 결과물 {available.length}개 불러오기</button>:<>
              {available.filter(f=>extension(f.name)==='zip').map(f=><button key={f.id} type="button" onClick={()=>inspect([f])}>{f.name} 불러오기</button>)}
              {available.some(f=>extension(f.name)!=='zip')&&<button type="button" onClick={()=>inspect(available.filter(f=>extension(f.name)!=='zip'))}>압축 전 결과물 불러오기</button>}
            </>)}
          </div>
        </div>
        {remote===null?<p>기기 연결 없이 로컬 파일을 점검할 수 있습니다. <Link href="/attendance">비공개 파일 기기 연결</Link></p>:
          loadError?<p>비공개 파일 목록을 열지 못했습니다. 내 기기에서 파일을 선택하세요.</p>:
          <p><Link href={projectHref(project.id,'files')}>프로젝트 파일</Link>의 ‘최종 결과물’도 점검할 수 있습니다. {remote?'현재 '+remote.length+'개':'목록 확인 중…'}</p>}
        {!!files.length && <div>
          {archive&&<p>ZIP · {archive.name} · {archive.size.toLocaleString('ko-KR')} B</p>}
          <div className={s.row}><strong>점검 파일 {files.length}개</strong><button type="button" className={s.textButton} onClick={()=>{setFiles([]);setArchive(undefined);clearChecks();}}>선택 초기화</button></div>
          <ul>{files.map(f=><li key={f.id} className={s.file}>
            <div><strong>{f.name}</strong><p>{f.privateId?'내 최종 결과물':'기기 파일'} · {f.size.toLocaleString('ko-KR')} B
              {f.pending?' · 확인 중':f.pages?' · '+f.pages+'쪽':''}</p>{f.error && <p className={s.error}>{f.error}</p>}</div>
            {!archive&&<button type="button" aria-label={f.name+' 제외'} onClick={()=>remove(f.id)}>제외</button>}
          </li>)}</ul>
          <p>파일을 추가하거나 제외하면 직접 확인과 연결, 연면적 입력을 초기화합니다. 원본은 그대로 유지됩니다.</p>
        </div>}
        {plan.area && <div className={s.stack}>
          <h3>연면적 대조</h3>
          <p>두 자료에서 같은 기준으로 산정한 연면적을 가져오거나 직접 입력하세요. <Link href={projectHref(project.id,'drawings')} target="_blank" rel="noopener">도면번호·개정번호도 검토하기 ↗</Link></p>
          <SubmissionAreaReader project={project} onUseArea={values=>setInput(prev=>({...prev,...values}))}
            onClearArea={old=>setInput(prev=>prev.drawingArea===old.drawingArea && prev.reportArea===old.reportArea &&
              prev.drawingSource===old.drawingSource && prev.reportSource===old.reportSource
                ? {...prev,drawingArea:'',reportArea:'',drawingSource:'',reportSource:''} : prev)}/>
          {(['drawing','report'] as const).map(k=>{
            const label=k==='drawing'?'도면':'설명서';
            return <div key={k} className={s.pair}>
              <label>{label} 출처<input maxLength={600} placeholder={k==='drawing'?'A-101 · R2':'설계설명서 3쪽'} value={input[k==='drawing'?'drawingSource':'reportSource']} onChange={e=>setInput({...input,[k+'Source']:e.target.value})}/></label>
              <label>{label} 연면적 (㎡)<input maxLength={24} inputMode="decimal" value={input[k==='drawing'?'drawingArea':'reportArea']} onChange={e=>setInput({...input,[k+'Area']:e.target.value})}/></label>
            </div>;
          })}
        </div>}
        <div className={s.buttons}><button type="button" onClick={()=>move(0)}>기준 수정</button>
          <button type="button" className={s.primary} onClick={()=>move(2)}>제출물 점검하기 →</button></div>
      </>}
      {step===2 && <>
        <div className={s.summary} data-clear={needs.length===0} role="status">
          <strong>{needs.length?'재확인 '+needs.length+'건':'등록 기준 모두 확인'}</strong>
          <span>보완 {needs.length-unknown} · 미확인 {unknown} · 확인 {rows.length-needs.length}</span>
        </div>
        <p>파일명·확장자와 PDF 쪽수{plan.rules.some(r=>r.a3Landscape)?'·A3 가로 규격':''}{plan.archive?' 및 ZIP 구성':''}를 검사합니다. 이미지 내용과 서명은 직접 확인하세요. 도면 버전은 파일명, 연면적은 입력한 값 기준입니다.</p>
        {!!plan.amendments?.length&&<details className={s.more}>
          <summary>추가 문서 대조 이력 · {plan.amendments.length}건</summary>
          {plan.amendments.slice().reverse().map(entry=><div key={entry.digest}>
            <strong>{kindName[entry.kind]} · {entry.issued}</strong>
            {entry.changes.length?entry.changes.map((c,i)=><p key={i}>{c.label} · {c.before} → {c.after} · 근거 {c.page}쪽</p>):<p>제출 기준 변경 없음</p>}
          </div>)}
        </details>}
        {plan.codex && (plan.amendments?.length?<details className={s.more}>
          <summary>최초 분석 메모 · 추가 문서 반영 전</summary>
          <p style={{whiteSpace:'pre-line'}}>{plan.codex.note}</p>
        </details>:<p style={{whiteSpace:'pre-line'}}>{plan.codex.note}</p>)}
        <div className={s.row}>
          <label className={s.check}><input type="checkbox" checked={needsOnly} onChange={e=>setNeedsOnly(e.target.checked)}/>재확인만 보기</label>
          <button type="button" className={s.textButton} onClick={()=>move(1)}>파일·면적 변경 후 재점검</button>
        </div>
        {needsOnly && !needs.length && <p>재확인할 항목이 없습니다.</p>}
        {(needsOnly?needs:rows).map(r=>{
          const item=r.rule;
          const task=data.schedules?.find(t=>t.submissionCheckId===r.key && !['done','cancelled'].includes(t.status));
          return <div className={s.result} key={r.key}>
            <div className={s.row}><h3>{r.title}</h3><span data-status={r.status} className={s.tag}>{labels[r.status]}</span></div>
            {item && <p>{[item.source,item.formats,item.filename,item.maxPages&&('최대 '+item.maxPages+'쪽'),item.a3Landscape&&'A3 가로',item.drawing,item.revision].filter(Boolean).join(' · ')}</p>}
            <strong>{r.detail}</strong>
            {r.file && <p>{r.file.name}</p>}
            {r.key==='area' && <p>도면 {input.drawingArea||'미입력'} ({input.drawingSource||'출처 없음'}) · 설명서 {input.reportArea||'미입력'} ({input.reportSource||'출처 없음'})</p>}
            {item && files.length>0 && <select aria-label={r.title+' 파일 연결'} value={input.selected[item.id]??''} onChange={e=>mapping(r,e.target.value)}>
              <option value="">자동 연결 · {input.selected[item.id]?'자동으로 되돌리기':r.file?.name||'대상 직접 선택'}</option>
              {files.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
            </select>}
            {item?.manual && <label className={s.check}><input type="checkbox" disabled={!r.file} checked={!!input.verified[item.id]} onChange={e=>setInput({...input,verified:{...input.verified,[item.id]:e.target.checked}})}/>직접 확인 · {item.manual}</label>}
            {r.status!=='ok' && (task?<Link href={projectHref(project.id,'schedule',task.id)}>등록된 보완 업무 열기 →</Link>:
              <button type="button" className={s.textButton} onClick={()=>{setCorrection(r);setError('');setNotice('');}}>+ 보완 업무 배정</button>)}
            {correction?.key===r.key && r.status!=='ok' && <form onSubmit={followUp} className={s.stack}>
              <label>공유할 업무명<input name="taskName" maxLength={180} required defaultValue={issueTitle(r)}/></label>
              <div className={s.pair}>
                <label>담당자<input list="lv-members" name="assignee" maxLength={80} required defaultValue={member||data.pm||''}/></label>
                <label>마감일<input name="endDate" type="date" required defaultValue={deadline && deadline>=today?deadline:today}/></label>
              </div>
              <p>업무명·담당자·마감일만 프로젝트 일정에 공유합니다.</p>
              <div className={s.buttons}><button type="button" onClick={()=>setCorrection(undefined)}>취소</button><button type="submit" className={s.primary}>일정에 등록</button></div>
            </form>}
          </div>;
        })}
        <div className={s.buttons}>
          <button type="button" className={s.primary} onClick={download}>점검표 내려받기</button>
          {remote && <button type="button" onClick={storeReport}>내 비공개 파일에 저장</button>}
          <Link href={projectHref(project.id,'schedule')}>업무 목록 →</Link>
        </div>
        <p>파일명과 입력값이 포함된 점검표입니다. 파일을 변경하면 새 파일을 선택해 다시 점검하세요. 페이지를 떠나면 선택한 파일과 점검 결과는 사라집니다.</p>
      </>}
    </fieldset>
    {error && <p role="alert" className={s.error}>{error}</p>}
    {(busy||notice) && <p role="status" className={s.notice}>{busy||notice}</p>}
  </section>;
}
