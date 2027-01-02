'use client';

import {useRef,useState} from 'react';
import type {InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import type {Support} from '@/lib/cad-support';
import type {Layout} from '@/lib/cad-coordinate';
import type {Volume} from '@/lib/cad-volume';
import type {EvidencePayload} from '@/lib/cad-evidence';
import {cadPlanDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import {columnLink,linkPayload,type ColumnLinkInfo} from '@/lib/cad-column-link';
import base from './EvidenceReview.module.css';
import s from './ColumnLinkReview.module.css';

type Item={plan:InteriorPlan;layout:Layout;volume:Volume;support:Support;evidence:EvidencePayload;blocked:boolean};
type Props={items:Item[];source?:string;stamp?:string;src:PlanSource;busy:boolean;setPending:(label:string)=>void;
  eligible:boolean;revision:string;warnings:string[]};
const mm=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:2});
const delta=(n:number)=>(n>0?'+':'')+mm(n);
const message=(e:unknown)=>e instanceof Error?e.message:'도면과 구조자료 연결 상태를 확인하세요.';

function Axis({info}:{info:ColumnLinkInfo}){
  const [x,a0,a1,b0,b1]=info.axes;
  const low=Math.min(a0,a1,b0,b1),range=Math.max(a0,a1,b0,b1)-low;
  const at=(y:number)=>68+236*(y-low)/Math.max(range,1);
  return <>
    <svg viewBox="0 0 336 95" role="img" aria-label={info.plan+'안 A2와 B2의 Y축 이설 전후 위치'}>
      <path d="M68 26H304M68 69H304" stroke="#adc6be" strokeDasharray="4 3"/>
      <path d={'M'+at(a0)+' 26L'+at(a1)+' 69M'+at(b0)+' 26L'+at(b1)+' 69'} stroke="#739d91" strokeDasharray="3 2"/>
      {[[a0,b0],[a1,b1]].map(([a,b],i)=>{
        const y=26+i*43;
        return <g key={i} fill={i?'#10634d':'#596e6a'} fontSize="12" fontWeight="600">
          <text x="3" y={y+4}>{i?'이설 후':'이설 전'}</text>
          <line x1={at(a)} x2={at(b)} y1={y} y2={y} stroke="currentColor"/>
          <circle cx={at(a)} cy={y} r="5"/><circle cx={at(b)} cy={y} r="5"/>
          <text x={at(a)} y={y+(i?20:-11)} textAnchor="middle">A2</text>
          <text x={at(b)} y={y+(i?20:-11)} textAnchor="middle">{i?'B2′':'B2'}</text>
        </g>;
      })}
    </svg>
    <dl className={s.metrics}>
      <div><dt>A2 이동</dt><dd>{delta(info.shiftA)}</dd></div>
      <div><dt>B2 → B2′</dt><dd>{delta(info.shiftB)}</dd></div>
      <div><dt>변경 경간</dt><dd>{mm(info.span)}</dd></div>
    </dl>
    <details><summary>이설 전후 좌표 · WCS mm</summary>
      <p>공통 X {mm(x)} · 기존 경간 {mm(Math.abs(b0-a0))}</p>
      <p>A2 Y　{mm(a0)} → {mm(a1)}</p>
      <p>B2 Y　{mm(b0)} → {mm(b1)}</p>
    </details>
  </>;
}

