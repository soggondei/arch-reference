'use client';

import {useEffect,useRef,useState,type ChangeEvent} from 'react';
import type {CadScan} from '@/lib/cad-client';
import {categories,views,type Check,type Report,type Fact,type Status,type View} from '@/lib/cad-cross-types';
import {crossReview,crossCsv,crossTemplate,parseCrossCsv} from '@/lib/cad-cross';
import RedlineReview from './RedlineReview';
import s from './CrossReview.module.css';

const fmt=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:6});
const message=(e:unknown)=>e instanceof Error?e.message:'교차 대조를 완료하지 못했습니다.';
const statuses:Status[]=['불일치','보류','일치'];
const maxFiles=8;

function save(data:string,name:string){
  const url=URL.createObjectURL(new Blob([data.startsWith('\uFEFF')?data:'\uFEFF'+data],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function values(row:Check,view:View){
  const sources=row.facts.filter(f=>f.view===view);
  if(row.status==='불일치'&&sources.length>1&&sources.length<=5)
    return sources.map((f,i)=><div key={i}><small>{f.sheet||f.file}</small>{fmt(f.mm)}</div>);
  const distinct=Array.from(new Set(row.facts.filter(f=>f.view===view).map(f=>fmt(f.mm))));
  if(!distinct.length)return '—';
  const first=distinct.slice(0,3).join(' / ');
  return distinct.length>3?first+' 외 '+(distinct.length-3)+'건':first;
}

function Evidence({row}:{row:Check}){
  return <details className={s.evidence}>
    <summary>근거 {row.facts.length}건</summary>
    {row.facts.map((f,i)=><div key={i}>
      <b>{f.view} · {fmt(f.mm)} mm</b>
      <p>{[f.file,f.sheet,f.handle&&'#'+f.handle.replace(/^#/,'')].filter(Boolean).join(' · ')}</p>
      {f.note&&<p>{f.note}</p>}
      {f.hold&&<p className={s.caution}>{f.hold}</p>}
    </div>)}
  </details>;
}

function Results({report,failures,scans,onWriting}:{report:Report;failures:string[];scans:CadScan[];onWriting:(value:boolean)=>void}){
  const [category,byCategory]=useState(''),[status,byStatus]=useState(''),[floor,byFloor]=useState('');
  const [limit,show]=useState(40);
  const {rows,facts}=report;
  const compared=rows.filter(r=>r.status!=='보류');
  const mixed=compared.filter(r=>new Set(r.facts.map(f=>f.view)).size>1);
  const floors=Array.from(new Set(rows.map(r=>r.floor).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
  const summary=categories.map(name=>{
    const items=rows.filter(r=>r.category===name);
    return {name,total:items.length,counts:statuses.map(st=>items.filter(r=>r.status===st).length)};
  });
  const matches=rows.filter(r=>(!floor||r.floor===floor)&&(!category||r.category===category)&&(!status||r.status===status))
    .sort((a,b)=>statuses.indexOf(a.status)-statuses.indexOf(b.status));
  const warnings=report.warnings.filter(w=>!failures.includes(w));
  const warningCount=warnings.length;
  return <div className={s.output}>
    <div className={s.head}>
      <h4>교차 대조 결과</h4>
      <button type="button" onClick={()=>save(crossCsv(report),'LV-LAB_614_CrossReview.csv')}>교차 대조표 CSV 저장</button>
    </div>
    <p>도면 {fmt(report.files.length)}개 · 층 구분 {fmt(floors.length)}개 · 근거 {fmt(facts.length)}건 · 허용차 {fmt(report.tolerance)} mm</p>
    {!!rows.length&&<p>전체 {rows.length}건 중 서로 다른 종류의 도면 간 대조 {mixed.length}건 · 같은 종류끼리 대조 {compared.length-mixed.length}건 · 보류 {rows.length-compared.length}건</p>}
    <div className={s.categories}>
      {summary.map(({name,counts,total})=><button key={name} type="button" aria-pressed={category===name}
        onClick={()=>{byCategory(category===name?'':name);show(40);}}>
        <b>{name}</b>
        {!total?<span>근거 미검출</span>:<>
          <span className={counts[0]?s.conflict:undefined}>불일치 {counts[0]}</span>
          <span>보류 {counts[1]} · 일치 {counts[2]}</span>
        </>}
      </button>)}
    </div>
    {warningCount>0&&<div className={s.notice}>
      <strong>추가 확인 {warningCount}건</strong>
      <p>{warnings[0]}</p>
      {warningCount>1&&<details><summary>다른 주의 사항 {warningCount-1}건</summary>
        {warnings.slice(1).map((w,i)=><p key={i}>{w}</p>)}
      </details>}
    </div>}
    <RedlineReview report={report} scans={scans} onWriting={onWriting}/>
    {rows.length>0?<><div className={s.filters}>
      <div className={s.tools} role="group" aria-label="판정별 보기">
        {['',...statuses].map(st=><button key={st} type="button" data-status={st}
          aria-pressed={status===st} onClick={()=>{byStatus(st);show(40);}}>
          {st||'전체'} {st?rows.filter(r=>r.status===st).length:rows.length}
        </button>)}
      </div>
      <label>층 선택<select disabled={!floors.length} value={floor} onChange={e=>{byFloor(e.target.value);show(40);}}>
        <option value="">모든 층</option>
        {floors.map(f=><option key={f}>{f}</option>)}
      </select></label>
    </div>
    <div className={s.head}>
      <strong>{category||'전체 항목'} · {matches.length}건</strong>
      {(category||floor||status)&&<button type="button" onClick={()=>{byFloor('');byCategory('');byStatus('');show(40);}}>필터 초기화</button>}
    </div>
    {matches.length?<div className={s.table} tabIndex={0} role="region" aria-label="교차 대조표 스크롤">
      <table aria-label="층별 위치·치수 교차 대조표">
        <thead><tr>
          <th scope="col">층 · 부재</th><th scope="col">항목 · 기준</th>
          {views.map(v=><th key={v} scope="col">{v}</th>)}
          <th scope="col">차이</th><th scope="col">판정과 근거</th>
        </tr></thead>
        <tbody>{matches.slice(0,limit).map((r,i)=><tr key={JSON.stringify([r.floor,r.category,r.member,r.metric,r.datum,r.status,i])}>
          <th scope="row">{r.floor} · {r.category}<small>{r.member}</small></th>
          <td>{r.metric}<small>{r.datum}</small></td>
          {views.map(v=><td key={v}>{values(r,v)}</td>)}
          <td>{r.delta===null?'—':fmt(r.delta)}</td>
          <td><b data-status={r.status}>{r.status}</b><p>{r.reason}</p><Evidence row={r}/></td>
        </tr>)}</tbody>
      </table>
    </div>:<p>선택한 조건에 해당하는 항목이 없습니다.</p>}
    {matches.length>limit&&<button type="button" onClick={()=>show(limit+40)}>다음 {Math.min(matches.length-limit,40)}건 더 보기</button>}
    <p>수치 단위는 mm입니다. ‘—’는 비교할 수치가 없는 칸입니다. CSV에는 필터와 관계없이 전체 결과를 담습니다.</p></>:
      <p>대조할 근거를 찾지 못했습니다. 층·도면 종류·부재 기호가 표시된 도면을 선택하거나 CSV로 근거를 추가하세요.</p>}
  </div>;
}

type Supplemental={name:string;facts:Fact[]};

export default function CrossReview(){
  const [files,setFiles]=useState<string[]>([]),[active,setActive]=useState('');
  const [chosen,pick]=useState<string[]>([]),[query,search]=useState('');
  const [selection,changeSelection]=useState(false);
  const [supplement,add]=useState<Supplemental>();
  const [tolerance,changeTolerance]=useState('3');
  const [report,setReport]=useState<Report>(),[sources,setSources]=useState<CadScan[]>([]);
  const [failures,setFailures]=useState<string[]>([]),[error,fail]=useState('');
  const [reading,setBusy]=useState(false),[writing,setWriting]=useState(false),[status,show]=useState('');
  const busy=reading||writing;
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);

  const visible=files.filter(f=>f.toLowerCase().includes(query.toLowerCase().trim()));
  const valid=tolerance.trim()!==''&&Number.isFinite(+tolerance)&&+tolerance>=0&&+tolerance<=100;
  const ready=(chosen.length>0||supplement)&&valid;
  function reset(){
    setReport(undefined);setSources([]);setFailures([]);fail('');show('');
  }
  function choose(items:string[]){
    reset();pick(items);
    if(!items.includes(active))changeSelection(false);
  }
  async function action(op:'list'|'review'){
    if(task.current||busy||(op==='review'&&!ready))return;
    const ctl=new AbortController(),signal=ctl.signal;
    task.current=ctl;reset();setBusy(true);
    show(op==='list'?'ZYXCAD에서 열린 도면을 확인합니다.':'평면·단면·상세도를 대조합니다.');
    try{
      const {cadDocuments,cadScan}=await import('@/lib/cad-client');
      signal.throwIfAborted();
      if(op==='list'){
        setFiles([]);pick([]);setActive('');search('');changeSelection(false);
        const result=await cadDocuments(signal);
        signal.throwIfAborted();
        if(!result.documents.length)throw new Error('ZYXCAD에서 대조할 도면을 열어 주세요.');
        const names=result.documents.map(d=>d.name);
        const labels=names.map(n=>n.toUpperCase());
        const unique=names.filter((_,i)=>labels.indexOf(labels[i])===labels.lastIndexOf(labels[i]));
        setFiles(unique);setActive(result.active);
        show('도면 '+unique.length+'개를 불러왔습니다.'+(unique.length<names.length?' 이름이 중복되는 도면은 제외했습니다.':''));
        return;
      }
      const scans:CadScan[]=[],notes:string[]=[];
      for(const [i,name] of chosen.entries()){
        const prefix=(i+1)+' / '+chosen.length+' · '+name;
        show(prefix+' 읽는 중');
        try{
          const scope=selection&&name===active?'selection':'model';
          const scan=await cadScan(name,scope,signal,(n,total)=>show(prefix+' · '+fmt(n)+' / '+fmt(total)+'개'));
          signal.throwIfAborted();
          scans.push(scan);
          if(scan.failed||scan.omitted)notes.push(name+' · 객체 읽기 실패 '+scan.failed+'건, 제외 '+scan.omitted+'건');
        }catch(e){
          signal.throwIfAborted();
          notes.push(name+' · 도면 제외 · '+message(e));
        }
      }
      signal.throwIfAborted();
      setFailures(notes);
      if(!scans.length&&!supplement)throw new Error('선택한 DWG를 읽지 못했습니다. 연결 상태와 읽기 범위를 확인하세요.');
      setSources(scans);
      const result=crossReview(scans,supplement?.facts??[],Number(tolerance));
      const extra=[...notes,...scans.filter(d=>d.scope==='selection').map(d=>d.name+' · CAD에서 선택한 객체만 읽었습니다.')];
      setReport({...result,warnings:[...extra,...result.warnings]});
      show((notes.length?'일부 자료로 교차 대조 완료':'교차 대조 완료')+' · DWG '+scans.length+'개'+(supplement?' · CSV '+supplement.facts.length+'행':''));
    }catch(e){
      if(signal.aborted)show('작업을 취소했습니다.');
      else{show('');fail(message(e));}
    }finally{task.current=null;setBusy(false);}
  }
  async function upload(e:ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0];e.target.value='';
    if(!file||busy||task.current)return;
    reset();add(undefined);setBusy(true);
    const ctl=new AbortController();task.current=ctl;
    try{
      if(!file.size||file.size>1048576)throw new Error('1 MiB 이하의 UTF-8 CSV를 선택하세요.');
      const data=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      ctl.signal.throwIfAborted();
      const facts=parseCrossCsv(data);
      add({name:file.name,facts});show('추가 근거 '+facts.length+'행을 읽었습니다.');
    }catch(e){if(ctl.signal.aborted)show('작업을 취소했습니다.');else fail(e instanceof TypeError?'파일을 UTF-8 CSV로 저장해 주세요.':message(e));}
    finally{task.current=null;setBusy(false);}
  }
  return <section id="cad-cross-review" className={s.panel} aria-label="다층 도면 교차 대조">
    <div className={s.head}>
      <h3>06-14 다층 도면 교차 대조</h3>
      <button type="button" disabled={busy} onClick={()=>void action('list')}>열린 DWG 불러오기</button>
    </div>
    <p>같은 프로젝트·개정본의 평면도, 단면도, 상세도에서 층고와 축선, 기둥·보·창호의 위치와 치수를 비교합니다. ZYXCAD에 열린 원본을 PC 연결 앱으로 읽으며 도면을 변경하지 않습니다.</p>
    {files.length>0&&<div className={s.picker}>
      <div className={s.head}>
        <label>대상 도면 검색
          <input type="search" value={query} placeholder="파일명 입력" disabled={busy} onChange={e=>search(e.target.value)}/>
        </label>
        <div className={s.tools}>
          <b>{chosen.length} / {maxFiles}개 선택</b>
          <button type="button" disabled={busy||!chosen.length} onClick={()=>choose([])}>선택 해제</button>
        </div>
      </div>
      <div className={s.files} role="group" aria-label="대조할 DWG 선택">
        {visible.map(name=><label key={name}>
          <input type="checkbox" checked={chosen.includes(name)} aria-label={name}
            disabled={busy||(!chosen.includes(name)&&chosen.length>=maxFiles)}
            onChange={e=>choose(e.target.checked?[...chosen,name]:chosen.filter(n=>n!==name))}/>
          <span>{name}</span>{active===name&&<small>활성</small>}
        </label>)}
        {!visible.length&&<p>일치하는 파일이 없습니다.</p>}
      </div>
      {!!chosen.length&&<div className={s.chips}>{chosen.map(file=>
        <button type="button" key={file} aria-label={file+' 선택 해제'} disabled={busy}
          onClick={()=>choose(chosen.filter(n=>n!==file))}>{file} ×</button>)}</div>}
      {chosen.includes(active)&&<label className={s.check}><input type="checkbox" disabled={busy} checked={selection}
        onChange={e=>{reset();changeSelection(e.target.checked);}}/>활성 도면은 ZYXCAD에서 미리 선택한 객체만 읽기</label>}
      <p>기본 범위는 모형 공간 전체입니다. 읽는 동안 도면을 전환하거나 수정하지 마세요.</p>
    </div>}
    <details className={s.instructions}>
      <summary>도면 표기 방법과 추가 근거 CSV</summary>
      <p>층·유형·부재 기호·항목·기준이 같은 값을 대조합니다. 같은 종류의 도면끼리도 비교할 수 있습니다. 좌표는 WCS의 원점과 축 방향, 기준선과 기준 높이가 같은지 확인하세요.</p>
      <p>표기 예시　<code>6F 평면 기둥 C1 X=3300 Y=3600 폭=150 높이=200 기준=A1</code>　<code>5F 단면 층고=3500</code></p>
      <p>도면에 누락된 근거를 보완하거나 CSV만으로 대조할 수 있습니다. UTF-8 형식으로 최대 3,000행, 1 MiB까지 읽습니다.</p>
      <p>입력 예시　<code>설계.dwg,A-101,평면,6F,기둥,C1,X,A1,3300,AB,중심</code></p>
      <div className={s.tools}>
        <button type="button" onClick={()=>save(crossTemplate(),'LV-LAB_614_template.csv')}>CSV 양식 저장</button>
        <label>추가 근거 CSV<input type="file" disabled={busy} accept=".csv,text/csv" onChange={upload}/></label>
      </div>
    </details>
    {supplement&&<div className={s.tools}><b>{supplement.name} · {supplement.facts.length}행</b>
      <button type="button" disabled={busy} onClick={()=>{reset();add(undefined);}}>CSV 제외</button></div>}
    <div className={s.tools}>
      <label className={s.tolerance}>허용차(mm)<input type="number" min="0" max="100" step="any" value={tolerance}
        aria-invalid={!valid} disabled={busy} onChange={e=>{reset();changeTolerance(e.target.value);}}/></label>
      <button type="button" className="primary" disabled={busy||!ready} onClick={()=>void action('review')}>교차 대조 실행</button>
      {reading&&<button type="button" onClick={()=>task.current?.abort()}>작업 취소</button>}
      {!valid&&<span role="alert">허용차는 0~100 mm로 입력하세요.</span>}
    </div>
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert" className={s.notice}>{error}</p>}
    {failures.length>0&&<div role="alert" className={s.notice}><b>읽지 못한 항목이 있어 전체 도면 판정을 보류합니다.</b>
      {failures.map((note,i)=><p key={i}>{note}</p>)}</div>}
    {!!sources.length&&<details><summary>읽은 도면과 범위 · {sources.length}개</summary>
      {sources.map(d=><p key={d.name}>{d.name} · {d.scope==='model'?'모형 전체':'선택 범위'} {fmt(d.total)}개 · {d.units===4?'mm':'단위 확인 필요'} · {new Date(d.readAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} KST</p>)}
    </details>}
    {report?<Results report={report} failures={failures} scans={sources} onWriting={setWriting}/>:
      <p id="cad-redline-review"><strong>06-15 불일치 표시와 검토 DWG</strong>　대조를 마치면 아래에서 수정 전후를 비교하고 ZYXCAD에 검토 사본을 만들 수 있습니다.</p>}
    <p className={s.foot}>판정은 확인된 근거에 한정됩니다. 좌표 기준과 축척, 누락된 도면은 원도에서 확인하세요. 도면을 수정한 뒤에는 다시 대조하세요.</p>
  </section>;
}
