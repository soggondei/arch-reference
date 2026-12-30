'use client';

import { useMemo, useState } from 'react';
import type { CadChoice, CadScan } from '@/lib/cad-client';
import { geometrySchedule, roles, type Row } from '@/lib/cad-metrics';
import { cadSchedule, type Schedule } from '@/lib/cad-schedule';
import s from './CadAreas.module.css';

type Props={
  scan:CadScan; rows:Row[]; factor:number; meters:number; scaleChecked:boolean; audit:string[];
  checked:boolean; confirm:(v:boolean)=>void; applied:boolean; invalidate:()=>void; apply:(v:CadChoice)=>void;
};
const metrics={footprint:'건축면적',gross:'연면적',far:'용적률 산정용 연면적'};
const keys=Object.keys(metrics) as (keyof typeof metrics)[];
const format=new Intl.NumberFormat('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:4});
const show=(n?:number)=>n===undefined?'근거 필요':format.format(n)+' ㎡';
function summary(source:Schedule) {
  return [source.title+(source.tentative?' · 잠정':''),...keys.map(k=>metrics[k]+' · '+show(source[k])),...source.notes];
}

export default function CadBuildingAreas({scan,rows,factor,meters,scaleChecked,checked,confirm,applied,invalidate,apply,audit}:Props){
  const geometry=useMemo(()=>geometrySchedule(rows,factor),[rows,factor]);
  const readings=useMemo(()=>cadSchedule(scan),[scan]);
  const [selection,select]=useState<number>();
  const active=rows.filter(r=>r.role!=='ignore');
  const derived=keys.some(k=>geometry[k]!==undefined);
  const sources=[geometry,...readings];
  const index=selection??(derived||!readings.length?0:1);
  const chosen=sources[index];
  const comparisons=readings[index?index-1:0];
  const gross=chosen.gross;
  const valid=gross!==undefined && gross>=0.00005 && gross<1e10 && (index!==0||scaleChecked);
  const pending=active.filter(r=>r.role==='review').length;
  const extra=scan.omitted||scan.failed||scan.scope==='selection';
  function details(){
    return ['LV LAB  /  건축 면적 검토표','원본 · '+scan.name+' · '+scan.readAt,
      (scan.scope==='selection'?'선택 객체':'모형 공간')+' '+scan.total+'개 · 도형 '+scan.shapes.length+'개 · 문자 '+scan.texts.length+'개',
      '열린 도형 '+scan.skippedOpen+'개 · 읽기 실패 '+scan.failed+'개 · 기타 제외 '+scan.omitted+'개',
      '도면 단위 · '+(meters?meters+' m':'미지정')+' · '+(scaleChecked?'치수 대조함':'환산값 미확인'),
      '산정 범위 · '+(checked?'담당자 검토 표시':'확인 전')+' · 도면 표기와 도형은 각각 독립된 근거입니다.',
      '검토 중인 기준 · '+chosen.title,'',
      ...[chosen,...sources.filter(a=>a!==chosen)].flatMap(a=>[...summary(a),'']),
      '도형별 분류 · '+active.length+'개',
      ...active.map(r=>['#'+r.shape.handle,r.shape.layer,r.floor,roles[r.role],r.reason,factor?show(r.shape.area*factor):'단위 미지정'].filter(Boolean).join(' · ')),
      '',...audit,'','※ 표기값은 도면에 기재된 수치입니다. 동일 층 직선 경계는 합집합을 구하고 층별 면적을 더했습니다.',
      '경계, 누락된 층, 대안, 실제 지하층 여부 및 불산입 요건을 확인하세요. 법규 적합 판정에 사용할 수 없습니다.'];
  }
  function download(){
    const url=URL.createObjectURL(new Blob(['\uFEFF'+details().join('\r\n')],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='건축면적검토표_'+scan.name.slice(0,-4)+'.txt';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  return <section className={s.schedule} aria-label="면적 자동 분류">
    <div className={s.bar}>
      <strong>면적 자동 분류</strong>
      <span>도형 분류 {active.length}개 · 분류 확인 {pending}개 · 도면 표기 {readings.length}세트</span>
    </div>
    {sources.length>1?<label>산출 근거
      <select value={index} onChange={e=>{invalidate();select(Number(e.target.value));}}>
        {sources.map((a,i)=><option key={i} value={i}>{a.title}{a.tentative?' · 잠정':''}</option>)}
      </select>
    </label>:<p>도형 산출 · 층별 집계</p>}
    <dl className={s.metrics} aria-live="polite">{keys.map(k=><div key={k}>
      <dt>{metrics[k]}</dt>
      <dd data-empty={chosen[k]===undefined}>{show(chosen[k])}</dd>
      {comparisons&&geometry[k]!==undefined&&comparisons[k]!==undefined&&
        <p>{Math.abs(geometry[k]-comparisons[k])<0.00005?'표기와 산출 일치':'표기와 차이 '+show(Math.abs(geometry[k]-comparisons[k]))}</p>}
    </div>)}</dl>
    {!!index&&<p>도면에 적힌 ㎡ 값입니다. 도형과 중복 합산하지 않습니다. 변경 전후와 산정 범위를 대조하세요.</p>}
    {(chosen.tentative||extra||(!index&&!scaleChecked&&derived))&&<p className={s.warn}>
      {chosen.tentative?'잠정값입니다. 분류와 원문을 확인하세요. ':''}
      {extra?'일부 객체 또는 선택 범위 기준입니다. ':''}
      {!index&&!scaleChecked&&derived?'아래에서 도면 단위와 실제 치수를 대조하세요.':''}
    </p>}
    <div className={s.evidence}>{chosen.notes.map((line,i)=><p key={i}>{line}</p>)}</div>
    <details><summary>산정 방법 및 확인할 항목</summary>
      <p>건축면적은 전용 수평투영 경계만 사용합니다. 연면적은 층별 바닥면적 합계입니다. 같은 층에 겹친 직선 폐합선은 합집합으로 계산하고, 층명과 좌표계가 다르면 별도로 검토하세요.</p>
      <p>예시 레이어 · 건축면적 / 바닥면적-1F / 바닥면적-B1F / 바닥면적-2F-부속주차 / 용적률산정용면적. 같은 층은 같은 층명을 사용하고 별도 대안은 나눠서 읽으세요.</p>
      <p>지하층과 부속주차 등 제외 표기는 연면적에만 산입합니다. 용적률 전용 경계는 별도로 대조합니다. 필로티·발코니·처마·피난안전구역·경사지붕 아래 대피공간 등은 적용 요건을 확인하세요.</p>
      <p>블록 내부와 외부 참조, 분리된 평면의 위치 정합, 구멍 공제, 다른 레이어의 해치 중복은 원본 확인이 필요합니다. 미분류 객체나 생략된 층이 있으면 전체 면적이 아닐 수 있습니다.</p>
      <a href="https://www.law.go.kr/법령/건축법시행령/제119조" target="_blank" rel="noopener noreferrer">건축법 시행령 제119조 ↗</a>
    </details>
    {gross!==undefined&&<label className={s.check}><input type="checkbox" checked={checked} disabled={!valid||applied}
      onChange={e=>confirm(e.target.checked)}/>선택한 근거에서 대상 동·층, 연면적 표기와 제외 항목을 대조했습니다.</label>}
    <div className={s.bar}>
      <button type="button" onClick={download}>건축 면적 검토표 받기</button>
      {gross!==undefined&&<button type="button" className={s.apply} disabled={!valid||!checked||applied} onClick={()=>{
        if(valid&&checked&&!applied)apply({value:String(Number(gross.toFixed(4))),source:'ZYXCAD · '+chosen.title,
          text:keys.map(k=>metrics[k]+' '+show(chosen[k])).join(' · '),details:details()});
      }}>연면적 대조에 반영</button>}
    </div>
  </section>;
}