export default function ColumnLinkReview({items,source,stamp,src,busy,setPending,eligible,revision,warnings}:Props){
  const options=items.map(item=>{
    try{
      const info=columnLink(item.plan.plan,item.support,item.evidence,item.layout);
      return {item,info,reason:item.blocked?'미적용 평면과 미해결 간섭을 먼저 확인하세요.':''};
    }catch(e){return {item,info:undefined,reason:message(e)};}
  });
  const [choice,choose]=useState(()=>options.filter(r=>!r.reason).map(r=>r.item.plan.plan));
  const [record,setRecord]=useState(false),[confirmed,confirm]=useState(false);
  const [approval,setApproval]=useState(''),[rev,setRev]=useState('');
  const [error,fail]=useState('');
  const [results,save]=useState<{key:string;files:DwgFile[];recorded:boolean}[]>([]);
  const lock=useRef(false);
  const selected=options.filter(r=>choice.includes(r.item.plan.plan)&&!r.reason&&r.info);
  const plans=selected.map(r=>r.item.plan.plan);
  const label=plans.join('·')+'안';
  const holds=[...new Set([...warnings,...selected.flatMap(r=>r.info!.holds)])];
  const canRecord=eligible&&selected.length===1&&!holds.length;
  const validRev=rev===revision&&/^[a-zA-Z0-9._-]{1,20}$/.test(rev)&&/[a-zA-Z0-9]/.test(rev);
  const validId=/^[a-zA-Z0-9._-]{1,32}$/.test(approval)&&/[a-zA-Z0-9]/.test(approval);
  const approved=record&&canRecord&&confirmed&&validRev&&validId;
  const key=JSON.stringify([plans,approved?{revision:rev,approval}:null]);
  const done=results.some(v=>v.key===key);
  const ready=!!source&&!!stamp&&!busy&&!!plans.length&&!done&&(!record||approved);
  function reset(){setRecord(false);setApproval('');setRev('');confirm(false);fail('');}
  async function write(){
    if(!ready||lock.current||!source||!stamp)return;
    lock.current=true;fail('');setPending('06-20 '+label+' 평면·단면·상세 연동');
    try{
      const links=selected.map(r=>linkPayload(r.info!,approved?{approval,revision:rev}:undefined));
      const rows=selected.map(r=>r.item);
      const {files}=await cadPlanDwg(source,stamp,src,rows.map(r=>r.plan),AbortSignal.timeout(1230000),
        rows.map(r=>r.layout),rows.map(r=>r.volume),rows.map(r=>r.support),rows.map(r=>r.evidence),undefined,undefined,links);
      if(files.length!==plans.length||files.some((file,i)=>file.plan!==plans[i]||!file.verified))
        throw new Error('선택한 안과 검증 결과가 다릅니다. ZYXCAD에서 사본을 확인하세요.');
      save(prev=>[{key,files,recorded:approved},...prev]);
    }catch(e){fail(message(e));}
    finally{lock.current=false;setPending('');}
  }
  return <section id="column-link-review" className={base.panel} aria-label="기둥 이설 연관 도면 일괄 반영">
    <div className={base.line}>
      <h3>06-20 기둥 이설 · 평면·단면·상세 일괄 반영</h3>
      <span>06-7 구조자료 연동</span>
    </div>
    <p>선택한 안마다 DWG 사본 한 개에 세 뷰를 만듭니다. 평면의 기둥 축, 단면의 경간, 주각 상세의 기준 치수를 함께 반영한 뒤 다시 열어 대조합니다.</p>
    <div className={s.options}>
      {options.map(({item,info,reason})=>{
        const name=item.plan.plan,checked=choice.includes(name)&&!reason;
        return <div key={name} data-selected={checked}>
          <label><input type="checkbox" checked={checked} disabled={busy||!!reason} onChange={e=>{
            reset();choose(e.target.checked?[...choice,name]:choice.filter(p=>p!==name));
          }}/>{name}안 <span>Y축 이동 · mm</span></label>
          {info&&<Axis info={info}/>}
          {reason&&<p className={s.caution}>{reason}</p>}
        </div>;
      })}
    </div>
    <div className={base.notice}>
      <b>{holds.length||!eligible?'구조 검토 보류':'구조 검토용'} · 제작·천공·시공 금지</b>
      {!eligible&&<p>06-7에서 현장·부재·개정이 일치하는 구조자료를 먼저 대조해야 승인 문서를 기록할 수 있습니다.</p>}
      {!!holds.length&&<ul>{holds.map(t=><li key={t}>{t}</li>)}</ul>}
      <p>원본은 유지합니다. 사본의 도형과 치수 대조 결과로 구조 안전이나 시공 승인을 판단할 수 없습니다.</p>
    </div>
    <div className={s.record}>
      <label><input type="checkbox" checked={record} disabled={busy||!canRecord}
        onChange={e=>{reset();setRecord(e.target.checked);}}/>구조 검토자의 승인 문서 확인 기록</label>
      <small>보류 사유가 없는 한 안에만 기록할 수 있습니다. 사용자의 확인 기록이며 서명이나 승인 효력은 검증하지 않습니다.</small>
      {record&&canRecord&&<>
        <div className={s.fields}>
          <label>승인 문서번호<input type="text" autoComplete="off" value={approval} maxLength={32} disabled={busy}
            aria-invalid={!!approval&&!validId} onChange={e=>{setApproval(e.target.value);confirm(false);fail('');}}/></label>
          <label>개정번호<input type="text" autoComplete="off" value={rev} maxLength={20} disabled={busy}
            aria-invalid={!!rev&&!validRev} onChange={e=>{setRev(e.target.value);confirm(false);fail('');}}/></label>
        </div>
        <small>영문·숫자·점·밑줄·붙임표만 입력하세요. 문서번호는 최대 32자, 개정번호는 최대 20자입니다. 06-7 대조 개정 {revision}</small>
        {rev&&rev!==revision&&<p role="alert" className={s.caution}>06-7에서 대조한 개정번호와 일치해야 합니다.</p>}
        <label><input type="checkbox" disabled={busy||!validId||!validRev} checked={confirmed}
          onChange={e=>confirm(e.target.checked)}/>{label}의 A2 이동 {delta(selected[0].info!.shiftA)} mm와 B2 이동 {delta(selected[0].info!.shiftB)} mm가 구조 검토자의 승인 문서와 일치함을 직접 확인했습니다.</label>
      </>}
    </div>
    {(!source||!stamp)&&<p className={s.caution}>저장한 원본 기본평면도를 다시 대조하세요.</p>}
    <div className={base.tools}>
      <button type="button" className={base.primary} disabled={!ready} onClick={()=>void write()}>
        {plans.length?label+' ':''}연동 검토 DWG 생성
      </button>
      <small>{done?'같은 조건의 사본을 저장했습니다.':!plans.length?'생성할 안을 선택하세요.':approved?'승인 문서 확인 기록 포함':'검토용 사본 · 승인 정보 미기록'}</small>
    </div>
    {error&&<p role="alert" className={s.caution}>{error}</p>}
    {results.length>0&&<div className={base.box} role="status">
      <b>연동 DWG 저장 및 재열기 대조 완료</b>
      {results.map(v=><div key={v.key}>
        {v.files.map(f=><p key={f.name}>{f.plan}안 · {f.name} · {v.recorded?'수동 확인 기록 포함':'검토용'}</p>)}
      </div>)}
      <small>문서 / Codex / LV-LAB-DWG에서 각 사본을 확인하세요.</small>
    </div>}
  </section>;
}
