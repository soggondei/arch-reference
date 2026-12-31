'use client';

import { useRef } from 'react';
import { authorities, categories, revision } from '@/lib/extension-review';
import type { AreaStudy, Review45 } from '@/lib/overlay-area';
import type { Evidence } from '@/lib/overlay-geometry';
import type { XY } from '@/lib/overlay-provider';
import { label, type Variant } from '@/lib/overlay-revision';
import s from './AreaReview.module.css';

const num=(v?:number,n=3)=>v===undefined||!Number.isFinite(v)?'—':v.toLocaleString('ko-KR',{minimumFractionDigits:n,maximumFractionDigits:Math.max(n,6)});
const rate=(v?:number)=>v===undefined?'—':v.toFixed(2)+'%';
const formula=(z:AreaStudy)=>z.floor?.parts.map(p=>num(p.length)+' × '+num(p.width)).join(' + ');
const layerNames='LV-MEAS-OUTER는 마감 포함 외곽선, LV-MEAS-FLOOR는 추정 바닥면적 산정선입니다.';
const identify=(choice:Variant)=>(choice==='buffer'?'A':'B')+'안 · '+label(choice);
const ids=(vs:string[])=>vs.map(v=>'#'+v).join(', ');
const numberList=(ps:XY[])=>JSON.stringify(ps.map(p=>p.map(v=>+v.toFixed(6))));
function risk(z:AreaStudy){
  const district=z.review?.rows.some(r=>r.refs.includes('district'));
  return district&&z.floor&&z.floor.area<=50&&z.outerArea!==undefined&&z.outerArea>50?
    '산정선과 마감 외곽의 면적이 50㎡를 사이에 두고 갈립니다. 성수 시행지침 제46조의 자문 생략 여부는 확정 면적과 동별 누계를 확인한 뒤 판단하세요.':'';
}
function numbers(r:Review45){
  const m=r.metrics;
  return ['산정 대지 '+num(r.scenario.area)+'㎡ · 건축면적 '+num(r.scenario.footprint)+'㎡ · 층수 '+r.scenario.above+'층 · 높이 '+num(r.scenario.height)+'m',
    '증축 '+num(m?.delta)+'㎡ · 연면적 '+num(r.scenario.gross)+'㎡ · 용적률 산정용 '+num(r.scenario.far)+'㎡',
    '건폐율 '+rate(m?.coverage)+' · 용적률 '+rate(m?.farRate)+' · '+categories[r.scenario.category]];
}
export function areaReport(z:AreaStudy){
  const {floor,review,outer}=z;
  return ['05    외곽선과 수정안 면적  /  CAD 좌표 단위 m  /  설계 사전검토',
    ...(z.reason?[z.reason]:[]),
    ...(outer?['마감 외곽 '+num(z.sourceOuter)+' → '+num(z.outerArea)+'㎡ · 외곽 근거 '+ids(z.handles),
      'LV-MEAS-OUTER  '+numberList(outer)]:[]),
    ...(floor?['산정축 원안 '+num(floor.sourceArea)+'㎡ · 수정안 '+formula(z)+' = '+num(floor.area)+'㎡',
      '산정 근거 '+ids(floor.anchors.concat(floor.joint)),'LV-MEAS-FLOOR  '+numberList(floor.ring)]:[]),
    ...z.notes,risk(z),
    ...(review?['','06    수정안 법규 재검토  /  기준 검토일 '+revision,...numbers(review),
      review.summary,'표시값은 반올림합니다. 아래 수치는 측량·허가용 확정값이 아닙니다.',
      ...review.rows.flatMap(v=>['','['+v.state+'] '+v.name,v.text,v.refs.map(k=>authorities[k][0]).join(' / ')]),
      '','검토 근거',...Array.from(new Set(review.rows.flatMap(v=>v.refs))).map(k=>authorities[k].join('  '))]:[])];
}
type Props={current:AreaStudy;studies:Record<Variant,AreaStudy|undefined>;choice:Variant;
 select:(v:Variant)=>void;title:string;source:string;items:Evidence[];onSave:(svg:string)=>void};

