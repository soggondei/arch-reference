import {useMemo,useRef,useState} from 'react';
import type {CadScan} from '@/lib/cad-client';
import type {Fact,Report} from '@/lib/cad-cross-types';
import {prepareRedlines,writeRedlines,type RedlineSet} from '@/lib/cad-redlines';
import s from './RedlineReview.module.css';

type Issue=RedlineSet['issues'][number];
type Files=Awaited<ReturnType<typeof writeRedlines>>;
type Props={report:Report;scans:CadScan[];onWriting:(working:boolean)=>void};
const fmt=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:6});
const mark=(id:number)=>'R'+String(id).padStart(2,'0');
const heading='06-15 불일치 표시와 검토 DWG';
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'검토 사본의 저장 결과를 확인하지 못했습니다. ZYXCAD에서 열린 도면을 확인하세요.';

function intervals(issues:Issue[]){
  const pairs=new Map<string,{issue:Issue;before:[number,number];after:[number,number];ids:number[]}>();
  for(const issue of issues){
    const {beforeRange:before,afterRange:after,floor,member}=issue;
    if(!before||!after||before[1]<=before[0]||after[1]<=after[0])continue;
    const key=JSON.stringify([floor,member,issue.before.file,issue.before.sheet,issue.after.file,issue.after.sheet,before,after]);
    const pair=pairs.get(key);
    if(pair)pair.ids.push(issue.id);
    else pairs.set(key,{issue,before,after,ids:[issue.id]});
  }
  return [...pairs.values()];
}

function OpeningPreview({issues}:{issues:Issue[]}){
  const pairs=intervals(issues);
  if(!pairs.length)return null;
  return <div className={s.openings}>
    {pairs.map(({issue,before,after,ids})=>{
      const start=Math.min(before[0],after[0]),end=Math.max(before[1],after[1]);
      const x=(v:number)=>6+288*(v-start)/(end-start);
      return <figure key={issue.id}>
        <figcaption>{issue.floor} · {issue.member}<small>{ids.map(mark).join(' · ')}</small></figcaption>
        <svg viewBox="0 0 300 46" aria-hidden="true">
          <path d="M6 14H294M6 34H294" stroke="#d6dfda" strokeWidth="1.5"/>
          {before.map((a,i)=><path key={i} d={'M'+x(a)+' 14 L'+x(after[i])+' 34'} stroke="#8b9c97" strokeDasharray="3 2" fill="none"/>)}
          {[before,after].map(([a,b],i)=>{
            const y=i?34:14,mid=x((a+b)/2);
            return <g key={i} className={i?s.after:s.before}>
              <line x1={x(a)} x2={x(b)} y1={y} y2={y} stroke="currentColor" strokeWidth="5"/>
              {[x(a),x(b),mid].map((u,j)=><line key={j} x1={u} x2={u} y1={y-7} y2={y+7}
                stroke="currentColor" strokeWidth={j===2?1.5:2} strokeDasharray={j===2?'2 1':undefined}/>)}
            </g>;
          })}
        </svg>
        <div className={s.limits}>
          <span className={s.before}>수정 전　{before.map(fmt).join(' ~ ')}</span>
          <span className={s.after}>후보　{after.map(fmt).join(' ~ ')}</span>
        </div>
      </figure>;
    })}
  </div>;
}

