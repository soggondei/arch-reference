'use client';

import { useEffect, useRef, useState } from 'react';
import { cadDocuments, cadLabels, cadScan, type CadChoice, type CadListing, type CadScan } from '@/lib/cad-client';
import { blankDocument, type ReviewDocument } from '@/lib/drawing-review';
import CadAreas from './CadAreas';
import s from './DrawingReview.module.css';

type Props={
  drawing:ReviewDocument; change:(doc:ReviewDocument)=>void;
  locked:boolean; loading:(busy:boolean)=>void;
};
const amount = new Intl.NumberFormat('ko-KR');

export default function CadImport({drawing,change,locked,loading}:Props) {
  const [docs,setDocs]=useState<CadListing>();
  const [name,setName]=useState('');
  const [scope,setScope]=useState<CadScan['scope']>('model');
  const [error,setError]=useState('');
  const [progress,setProgress]=useState('');
  const current=useRef<AbortController|null>(null);
  const scan=drawing.cad;
  const applied=!!drawing.fields.area.details;
  useEffect(()=>()=>current.current?.abort(),[]);

  async function query(list:boolean) {
    if(locked||current.current)return;
    const controller=new AbortController();
    current.current=controller;
    setError('');loading(true);
    const signal=controller.signal;
    try{
      if(list){
        setProgress('이 PC에서 열린 DWG를 찾고 있습니다…');
        const opened=await cadDocuments(signal);
        signal.throwIfAborted();
        setDocs(opened);setName(opened.documents.some(d=>d.name===name)?name:opened.active||opened.documents[0]?.name||'');
        if(!opened.documents.length)setError('ZYXCAD에서 DWG를 열고 목록을 다시 불러오세요.');
      }else{
        if(!name)throw new Error('열린 도면을 선택하세요.');
        if(drawing.name&&!window.confirm('검토 도면과 반영한 면적을 새로 읽습니다. 현재 도면의 선택과 입력을 지울까요?'))return;
        change(blankDocument());
        setProgress(name+' · 도면에 연결 중…');
        const result=await cadScan(name,scope,signal,(processed,total)=>{
          if(signal.aborted)return;
          setProgress(name+' · '+amount.format(processed)+' / '+amount.format(total)+'개 읽는 중');
        });
        signal.throwIfAborted();
        change({...blankDocument(),name:result.name,cad:result,readout:cadLabels(result)});
      }
    }catch(e){
      if(!signal.aborted)setError(e instanceof Error?e.message:'도면을 읽지 못했습니다. 연결 상태를 확인하세요.');
    }finally{
      if(current.current===controller){
        current.current=null;setProgress('');loading(false);
      }
    }
  }

  function applyChoice(choice?:CadChoice){
    change({...drawing,fields:{...drawing.fields,area:choice??{value:'',source:''}}});
  }
  return <div className={s.cad}>
    <div className={s.header}>
      <div><h3>ZYXCAD · DWG 직접 분석</h3>
        <p>이 PC의 ZYXCAD에서 도면을 연 뒤 목록을 불러오세요. 원본을 수정하거나 서버에 올리지 않습니다.</p></div>
      <button type="button" disabled={locked} onClick={()=>void query(true)} className={docs?undefined:s.primary}>
        {docs?'목록 새로고침':'열린 DWG 불러오기'}</button>
    </div>
    {!!docs?.documents.length&&<>
      <div className={s.grid}>
        <label>열린 DWG<select value={name} disabled={locked} onChange={e=>setName(e.target.value)}>
          {docs.documents.map((d,i)=><option key={i} value={d.name}>{d.name}{d.name===docs.active?' · 활성 도면':''}</option>)}
        </select></label>
        <label>읽을 범위<select value={scope} disabled={locked} onChange={e=>setScope(e.target.value as CadScan['scope'])}>
          <option value="model">모형 공간 전체</option>
          <option value="selection">ZYXCAD에서 선택한 객체만</option>
        </select></label>
      </div>
      <p>{scope==='selection'?'모형 탭에서 대상 도형을 미리 선택하고, 선택을 유지한 채 분석하세요.':'큰 도면은 필요한 객체만 미리 선택하면 더 빠르게 분석할 수 있습니다.'} 분석 중에는 도면 편집을 잠시 멈춰 주세요.</p>
      <div className={s.actions}>
        <button type="button" className={s.primary} disabled={locked||!name} onClick={()=>void query(false)}>{scan?'다시 분석':'DWG 분석 및 면적 산출'}</button>
        <span>모형의 최상위 객체만 읽습니다. 블록 내부, 외부 참조, 배치 공간은 제외합니다.</span>
      </div>
    </>}
    {progress&&<div className={s.actions}><strong role="status">{progress}</strong>
      <button type="button" onClick={()=>current.current?.abort()}>읽기 취소</button></div>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {scan&&<>
      <div className={s.header}><div><strong>분석한 도면 · {scan.name}</strong>
        <p>숨긴 레이어도 포함할 수 있습니다. 레이어와 객체 번호를 확인하세요.</p></div>
        <button type="button" disabled={locked} onClick={()=>change(blankDocument())}>분석 비우기</button>
      </div>
      {(name!==scan.name||scope!==scan.scope)&&<p className={s.error}>아래 결과는 이전 도면과 범위의 값입니다. 위에서 다시 분석해야 바뀝니다.</p>}
      <CadAreas scan={scan} disabled={locked||name!==scan.name||scope!==scan.scope} applied={applied}
        onApply={applyChoice} onInvalidate={()=>applyChoice()}/>
      {applied&&<div className={s.actions}><strong>도면 연면적 · {drawing.fields.area.value} ㎡</strong>
        <button type="button" disabled={locked} onClick={()=>applyChoice()}>산출값 연결 해제</button></div>}
    </>}
    <details><summary>연결 방법과 지원 범위</summary>
      <p>Windows에서 LV LAB Codex 시작 바로가기를 실행한 뒤 같은 PC의 회사 사이트에서 로컬 네트워크 접근을 허용하세요. ZYXCAD와 같은 Windows 사용자로 실행해야 합니다.</p>
      <p>닫힌 2D 폴리선, 원, 전체 타원, 영역과 해치의 CAD 면적을 읽습니다. 도형이 기울어졌거나 서로 겹치는 경우 산정 범위를 원본에서 확인하세요.</p>
      <p>한 번에 객체 10만 개를 조회하고, 도형 1만 개와 문자 6천 개까지 표시합니다. 무거운 도면은 대상만 선택하세요. 도면 변경 후에는 다시 분석하세요.</p>
    </details>
  </div>;
}