function Plot({current:z,title,choice,items,onSave}:Props){
  const svg=useRef<SVGSVGElement>(null);
  if(!z.outer)return null;
  const range=(i:number)=>{
    const v=z.outer!.map(p=>p[i]);
    const lo=Math.min(...v),hi=Math.max(...v);
    return {mid:(lo+hi)/2,size:hi-lo};
  };
  const u=range(0),v=range(1),k=Math.min(462/u.size,243/v.size);
  const px=(p:XY)=>+(261+(p[0]-u.mid)*k).toFixed(4);
  const py=(p:XY)=>+(171-(p[1]-v.mid)*k).toFixed(4);
  const pts=(vs:XY[])=>vs.map(p=>px(p)+','+py(p)).join(' ');
  return <div className={s.plot}>
    <svg xmlns="http://www.w3.org/2000/svg" ref={svg} viewBox="0 0 522 373" role="img" aria-label="수정안 외곽선과 바닥면적 산정선 비교" width="100%" fontFamily="Malgun Gothic,sans-serif">
      <title>{title} · {identify(choice)} · 도면 좌표 기준</title>
      <rect width="522" height="373" fill="#f7faf9"/>
      <text x="17" y="25" fill="#1a3f36" fontSize="13" fontWeight="700">{title.slice(0,37)} · {identify(choice)}</text>
      <polygon points={pts(z.outer)} fill="#ffefd8" stroke="#ad5906" strokeWidth="2.2"/>
      {z.floor&&<polygon points={pts(z.floor.ring)} fill="#d9eee9" stroke="#006758" strokeDasharray="8 3" strokeWidth="2.1"/>}
      {items.map((e,i)=>e.kind==='기둥'?<polygon key={i} fill="#1c5149" points={pts(e.points)}><title>{e.layer+' #'+e.handle}</title></polygon>:
        /기존.*RC/i.test(e.layer)?<polyline key={i} fill="none" points={pts(e.points)} stroke="#516b87" strokeWidth="1.1"/>:null)}
      {z.outer.map((p,i)=><circle key={i} cx={px(p)} cy={py(p)} r="2.7" fill="#ad5906"/>)}
      {z.floor&&<g textAnchor="middle" fill="#10463f">
        <text x="261" y="165" fontSize="13">증축 바닥면적 추정</text>
        <text x="261" y="193" fontWeight="700" fontSize="23">{num(z.floor.area)}㎡</text>
      </g>}
      <path d="M17 323h26" stroke="#ad5906" strokeWidth="2.4"/>
      <text x="50" y="327" fontSize="13" fill="#723b08">마감 외곽 {num(z.outerArea)}㎡</text>
      {z.floor&&<><path d="M260 323h26" stroke="#006758" strokeWidth="2.4" strokeDasharray="7 3"/>
        <text x="293" y="327" fontSize="13" fill="#10463f">축선 추정 {num(z.floor.area)}㎡</text></>}
      <text x="17" y="354" fontSize="11.5" fill="#476357">도면 좌표 기준 · 외부 부속 별도 · 설계 검토용 · 시공 및 측량용 사용 불가</text>
    </svg>
    <button type="button" onClick={()=>svg.current&&onSave(svg.current.outerHTML)}>면적 산정도 SVG 저장</button>
  </div>;
}
export default function AreaReview(props:Props){
  const {current:z,choice,studies,select,source}=props;
  const {review:r,floor}=z;
  const list:[string,(r?:Review45)=>string][]=[
    ['증축 추정 ㎡',v=>num(v?.metrics?.delta)],['연면적 ㎡',v=>num(v?.scenario.gross)],
    ['용적률 산정용 ㎡',v=>num(v?.scenario.far)],['용적률',v=>rate(v?.metrics?.farRate)],
    ['건축면적 ㎡',v=>num(v?.scenario.footprint)],['건폐율',v=>rate(v?.metrics?.coverage)],
  ];
  const cols=[z.prior,studies.buffer?.review,studies.compact?.review];
  return <section className={s.wrap} aria-label="수정안 면적과 법규 재검토">
    <div className={s.top}><h3>외곽선·면적·법규 재검토</h3><small>04-5　/　{identify(choice)}</small></div>
    <p className={s.small}>{source}</p>
    {z.reason&&<p className={s.warn} role="status">{z.reason}</p>}
    {z.outer&&<div className={s.split}>
      <Plot {...props}/>
      <div className={s.data} aria-live="polite">
        <strong>마감 외곽 {num(z.outerArea)}㎡</strong>
        <p>외벽·마감 {z.handles.length}개 객체에서 닫힌 외곽선 {z.outer.length}점을 추출했습니다. 접점은 1mm 이내에서 맞춥니다.</p>
        {floor&&<>
          <strong>증축 추정 {num(floor.area)}㎡</strong>
          <p>{formula(z)} = {num(floor.area)}㎡</p>
          <p>원안 치수축 {num(floor.sourceArea)}㎡ 대비 {num(Math.abs(floor.sourceArea-floor.area))}㎡ {floor.area<=floor.sourceArea?'감소':'증가'}</p>
          <p>{z.notes[0]}</p>
          {!!floor.joint.length&&<p>{z.notes[1]}</p>}
        </>}
      </div>
    </div>}
    {z.outer&&<div className={s.scroller}>
      <table className={s.table}>
        <caption>면적 및 건폐율·용적률 비교</caption>
        <thead><tr><th>검토 항목</th><th>원안</th>{(['buffer','compact'] as const).map(v=><th key={v}>
          <button type="button" aria-pressed={choice===v} disabled={!studies[v]} onClick={()=>select(v)}>{v==='buffer'?'A안':'B안'}</button></th>)}</tr></thead>
        <tbody><tr><th>마감 외곽 ㎡</th>{[z.sourceOuter,studies.buffer?.outerArea,studies.compact?.outerArea].map((n,i)=>
          <td key={i} data-current={i===(choice==='buffer'?1:2)}>{num(n)}</td>)}</tr>
        {list.map(([name,read])=><tr key={name}><th>{name}</th>{cols.map((v,i)=>
          <td key={i} data-current={i===(choice==='buffer'?1:2)}>{read(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>}
    {r&&<>
      <div className={s.notice}>
        <b>{identify(choice)}　/　{r.rows.length}개 항목 재검토</b>
        <p>{r.summary} · {categories[r.scenario.category]}</p>
        <p>{z.notes.find(t=>t.startsWith('하부층'))}</p>
      </div>
      {risk(z)&&<p className={s.warn}>{risk(z)}</p>}
    </>}
    {z.outer&&<details><summary>원본 객체와 산정 조건</summary>
      <p>외곽선 {ids(z.handles)}</p>
      {floor&&<p>치수축 {ids(floor.anchors)}</p>}
      {z.notes.map((t,i)=><p key={i}>{t}</p>)}
      <p>{layerNames}</p>
    </details>}
    {r&&<div className={s.findings}>
      {r.rows.map(v=><details key={v.name}>
        <summary><span>{v.name}</span><b data-over={v.state==='기준 초과'}>{v.state}</b></summary>
        <p>{v.text}</p>
        {v.refs.map(k=><a key={k} href={authorities[k][1]} target="_blank" rel="noreferrer">{authorities[k][0]} ↗</a>)}
      </details>)}
      <small>산정선은 원안 면적표를 바탕으로 한 추정입니다. 기준 검토일 {revision} · 개별 고시·경과조치와 허가권자 확인 필요</small>
    </div>}
  </section>;
}
