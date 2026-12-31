'use client';

import { useEffect, useRef, useState } from 'react';
import type { CadListing, CadScan } from '@/lib/cad-client';
import SiteOverlay from './SiteOverlay';
import { extensionPlans, type ExtensionPlan } from '@/lib/extension-cad';
import { authorities, categories, discrepancies, evaluateExtension, format, planningScope, revision, type Context, type Scenario } from '@/lib/extension-review';
import { retrieved, siteReport } from '@/lib/site-report';
import s from './ExtensionReview.module.css';

type Props=Omit<Context,'plan'> & {addNote?:(note:string)=>void;disabled?:boolean};
type Source={name:string;readAt:string;plans:ExtensionPlan[];total:number;scan:CadScan};
const fields={
  area:'산정 대지면적 (㎡)',footprint:'계획 건축면적 (㎡)',gross:'계획 연면적 (㎡)',far:'용적률 산정용 (㎡)',
  above:'계획 지상층수',height:'계획 높이 (m)',carried:'주차 미반영 누계 (대)',
  coverageLimit:'건폐율 기준 (%)',farLimit:'용적률 기준 (%)',heightLimit:'높이 기준 (m)',
};
type Field=keyof typeof fields;
type Values=Record<Field,string>;
const numeric=(n:string)=>n===''?undefined:/^\d{1,9}(?:\.\d{1,6})?$/.test(n)?Number(n):NaN;
function seed({site,building:b,plan:p}:Context):Values{
  const x=p?p.after:{footprint:b.footprint,gross:b.gross,far:b.farArea,above:b.above,height:b.height};
  const val=(n?:number)=>n===undefined?'':String(n);
  return {area:val(b.lotArea??site.land?.area),gross:val(x.gross),footprint:val(x.footprint),far:val(x.far),above:val(x.above),
    height:val(x.height),carried:'',coverageLimit:'',farLimit:'',heightLimit:''};
}
const kst=(d:string)=>new Date(d).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST';
function Worksheet({site,building,plan,source,docs,disabled,addNote}:Props & {plan?:ExtensionPlan;source?:Source;docs?:CadListing}){
  const ctx={site,building,plan};
  const {local,quasi,seoul,special}=planningScope(ctx);
  const initial=seed(ctx);
  const [values,setValues]=useState(initial);
  const [category,setCategory]=useState<Scenario['category']>('unknown');
  const [zone,setZone]=useState<Scenario['zone']>();
  const [confirmed,setConfirmed]=useState(false);
  const incomplete=!!plan&&(!plan.address||!plan.lotArea||!plan.before.gross);
  const changed=(Object.keys(fields) as Field[]).filter(k=>values[k]!==initial[k]);
  const scenario={...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,numeric(v)])),category,zone};
  const result=evaluateExtension(ctx,scenario);
  const {rows,metrics,summary}=result;
  const errors=[...result.errors];
  if(incomplete&&!confirmed)errors.push('대지 위치·면적 또는 기존 연면적 표기가 부족합니다. 해당 도면과 조회한 필지를 대조하세요.');
  const valid=metrics&&!errors.length;
  const refs=Array.from(new Set(rows.flatMap(r=>r.refs)));
  const info=source?source.name+' · '+kst(source.readAt)+' · 모형 '+source.total.toLocaleString('ko-KR')+'개':'수동 입력 · 대장값으로 시작';
  const basis=local?'성수 준공업 일반구역 가정 · 2026. 9. 3. 고시':quasi?'서울 준공업지역 기본 기준':'지역별 기준 입력 필요';
  const zoneName=zone==='street'?'아차산로 구역':zone==='other'?'그 외 일반구역':'구역 미확정';
  function report(){
    return ['LV LAB   /   증축 법규 사전검토',site.lot.address+' · '+(building.name||building.purpose||'선택 건축물'),
      '필지 고유번호  '+site.lot.pnu,'조회  '+retrieved(site),'자료  '+info,'비교 기준  '+basis+(local?' · '+zoneName:''),
      '규정 검토일  '+revision+' · 변경 고시와 경과조치 별도 확인','검토 시각  '+kst(new Date().toISOString()),
      '',summary,'설계 검토용 · 인허가 적합 여부는 허가권자 및 관계전문가 확인 필요',
      '',plan?.title??'직접 입력',...(Object.keys(fields) as Field[]).filter(k=>!!values[k])
        .map(k=>fields[k]+'  '+values[k]+(changed.includes(k)?'  [직접 입력]':'')),
      '용도 조건  '+categories[category], '표시값은 반올림하며 비교는 원래 값으로 합니다.',
      ...(local&&zone?'높이 구역 선택  '+zoneName:[]),
      ...(source&&incomplete?['도면과 필지 동일 여부 수동 확인']:[]),
      ...rows.flatMap(r=>['','['+r.state+']  '+r.name,r.text,r.refs.map(k=>authorities[k][0]).join(' / ')]),
      '','검토 근거',...refs.map(k=>authorities[k].join('  ')),...(plan?['','도면 근거',...plan.notes]:[])].join('\n');
  }
  function download(){
    if(!valid)return;
    const file=new Blob(['\uFEFF'+report()+'\n\n'+siteReport(site,building)],{type:'text/plain;charset=utf-8'});
    const a=document.createElement('a');
    a.download='증축법규검토_'+site.lot.address+'.txt';
    a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function field(key:Field,hint?:string){
    return <label key={key}>{fields[key]}
      <input type="text" value={values[key]} inputMode={key==='above'?'numeric':'decimal'} maxLength={16} placeholder={hint||'미확인'}
        onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}
        onChange={e=>setValues({...values,[key]:e.target.value.trim()})}/>
    </label>;
  }
  function reset(){
    setValues(initial);setCategory('unknown');setZone(undefined);setConfirmed(false);
  }
  return <div className={s.stack}>
    {docs&&source&&plan&&<SiteOverlay scan={source.scan} docs={docs} site={site} areaContext={{ctx,scenario}}
      title={plan.title+' · '+(plan.floor?plan.floor+'층 ':'')+(plan.use??'')}
      conflict={discrepancies(ctx).length>0} matched={!!plan.address}/>}
    {plan&&<div className={s.bar}><h3>원안 면적표와 법규 검토</h3><small>04-2　/　수정 전</small></div>}
    <div className={s.source}>{info}<br/>대장 기준 · {building.above??'—'}층 / 연면적 {format(building.gross)}㎡ / 높이 {building.height??'—'}m
      {plan&&<details><summary>도면 원문 대조 · {plan.floor&&plan.floor+'층 '}{plan.use} {plan.added!==undefined&&'+'+format(plan.added)+'㎡'}</summary>
        {plan.notes.map((line,i)=><p key={i}>{line}</p>)}</details>}
    </div>
    {incomplete&&<label className={s.confirm}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>같은 필지와 건축물의 도면임을 확인했습니다.</label>}
    <div className={s.bar}><strong>증축 후 계획</strong><button type="button" onClick={reset}>{plan?'도면 값 복원':'대장 값 복원'}</button></div>
    <div className={s.grid}>
      {field('area')}{field('footprint')}{field('gross')}{field('far')}{field('above')}{field('height')}
      <label className={s.wide}>증축 용도 확인
        <select value={category} onChange={e=>setCategory(e.target.value as Scenario['category'])}>
          {Object.entries(categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
      </label>
    </div>
    <p>{plan?'면적표의 변경 후 수치로 시작합니다.':'계획값으로 바꾸세요. 대장과 동일한 항목은 그대로 둡니다.'} 철거 없이 늘어나는 면적을 검토합니다. 용적률 산정용 면적은 별도로 입력하세요.</p>
    {changed.includes('gross')&&!changed.includes('far')&&<p className={s.changed}>연면적을 수정했습니다. 용적률 산정용 면적은 이전 값으로 유지됩니다. 제외 면적과 산입 범위를 확인하세요.</p>}
    <details className={s.limits}><summary>적용 기준·주차 누계 조정 · {basis}</summary>
      <p>빈칸에는 적용 가능한 기본 기준만 씁니다. 직접 입력한 값이 우선합니다. 이전 증축 누계가 없음을 확인한 경우만 0을 입력하세요.</p>
      <div className={s.grid}>
        {field('coverageLimit',quasi?'기본 60':'기준 확인')}{field('farLimit',quasi&&!special&&category!=='other'?'기본 400':'기준 확인')}
        {field('heightLimit',local?'70 / 100':'기준 확인')}{seoul&&field('carried','0 이상 0.5 미만')}
        {local&&<label className={s.wide}>최고높이 구역
          <select value={zone??''} onChange={e=>setZone(e.target.value as Scenario['zone']||undefined)}>
            <option value="">미확정 · 두 구역 대조</option><option value="street">아차산로 구역 · 100m</option><option value="other">그 외 일반구역 · 70m</option>
          </select></label>}
      </div>
    </details>
    {changed.length>0&&<p className={s.changed}>직접 입력 · {changed.map(k=>fields[k]).join(' / ')}. 아래 결과는 수정한 조건으로 다시 계산합니다.</p>}
    {errors.length>0&&<div role="alert" className={s.error}>{errors.map((m,i)=><p key={i}>{m}</p>)}</div>}
    {valid&&<section aria-label="증축 법규 검토 결과" className={s.stack}>
      <div className={s.summary} aria-live="polite">
        <small>{basis} · 규정 검토일 {revision}</small>
        <h4>{summary}</h4>
        <dl>{[['증축 면적','+'+format(metrics.delta)+'㎡'],['건폐율',metrics.coverage.toFixed(2)+'%'],
          ['용적률',metrics.farRate===undefined?'미확인':metrics.farRate.toFixed(2)+'%'],['계획 높이',values.height?values.height+'m':'미확인']].map(([key,v])=>
          <div key={key}><dt>{key}</dt><dd>{v}</dd></div>)}</dl>
      </div>
      <p>기준을 넘는지 반올림 전 수치로 비교합니다. 기준 이내인 항목도 인허가 적합을 보증하지 않습니다. 특별계획구역·개별 고시와 허가 신청일의 최신 규정을 확인하세요.</p>
      <div className={s.bar}><strong>항목별 근거와 조치</strong>
        <button className="primary" type="button" onClick={download}>법규 검토표 내려받기</button></div>
      <div className={s.list}>{rows.map(r=><div key={r.name} className={s.finding}>
        <div><b>{r.name}</b><span data-state={r.state}>{r.state}</span></div>
        <div><p>{r.text}</p><div className={s.refs}>{r.refs.map(k=>
          <a key={k} href={authorities[k][1]} target="_blank" rel="noreferrer">{authorities[k][0]} ↗</a>)}</div></div>
      </div>)}</div>
      {addNote&&<button type="button" disabled={disabled} onClick={()=>addNote(report())}>법규 검토표를 층별 대조 메모에 추가</button>}
    </section>}
  </div>;
}

export default function ExtensionReview(props:Props){
  const [docs,setDocs]=useState<CadListing>();
  const [name,setName]=useState('');
  const [source,setSource]=useState<Source>();
  const [manual,setManual]=useState(false);
  const [index,setIndex]=useState(0);
  const [progress,setProgress]=useState('');
  const [error,setError]=useState('');
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>active.current?.abort(),[]);
  function clear(){
    active.current?.abort();active.current=undefined;
    setError('');setSource(undefined);setManual(false);setProgress('');setIndex(0);
  }
  async function start(scan:boolean){
    clear();if(!scan){setDocs(undefined);setName('');}
    const controller=new AbortController();
    active.current=controller;
    const signal=controller.signal;
    setProgress(scan?'선택한 모형을 읽는 중…':'열린 DWG 확인 중…');
    try{
      const {cadDocuments,cadScan}=await import('@/lib/cad-client');
      signal.throwIfAborted();
      if(!scan){
        const list=await cadDocuments(signal);signal.throwIfAborted();
        if(!list.documents.length)throw new Error('ZYXCAD에서 면적표가 있는 DWG를 열고 다시 연결하세요.');
        setDocs(list);
        const suffix=props.site.lot.address.split(' ').slice(-2).join('');
        const match=list.documents.filter(d=>d.name.replace(/\s/g,'').includes(suffix));
        if(match.length===1)setName(match[0].name);
        else if(list.documents.length===1)setName(list.documents[0].name);
      }else{
        const data=await cadScan(name,'model',signal,(n,t)=>{if(!signal.aborted)setProgress('모형 읽는 중 · '+n+' / '+t);});
        signal.throwIfAborted();
        const plans=extensionPlans(data);
        setSource({name:data.name,readAt:data.readAt,total:data.total,plans,scan:data});
        setIndex(plans.length===1?0:-1);
      }
    }catch(e){
      if(!signal.aborted)setError(e instanceof Error?e.message:'도면을 읽을 수 없습니다. PC 연결을 확인하세요.');
    }finally{
      if(active.current===controller){active.current=undefined;setProgress('');}
    }
  }
  const plan=source?.plans[index];
  return <section className={s.panel} aria-label="건축법규 자동 검토">
    <div className={s.bar}><div><small>04-2 ~ 04-5　/　증축과 배치</small><h3>건축법규 자동 검토</h3></div>
      <div className={s.buttons}>
        <button type="button" className="primary" onClick={()=>void start(false)} disabled={!!progress}>{docs?'DWG 목록 새로고침':'ZYXCAD 연결'}</button>
        <button type="button" onClick={()=>{clear();setManual(!manual);}} disabled={!!progress}>{manual?'입력 닫기':'계획값 직접 입력'}</button>
      </div>
    </div>
    <p>서울시 지적도와 배치도를 겹쳐 수정안을 만들고 외곽선과 면적을 다시 계산합니다. 면적표가 있는 주 도면을 먼저 읽고, 기둥과 기존 벽체가 있는 상세도를 대조하세요. PC의 LV LAB DWG 연결 앱이 필요합니다. 지도 조회에는 필지 번호만 쓰며 도면은 브라우저 안에서 처리합니다.</p>
    {docs&&<div className={s.buttons}>
      <label>열린 DWG 선택
        <select value={name} onChange={e=>{clear();setName(e.target.value);}} disabled={!!progress}>
          <option value="">검토할 도면 선택</option>
          {docs.documents.map((d,i)=><option value={d.name} key={i}>{d.name}{docs.active===d.name?' · 활성 도면':''}</option>)}
        </select></label>
      <button type="button" className="primary" onClick={()=>void start(true)} disabled={!!progress||!name}>도면 읽고 법규 검토</button>
    </div>}
    {progress&&<div role="status">{progress} <button type="button" onClick={clear}>취소</button></div>}
    {error&&<div role="alert" className={s.error}>{error}</div>}
    {source&&source.plans.length>1&&<label>변경 후 면적표 선택
      <select value={index} onChange={e=>setIndex(Number(e.target.value))}><option value={-1}>검토할 면적표 선택</option>
        {source.plans.map((p,i)=><option key={i} value={i}>{p.title} · {format(p.after.gross)}㎡</option>)}</select>
    </label>}
    {source&&!source.plans.length&&<p>변경 후 면적표가 없어 배치도만 검토합니다. 면적 검토는 계획값을 직접 입력할 수 있습니다.</p>}
    {docs&&source&&!source.plans.length&&<SiteOverlay key={source.readAt+index} scan={source.scan} docs={docs} site={props.site}
      title="면적표 미확인" conflict={false} matched={false}/>}
    {(manual||plan)&&<Worksheet key={(source?.readAt??'manual')+index} {...props} plan={plan} source={source} docs={docs}/>}
  </section>;
}
