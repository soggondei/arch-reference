'use client';

import { useEffect, useRef, useState } from 'react';
import type { SiteResponse, SiteResult } from '@/lib/site-types';
import type { Lot } from '@/lib/korea-lots';
import { amount, buildingInfo, floorCheck, retrieved, siteReport, sourceLinks } from '@/lib/site-report';
import s from './SiteLookup.module.css';
import ExtensionReview from './ExtensionReview';
import CadLispSync from './CadLispSync';
import CrossReview from './CrossReview';
import MultiRevision from './MultiRevision';
import TitleReview from './TitleReview';
import ColumnLinkCheck from './ColumnLinkCheck';

type Props = {
  initial?:string; field?:boolean; disabled?:boolean;
  addNote?:(value:string)=>void;
};

function Result({data,addNote,disabled}:Props & {data:SiteResult}){
  const {lot,land,buildings,sources}=data;
  const [index,setIndex]=useState(buildings.length===1?0:-1);
  const b=buildings[index];
  const links=sourceLinks(lot.pnu);
  const floors=b&&floorCheck(b);
  function download(){
    const url=URL.createObjectURL(new Blob(['\uFEFF'+siteReport(data,b)],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;
    a.download='대지건축물조회_'+lot.address+(buildings.length>1?'_'+(index+1):'')+'.txt';
    a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const hasData=!!land||!!buildings.length;
  return <section className={s.result} aria-label="대지와 건축물 조회 결과">
    <div className={s.head}>
      <div><small>{hasData?'조회 필지':'조회 요청 필지'}</small><h3>{lot.address}</h3>
        <div className={s.meta}>필지 고유번호 {lot.pnu} · {retrieved(data)}</div></div>
      {hasData&&<button type="button" onClick={download} disabled={!!buildings.length&&!b}>조회표 내려받기</button>}
    </div>
    {data.notes.map((v,i)=><p key={i} className={s.notice}>{v}</p>)}
    {hasData&&<>
      {buildings.length>1&&<label>건축물 {buildings.length}건 · 표제부 선택
        <select value={index} onChange={e=>setIndex(Number(e.target.value))}>
          <option value={-1}>검토할 건물을 선택하세요</option>
          {buildings.map((v,i)=><option key={i} value={i}>{i+1}. {v.name||v.purpose||'명칭 미표기'} · 연면적 {amount(v.gross)}</option>)}
        </select>
      </label>}
      <dl className={s.tiles}>
        <div><dt>토지면적</dt><dd>{amount(land?.area)}</dd></div>
        <div><dt>건축면적</dt><dd>{amount(b?.footprint)}</dd></div>
        <div><dt>연면적</dt><dd>{amount(b?.gross)}</dd></div>
        <div><dt>용적률 산정용 연면적</dt><dd>{amount(b?.farArea)}</dd></div>
      </dl>
      {b&&<ExtensionReview key={lot.pnu+':'+index+':'+data.checkedAt} site={data} building={b} disabled={disabled} addNote={addNote}/>}
      <div className={s.title}><strong>토지 정보</strong><span>{!land?'미확인':sources.includes('토지이음')?'국토교통부 토지이음':'서울시 S-Map'}</span></div>
      {land?<><dl className={s.spec}>
        <div><dt>지목</dt><dd>{land.category||'미확인'}</dd></div>
        <div><dt>개별공시지가</dt><dd>{amount(land.unitPrice,' 원/㎡')}{land.priceDate&&' · '+land.priceDate+' 기준'}</dd></div>
        <div className={s.full}><dt>용도지역·지구</dt><dd>{land.zones||'미확인'}</dd></div>
      </dl>
      {(land.restrictions||land.other)&&<details><summary>타 법령 및 기타 지정 내역</summary>
        {land.restrictions&&<p>{land.restrictions}</p>}{land.other&&<p>{land.other}</p>}</details>}</>:<p>일치하는 토지 정보를 확인하지 못했습니다.</p>}
      <div className={s.title}><strong>건축물대장 {b?.name&&' · '+b.name}</strong>
        <span>{b?(sources.includes('건축HUB')?'국토교통부 건축HUB':'서울시 S-Map'):'건축물 미선택 또는 미확인'}</span>
      </div>
      {b&&<>
        {b.road&&<p>{b.road}</p>}
        <dl className={s.spec}>{buildingInfo(b).slice(0,10).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {b.lotArea!==undefined&&land?.area!==undefined&&Math.abs(b.lotArea-land.area)>0.00001&&
          <p className={s.notice}>표제부 대지면적과 토지면적이 다릅니다. 관련 지번과 대지 범위를 확인하세요.</p>}
        <p>건폐율·용적률은 해당 건축물대장에 기재된 현황입니다. 법정 상한은 별도 확인이 필요합니다.</p>
        <div className={s.title}><strong>층별개요</strong><span>{b.floors.length}개 항목</span></div>
        {b.floors.length?<div className={s.scroll}><table>
          <thead><tr><th>층</th><th>용도</th><th>구조</th><th>면적</th></tr></thead>
          <tbody>{b.floors.map((f,i)=><tr key={i}><th scope="row">{f.label}</th>
            <td>{f.use||'미확인'} {f.excluded&&<span className={s.exempt}>연면적 제외</span>}</td>
            <td>{f.structure||'미확인'}</td><td>{amount(f.area)}</td></tr>)}</tbody>
        </table></div>:<p>층별개요를 확인하지 못했습니다.</p>}
        {floors&&<p className={s.sum}>{floors}</p>}
        {addNote&&<button type="button" disabled={disabled}
          onClick={()=>addNote(siteReport(data,b))}>조회표를 층별 대조 메모에 추가</button>}
      </>}
    </>}
    <div className={s.links}>
      <a href={links['토지이음']} target="_blank" rel="noreferrer">토지이음 열람 ↗</a>
      {lot.sigunguCd.startsWith('11')&&<a href={links['서울시 S-Map']} target="_blank" rel="noreferrer">서울시 S-Map 원문 ↗</a>}
      <a href={links['건축HUB']} target="_blank" rel="noreferrer">건축HUB 안내 ↗</a>
    </div>
    <p>공개 열람용 자료입니다. 발급용 대장은 정부24 또는 세움터에서 확인하세요.</p>
    {lot.sigunguCd.startsWith('11')&&<div className={s.hint}>{data.ledgerAvailable?
      '전국 건축HUB 조회 키가 설정되어 있습니다.':'서울시 건축물은 S-Map으로 조회합니다. 전국 건축HUB 인증키 미설정으로 서울 외 지역은 토지 정보만 표시됩니다.'}</div>}
  </section>;
}

type PickerResult={jibunAddress?:string;roadAddress?:string};
type KakaoSdk={Postcode:new(options:{oncomplete:(data:PickerResult)=>void;width:string;height:string})=>{
  embed:(element:HTMLElement,options:{q:string})=>void;
}};
const postcode=()=>(window as Window & {kakao?:KakaoSdk}).kakao?.Postcode;
let sdk:Promise<void>|undefined;
function loadPostcode(){
  if(postcode())return Promise.resolve();
  if(!sdk)sdk=new Promise<void>((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
    script.referrerPolicy='no-referrer';
    script.onload=()=>resolve();
    script.onerror=()=>{sdk=undefined;reject(new Error('postcode'));};
    document.head.appendChild(script);
  });
  return sdk;
}

export default function SiteLookup({initial='',field=false,disabled=false,addNote}:Props){
  const [value,setValue]=useState(initial);
  const [error,setError]=useState('');
  const [candidates,setCandidates]=useState<Lot[]>([]);
  const [result,setResult]=useState<SiteResult>();
  const [pending,setPending]=useState(false);
  const [picking,setPicking]=useState(false);
  const [road,setRoad]=useState('');
  const picker=useRef<HTMLDivElement>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const active=useRef<AbortController|undefined>(undefined);
  const cycle=useRef(0);
  function stop(){
    cycle.current++;clearTimeout(timer.current);
    active.current?.abort();active.current=undefined;
  }
  useEffect(()=>()=>stop(),[]);
  function clear(){
    stop();setPending(false);setResult(undefined);setCandidates([]);setError('');setPicking(false);
  }
  async function search(input:string,pnu?:string){
    clear();
    const address=input.trim();
    if(!address){setError('조회할 주소를 입력하세요.');return;}
    const controller=new AbortController();
    active.current=controller;
    setPending(true);
    try{
      const response=await fetch('/api/work-register/site',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({address,pnu}),
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(36000)])});
      const data:SiteResponse=await response.json();
      if(controller.signal.aborted)return;
      if(!response.ok||data.error)setError(data.error||'주소 조회를 완료하지 못했습니다.');
      else if(data.candidates?.length)setCandidates(data.candidates);
      else if(data.result)setResult(data.result);
      else setError('조회 결과 형식을 확인할 수 없습니다.');
    }catch{if(!controller.signal.aborted)setError('공공자료 조회 연결이 지연되거나 끊겼습니다. 다시 시도하세요.');}
    finally{if(active.current===controller){active.current=undefined;setPending(false);}}
  }
  function edit(next:string,composing=false){
    clear();setValue(next);setRoad('');
    if(!composing&&!disabled&&/(?:[동리로가)]\s*산?\s*\d{1,4}(?:\s*-\s*\d{1,4})?(?:번지)?|^\d{19})$/.test(next.trim()))
      timer.current=setTimeout(()=>void search(next),850);
  }
  async function roadPicker(){
    clear();setPicking(true);
    const tag=cycle.current;
    try{
      await loadPostcode();
      if(cycle.current!==tag)return;
      const Postcode=postcode();
      if(!Postcode)throw new Error('postcode');
      requestAnimationFrame(()=>{
        if(cycle.current!==tag||!picker.current)return;
        new Postcode({width:'100%',height:'100%',oncomplete:location=>{
          if(cycle.current!==tag)return;
          const address=location.jibunAddress;
          if(!address){setPicking(false);setError('여러 필지가 연결되어 있거나 지번이 없습니다. 정확한 지번을 입력하세요.');return;}
          setRoad(location.roadAddress||'');setValue(address);void search(address);
        }}).embed(picker.current,{q:value.trim()});
      });
    }catch{if(cycle.current===tag){setPicking(false);setError('도로명 검색을 열 수 없습니다. 지번으로 조회하세요.');}}
  }
  return <div className={'wide '+s.wrap}>
    <div className={s.controls}>
      <label>{field?'소재지':'지번 주소 또는 필지 고유번호'}
        <input type="text" name={field?'address':undefined} autoComplete="off" maxLength={field?260:160} value={value}
          placeholder="시군구와 법정동·리, 지번 입력" disabled={disabled}
          onChange={e=>edit(e.target.value,(e.nativeEvent as InputEvent).isComposing)}
          onCompositionEnd={e=>edit(e.currentTarget.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void search(value);}}}/>
      </label>
      <button type="button" className="primary" onClick={()=>void search(value)} disabled={!value.trim()||pending||disabled}>{result?'다시 조회':'대지·대장 조회'}</button>
      <button type="button" onClick={picking?clear:()=>void roadPicker()} disabled={disabled}>{picking?'검색 닫기':'도로명 검색'}</button>
    </div>
    <div className={s.hint}>지번 입력 후 자동 조회합니다. 공공기관에는 필지 식별값만 보냅니다. 도로명 검색을 누르면 카카오 주소 검색에 입력값이 전달됩니다.</div>
    {road&&<div className={s.meta}>선택한 도로명 · {road}</div>}
    {!field&&!addNote&&!disabled&&<><CadLispSync/><CrossReview/><MultiRevision/><TitleReview/><ColumnLinkCheck/></>}
    {picking&&<div className={s.picker} ref={picker}/>}
    {pending&&<p role="status">필지와 건축물대장을 조회하고 있습니다… <button type="button" onClick={clear}>취소</button></p>}
    {error&&<p role="alert" className={s.notice}>{error}</p>}
    {!!candidates.length&&<div className={s.choice}>
      <label>같은 지명 {candidates.length}곳 중 시군구와 지번을 확인해 선택하세요.
        <select value="" onChange={e=>{const lot=candidates.find(c=>c.pnu===e.target.value);if(lot){setValue(lot.address);void search(lot.address,lot.pnu);}}}>
          <option value="" disabled>필지 선택</option>
          {candidates.map(c=><option key={c.pnu} value={c.pnu}>{c.address}</option>)}
        </select></label>
    </div>}
    {result&&<Result data={result} addNote={addNote} disabled={disabled}/>}
    {!field&&<div className={s.hint}>법정동코드 · <a href="https://www.code.go.kr/stdcode/regCodeL.do" target="_blank" rel="noreferrer">행정안전부 행정표준코드관리시스템</a> 2026. 12. 28. 현존 코드 기준</div>}
  </div>;
}
