'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { SiteResult } from '@/lib/site-types';
import type { CadScan, CadListing } from '@/lib/cad-client';
import type { CadastralMap, XY } from '@/lib/overlay-provider';
import { overlayCandidates, type CadSite } from '@/lib/overlay-cad';
import { evidence, reviewOverlay, ringArea, statusOf, type OverlayResult } from '@/lib/overlay-geometry';
import { label, planRevision, type Variant, type Revision } from '@/lib/overlay-revision';
import { revisionDxf } from '@/lib/overlay-dxf';
import { studyArea, type AreaContext } from '@/lib/overlay-area';
import AreaReview, { areaReport } from './AreaReview';
import DesignStudio from './DesignStudio';
import BuildingReview from './BuildingReview';
import css from './SiteOverlay.module.css';

const mapUrl='https://urban.seoul.go.kr/view/m/map/main.html';
const civil='https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1029319907';
const city='https://www.law.go.kr/LSW/ordinInfoR.do?ordinSeq=2171799#J22802287';
const guide='https://www.data.go.kr/data/15123899/openapi.do';
const n=(x?:number)=>x===undefined?'—':x.toFixed(3);
const stamp=(iso:string)=>new Date(iso).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST';
const tag=(v:{layer:string;handle:string})=>v.layer+' #'+v.handle;
const save=(content:string,name:string,type:string)=>{
  const link=document.createElement('a');link.download=name;
  link.href=URL.createObjectURL(new Blob([content],{type:type+';charset=utf-8'}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
type Props={site:SiteResult;scan:CadScan;docs:CadListing;matched:boolean;conflict:boolean;title:string;areaContext?:AreaContext};
type CanvasProps={result:OverlayResult;map:CadastralMap;refEl:RefObject<SVGSVGElement|null>;title:string;handle:string;prior?:OverlayResult};
function Diagram({map,result:r,refEl,title,handle,prior}:CanvasProps){
  const xs=map.ring.map(p=>p[0]),ys=map.ring.map(p=>p[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const k=Math.min(384/(maxX-minX),330/(maxY-minY));
  const x=(p:XY)=>+(276+(p[0]-(minX+maxX)/2)*k).toFixed(2);
  const y=(p:XY)=>+(230-(p[1]-(minY+maxY)/2)*k).toFixed(2);
  const pts=(ps:XY[])=>ps.map(p=>x(p)+','+y(p)).join(' ');
  const path=(ps:XY[])=>'M'+pts(ps)+'Z';
  const size=[.05,.1,.25,.5,1,2,5,10,20,50].filter(size=>size*k<90).pop()??.01;
  const codes=prior?['#135747','#7b8394','#027464','#c42d25']:['#135747','#3262bb','#223746','#c42d25'];
  const clip=prior?'lv-revision-window':'lv-overlay-window';
  return <svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label={prior?'원안과 수정안 비교도':'서울시 지적도와 CAD 배치도 중첩도'} ref={refEl}
    viewBox="0 0 552 546" fontFamily="Malgun Gothic, sans-serif" width="100%" style={{display:'block',background:'white'}}>
    <title>{title} · {handle} · 지적도와 배치도 중첩</title>
    <defs><clipPath id={clip}><rect x="1" y="1" width="550" height="454"/></clipPath></defs>
    <rect width="552" height="546" fill="white"/>
    <g clipPath={'url(#'+clip+')'}>
      <rect width="552" height="455" fill="#f0f3ef"/>
      {Array.from(new Set(map.near.map(v=>v.pnu))).map(id=>{
        const rows=map.near.filter(v=>v.pnu===id);
        return <path key={id} d={rows.map(v=>path(v.ring)).join(' ')} fillRule="evenodd"
          fill={/도$/.test(rows[0].label)?'#e0e6eb':'#f4f5ef'} stroke="#c3cbc6" strokeWidth="1"/>;})}
      <polygon points={pts(map.ring)} fill="#ffffff" stroke={codes[0]} strokeWidth="2.3"/>
      {r.rows.map(({side,limit},i)=>limit&&<polygon key={i} points={pts([side.a,side.b].concat(
        [limit.start,limit.end].sort((a,b)=>Math.hypot(a[0]-side.b[0],a[1]-side.b[1])-Math.hypot(b[0]-side.b[0],b[1]-side.b[1]))))}
        fill="#f7b8a5" opacity=".45"/>)}
      {prior?prior.mapped.map((m,i)=><polyline key={i} points={pts(m.points)} fill="none" stroke={codes[1]} strokeWidth="1.35" strokeDasharray="4 3"/>):
        <polygon points={pts(r.base)} fill="none" stroke={codes[1]} strokeWidth="2" strokeDasharray="6 4"/>}
      {r.mapped.map((m,i)=><polyline key={i} points={pts(m.points)} fill={m.kind==='기둥'?codes[2]:'none'}
        stroke={codes[2]} strokeWidth={m.kind==='외곽'?2.2:1.12} strokeLinejoin="round"><title>{tag(m)}</title></polyline>)}
      {map.limits.map((l,i)=><polyline key={i} points={pts(l.points)} fill="none"
        stroke={r.rows.some(v=>v.limit?.id===l.id)?codes[3]:'#a76660'} strokeDasharray="9 3 2 3" strokeWidth="2.4"><title>건축한계선 {l.id}</title></polyline>)}
      {r.rows.map(({actual,clear,direction,side,neighbor},i)=>{
        const p:XY=[(side.a[0]+side.b[0])/2,(side.a[1]+side.b[1])/2];
        const tx=Math.max(60,Math.min(492,x(p)-side.normal[0]*64));
        const ty=Math.max(26,Math.min(428,y(p)+side.normal[1]*48));
        return <g key={i}>
          {actual&&<line x1={x(actual.point)} y1={y(actual.point)} x2={x(actual.foot)} y2={y(actual.foot)} stroke="#24725f" strokeWidth="1.7"/>}
          {clear&&clear.value<0&&<g><line x1={x(clear.point)} y1={y(clear.point)} x2={x(clear.foot)} y2={y(clear.foot)} stroke={codes[3]} strokeWidth="3.7"/>
            <circle cx={x(clear.point)} cy={y(clear.point)} r="4.2" fill={codes[3]}/></g>}
          <g transform={'translate('+tx+' '+ty+')'} textAnchor="middle">
            <rect x="-56" y="-21" width="112" height="42" rx="5" fill="white" stroke="#ced6d4"/>
            <text y="-4" fontSize="11.8" fill="#475b53">{direction} · {neighbor||'경계 확인'}</text>
            <text y="13" fontSize="14" fontWeight="700" fill="#1a3931">{n(actual?.value)} m</text>
          </g>
        </g>;
      })}
      <g transform="translate(512 37)" textAnchor="middle" fill="#113b32"><text y="-10" fontSize="14" fontWeight="700">N</text><path d="M0,-5 L8,18 L0,13 L-8,18 Z"/></g>
      <g transform="translate(20 431)"><path d={'M0,-5 V0 H'+(size*k)+' v-5'} stroke="#163634" strokeWidth="2" fill="none"/>
        <text x="1" y="-9" fontSize="12" fontWeight="700" fill="#163634">{size} m</text></g>
    </g>
    {['연속지적도',prior?'원안':'CAD 대지',prior?'수정안':'검토 객체','건축한계선'].map((l,i)=><g key={i} transform={'translate('+(16+134*i)+' 477)'}>
      <line x2="24" y1="-4" y2="-4" stroke={codes[i]} strokeDasharray={i===1?'6 3':i===3?'8 2 2 2':undefined} strokeWidth="2.5"/>
      <text x="30" fontSize="13" fontWeight="600" fill="#203734">{l}</text></g>)}
    <text x="16" y="505" fontWeight="700" fontSize="13" fill="#1a3931">{title.slice(0,40)} · {handle}</text>
    <text x="16" y="529" fontSize="12" fill="#496056">서울도시계획포털 · EPSG:5186 · 경계까지의 참고 거리 · 측량용 사용 불가</text>
  </svg>;
}

const mm=(value:number)=>Math.round(value*1000)+'mm';
const sign=(x:number)=>x>=0?'+'+n(x):n(x);
const axes=['X','Y'];
const changeLabel=(r:Revision,a:Revision['adjustments'][number])=>
  r.before.rows[a.index].direction+'측 외곽 '+mm(a.move)+' 안쪽 이동'+
  (a.depth!==undefined?' · 마감 '+mm(a.finishMove)+' 조정':'');
const caution='선택한 층의 후보 선분으로 만든 배치 검토안입니다. 실측 경계와 구조·방수·단열·피난·도로 건축선을 확인하세요. 수정 후 면적과 법규는 아래 04-5에서 확인하세요.';
function Proposal({scan,detail,mainScale,map,primary,all,before,title,details,file,scale,notices,areaContext}:{
  map:CadastralMap;primary:CadSite;all:ReturnType<typeof evidence>;before:OverlayResult;
  scan:CadScan;detail?:CadScan;mainScale:number;
  title:string;details:string;file:string;scale:number;notices:string[];areaContext?:AreaContext;
}){
  const [mode,choose]=useState<Variant>('buffer');
  const [error,setError]=useState('');
  const svg=useRef<SVGSVGElement>(null);
  const attempts=useMemo(()=>{
    const calc=(which:Variant)=>planRevision(before,all,which,next=>reviewOverlay(map,primary,next,before.fit.shift).output);
    return {buffer:calc('buffer'),compact:calc('compact')};
  },[map,primary,all,before]);
  const choice=attempts[mode].result?mode:attempts.buffer.result?'buffer':'compact';
  const result=attempts[choice].result;
  const studies=useMemo(()=>{
    const get=(v:Variant)=>{const z=attempts[v].result;return z?studyArea(all,z,areaContext):undefined;};
    return {buffer:get('buffer'),compact:get('compact')};
  },[attempts,all,areaContext]);
  const study=studies[choice];
  const height=study?.review?.scenario.height,lower=areaContext?.ctx.plan?.before.height;
  const head=<div className={css.line}><h3>설계 수정안 자동 생성</h3><small>04-4　/　건축한계선·이격거리</small></div>;
  if(!result)return <section className={css.proposal} aria-label="설계 수정안 검토">{head}
    <p>{Array.from(new Set([attempts.buffer.reason,attempts.compact.reason])).join(' ')}</p></section>;
  const r=result,after=r.after;
  const axis=axes[r.axis],variant=label(choice),prefix='설계수정_'+file.replace('대지중첩_','')+'_'+variant;
  const targets=r.adjustments.map(a=>changeLabel(r,a));
  const columns=r.changes.filter(t=>t.kind==='기둥').length;
  const warnings=[caution,
    '지목이 도로가 아닌 인접 경계의 0.5m는 특별한 관습이 없는 경우의 민법상 참고값입니다. 측량과 허가 기준은 별도 확인하세요.',
    ...(r.margin<before.fit.max?['선택한 여유가 최대 정렬 잔차보다 작습니다. 경계가 달라지면 기준을 벗어날 수 있습니다.']:[]),
    r.hasCore?'기존·존치로 인식된 선은 고정했습니다.': '고정 구조체가 식별되지 않았습니다. 기존 구조체가 표시된 상세도를 추가 대조하세요.',
    ...r.adjustments.flatMap(a=>a.depth!==undefined?['고정선까지 마감 공간 '+mm(a.depth)+' → '+mm(a.depth-a.finishMove)+' · 외피 상세의 시공 가능성 확인 필요']:[]),
    ...(columns?['기둥 '+columns+'개가 이동합니다. 하부 지지점과 접합부를 구조기술자와 재검토하세요.']:[]),
    ...notices];
  function table(){
    const lines=['LV LAB   /   배치 수정 검토   /   '+variant,title,details,'필지 '+map.pnu+' · 지도 기준 '+stamp(map.checkedAt),
      '대지 #'+primary.handle+' · CAD 1단위 '+scale+'m · 정렬 최대 잔차 '+n(before.fit.max)+'m',
      '추가 목표 여유 '+n(r.margin)+'m · 해당 경계에서 지적도와 도면 양쪽을 재계산했습니다.',
      '전체 후보 '+all.length+'개 중 '+r.changes.length+'개 수정 · 도면 '+axis+'축 방향 전체 폭 '+n(r.width)+' → '+n(r.nextWidth)+'m',
      ...targets,'','01    경계별 재검토  /  원안 → 수정안  /  m',
      ...after.rows.flatMap((v,i)=>{
        const b=before.rows[i];
        return [v.direction+'측 '+v.neighbor+' · 지적도 '+n(b.actual?.value)+' → '+n(v.actual?.value)+' · CAD '+n(b.drawing?.value)+' → '+n(v.drawing?.value),
          v.limit?'지정선 '+v.limit.id+' · 후퇴 '+n(v.limit.offset)+' · 한계선 여유 '+n(b.clear?.value)+' → '+n(v.clear?.value):v.road?'도로 건축선 별도 확인':'인접대지 0.5m 참고',
          '수정 후 지적도 최근접 '+(v.actual?tag(v.actual.source):'미확인')];
      }),'','02    검토 조건',...warnings,'',
      '03    객체별 이동  /  CAD '+axis+'축  /  꼭짓점별 최소~최대 변화량(m)',
      ...r.changes.map(v=>tag(v)+'  '+sign(v.min)+' ~ '+sign(v.max)),'',
      '04    수정 도형  /  원본 CAD 좌표  /  단위 m',
      ...r.items.map(e=>tag(e)+'  '+JSON.stringify(e.points.map(p=>p.map(z=>+z.toFixed(6))))),
      '',mapUrl,civil,city,guide,'',...(study?areaReport(study):[])];
    save('\uFEFF'+lines.join('\n'),prefix+'.txt','text/plain');
  }
  function exportCad(){
    setError('');
    const measurement=study?.outer?{outer:study.outer,floor:study.floor?.ring,basis:'columns' as const}:undefined;
    try{save(revisionDxf({before,after,scale,measurement,label:choice==='buffer'?'A - BUFFER':'B - COMPACT'}),prefix+(measurement?'_면적선':'')+'.dxf','application/dxf');}
    catch{setError('수정안 좌표나 단위를 확인할 수 없어 DXF 저장을 중단했습니다.');}
  }
  return <section className={css.proposal} aria-label="설계 수정안 검토">
    {head}
    <p>전체 후보 {all.length}개를 기준으로 배치를 조정하고 지적도와 CAD 경계에서 다시 측정했습니다. 원본은 바뀌지 않습니다.</p>
    <div className={css.variants}>
      {(['buffer','compact'] as const).map(v=>{
        const {result:z,reason}=attempts[v];
        return <button type="button" key={v} aria-pressed={choice===v} disabled={!z} onClick={()=>{choose(v);setError('');}}>
          <b>{v==='buffer'?'A':'B'}　{label(v)}</b>
          <span>{z?'목표 여유 '+n(z.margin)+'m · 도면 폭 '+n(z.nextWidth)+'m':reason}</span>
        </button>;
      })}
    </div>
    <div className={css.compare}>
      <div className={css.graph}><Diagram result={after} prior={before} map={map} refEl={svg} title={title} handle={variant}/></div>
      <div className={css.read} aria-live="polite">
        <h4>{variant}　/　원안 → 수정안</h4>
        {after.rows.map((v,i)=>{
          const b=before.rows[i],a=r.adjustments.find(a=>a.index===i);
          return <div key={i} className={css.row}>
            <div className={css.line}><b>{v.direction}측 · {v.neighbor}</b><span>{a?'외곽 '+mm(a.move)+' 조정':v.road?'도로 확인':'거리 재계산'}</span></div>
            <p>지적도 {n(b.actual?.value)} → <b>{n(v.actual?.value)}m</b></p>
            <p>CAD {n(b.drawing?.value)} → {n(v.drawing?.value)}m</p>
            {v.clear&&b.clear&&<strong className={css.clearance}>한계선 여유 {sign(b.clear.value)} → {sign(v.clear.value)}m</strong>}
            {v.actual&&<small>최근접 {tag(v.actual.source)}</small>}
          </div>;
        })}
      </div>
    </div>
    <div className={css.source}><b>{targets.join('　/　')}</b>
      <p>도면 {axis}축 폭 {n(r.width)} → {n(r.nextWidth)}m · 변경 {r.changes.length}개 · 최대 정렬 잔차 {n(before.fit.max)}m</p>
      <p>인접대지 0.5m와 확인된 지정선에 {n(r.margin)}m의 설계 여유를 더했습니다. 도로 건축선은 별도 검토 대상입니다.</p>
    </div>
    <div className={css.note}>{warnings.slice(0,warnings.length-notices.length).filter((_,i)=>i!==1).map((w,i)=><p key={i}>{w}</p>)}</div>
    <details><summary>변경된 객체 {r.changes.length}개와 검토 조건</summary>
      <p>{details}</p>
      <p>{warnings[1]} <a href={civil} target="_blank" rel="noreferrer">민법 제242조</a></p>
      <p>오차 반영안은 정렬 최대 잔차와 0.10m 중 큰 값, 최소 조정안은 0.05m를 추가합니다. 법정 가산값이 아닙니다.</p>
      {notices.map((w,i)=><p key={i}>{w}</p>)}
      <p>원본 CAD {axis}축 기준 꼭짓점 이동량입니다. 부호는 해당 축의 방향을 나타냅니다.</p>
      {r.changes.map((e,i)=><div className={css.line} key={i}><small>{tag(e)}</small><small>{sign(e.min)} ~ {sign(e.max)}m</small></div>)}
    </details>
    {study&&<AreaReview current={study} studies={studies} choice={choice} select={choose} title={title} source={details}
      items={r.items} onSave={svg=>save(svg,prefix+'_면적선.svg','image/svg+xml')}/>}
    <div className={css.buttons}>
      <button type="button" className="primary" onClick={exportCad}>ZYXCAD 수정안 DXF 저장</button>
      <button type="button" onClick={table}>수정안 검토표 내려받기</button>
      <button type="button" onClick={()=>{if(svg.current)save(svg.current.outerHTML,prefix+'.svg','image/svg+xml');}}>수정 전후 비교도 저장</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    <small>ZYXCAD에서 DXF를 새 도면으로 여세요. LV-OLD는 원안, LV-NEW는 수정안, LV-LIMIT는 지정선입니다. 도면의 원점과 단위를 유지한 검토용 파일입니다.</small>
    {study?.outer&&height!==undefined&&height>0&&<details className={css.studio}>
      <summary>05-1　증축부 입체도와 AI 시안 비교</summary>
      <DesignStudio live={{title,variant:(choice==='buffer'?'A안':'B안')+' · '+variant,outer:study.outer,
        area:study.floor?.area,height,lower:lower!==undefined&&lower>0&&height>lower?lower:undefined}}/>
    </details>}
    <BuildingReview scan={scan} detail={detail} scale={mainScale} context={areaContext} studies={studies}/>
  </section>;
}

function Measurement({mainScale,site,map,primary,cad,scan,detail,description,warnings,scale,areaContext}:{
  mainScale:number;site:SiteResult;map:CadastralMap;primary:CadSite;cad:CadSite;scan:CadScan;detail?:CadScan;description:string;warnings:string[];scale:number;areaContext?:AreaContext;
}){
  const [group,setGroup]=useState('');
  const [orientation,setOrientation]=useState<number>();
  const svg=useRef<SVGSVGElement>(null);
  const all=useMemo(()=>evidence(cad),[cad]);
  const options=Array.from(new Set(all.map(v=>v.layer)));
  const items=useMemo(()=>group?all.filter(e=>e.layer===group):all,[group,all]);
  const {message,choices,output:r}=useMemo(()=>reviewOverlay(map,primary,items,orientation),[map,primary,items,orientation]);
  const concerns=r?.rows.filter(t=>statusOf(t,r.fit.max)==='침범 의심')??[];
  const title=site.lot.address;
  const file='대지중첩_'+title+(detail?'_상세도':'_주도면');
  const sc=detail||scan;
  const guard='연속지적도는 측량 성과가 아닙니다. CAD 외벽·기둥 등 선택된 선분의 거리만 비교했습니다. 경계복원측량과 허가도서로 최종 확인하세요.';
  const notices=[...warnings,...map.warnings,...cad.warnings];
  if(r?.boundaryAlert)notices.push('일부 선이 지적 경계에 닿거나 바깥에 있습니다. 선분 용도와 투영 범위를 확인하세요.');
  const fitText=r?'회전 '+r.fit.angle.toFixed(2)+'° · 모서리 '+r.rows.length+'점 · 평균제곱근 오차 '+n(r.fit.rms)+'m · 최대 '+n(r.fit.max)+'m':'';
  const areaText='대장 '+n(site.land?.area)+'㎡ · 연속지적도 '+n(ringArea(map.ring))+'㎡ · CAD 대지 '+n(primary.area)+'㎡';
  const layers='계산 범위 · '+(group||'전체 후보')+' '+items.length+'개';
  const conclusion=concerns.length?concerns.map(v=>v.direction+'측 '+n(Math.abs(v.clear!.value))+'m').join(' / ')+' 침범 의심':'건축한계선 및 인접 경계 확인 필요';
  function table(){
    if(!r)return;
    const lines=['LV LAB   /   지적도·배치도 중첩 검토',title,'필지 고유번호  '+site.lot.pnu,
      '지도 기준  서울도시계획포털 · EPSG:5186 · '+stamp(map.checkedAt),'주 도면  '+scan.name+' · '+stamp(scan.readAt),
      description,'대지 원본  '+tag(primary)+' · 1단위 = '+scale+'m',...(detail?['상세도  '+detail.name+' · '+stamp(detail.readAt)]:[]),
      layers,areaText,fitText+' · 회전·이동만 적용',conclusion,guard,'',
      '01    경계별 결과   /   m   /   지적도와 CAD 각 경계에서 같은 검토 객체까지의 최단거리',
      ...r.rows.flatMap(row=>[row.direction+'측 · '+(row.neighbor??'인접 미확인')+' · '+statusOf(row,r.fit.max),
        '지적도 '+n(row.actual?.value)+' · CAD '+n(row.drawing?.value)+' · 최근접 '+(row.actual?tag(row.actual.source):'미확인'),
        ...(row.limit?['한계선 ID '+row.limit.id+' · 경계에서 '+n(row.limit.offset)+' · 여유(음수는 침범 방향) '+n(row.clear?.value)+
          ' · 근거 '+(row.clear?tag(row.clear.source):'미확인')]:['자동 대응 한계선 미확인']),'']),
      '02    검토 조건','도로는 지목 기준입니다. 접도와 건축법상 건축선은 따로 확인하세요. 인접대지 0.5m는 특별한 관습이 없을 때의 민법상 참고 기준입니다.',
      '건축한계선은 지적변 대부분을 따라 평행한 지정선만 자동 비교합니다. 최대 오차는 정렬 잔차이며 측량 허용오차가 아닙니다.',
      ...notices,'','03    추적 자료','원본  '+sc.name,'좌표 단위 m · 평면 직각좌표 X,Y · EPSG:5186',
      '지적도  '+JSON.stringify(map.ring),'정렬된 CAD 대지  '+JSON.stringify(r.base),
      ...r.rows.flatMap(v=>v.limit?['건축한계선 '+v.limit.id+'  '+JSON.stringify([v.limit.start,v.limit.end])]:[]),
      ...r.mapped.map(x=>tag(x)+'  '+JSON.stringify(x.points.map(p=>p.map(v=>Number(v.toFixed(5)))))),
      '','04    원문','서울도시계획포털  '+mapUrl,'연속지적도 안내  '+guide,'민법 제242조  '+civil,'서울시 건축 조례 별표 4  '+city];
    save('\uFEFF'+lines.join('\n'),file+'.txt','text/plain');
  }
  return <div className={css.stack}>
    <div className={css.controls}>
      <label>검토 객체 레이어
        <select value={group} onChange={e=>setGroup(e.target.value)}><option value="">전체 후보 · {all.length}개</option>
          {options.map(l=><option key={l} value={l}>{l} · {all.filter(x=>x.layer===l).length}개</option>)}
        </select></label>
      {choices.filter(c=>c.max<=.30&&c.rms<=.20).length>1&&<label>CAD 회전 방향
        <select value={orientation??''} onChange={e=>setOrientation(e.target.value===''?undefined:Number(e.target.value))}>
          <option value="">자동 정렬</option>{choices.filter(c=>c.max<=.30&&c.rms<=.20).map(c=>
            <option key={c.shift} value={c.shift}>{c.angle.toFixed(2)}° · 최대 오차 {n(c.max)}m</option>)}
        </select></label>}
    </div>
    {message&&<p role="alert" className={css.note}>{message}</p>}
    {r&&<section aria-label="지적도 중첩 검토 결과" className={css.stack}>
      <div className={css.summary} data-risk={!!concerns.length} aria-live="polite">
        <strong>{conclusion}</strong><p>{layers} · {sc.name}</p>
        {r.boundaryAlert&&<p>경계 접촉이나 이탈이 있습니다. 검토 객체와 투영 범위를 확인하세요.</p>}
        {!cad.outlines.length&&<p>닫힌 건물 외곽선이 없어 선택된 선과 기호만 비교합니다. 마감면과 돌출부를 확인하세요.</p>}
      </div>
      <div className={css.compare}>
        <div className={css.graph}><Diagram map={map} result={r} refEl={svg} title={title} handle={'#'+primary.handle}/></div>
        <div className={css.read}>
          <h4>경계별 최단거리</h4>
          {r.rows.map((row,i)=>{
            const risk=statusOf(row,r.fit.max);
            return <div key={i} className={css.row}>
              <div className={css.line}><b>{row.direction}측 · {row.neighbor||'인접 미확인'}</b><span data-red={risk==='침범 의심'||row.crosses}>{risk}</span></div>
              <p>지적도 <b>{n(row.actual?.value)}m</b>　CAD {n(row.drawing?.value)}m</p>
              {row.limit&&<p>한계선 {n(row.limit.offset)}m · {row.clear?'여유 '+n(row.clear.value)+'m':'투영 확인'}</p>}
              <small>{row.actual&&tag(row.actual.source)} {row.limit&&' · 지정선 '+row.limit.id}</small>
            </div>;
          })}
        </div>
      </div>
      <div className={css.source}><b>{areaText}</b><p>{fitText} · 축척 유지</p>
        <p>음수 여유는 한계선 바깥입니다. 최대 오차는 도면 모서리를 맞춘 뒤 남은 차이입니다. 선분의 원래 위치와 측량 오차는 포함하지 않습니다.</p>
      </div>
      <p>{guard}</p>
      <p>지목이 도로인 변은 도로대장과 건축선을 따로 확인합니다. 그 밖의 인접대지는 특별한 관습이 없는 경우의 <a href={civil} target="_blank" rel="noreferrer">민법 제242조</a> 0.5m를 참고해 비교합니다. <a href={city} target="_blank" rel="noreferrer">서울시 건축 조례 별표 4</a>와 개별 계획도 확인하세요.</p>
      <div className={css.buttons}>
        <button type="button" className="primary" onClick={table}>중첩 검토표 내려받기</button>
        <button type="button" onClick={()=>{if(svg.current)save(svg.current.outerHTML,file+'.svg','image/svg+xml');}}>중첩도 SVG 저장</button>
      </div>
    </section>}
    <details><summary>출처·정렬 조건 및 제외 항목</summary>
      <p>{description} · 대지 {tag(primary)} · 1단위 {scale}m</p><p>지도 조회 {stamp(map.checkedAt)} · EPSG:5186</p>
      <p>대지의 대응 모서리로 회전과 이동만 적용합니다. 평행하게 한 변의 95% 이상을 덮는 가까운 안쪽 지정선만 비교합니다. 미표시는 규제 없음을 뜻하지 않습니다.</p>
      {notices.map((m,i)=><p key={i}>{m}</p>)}
      <p><a href={mapUrl} target="_blank" rel="noreferrer">서울도시계획포털 지도 ↗</a>　<a href={guide} target="_blank" rel="noreferrer">연속지적도 안내 ↗</a></p>
    </details>
    {r&&(group?<p className={css.note}>설계 수정안을 보려면 검토 객체 레이어를 전체 후보로 변경하세요.</p>:
      <Proposal scan={scan} detail={detail} mainScale={mainScale} key={r.fit.shift} map={map} primary={primary} all={all} before={r} title={title} file={file} scale={scale} notices={notices} areaContext={areaContext}
        details={description+' · '+scan.name+(detail?' · '+detail.name:'')+' · '+stamp(sc.readAt)}/>)}
  </div>;
}

function Compare({map,primary,baseWarnings,scale,...props}:Props&{map:CadastralMap;primary:CadSite;baseWarnings:string[];scale:number}){
  const [detail,setDetail]=useState<CadScan>();
  const [other,setOther]=useState('');
  const [wait,setWait]=useState('');
  const [error,setError]=useState('');
  const request=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>request.current?.abort(),[]);
  const aux=useMemo(()=>detail&&overlayCandidates(detail,props.site.land?.area,undefined,primary),[detail,props.site.land?.area,primary]);
  const cad=aux?.sites[0]??primary;
  function reset(){request.current?.abort();request.current=undefined;setError('');setWait('');setDetail(undefined);}
  async function read(){
    reset();
    const token=new AbortController();request.current=token;
    setWait('상세도 대조 중…');
    try{
      const {cadScan}=await import('@/lib/cad-client');
      token.signal.throwIfAborted();
      const data=await cadScan(other,'model',token.signal,(n,t)=>{if(!token.signal.aborted)setWait('상세도 읽는 중 · '+n+' / '+t);});
      if(!token.signal.aborted)setDetail(data);
    }catch(e){if(!token.signal.aborted)setError(e instanceof Error?e.message:'상세도를 확인하지 못했습니다.');}
    finally{if(request.current===token){request.current=undefined;setWait('');}}
  }
  return <>
    <p>배치도와 같은 좌표를 쓰는 상세도는 기둥 중심 3점 이상이 일치할 때 따로 비교할 수 있습니다. 두 도면의 객체를 합산하지 않습니다.</p>
    <div className={css.controls}>
      <label>추가 대조할 상세도
        <select value={other} disabled={!!wait} onChange={e=>{reset();setOther(e.target.value);}}>
          <option value="">주 도면만 검토</option>
          {props.docs.documents.filter(d=>d.name!==props.scan.name).map((d,i)=><option value={d.name} key={i}>{d.name}</option>)}
        </select>
      </label>
      {wait?<button type="button" onClick={reset}>취소</button>:<button type="button" disabled={!other} onClick={()=>void read()}>상세도 대조</button>}
      {detail&&<button type="button" onClick={()=>{reset();setOther('');}}>주 도면 복귀</button>}
    </div>
    {wait&&<p role="status">{wait}</p>}
    {error&&<p role="alert" className={css.note}>{error}</p>}
    {aux&&<p className={css.note}>{aux.warnings.join(' ')}</p>}
    {!wait&&!error&&(!aux||!!aux.sites.length)&&<Measurement mainScale={scale} key={detail?.readAt??props.scan.readAt}
        site={props.site} map={map} primary={primary} cad={cad} scan={props.scan} detail={detail} areaContext={props.areaContext}
      warnings={[...baseWarnings,...(aux?.warnings??[])]} scale={aux?.scale??scale} description={props.title}/>}
  </>;
}

export default function SiteOverlay(props:Props){
  const {site,scan,matched,conflict}=props;
  const [units,setUnits]=useState('');
  const [index,setIndex]=useState(0);
  const [confirmed,setConfirmed]=useState(false);
  const [retry,setRetry]=useState(0);
  const [error,setError]=useState('');
  const [map,setMap]=useState<CadastralMap>();
  const base=useMemo(()=>overlayCandidates(scan,site.land?.area,units?Number(units):undefined),[scan,site.land?.area,units]);
  const primary=base.sites[index];
  const {pnu}=site.lot;
  const enabled=pnu.startsWith('11')&&!conflict&&(matched||confirmed);
  useEffect(()=>{
    if(!enabled)return;
    const c=new AbortController();
    void (async()=>{
      try{
        const response=await fetch('/api/work-register/overlay',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({pnu}),signal:AbortSignal.any([c.signal,AbortSignal.timeout(42500)])});
        const body=await response.json();
        if(!response.ok||!body.map||body.map.pnu!==pnu)throw new Error(body.error||'필지 번호가 맞지 않습니다.');
        if(!c.signal.aborted)setMap(body.map);
      }catch(e){if(!c.signal.aborted)setError(e instanceof Error&&/^[가-힣]/.test(e.message)?e.message:'지적도 조회가 지연되거나 중단됐습니다.');}
    })();
    return ()=>c.abort();
  },[enabled,pnu,retry]);
  return <section className={css.panel} aria-label="지적도와 배치도 자동 중첩">
    <div className={css.line}><h3>지적도와 배치도 중첩</h3><small>04-3　/　서울시</small></div>
    {!pnu.startsWith('11')?<p>서울시 연속지적도에 연결된 필지에서 지원합니다.</p>:
      conflict?<p role="alert" className={css.note}>조회한 필지와 도면의 주소 또는 기존 건축물 정보가 다릅니다. 도면을 다시 선택하세요.</p>:<>
        {!matched&&<label className={css.confirm}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
          도면의 대지와 조회한 주소가 같음을 확인했습니다.</label>}
        {enabled&&<>
          <div className={css.controls}>
            <label>도면 대지경계
              <select value={index} disabled={!base.sites.length} onChange={e=>setIndex(Number(e.target.value))}>
                {!base.sites.length&&<option value={0}>후보 없음</option>}
                {base.sites.map((p,i)=><option value={i} key={p.handle}>{tag(p)} · {n(p.area)}㎡ · 기둥 {p.supports.length} · 선 {p.walls.length}</option>)}
              </select>
            </label>
            <label>도면 길이 단위
              <select value={units} onChange={e=>{setUnits(e.target.value);setIndex(0);}}>
                <option value="">자동 · {scan.units===4?'mm':scan.units===6?'m':'코드 '+(scan.units??'미확인')}</option>
                <option value=".001">mm</option><option value=".01">cm</option><option value="1">m</option>
              </select></label>
          </div>
          {base.sites.length>1&&<p className={css.note}>대지경계 후보 {base.sites.length}개입니다. 첫 후보는 면적과 구조 기호로 정렬했습니다. 대상 층과 변경 전후를 확인하세요.</p>}
          {!primary&&<p>{base.warnings.join(' ')}</p>}
          {error?<p role="alert">{error} <button type="button" onClick={()=>{setError('');setRetry(v=>v+1);}}>지도 재조회</button></p>:
            !map?<p role="status">서울시에서 연속지적도와 건축한계선을 조회하고 있습니다…</p>:
            primary&&base.scale&&<Compare {...props} key={pnu+primary.handle+units+index} map={map} primary={primary} scale={base.scale} baseWarnings={base.warnings}/>}
        </>}
      </>}
  </section>;
}
