'use client';

import {useEffect,useRef,useState} from 'react';
import type {CadScan} from '@/lib/cad-client';
import type {RevisionReport,compareRevisions} from '@/lib/cad-multi-revision';
import base from './CrossReview.module.css';
import s from './MultiRevision.module.css';

type Row=RevisionReport['rows'][number];
type FileResult={name:string;ids:number[]};
type Filter='전체'|'변경 내역'|'실 연결'|'보류'|'선택 항목';
const cap=24, page=40;
const fmt=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:3});
const mark=(id:number)=>'D'+String(id).padStart(2,'0');
const changed=(r:Row)=>r.action!=='보류'&&r.action!=='동일';
const errorText=(e:unknown)=>e instanceof Error?e.message:'PC 연결 상태와 도면을 확인하세요.';

async function download(report:RevisionReport,dxf=false){
  const {revisionCsv,revisionDxf}=await import('@/lib/cad-multi-revision');
  const content=dxf?await revisionDxf(report):revisionCsv(report);
  const url=URL.createObjectURL(new Blob([content],{type:dxf?'application/dxf':'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download=dxf?'LV-LAB_616_All.dxf':'LV-LAB_616_Revision.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function Results({report,writing,setWriting}:{report:RevisionReport;writing:boolean;setWriting:(value:boolean)=>void}){
  const {rows,floors,warnings}=report;
  const eligible=rows.filter(r=>r.markable);
  const [floor,setFloor]=useState(''),[filter,setFilter]=useState<Filter>('전체'),[kind,setKind]=useState('');
  const [limit,setLimit]=useState(page);
  const [selected,select]=useState(()=>eligible.slice(0,cap).map(r=>r.id));
  const [copies,save]=useState<FileResult[]>([]),[error,fail]=useState('');
  const lock=useRef(false);
  const scope=rows.filter(r=>(!floor||r.floor===floor)&&(!kind||kind===r.kind));
  const filters:Record<Filter,Row[]>={
    '전체':scope,'변경 내역':scope.filter(changed),'실 연결':scope.filter(r=>r.kind==='실'),
    '보류':scope.filter(r=>r.action==='보류'),'선택 항목':scope.filter(r=>r.markable&&selected.includes(r.id))
  };
  const matches=filters[filter];
  const completed=new Set(copies.flatMap(c=>c.ids));
  const remaining=matches.filter(r=>r.markable&&!completed.has(r.id));
  const duplicate=copies.some(c=>c.ids.length===selected.length&&c.ids.every(id=>selected.includes(id)));
  const changedCount=rows.filter(changed).length;
  function choose(ids:number[]){select(ids);fail('');}
  function clearFilters(){
    setFloor('');setFilter('전체');setKind('');setLimit(page);
  }
  async function generate(){
    if(lock.current||writing||!selected.length||selected.length>cap||duplicate)return;
    lock.current=true;setWriting(true);fail('');
    try{
      const {writeRevision}=await import('@/lib/cad-multi-revision');
      const ids=[...selected].sort((a,b)=>a-b);
      const result=await writeRevision(report,ids);
      if(!result.verified||result.count!==ids.length)throw new Error('표식 수와 저장 결과를 확인하지 못했습니다. ZYXCAD에서 사본을 확인하세요.');
      save(prev=>[{name:result.name,ids},...prev]);
    }catch(e){fail(errorText(e));}
    finally{lock.current=false;setWriting(false);}
  }
  return <div className={base.output}>
    <div className={base.head}>
      <h4>개정 비교 결과</h4>
      <div className={base.tools}>
        <button type="button" onClick={()=>void download(report).catch(e=>fail(errorText(e)))}>전체 비교표 CSV 저장</button>
        {!!eligible.length&&<button type="button" disabled={writing}
          onClick={()=>void download(report,true).catch(e=>fail(errorText(e)))}>전체 변경 위치 DXF 저장</button>}
      </div>
    </div>
    {!!eligible.length&&<p>DXF에는 24건을 초과해도 위치를 확인한 변경 후보 전체를 표시합니다. 표식 번호가 겹치면 LV616-ID 도면층을 끄세요.</p>}
    <p>층 {floors.length}개 · 연결된 실 {fmt(floors.reduce((n,r)=>n+r.matchedRooms,0))}개 · 변경 {fmt(changedCount)}건 · 보류 {fmt(rows.filter(r=>r.action==='보류').length)}건 · 허용차 {fmt(report.tolerance)} mm</p>
    {warnings.length>0&&<div className={base.notice}>
      <strong>확인 사항 {warnings.length}건</strong>
      <p>{warnings[0]}</p>
      {warnings.length>1&&<details><summary>다른 확인 사항 {warnings.length-1}건</summary>
        {warnings.slice(1).map((w,i)=><p key={i}>{w}</p>)}
      </details>}
    </div>}
    {!!floors.length&&<>
      <div className={s.floors} role="group" aria-label="층별 개정 요약">
        {[{floor:'',matchedRooms:floors.reduce((n,r)=>n+r.matchedRooms,0),changes:changedCount},...floors].map(f=>
          <button key={f.floor} type="button" aria-pressed={f.floor===floor} onClick={()=>{setFloor(f.floor);setLimit(page);}}>
            <b>{f.floor||'모든 층'}</b><span>실 {f.matchedRooms} · 변경 {f.changes}</span>
          </button>)}
      </div>
      <details>
        <summary>층 연결 근거와 도면 정렬값</summary>
        {floors.map(f=><p key={f.floor}><b>{f.floor}</b>　{f.basis} · ΔX {fmt(f.dx)} mm · ΔY {fmt(f.dy)} mm</p>)}
      </details>
    </>}
    {rows.length?<><div className={base.filters}>
      <div className={base.tools} role="group" aria-label="개정 내역 보기">
        {(Object.keys(filters) as Filter[]).map(k=><button key={k} type="button" aria-pressed={filter===k}
          onClick={()=>{setFilter(k);setLimit(page);}}>{k} {fmt(filters[k].length)}</button>)}
      </div>
      <label>항목<select value={kind} onChange={e=>{setKind(e.target.value);setLimit(page);}}>
        <option value="">전체 항목</option>
        {['실','벽체','창','문','도형'].map(k=><option key={k}>{k}</option>)}
      </select></label>
    </div>
    <div className={base.head}>
      <strong>{floor||'모든 층'} · {kind||'전체 항목'} · {fmt(matches.length)}건</strong>
      {(filter!=='전체'||floor||kind)&&<button type="button" onClick={clearFilters}>필터 초기화</button>}
    </div>
    <p>실 면적은 ㎡, 위치와 이동량은 mm입니다. 증감은 수정값에서 원본값을 뺀 값입니다. ‘—’는 비교할 값이 없는 항목입니다.</p>
    {matches.length?<div role="region" aria-label="개정 비교표 스크롤" tabIndex={0} className={s.table}>
      <table aria-label="층별 실 면적과 변경 내역">
        <thead><tr><th scope="col">표시</th><th scope="col">층 · 항목</th><th scope="col">판정</th>
          <th scope="col">원본</th><th scope="col">수정</th><th scope="col">증감 · 이동</th><th scope="col">위치 · 객체 번호</th></tr></thead>
        <tbody>{matches.slice(0,limit).map((r,i)=>{
          const checked=r.markable&&selected.includes(r.id);
          return <tr key={r.id+'-'+i} data-checked={checked}>
            <td>{r.markable?<label>
              <input type="checkbox" checked={checked} aria-label={mark(r.id)+' '+r.floor+' '+r.label+' 사본에 표시'}
                disabled={writing||(!checked&&selected.length>=cap)}
                onChange={e=>choose(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/>
              {mark(r.id)}
            </label>:'—'}{r.markable&&completed.has(r.id)&&<small>저장됨</small>}</td>
            <th scope="row">{r.floor} · {r.kind}<small>{r.label}</small></th>
            <td><b data-action={r.action}>{r.action}</b></td>
            <td>{r.before||'—'}</td><td>{r.after||'—'}</td><td>{r.delta||'—'}</td>
            <td>{r.location||'—'}<small>{[r.oldHandle&&'원본 #'+r.oldHandle,r.newHandle&&'수정 #'+r.newHandle].filter(Boolean).join(' · ')}</small></td>
          </tr>;
        })}</tbody>
      </table>
    </div>:<p>선택한 조건에 해당하는 항목이 없습니다.</p>}
    {matches.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+page)}>다음 {Math.min(page,matches.length-limit)}건 더 보기</button>}
    </>:<p>표시할 대조 결과가 없습니다. 층 표기와 비교할 도면 범위를 확인하세요.</p>}
    {eligible.length>0?<div className={s.copy}>
      <div className={base.head}>
        <h4>변경 위치 표시 · 검토용 DWG</h4>
        <strong>선택 {selected.length} / {cap}건</strong>
      </div>
      <p>변경 {fmt(changedCount)}건 중 위치 확인 {fmt(eligible.length)}건 · 저장한 표식 {completed.size}건</p>
      <p>수정 DWG의 사본에 선택한 항목을 표시합니다. 두 원본 파일은 유지됩니다. 필터를 바꿔도 다른 층의 선택은 유지됩니다.</p>
      <div className={s.legend}><span>원본 LV616-OLD</span><span>수정 LV616-NEW</span><span>위치 LV616-PIN</span></div>
      {eligible.length>cap&&<p>층과 항목별로 우선순위를 정해 {cap}건을 미리 선택했습니다. 남은 항목은 다른 사본에 나눠 표시할 수 있습니다.</p>}
      <div className={base.tools}>
        <button type="button" disabled={writing||!remaining.length}
          onClick={()=>choose(remaining.slice(0,cap).map(r=>r.id))}>현재 조건의 미저장 {Math.min(cap,remaining.length)}건으로 교체</button>
        <button type="button" disabled={writing||!selected.length} onClick={()=>choose([])}>선택 전체 해제</button>
      </div>
      <p>표시 번호　{selected.length?[...selected].sort((a,b)=>a-b).map(mark).join(' · '):'표시할 변경을 선택하세요.'}</p>
      <div className={base.head}>
        <button type="button" className="primary" disabled={writing||!selected.length||duplicate}
          onClick={()=>void generate()}>검토 DWG 사본 생성</button>
        <small>저장 폴더　문서 / Codex / LV-LAB-DWG</small>
      </div>
      {writing&&<p role="status">ZYXCAD에서 사본을 생성하고 다시 열어 검증합니다. 완료될 때까지 도면을 편집하거나 창을 닫지 마세요.</p>}
      {copies.length>0&&<div className={s.saved} role="status">
        <strong>검토 DWG {copies.length}개 저장·검증 완료</strong>
        {copies.map(c=><div key={c.name}><b>{c.name}</b><p>표시 {c.ids.length}건 · {c.ids.map(mark).join(' · ')}</p></div>)}
      </div>}
    </div>:changedCount>0?<p className={base.notice}>사본에 표시할 위치를 확인하지 못했습니다. 원본과 수정 도면의 저장 상태, 단위와 객체 번호를 확인하세요.</p>:null}
    {error&&<p className={base.notice} role="alert">{error}</p>}
  </div>;
}

export default function MultiRevision(){
  const [files,setFiles]=useState<string[]>([]);
  const [source,setSource]=useState(''),[target,setTarget]=useState(''),[tolerance,changeTolerance]=useState('3');
  const [report,setReport]=useState<RevisionReport>();
  const [info,show]=useState(''),[error,fail]=useState('');
  const [reading,setReading]=useState(false),[writing,setWriting]=useState(false);
  const [progress,setProgress]=useState<number>();
  const task=useRef<AbortController|null>(null);
  const scans=useRef<{before:CadScan;after:CadScan;compare:typeof compareRevisions}|null>(null);
  useEffect(()=>()=>{task.current?.abort();scans.current=null;},[]);
  const busy=reading||writing;
  const valid=!!tolerance.trim()&&Number.isFinite(+tolerance)&&+tolerance>=0&&+tolerance<=100;
  const ready=source&&target&&source!==target&&valid;

  function reset(){scans.current=null;setReport(undefined);show('');fail('');}
  function regroup(choice:string){
    const pair=scans.current;
    if(!pair||!report||busy||task.current||choice===report.choice)return;
    try{
      const result=pair.compare(pair.before,pair.after,+tolerance,choice);
      setReport(result);fail('');
      show('개정 비교 완료 · '+result.base+' → '+result.current);
    }catch(e){fail(errorText(e)+' 기존 평면 묶음의 결과를 유지합니다.');}
  }
  async function run(list:boolean){
    if(busy||task.current||(!list&&!ready))return;
    const controller=new AbortController(),signal=controller.signal;
    task.current=controller;
    reset();setReading(true);setProgress(undefined);
    show(list?'ZYXCAD에서 열린 도면을 확인합니다.':'두 도면의 모형 공간을 읽습니다.');
    try{
      const {cadDocuments,cadRevisionScan}=await import('@/lib/cad-client');
      signal.throwIfAborted();
      if(list){
        setFiles([]);setSource('');setTarget('');
        const {documents}=await cadDocuments(signal);
        signal.throwIfAborted();
        const names=documents.map(d=>d.name);
        const keys=names.map(name=>name.toUpperCase());
        const unique=names.filter((_,i)=>keys.indexOf(keys[i])===keys.lastIndexOf(keys[i]));
        if(unique.length<2)throw new Error('ZYXCAD에서 이름이 서로 다른 원본과 수정 DWG를 열어 주세요.');
        setFiles(unique);
        show('도면 '+unique.length+'개를 불러왔습니다.'+(unique.length<names.length?' 이름이 중복된 도면은 제외했습니다.':''));
        return;
      }
      async function read(name:string,index:number){
        const label=(index?'2 / 2 · 수정':'1 / 2 · 원본')+' · '+name;
        show(label+' 읽는 중');
        const scan=await cadRevisionScan(name,signal,(n,total)=>{
          show(label+' · '+fmt(n)+' / '+fmt(total)+'개');
          if(total>0)setProgress((index+n/total)/2);
        });
        signal.throwIfAborted();
        return scan;
      }
      const before=await read(source,0),after=await read(target,1);
      show('층과 실을 연결하고 변경 위치를 확인합니다.');
      const {compareRevisions}=await import('@/lib/cad-multi-revision');
      signal.throwIfAborted();
      const result=compareRevisions(before,after,+tolerance);
      scans.current={before,after,compare:compareRevisions};
      setReport(result);
      show('개정 비교 완료 · '+result.base+' → '+result.current);
    }catch(e){
      if(signal.aborted)show('도면 읽기를 취소했습니다.');
      else{show('');fail(errorText(e));}
    }finally{task.current=null;setReading(false);setProgress(undefined);}
  }

  return <section className={base.panel} id="cad-multi-revision" aria-label="다층 DWG 개정 비교">
    <div className={base.head}>
      <h3>06-16 다층 DWG 개정 비교</h3>
      <button type="button" disabled={busy} onClick={()=>void run(true)}>열린 DWG 불러오기</button>
    </div>
    <p>같은 현장의 원본과 수정본을 ZYXCAD에 열어 두세요. 층과 실을 연결해 실별 면적 증감, 벽체 이동, 창호 변경과 도형 추가·삭제·이동을 비교합니다.</p>
    {files.length>0&&<div className={base.picker}>
      <div className={s.inputs}>
        <label>원본 DWG<select aria-label="원본 DWG" disabled={busy} value={source} title={source} onChange={e=>{reset();setSource(e.target.value);}}>
          <option value="">원본 도면 선택</option>
          {files.map(name=><option key={name} disabled={target===name}>{name}</option>)}
        </select></label>
        <button type="button" aria-label="원본과 수정 도면 바꾸기" title="원본과 수정 도면 바꾸기"
          disabled={busy||!source||!target} onClick={()=>{reset();setSource(target);setTarget(source);}}>⇄</button>
        <label>수정 DWG<select aria-label="수정 DWG" disabled={busy} value={target} title={target} onChange={e=>{reset();setTarget(e.target.value);}}>
          <option value="">수정 도면 선택</option>
          {files.map(name=><option key={name} disabled={source===name}>{name}</option>)}
        </select></label>
      </div>
      <div className={base.tools}>
        <label className={base.tolerance}>허용차(mm)<input type="number" min="0" max="100" step="any"
          disabled={busy} value={tolerance} aria-invalid={!valid} onChange={e=>{reset();changeTolerance(e.target.value);}}/></label>
        <button type="button" className="primary" disabled={busy||!ready} onClick={()=>void run(false)}>개정 비교 실행</button>
        {!valid&&<span role="alert">허용차는 0~100 mm로 입력하세요.</span>}
      </div>
    </div>}
    {reading&&<div className={base.tools}>
      {progress!==undefined&&<progress className={s.progress} aria-label="두 도면 읽기" value={progress} max={1}/>}
      <button type="button" onClick={()=>task.current?.abort()}>읽기 취소</button>
    </div>}
    {info&&<p role="status">{info}</p>}
    {error&&<p role="alert" className={base.notice}>{error}</p>}
    {report&&report.alternatives.length>0&&<div className={base.picker}>
      <label>수정본 평면 묶음
        <select aria-label="수정본 평면 묶음" value={report.choice} disabled={busy} onChange={e=>regroup(e.target.value)}>
          <option value="">기본 선택 · 동일 도면번호 우선</option>
          {report.alternatives.map(a=><option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
      </label>
      <p>사용승인 파일처럼 한 도면에 여러 평면이 있으면 비교할 묶음을 확인하세요.</p>
    </div>}
    {report&&<Results key={report.choice} report={report} writing={writing} setWriting={setWriting}/>}
    <p className={base.foot}>비교 범위는 두 도면의 모형 공간입니다. 기준 축과 단위, 누락된 객체를 확인한 뒤 검토용 사본을 만드세요.</p>
  </section>;
}
