'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import type {PhotoOptions} from '@/lib/photo-study';
import {buildMesh,exportBuildingDxf,exportGlb} from '@/lib/building-mesh';
import {collection,describe,facadePair,finishes,generateSeries,patterns,type Design,type Look} from '@/lib/facade-series';
import {renderVisual} from '@/lib/visual-client';
import {facadeSheet,perspective,streetPair,type Source} from './FacadePrint';
import {buttonDownload,Plate} from './PhotoCanvas';
import css from './FacadeStudio.module.css';
import FacadeCost from './FacadeCost';

type Props={study:BuildingStudy;options:PhotoOptions;source?:Source;aligned:boolean};
const problem=(e:unknown)=>e instanceof Error?e.message:'외관을 생성하지 못했습니다.';
function save(data:Blob,name:string){
  const a=document.createElement('a'),url=URL.createObjectURL(data);
  a.href=url;a.download='LV-LAB_'+name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function blob(canvas:HTMLCanvasElement){
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('입체도 변환에 실패했습니다.'))));
}
const label=(d:Design)=>d.model.id+'안 · '+describe(d);
function selected(a:Look,b:Look){return a.pattern===b.pattern&&a.finish===b.finish;}

function Studio({study,source,options,aligned,look,choose}:Props&{look:Look;choose:(v:Look)=>void}){
  const [images,put]=useState<Record<string,string>>({});
  const [progress,status]=useState(''),[error,report]=useState('');
  const [busy,working]=useState(false);
  const [showAi,compare]=useState(true),[zoom,magnify]=useState(true);
  const [printing,print]=useState(false);
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>{task.current?.abort();},[]);
  const {corner,front}=options.pose;
  const selection=useMemo(()=>{
    try{return {pair:facadePair(study,{corner,front},look)};}
    catch(e){return {error:problem(e)};}
  },[study,look,corner,front]);
  const {pair}=selection;
  const presets=useMemo(()=>collection.map(item=>{
    try{return facadePair(study,{corner,front},item).designs;}
    catch{return [];}
  }),[study,corner,front]);
  const views=useMemo(()=>{
    if(!pair)return;
    try{return {canvases:pair.designs.map(job=>perspective(study,job,options.pose))};}
    catch(e){return {error:problem(e)};}
  },[pair,options.pose,study]);
  const photo=useMemo(()=>{
    if(!source||!aligned||!pair)return;
    try{return {result:streetPair(pair,source,options)};}
    catch(e){return {error:problem(e)};}
  },[source,options,pair,aligned]);
  const street=photo?.result;
  const jobs=presets.flat(),remaining=(list:Design[])=>list.filter(job=>!images[job.id]).length;
  const pending=pair?remaining(pair.designs):0;
  const empty=remaining(jobs);
  const any=pair?.designs.some(d=>images[d.id]);
  async function generate(list:Design[]){
    if(task.current)return;
    const controller=new AbortController();
    task.current=controller;
    report('');compare(true);working(true);
    try{
      await generateSeries(list,images,controller.signal,async(job,i,n)=>{
        status('PC Codex 실사 생성 중　'+i+' / '+n+'　'+label(job));
        const at=pair?.designs.findIndex(j=>j.id===job.id)??-1;
        const guide=views?.canvases?.[at]??perspective(study,job,options.pose);
        return renderVisual(await blob(guide),{style:'perspective',light:'day',material:job.finish},controller.signal);
      },(job,png)=>put(current=>({...current,[job.id]:png})));
      status('실사 생성 완료 · 아래에서 조합을 선택해 비교하세요.');
    }catch(e){
      if(controller.signal.aborted)status('생성을 중단했습니다. 완료한 이미지는 유지합니다.');
      else{report(problem(e));status('');}
    }finally{task.current=null;working(false);}
  }
  async function output(d:Design,format:'glb'|'dxf'|'ai'){
    try{
      const stem='Facade_'+d.id;
      if(format==='ai')return save(await (await fetch(images[d.id])).blob(),stem+'_AI.png');
      const mesh=buildMesh(d.model.floors,d.finish,study.material);
      if(format==='glb')save(new Blob([exportGlb(mesh)],{type:'model/gltf-binary'}),stem+'.glb');
      else save(new Blob([exportBuildingDxf(mesh)],{type:'application/dxf'}),stem+'.dxf');
    }catch(e){report(problem(e));}
  }
  async function sheet(all:boolean){
    report('');print(true);
    try{
      buttonDownload(await facadeSheet(study,options,street?source:undefined,all?collection:[look],images),
        'Facade_'+(all?'Collection':look.finish+'_'+look.pattern),report);
    }catch(e){report(problem(e));}
    finally{print(false);}
  }
  return <div className={css.stage}>
    <div className={css.picks}>{collection.map((l,i)=>
      <button key={l.finish} type="button" aria-pressed={selected(l,look)} onClick={()=>choose(l)}>
        <span className={css[l.finish]}/><strong>{describe(l)}</strong>
        <small>{presets[i].length?'AI '+(2-remaining(presets[i]))+' / 2':'창호 배치 확인'}</small>
      </button>)}</div>
    <div className={css.actions}>
      <label>외관 대안 외장재<select value={look.finish} onChange={e=>choose({...look,finish:e.target.value as Look['finish']})}>
        {Object.entries(finishes).map(([k,s])=><option key={k} value={k}>{s}</option>)}</select></label>
      <label>증축층 창호<select value={look.pattern} onChange={e=>choose({...look,pattern:e.target.value as Look['pattern']})}>
        {Object.entries(patterns).map(([k,s])=><option key={k} value={k}>{s}</option>)}</select></label>
      <small>{front?'한 면':'두 면'} · 05-3의 시점에 맞춰 창을 배치합니다.</small>
    </div>
    <div className={css.queue}>
      <strong>PC Codex로 근접 실사 생성</strong>
      <p>기존 최상층과 증축층을 그린 입체도만 보냅니다. 사진과 DWG 원본은 보내지 않습니다. 계정의 구독 한도를 사용하며 별도 API 결제는 없습니다.</p>
      <div className={css.actions}>
        <button type="button" className={css.run} disabled={busy||!pending||!views?.canvases}
          onClick={()=>pair&&void generate(pair.designs)}>선택 조합 A·B 생성{pending?' · '+pending+'장':' 완료'}</button>
        <button type="button" disabled={busy||!empty||jobs.length!==6} onClick={()=>void generate(jobs)}>
          추천 3조합 자동 생성{jobs.length===6?(empty?' · '+empty+'장':' 완료'):''}</button>
        {busy&&<button type="button" onClick={()=>task.current?.abort()}>생성 중단</button>}
      </div>
      <small>완료한 컷은 건너뜁니다. 창을 열어 두고 도면을 다시 읽거나 페이지를 나가기 전에 저장하세요.</small>
      {progress&&<p role="status">{progress}</p>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {(selection.error||views?.error)&&<p role="alert">{selection.error||views?.error}</p>}
    {pair&&views?.canvases&&<>
      <div className={css.actions}>
        <h4>{describe(look)}</h4>
        <button type="button" aria-pressed={!showAi||!any} onClick={()=>compare(false)}>3D 모델</button>
        <button type="button" aria-pressed={showAi&&!!any} disabled={!any} onClick={()=>compare(true)}>AI 근접 실사</button>
      </div>
      <div className={css.duo}>{pair.designs.map((d,j)=>{
        const ai=images[d.id],show=showAi&&ai;
        const {model,stats}=d;
        return <article key={d.id}>
          <div className={css.title}><strong>{model.id}안　+{model.add.toFixed(3)} ㎡</strong><small>{show?'AI 근접 실사':'3D 모델'}</small></div>
          {show?
            // The generated data URL exists only in this tab.
            // eslint-disable-next-line @next/next/no-img-element
            <img alt={label(d)+' AI 근접 실사'} src={ai}/>:
            <Plate canvas={views.canvases[j]} label={label(d)+' 3D 모델'}/>}
          <div className={css.stats}>
            <b>개구부 {stats.count}곳 · {stats.area.toFixed(2)} ㎡</b>
            <small>바닥 기준 하단 {stats.sill.toFixed(2)} m · 상단 {stats.head.toFixed(2)} m</small>
            <div className={css.actions}>
              {ai?<button type="button" onClick={()=>void output(d,'ai')}>AI PNG 저장</button>:
                <button type="button" disabled={busy} onClick={()=>void generate([d])}>{model.id}안만 실사 생성</button>}
              <button type="button" onClick={()=>void output(d,'dxf')}>3D DXF</button>
              <button type="button" onClick={()=>void output(d,'glb')}>GLB</button>
            </div>
          </div>
        </article>;
      })}</div>
      <small>창호는 외관 검토용 가정이며 개구부 면적은 창틀을 포함합니다. AI의 질감과 창 분할은 달라질 수 있습니다. 위치와 치수는 3D 모델을 기준으로 확인하세요.</small>
      {street&&source?<div className={css.street}>
        <div className={css.actions}><strong>{source.sample?'모델 예시':'사진 합성'} · 증축 전후</strong>
          <button type="button" onClick={()=>magnify(!zoom)}>{zoom?'사진 전체':'옥상 확대'}</button>
        </div>
        <div className={css.triplet}>{(zoom?street.crops:street.full).map((canvas,j)=>{
          const name=j?pair.designs[j-1].model.id+'안':'증축 전';
          return <figure key={j}>
            <Plate canvas={canvas} label={name+' 외관 합성 비교'}/>
            <figcaption>{name}{j>0&&<button type="button" onClick={()=>buttonDownload(street.photos[j-1],'Facade_'+pair.designs[j-1].id+'_Photo',report)}>PNG 저장</button>}</figcaption>
          </figure>;
        })}</div>
        <small>{source.sample?'모델 예시':source.credit||'출처 미입력'} · 기준점 오차 {street.error.toFixed(2)} px · 같은 시점에 창호가 포함된 CAD 모델을 투영했습니다.</small>
        {street.clipped&&<p role="alert">사진 밖으로 증축부 일부가 잘렸습니다.</p>}
      </div>:<p role={photo?.error?'alert':undefined}>{photo?.error||'05-3에서 사진과 기준점을 맞추면 외관별 증축 전후 합성을 함께 표시합니다.'}</p>}
      <div className={css.actions}>
        <button type="button" disabled={printing} onClick={()=>void sheet(false)}>선택 조합 비교표 저장</button>
        <button type="button" disabled={printing||jobs.length!==6} onClick={()=>void sheet(true)}>추천 3조합 비교표 저장</button>
        <small>PNG · 생성된 실사를 우선 사용하고, 미생성 컷은 3D로 표시합니다.</small>
      </div>
    </>}
  </div>;
}

export default function FacadeStudio(props:Props){
  const [open,toggle]=useState(false);
  const studio=useRef<HTMLElement>(null);
  const [look,choose]=useState(collection[0]);
  return <><section ref={studio} className={css.studio} aria-label="AI 외관 디자인 대안">
    <h3>05-4　AI 외관 디자인 대안</h3>
    <p>A·B안의 외곽선과 층고를 유지하고 외장재 4종과 창호 3종을 조합합니다. 조합은 05-3의 외장재 설정과 별도로 적용됩니다.</p>
    {!open?<button type="button" className={css.run} onClick={()=>toggle(true)}>외관 대안 만들기</button>:<Studio {...props} look={look} choose={choose}/>}
  </section>
  <FacadeCost study={props.study} pose={props.options.pose} look={open?look:undefined}
    preview={item=>{choose({finish:item.finish,pattern:item.pattern});toggle(true);studio.current?.scrollIntoView({block:'start'});}}/>
  </>;
}
