'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {isRevisionFile,preferredLispFiles,readLispFiles,readLispModel,lispCsv,type LispSummary} from '@/lib/cad-lisp-sync';
import {generalCsv,isGeneral,readGeneral,referenceNames,referenceRoles,resolutionNames,roomMethods,type GeneralSummary} from '@/lib/cad-general';
import {readGeneralRevision,StaleGeneralReport} from '@/lib/cad-general-revision';
import GeneralRevision from './GeneralRevision';
import s from './CadLispSync.module.css';

const commands=[
  ['LVAREA','실별 면적 계산'],['LVROOM','실명·면적 표기'],['LVWIN','창·문·미분류 집계','외창·출입문 집계'],
  ['LVCLEAN','중복 객체 점검','중복 객체 점검 및 선택 정리'],['LVCOMPARE','인식한 객체 강조','06-9 변경 부위 확대·강조'],
  ['LVTABLE','면적·창호표 작성'],['LVSYNC','사이트 대조용 수량 갱신'],
];
const roles={room:'실명',wall:'벽체',boundary:'실 경계',window:'창',door:'문',unknown:'미분류'};
const number=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:6});
const time=(at:string)=>new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
function save(csv:string,name:string){
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function RoomPlan({rooms}:{rooms:GeneralSummary['rooms']}){
  const points=rooms.flatMap(room=>room.ring);
  if(!points.length)return null;
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const left=Math.min(...xs),top=Math.max(...ys);
  const width=Math.max(...xs)-left,height=top-Math.min(...ys);
  if(!(width>0&&height>0))return null;
  // Retain model-space proportions and flip Y once, leaving the text upright.
  const scale=Math.min(460/width,220/height);
  return <figure className={s.preview}>
    <svg role="img" aria-label="인식한 실의 경계와 면적표 번호" viewBox="0 0 480 240">
      <g transform={`translate(${240-width*scale/2} ${120-height*scale/2})`}>
        {rooms.map(({name,area,ring,method,trace},i)=>{
          const xy=ring.map(([x,y])=>[(x-left)*scale,(top-y)*scale]);
          const x=xy.map(p=>p[0]),y=xy.map(p=>p[1]);
          const w=Math.max(...x)-Math.min(...x),h=Math.max(...y)-Math.min(...y);
          return <g key={trace}>
            <polygon className={method==='closed'?s.closed:s.inferred} points={xy.map(p=>p.join(',')).join(' ')}>
              <title>{i+1}. {name} · {number(area)}㎡</title>
            </polygon>
            {w>24&&h>16&&<text x={Math.min(...x)+w/2} y={Math.min(...y)+h/2} textAnchor="middle" dy=".35em">{i+1}</text>}
          </g>;
        })}
      </g>
    </svg>
    <figcaption>실 경계 위치도 · 면적표 순서로 번호 표시<br/>실선은 폐합 경계, 점선은 벽체 추정 경계입니다.</figcaption>
  </figure>;
}

function ResultTable({title,columns,data}:{title:string;columns:string[];data:string[][]}){
  const [all,setAll]=useState(false);
  const limit=100;
  return <div className={s.tableBlock}>
    <h4>{title} · {number(data.length)}건</h4>
    {data.length?<div className={s.scroll}>
      <table aria-label={title}>
        <thead><tr>{columns.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead>
        <tbody>{(all?data:data.slice(0,limit)).map((cells,i)=><tr key={i}>
          {cells.map((v,j)=><td key={j}>{v}</td>)}
        </tr>)}</tbody>
      </table>
    </div>:<p>대조할 수 있는 항목이 없습니다.</p>}
    {!all&&data.length>limit&&<button type="button" onClick={()=>setAll(true)}>나머지 {number(data.length-limit)}건 보기</button>}
  </div>;
}

function GeneralResults({row}:{row:GeneralSummary}){
  const ext=row.extension,adv=ext?.advanced;
  const origin=new Map(ext?.references.map(r=>[r.handle,referenceNames[r.source]+' #'+r.path]));
  return <div className={s.card} aria-label="일반 DWG 인식 결과" role="region">
    <div className={s.head}><b>{row.name}</b><small>{time(row.readAt)} KST</small></div>
    <dl className={s.metrics}>
      <div><dt>면적 산출</dt><dd>{number(row.rooms.length)}실</dd></div>
      <div><dt>실명 대조 보류</dt><dd>{number(row.unmatched)}건</dd></div>
      <div><dt>벽체 객체</dt><dd>{number(row.walls)}개</dd></div>
      <div><dt>창</dt><dd>{row.windows?number(row.windows)+'개소':'미검출'}</dd></div>
      <div><dt>문</dt><dd>{row.doors?number(row.doors)+'개소':'미검출'}</dd></div>
      <div><dt>창호 미분류</dt><dd>{number(row.unknown)}개소</dd></div>
    </dl>
    {ext&&<div className={s.coverage}>
      <span>블록 {number(ext.blocks)}개 · 외부참조 {number(ext.xrefs)}개 · 곡선 {number(ext.curves)}개 · 경사선 {number(ext.slopes)}개 · 인식 보류 {number(ext.skipped)}건</span>
      {adv&&<span>자유곡선 {number(adv.splines)}개 · 배열 {number(adv.arrays)}개 ({number(adv.cells)}요소) · 잘림 경계 {number(adv.clips)}개
        {(adv.hidden>0||adv.partial>0)&&<> · 숨김 {number(adv.hidden)}개 · 부분·판정 보류 {number(adv.partial)}개</>}</span>}
    </div>}
    {!adv&&<p>{ext?'06-12':'06-11'} 기록입니다. 자유곡선과 배열, 잘린 외부참조를 검토하려면 06-13 리습으로 LVSYNC를 실행하세요.</p>}
    {!!row.rooms.length&&<strong>인식한 실의 면적 합계 {number(row.totalArea)}㎡{ext?.curves||adv?.splines?' · 곡선 근사 적용':''}</strong>}
    <p>모형 전체에서 인식한 후보입니다. 같은 평면이 여러 곳에 있으면 중복될 수 있어 층별 합계와 확정 물량은 보류합니다.</p>
    {(row.unverified.length>0||row.warnings.length>0)&&<div className={s.notice}>
      <strong>추가 확인 필요</strong>
      {row.warnings.map((message,i)=><p key={i}>{message}</p>)}
      {!!row.unverified.length&&<details><summary>형상 미대조 객체 번호</summary>
        <p>{row.unverified.map(h=>'#'+h).join(' · ')}</p>
      </details>}
    </div>}
    {adv&&adv.resolutions.length>0&&<div className={s.resolution}>
      <ResultTable title="외부참조 연결 결과" columns={['파일명','삽입 객체','처리 결과']}
        data={adv.resolutions.map(r=>[r.file,'#'+r.root,resolutionNames[r.status]])}/>
      <p>다시 로드·연결 {number(adv.reloaded)}건 · 미연결 {number(adv.missing)}건 · 후보 중복 {number(adv.ambiguous)}건</p>
    </div>}
    <div className={s.results}>
      <RoomPlan rooms={row.rooms}/>
      <ResultTable title="실별 면적" columns={['실명','산출 기준','면적(㎡)']}
        data={row.rooms.map((r,i)=>[(i+1)+'. '+r.name+(origin.has(r.label)?' · '+origin.get(r.label):''),roomMethods[r.method],number(r.area)])}/>
    </div>
    <div className={s.results}>
      <ResultTable title="도면층별 인식" columns={['도면층','역할','객체 수']}
        data={row.layers.map(l=>[l.name,l.kind==='window'?'창호 객체':roles[l.kind],number(l.count)])}/>
      <ResultTable title="창호 상세" columns={['객체 번호','구분','폭(mm)']}
        data={row.openings.map(o=>[o.handles.map(h=>origin.get(h)??'#'+h).join(' · '),roles[o.kind],o.width>0?number(o.width):'보류'])}/>
    </div>
    {ext&&ext.references.length>0&&<details className={s.references}>
      <summary>변환 객체의 원본 경로 {number(ext.references.length)}건</summary>
      <p>객체 번호는 모형의 삽입 객체부터 내부 객체까지 순서대로 표시합니다.</p>
      <ResultTable title="원본 대조 근거" columns={['출처와 객체 경로','도면층','역할','변환 번호']}
        data={ext.references.map(r=>[referenceNames[r.source]+' #'+r.path,r.layer,referenceRoles[r.role],'#'+r.handle])}/>
    </details>}
    <small>LVSYNC #{row.handle}　·　갱신 번호 {row.token}</small>
  </div>;
}

export default function CadLispSync(){
  const [files,setFiles]=useState<string[]>([]),[chosen,pick]=useState(['','']);
  const [single,setSingle]=useState(''),[mode,setMode]=useState<'general'|'revision'|null>(null);
  const [suggested,setSuggested]=useState<'general'|'revision'>('general');
  const general=(mode??suggested)==='general';
  const selected=general?single:chosen[0];
  const [report,setReport]=useState<GeneralSummary|null>(null);
  const [rows,setRows]=useState<LispSummary[]>([]);
  const [busy,setBusy]=useState(false),[watch,setWatch]=useState(false);
  const [status,show]=useState(''),[error,fail]=useState('');
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);

  const run=useCallback(async(op:'list'|'check')=>{
    if(current.current)return;
    const task=new AbortController();
    current.current=task;setBusy(true);setRows([]);setReport(null);fail('');
    show(op==='list'?'열린 도면을 찾고 있습니다.':'리습 수량을 대조합니다.');
    try{
      const {cadDocuments,cadScan}=await import('@/lib/cad-client');
      task.signal.throwIfAborted();
      if(op==='list'){
        setWatch(false);setFiles([]);pick(['','']);setSingle('');
        const listing=await cadDocuments(task.signal);
        task.signal.throwIfAborted();
        if(!listing.documents.length)throw new Error('ZYXCAD에서 대조할 DWG를 열어 주세요.');
        const names=listing.documents.map(d=>d.name);
        const active=listing.active||(names.length===1?names[0]:'');
        const next=isRevisionFile(active)?'revision':'general';
        setFiles(names);pick(preferredLispFiles(listing));setSuggested(next);
        setSingle(next==='general'?active:(names.find(n=>!isRevisionFile(n))??''));
        show((mode??next)==='general'?'LVSYNC를 실행한 도면 한 개를 선택하세요.':'도면을 확인하세요. 한 안만 보려면 두 번째 선택을 비우세요.');
      }else if(general){
        const drawing=await readLispModel(single,cadScan,task.signal,show);
        if(!isGeneral(drawing)&&drawing.texts.some(t=>t.layer.toUpperCase()==='LV610-SYNC'))
          throw new Error('06-10 표식이 있습니다. 수정 사본은 06-10 모드에서 대조하고 일반 도면은 최신 리습으로 LVSYNC를 실행하세요.');
        const result=readGeneral(drawing);
        setReport(result);show('LVSYNC 대조 완료 · 일반 설계 DWG의 인식 결과를 확인하세요.');
      }else{
        const items=await readLispFiles(chosen.filter(Boolean),cadScan,task.signal,show);
        task.signal.throwIfAborted();
        setRows(items);show('LVSYNC 대조 완료 · '+items.length+'개 도면의 실별 면적과 창호 수량이 일치합니다.');
      }
    }catch(e){
      if(task.signal.aborted)show(document.hidden?'자동 갱신을 잠시 멈췄습니다.':'대조를 취소했습니다.');
      else{
        show('');setWatch(false);
        fail(e instanceof Error?e.message:'리습 수량 대조에 실패했습니다.');
      }
    }finally{current.current=null;setBusy(false);}
  },[chosen,mode,general,single]);
  // Schedule after each completed read, so slow CAD scans never overlap.
  useEffect(()=>{
    if(!watch)return;
    let timer:number|undefined;
    function schedule(){
      window.clearTimeout(timer);
      if(document.hidden)current.current?.abort();
      else if(!busy)timer=window.setTimeout(()=>{if(!document.hidden)void run('check');},30000);
    }
    schedule();document.addEventListener('visibilitychange',schedule);
    return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
  },[watch,busy,run]);

  async function compare(base:string,wcs:boolean){
    if(!report||watch||current.current)return null;
    const task=new AbortController();
    current.current=task;setBusy(true);fail('');show('두 도면의 동기화 기록을 확인합니다.');
    try{
      const {cadScan}=await import('@/lib/cad-client');
      const diff=await readGeneralRevision(base,report,wcs,cadScan,task.signal,show);
      show('개정 비교 완료 · 실별 면적과 창호 변화를 확인하세요.');
      return diff;
    }catch(e){
      show(task.signal.aborted?'개정 비교를 취소했습니다.':'');
      if(e instanceof StaleGeneralReport)setReport(null);
      if(!task.signal.aborted)fail(e instanceof Error?e.message:'개정 비교를 완료하지 못했습니다.');
      return null;
    }finally{current.current=null;setBusy(false);}
  }

  function reset(){
    setWatch(false);setRows([]);setReport(null);show('');fail('');
  }
  function choose(i:number,value:string){
    if(general)setSingle(value);
    else pick(chosen.map((file,j)=>i===j?value:file));
    reset();
  }
  return <section id="cad-lisp-sync" className={s.panel} aria-label="ZYXCAD 리습 연동">
    <div className={s.head}>
      <h3>ZYXCAD 리습 연동</h3>
      <button type="button" disabled={busy} onClick={()=>void run('list')}>리습 도면 불러오기</button>
    </div>
    <div className={s.modes} role="group" aria-label="도면 유형">
      <button type="button" disabled={busy} aria-pressed={general} onClick={()=>{setMode('general');if(!general)reset();}}>06-13 일반 설계 DWG</button>
      <button type="button" disabled={busy} aria-pressed={!general} onClick={()=>{setMode('revision');if(general)reset();}}>06-10 수정 사본</button>
    </div>
    {general?<p>ZYXCAD에서 작업 사본을 열고 <b>모형 탭(mm)</b>에서 <b>LVSYNC</b>를 실행하세요. 자유곡선과 경사 벽체, 배열·중첩 블록, 잘린 외부참조를 인식하고 미로드 참조의 연결 결과를 표시합니다.</p>
      :<p>ZYXCAD에서 LV LAB 06-9 수정 사본을 열고 각 도면에 <b>LVSYNC</b>를 실행하세요. PC 연결 앱으로 모형을 읽어 수량을 대조합니다.</p>}
    <details><summary>리습 명령어 7개와 대조 기준</summary>
      <dl className={s.commands}>{commands.map(([command,label,revision])=>
        <div key={command}><dt>{command}</dt><dd>{general?label:revision??label}</dd></div>)}</dl>
      {general?<p>PC 연결 앱으로 모형을 다시 읽어 리습 결과와 대조합니다. 실명과 경계의 대응이 불명확하면 면적 산출을 보류합니다. 같은 평면이 반복되면 한 평면만 남긴 사본에서 확인하세요.</p>
        :<p>창고·화장실·계단실 평면만 지원합니다. 중복 창틀을 한 번만 세고 출입문은 개구부로 셉니다. 면적은 설계 검토용입니다.</p>}
      <p>결과는 이 화면에만 표시합니다. 도면 변경 후에는 LVSYNC를 다시 실행하세요. 자동 갱신 중에는 이 탭이 보일 때만 대조가 끝난 뒤 30초마다 다시 읽습니다. 오류가 나면 자동 갱신을 중지합니다.</p>
    </details>
    {files.length>0&&<>
      <div className={s.fields}>
        {(general?['일반 설계 DWG']:['첫 번째 DWG','두 번째 DWG']).map((caption,i)=><label key={caption}>{caption}
          <select aria-label={caption} value={general?single:chosen[i]} disabled={busy} onChange={e=>choose(i,e.target.value)}>
            <option value="">{i?'선택 안 함':'도면 선택'}</option>
            {files.map((name,j)=><option key={j} value={name}>{name}</option>)}
          </select>
        </label>)}
      </div>
      <div className={s.tools}>
        <button type="button" className="primary" disabled={busy||!selected} onClick={()=>void run('check')}>LVSYNC 결과 대조</button>
        <label className={s.watch}><input type="checkbox" checked={watch} disabled={!selected||(busy&&!watch)}
          onChange={e=>{setWatch(e.target.checked);if(e.target.checked)void run('check');else current.current?.abort();}}/>자동 갱신</label>
        {(report||rows.length>0)&&<button type="button" onClick={()=>report?save(generalCsv(report),'LV-LAB_LVSYNC_'+(report.extension?.advanced?'613':report.extension?'612':'611')+'.csv'):save(lispCsv(rows),'LV-LAB_LVSYNC.csv')}>리습 대조표 CSV 저장</button>}
      </div>
    </>}
    {busy&&<div><button type="button" onClick={()=>{setWatch(false);current.current?.abort();}}>대조 취소</button></div>}
    {status&&<p role="status">{status}</p>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {report&&<>
      <GeneralRevision name={report.name} files={files} busy={busy} watch={watch} compare={compare} save={save}/>
      <GeneralResults row={report}/>
    </>}
    {!!rows.length&&<div className={s.results}>
      {rows.map(row=><div key={row.plan} className={s.card}>
        <b>{row.floor}층 {row.plan}안</b>　<small>{time(row.readAt)} KST</small>
        <p>{row.name}</p>
        <dl>
          <div><dt>창고</dt><dd>{number(row.storageArea)}㎡</dd></div>
          <div><dt>화장실</dt><dd>{number(row.roomArea)}㎡</dd></div>
          <div><dt>외창</dt><dd>{row.windows}개소</dd></div>
          <div><dt>외창 폭 합계</dt><dd>{number(row.width)}mm</dd></div>
          <div><dt>출입문 개구부</dt><dd>{row.doors}개소</dd></div>
          <div><dt>중복 창틀 제외</dt><dd>{row.duplicates}개</dd></div>
        </dl>
        <small>LVSYNC #{row.handle}　·　갱신 번호 {row.token}</small>
      </div>)}
    </div>}
  </section>;
}
