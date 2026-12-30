'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProjectFile } from '@/lib/project-files';
import { fileRequest, privateBlob } from '@/lib/project-file-client';
import { blankDocument, type ReviewDocument } from '@/lib/drawing-review';
import { areaValue } from '@/lib/submission-check';
import s from './DrawingReview.module.css';

type Listing = { files?:ProjectFile[]; connected?:boolean };
type SourceProps = {
  projectId:string; document:ReviewDocument; isReport?:boolean; compact:boolean;
  initialId?:string; change:(next:ReviewDocument)=>void; locked:boolean;
  loading:(busy:boolean)=>void;
};

const names = {number:'도면번호',version:'개정번호',area:'연면적 (㎡)'};
const groups = {number:'numbers',version:'revisions',area:'areas'} as const;
type Field = keyof typeof names;
function describe(e:unknown) { return e instanceof Error ? e.message : '파일을 열 수 없습니다. 형식과 접근 권한을 확인하세요.'; }

export default function DrawingSource({projectId, document:doc, isReport, compact, initialId, change, locked, loading}:SourceProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController|null>(null);
  const [listing,setListing] = useState<ProjectFile[]>();
  const [selected,setSelected] = useState(initialId??'');
  const [state,setState] = useState('');
  const [error,setError] = useState('');
  const [showPrivate,setShowPrivate] = useState(!!initialId);
  const title = isReport?'설계설명서':'검토 도면';
  const pattern = isReport ? /\.pdf$/i : /\.(pdf|dxf)$/i;
  const keys:Field[] = isReport||compact ? ['area'] : ['number','version','area'];
  const readout = doc.readout;
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if (!showPrivate) return;
    let ignore = false;
    fileRequest<Listing>(projectId).then(result=>{
      if (ignore) return;
      if (result.connected===false) throw new Error('기기를 연결한 후 프로젝트 파일을 선택할 수 있습니다. PC 파일은 바로 열 수 있습니다.');
      if (!Array.isArray(result.files)) throw new Error('프로젝트 파일 목록을 불러오지 못했습니다.');
      const files = result.files.filter(f=>f.projectId===projectId && !f.archived && (isReport?/\.pdf$/i:/\.(pdf|dxf)$/i).test(f.name));
      setListing(files);
      if (initialId && !files.some(f=>f.id===initialId)) setError('지정한 파일을 찾지 못했습니다. 다른 파일을 선택하세요.');
    }).catch(e=>{ if(!ignore) {setError(describe(e));setListing([]);} });
    return ()=>{ignore=true;};
  },[isReport,projectId,showPrivate,initialId]);

  async function read(item:File|ProjectFile) {
    if (locked || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    loading(true); setError(''); setState(item.name+' · 문자 읽는 중…');
    change(blankDocument());
    try {
      if (!pattern.test(item.name)) throw new Error(isReport?'설명서 PDF를 선택하세요.':'PDF 또는 문자 형식의 DXF를 선택하세요. DWG는 ZYXCAD에서 열고 위의 열린 DWG 불러오기를 사용하세요.');
      if (item.size > (/\.pdf$/i.test(item.name)?40:50)*1024*1024) throw new Error('PDF는 40MB, DXF는 50MB까지 읽을 수 있습니다.');
      const remote = 'projectId' in item;
      const file = remote ? new File([await privateBlob(projectId,item.id,controller.signal)],item.name) : item;
      if (file.size!==item.size) throw new Error('파일 크기가 변경됐습니다. 프로젝트 파일을 다시 선택하세요.');
      controller.signal.throwIfAborted();
      const result = /\.dxf$/i.test(item.name)
        ? await (await import('@/lib/drawing-dxf')).readDrawingDxf(file)
        : await (await import('@/lib/drawing-pdf')).readDrawingPdf(file);
      controller.signal.throwIfAborted();
      change({...blankDocument(), name:item.name, readout:result});
    } catch(e) {
      if (!controller.signal.aborted) setError(describe(e));
    } finally {
      if (!controller.signal.aborted) { active.current=null; loading(false); setState(''); }
    }
  }

  function accept(files:FileList) {
    if(locked) return;
    if(files.length!==1){setError('한 번에 파일 한 개를 선택하세요.');return;}
    void read(files[0]);
  }
  return <fieldset className={s.source} disabled={locked} onDragOver={e=>e.preventDefault()}
    onDrop={e=>{e.preventDefault();accept(e.dataTransfer.files);}}>
    <legend>{title}</legend>
    {!doc.cad&&<><input type="file" hidden accept={isReport?'.pdf':'.pdf,.dxf'} aria-label={title+' 파일'} ref={fileInput}
      onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f);}}/>
    <div className={s.actions}>
      <button type="button" onClick={()=>fileInput.current?.click()}>{isReport?'설명서 PDF':'도면 PDF·DXF'} 선택</button>
      <button type="button" aria-expanded={showPrivate} onClick={()=>{setShowPrivate(!showPrivate);setError('');setListing(undefined);}}>프로젝트 파일</button>
      {readout&&<button type="button" onClick={()=>{change(blankDocument());setError('');}}>비우기</button>}
    </div>
    <div className={s.paste} role="group" tabIndex={locked?-1:0} aria-label={title+' 붙여넣기'}
      onPaste={e=>{e.preventDefault();accept(e.clipboardData.files);}}>
      {title} 한 개를 끌어 놓거나 복사 후 여기를 클릭해 Ctrl+V로 붙여넣으세요.
    </div>
    {showPrivate && <div className={s.picker}>
      {!listing?<p>목록 읽는 중…</p>:listing.length?<><select value={selected} aria-label={title+' 프로젝트 파일'} onChange={e=>setSelected(e.target.value)}>
        <option value="">파일 선택</option>{listing.map(f=><option value={f.id} key={f.id}>{f.name} · {f.createdAt.slice(0,10)}</option>)}
      </select><button type="button" disabled={!listing.some(f=>f.id===selected)} onClick={()=>{
        const file=listing.find(f=>f.id===selected);
        if(file) void read(file);
      }}>읽기</button></>:!error&&<p>해당 형식의 파일이 없습니다.</p>}
    </div>}
    </>}
    {state&&<p role="status">{state}</p>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {readout ? <div className={s.notes}>
      <strong>{doc.name}</strong>
      <p>{keys.map(key=>names[key].replace(' (㎡)','')+' '+readout[groups[key]].length+'건').join(' · ')}</p>
      {readout.notes.map((note,i)=><p key={i}>{note}</p>)}
      {!keys.some(key=>readout[groups[key]].length>0)&&<p>문자 후보가 없습니다. 원문에서 직접 확인하세요.</p>}
    </div> : <label>{title} 출처 (직접 입력 시)<input maxLength={160} value={doc.name} placeholder={isReport?'설명서 이름과 쪽수':'도면 이름과 위치'}
      onChange={e=>change({...doc,name:e.target.value})}/></label>}
    {keys.map(key=>{
      const candidates = readout?.[groups[key]] ?? [];
      const field = doc.fields[key];
      if(field.details)return <div key={key} className={s.evidence}>
        <b>도형 산출값 · {field.value} ㎡</b><p>{field.source}</p>
        <p>문자 표기와 대조하거나 직접 입력하려면 위의 산출값 연결을 해제하세요.</p>
      </div>;
      const index = candidates.findIndex(c=>field.text!==undefined && field.text===c.text && field.source===c.source && field.value===String(c.value));
      function pick(i:number) {
        const c = candidates[i];
        change({...doc,fields:{...doc.fields,[key]:c?{value:String(c.value),source:c.source,text:c.text}:{value:'',source:''}}});
      }
      return <div key={key} className={s.field}>
        <label>{names[key]}
          {candidates.length>0 && <select aria-label={title+' '+names[key]+' 후보'} value={index} onChange={e=>pick(Number(e.target.value))}>
            <option value={-1}>원문 후보 {candidates.length}건 중 선택 / 직접 입력</option>
            {candidates.map((c,i)=><option key={i} value={i}>{c.value} · {c.source} · {c.text}</option>)}
          </select>}
        </label>
        {index>=0?<div className={s.evidence}><b>{field.value}{key==='area'?' ㎡':''}</b> · {field.source}<p>{field.text}</p></div>
          : <input aria-label={title+' '+names[key]+' 직접 입력'} value={field.value} inputMode={key==='area'?'decimal':'text'} maxLength={key==='area'?24:key==='version'?32:64}
            placeholder={key==='area'?'㎡ 단위로 입력':'직접 입력'}
            onChange={e=>change({...doc,fields:{...doc.fields,[key]:{value:e.target.value,source:''}}})}/>}
        {readout && index<0 && field.value && <input aria-label={title+' '+names[key]+' 수기 근거'} placeholder="근거 쪽 또는 레이어" maxLength={80} value={field.source}
          onChange={e=>change({...doc,fields:{...doc.fields,[key]:{...field,source:e.target.value}}})}/>}
        {key==='area'&&field.value&&!areaValue(field.value)&&<p className={s.error}>양수와 소수점 이하 네 자리까지 지원합니다. 원문 정밀도를 확인하세요.</p>}
      </div>;
    })}
  </fieldset>;
}