function Source({value}:{value:Fact}){
  return <details>
    <summary>{value.sheet||value.view} · {fmt(value.mm)}</summary>
    <p>{value.file}{value.handle&&' · #'+value.handle.replace(/^#/,'')}</p>
    <p>{value.view} · {value.datum}</p>
    {value.opening&&<p>양 끝 객체 #{value.opening.jambs.replace(/\s*\/\s*/g,' / #')}</p>}
    {value.note&&<p>{value.note}</p>}
  </details>;
}

function Preview({set}:{set:RedlineSet}){
  return <>
    <OpeningPreview issues={set.issues}/>
    <div role="region" aria-label="검토 사본 수정 전후 비교" className={s.scroll} tabIndex={0}>
      <table>
        <thead><tr><th>표시</th><th>층 · 부재 · 항목</th>
          <th className={s.before}>수정 전</th><th className={s.after}>수정 후보</th><th>증감</th></tr></thead>
        <tbody>{set.issues.map(({id,floor,member,metric,category,before,after})=>{
          const diff=Number((after.mm-before.mm).toFixed(6));
          return <tr key={id}>
            <th scope="row"><b>{mark(id)}</b></th>
            <td>{floor} · {member} · {metric}<small>{category}</small></td>
            <td><Source value={before}/></td><td><Source value={after}/></td>
            <td>{diff>0?'+':''}{fmt(diff)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}

export default function RedlineReview({report,scans,onWriting}:Props){
  const [reverse,flip]=useState(false);
  const [writing,setWriting]=useState(false),[error,fail]=useState(''),[files,saved]=useState<Files>([]);
  const locked=useRef(false);
  const total=report.rows.filter(row=>row.status==='불일치').length;
  const {set,reason}=useMemo(()=>{
    if(!total)return {reason:'표시할 불일치가 없습니다. 판정 보류 항목은 아래 대조표에서 확인하세요.'};
    if(!scans.length)return {reason:'사본을 만들려면 ZYXCAD에 원본 DWG를 열고 교차 대조를 실행하세요.'};
    try{return {set:prepareRedlines(scans,report,reverse)};}
    catch(e){return {reason:errorMessage(e)};}
  },[scans,report,reverse,total]);
  const omitted=scans.reduce((n,v)=>n+v.omitted+v.failed,0);
  const enabled=set&&set.files.length>0&&set.issues.length>0;
  async function generate(){
    if(!set||!enabled||files.length||locked.current)return;
    locked.current=true;
    setWriting(true);onWriting(true);fail('');
    try{
      const result=await writeRedlines(set);
      if(!result.length||result.length!==set.files.length||result.some(r=>!r.verified))
        throw new Error('일부 사본을 검증하지 못했습니다. ZYXCAD에서 저장된 파일을 먼저 확인하세요.');
      saved(result);
    }catch(e){fail(errorMessage(e));}
    finally{locked.current=false;setWriting(false);onWriting(false);}
  }
  return <section id="cad-redline-review" className={s.panel} aria-label="불일치 표시와 검토 DWG">
    <div className={s.head}>
      <h4>{heading}</h4>
      {(enabled||reverse)&&<button type="button" disabled={writing||!!files.length} onClick={()=>{flip(!reverse);fail('');}}>수정 전·후 바꾸기</button>}
    </div>
    {reason&&<p role={total?'alert':undefined}>{reason}</p>}
    {set&&<>
      <p>불일치 {total}건 중 위치 확인 {set.issues.length}건 · 검토 사본 {set.files.length}개</p>
      {!!set.skipped.length&&<details className={s.warn}>
        <summary>표시 제외 {set.skipped.length}건</summary>
        {set.skipped.map((msg,i)=><p key={i}>{msg}</p>)}
      </details>}
      {!enabled&&<p>표시할 위치가 없습니다. 원본의 저장 상태와 객체 번호를 확인한 뒤 다시 대조하세요.</p>}
      {enabled&&<>
        <p>수치는 mm 단위입니다. 도면번호를 펼치면 원본 객체를 확인할 수 있습니다.</p>
        {set.issues.some(i=>i.beforeRange&&i.afterRange)&&<p>개구 양 끝의 X좌표를 비교합니다. {reverse?'평면 벽선 기준값을 대조도 표기값으로 바꾼 후보입니다.':'대조도 표기값을 평면 벽선에 맞춘 후보입니다.'}</p>}
        <Preview set={set}/>
        <div className={s.legend}>
          <span className={s.pin}>위치 LV615-PIN</span>
          <span className={s.before}>수정 전 LV615-OLD</span>
          <span className={s.after}>수정 후보 LV615-NEW</span>
        </div>
        <div className={s.list}>
          {set.files.map(file=><p key={file.name}>{file.name} <strong>· {file.ids.map(mark).join(' · ')}</strong></p>)}
        </div>
        <p>원본은 유지하고 각 사본에 불일치 위치와 수정 후보를 별도 도면층으로 표시합니다. 설계 확정 전에는 원점과 도면 개정을 확인하세요.</p>
        {omitted>0&&<p className={s.warn}>원도 조회 시 읽지 못했거나 제외한 객체가 {fmt(omitted)}개 있습니다. 확인한 근거만 표시합니다.</p>}
        {!files.length&&<div className={s.head}>
          <button type="button" className="primary" onClick={()=>void generate()} disabled={writing}>검토 DWG 사본 생성</button>
          <small>저장 폴더　문서 / Codex / LV-LAB-DWG</small>
        </div>}
        {writing&&<p role="status">ZYXCAD에서 검토 사본을 생성하고 다시 열어 검증하고 있습니다. 창을 닫거나 원도를 편집하지 마세요.</p>}
        {error&&<p className={s.warn} role="alert">{error}</p>}
        {!!files.length&&<div className={s.result} role="status">
          <strong>검토 DWG {files.length}개 저장·검증 완료</strong>
          {files.map(r=><div key={r.name}><b>{r.name}</b><p>{r.source} · 표시 {r.count}건</p></div>)}
          <p>문서 / Codex / LV-LAB-DWG에 저장했습니다. ZYXCAD에서 수정 전과 후보 도면층을 번갈아 켜서 비교하세요.</p>
        </div>}
      </>}
    </>}
  </section>;
}
