'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import Image from 'next/image';
import {makeBuildingStudy,type BuildingSource,type BuildingStudy} from '@/lib/building-study';
import {buildMesh,exportGlb,exportBuildingDxf} from '@/lib/building-mesh';
import {viewFrame,renderView,type Angle} from '@/lib/building-view';
import type {Facade,Storey} from '@/lib/building-types';
import {renderVisual} from '@/lib/visual-client';
import css from './BuildingReview.module.css';
import PhotoMontage from './PhotoMontage';

type Light='day'|'evening';
const fmt=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:3});
const fail=(e:unknown)=>e instanceof Error?e.message:'3D 모델을 생성하지 못했습니다.';
function save(data:Blob,name:string){
  const a=document.createElement('a'),url=URL.createObjectURL(data);
  a.href=url;a.download='LV-LAB_Building_'+name;
  a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function picture(canvas:HTMLCanvasElement){
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('이미지를 저장할 수 없습니다.')),'image/png'));
}
function sourceRows(study:BuildingStudy){
  return [...study.models[0].floors,...study.models.slice(1).map(m=>m.floors.at(-1)!)];
}
const nameOf=(f:Storey)=>f.role==='stair'?'옥탑':f.floor+'층';
function Evidence({study}:{study:BuildingStudy}){
  return <details className={css.evidence}>
    <summary>층별 높이와 개구부 · 도면 객체 번호</summary>
    <div className={css.scroll}><table>
      <thead><tr><th>구분</th><th>하단 → 상단 (m)</th><th>층고</th><th>개구부</th><th>도면 근거</th></tr></thead>
      <tbody>{sourceRows(study).map((f,i)=><tr key={i}>
        <th>{nameOf(f)}{f.role==='addition'?(i===study.models[0].floors.length?' A':' B'):''}</th>
        <td>{fmt(f.bottom)} → {fmt(f.top)}</td><td>{fmt(f.top-f.bottom)} m</td><td>{f.openings.length||'—'}</td>
        <td>{f.basis}<small>{Array.from(new Set([...f.handles,...f.openings.map(o=>o.handle)])).map(h=>'#'+h).join(' ')}</small></td>
      </tr>)}</tbody>
    </table></div>
    <small>단면과 외장재　{study.refs.map(h=>'#'+h).join(' ')}</small>
  </details>;
}

function RoofPlan({study}:{study:BuildingStudy}){
  const [before,a,b]=study.models;
  const rings=[before.floors[study.count-1].ring,a.floors.at(-1)!.ring,b.floors.at(-1)!.ring];
  const bounds=rings.map(r=>{
    const xs=r.map(p=>p[0]),ys=r.map(p=>p[1]);
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  });
  const x=Math.min(...bounds.map(z=>z[0])),y=Math.max(...bounds.map(z=>z[3]));
  const w=Math.max(...bounds.map(z=>z[2]))-x,h=y-Math.min(...bounds.map(z=>z[1]));
  const k=Math.min(450/w,240/h),change=b.add-a.add;
  const offsets=bounds[2].flatMap((v,i)=>{
    const d=Math.round((v-bounds[1][i])*1000)*(i<2?-1:1);
    return d?[['왼쪽','아래','오른쪽','위'][i]+' '+(d>0?'+':'')+d+' mm']:[];
  });
  return <div className={css.plan}>
    <svg viewBox="0 0 480 270" role="img" aria-label="기존 최상층 외벽선과 A·B안 마감선 평면 중첩">
      {rings.map((r,i)=><polygon key={i} points={r.map(([u,v])=>[(480-w*k)/2+(u-x)*k,(270-h*k)/2+(y-v)*k].join(',')).join(' ')}
        stroke={['#71827e','#00694d','#be5416'][i]} strokeWidth={i===0?1.5:2.3}
        fill={['#e7ebe8','#d0e5dc','none'][i]} strokeDasharray={i===0?'6 5':i===2?'8 3':undefined}/>)}
    </svg>
    <div><strong>증축면적 차이　B − A　{change>0?'+':''}{fmt(change)} ㎡</strong>
      <p>기존 최상층 외벽선과 <b style={{color:'#00694d'}}>A안 실선</b> · <b style={{color:'#a24710'}}>B안 파선</b>을 겹쳐 봅니다.</p>
      <small>{offsets.length?'도면 좌표에서 B안의 마감 외곽 끝은 A안 대비 '+offsets.join(' · ')+'입니다.':'두 안의 마감 외곽 끝 좌표가 같습니다.'} 바깥 방향이 +입니다.</small>
      <small>증축면적은 기둥 중심선 기준이며 마감 외곽 면적과 다릅니다.</small>
    </div>
  </div>;
}

function Viewer({study}:{study:BuildingStudy}){
  const [angle,setAngle]=useState<Angle>('street'),[rotation,turn]=useState(218);
  const [finish,clad]=useState<Facade>('metal'),[light,illuminate]=useState<Light>('day');
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const [results,setResults]=useState<Record<string,string>>({});
  const [photos,showPhotos]=useState(true);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  const set=useMemo(()=>{
    try{return {meshes:study.models.map(m=>buildMesh(m.floors,finish,study.material))};}
    catch(e){return {error:fail(e)};}
  },[study,finish]);
  const stage=useMemo(()=>{
    try{
      if(!set.meshes)return {error:set.error};
      const {meshes}=set,frame=viewFrame(meshes,rotation,angle);
      const images=meshes.map(mesh=>{
        const canvas=document.createElement('canvas');
        canvas.width=frame.w;canvas.height=frame.h;
        const ctx=canvas.getContext('2d',{alpha:false});
        if(!ctx)throw new Error('3D 비교는 캔버스를 지원하는 브라우저에서 열어 주세요.');
        ctx.putImageData(new ImageData(renderView(mesh,frame,light),frame.w,frame.h),0,0);
        return canvas;
      });
      return {images,meshes};
    }catch(e){return {error:fail(e)};}
  },[set,rotation,angle,light]);
  if(!stage.images)return <p role="alert">{stage.error}</p>;
  const {images,meshes}=stage;
  const received=study.models.filter(m=>results[m.id]).length;
  function reset(){
    setResults({});setError('');showPhotos(true);
  }
  async function generate(){
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setError('');showPhotos(true);
    try{
      for(const [i,m] of study.models.entries()){
        if(results[m.id])continue;
        setBusy(m.label+' 실사 생성 중 · '+(i+1)+' / 3');
        const png=await renderVisual(await picture(images[i]),{
          style:'perspective',material:i===0?(study.material==='brick'?'brick':'white'):finish,light
        },controller.signal);
        controller.signal.throwIfAborted();
        setResults(old=>({...old,[m.id]:png}));
      }
    }catch(e){setError(controller.signal.aborted?'생성을 중단했습니다. 완료한 시안은 남아 있습니다.':fail(e));}
    finally{pending.current=null;setBusy('');}
  }
  async function download(i:number,type:'model'|'real'|'glb'|'dxf'){
    const id=study.models[i].id,mesh=meshes[i];
    try{
      if(type==='model')save(await picture(images[i]),id+'_3D.png');
      if(type==='real')save(await (await fetch(results[id])).blob(),id+'_Real.png');
      if(type==='glb')save(new Blob([new Uint8Array(exportGlb(mesh))],{type:'model/gltf-binary'}),id+'.glb');
      if(type==='dxf')save(new Blob([exportBuildingDxf(mesh)],{type:'application/dxf'}),id+'.dxf');
    }catch(e){setError(fail(e));}
  }
  const count=study.models[0].floors.reduce((sum,f)=>sum+f.openings.length,0);
  return <>
    <p>기존 지상 {study.count}개 층 · 개구부 {count}곳 · {study.count+1}층 증축안 2개　/　세 모델에 같은 시점과 축척을 적용했습니다.</p>
    <fieldset className={css.controls} disabled={!!busy}>
      <label>시점<select value={angle} onChange={e=>{reset();setAngle(e.target.value as Angle);}}>
        <option value="street">보행자 눈높이</option><option value="terrace">상층부</option><option value="aerial">조감도</option>
      </select></label>
      <label>회전 {rotation}°<input type="range" min="0" max="360" step="2" value={rotation}
        onChange={e=>{reset();turn(+e.target.value);}}/></label>
      <label>증축부 마감<select value={finish} onChange={e=>{reset();clad(e.target.value as Facade);}}>
        <option value="metal">징크</option><option value="brick">벽돌</option><option value="stone">석재</option><option value="white">백색 미장</option>
      </select></label>
      <label>빛<select value={light} onChange={e=>{reset();illuminate(e.target.value as Light);}}>
        <option value="day">낮</option><option value="evening">해질녘</option>
      </select></label>
    </fieldset>
    {!!received&&<div className={css.switcher}>
      <button type="button" aria-pressed={!photos} onClick={()=>showPhotos(false)}>도면 기반 3D</button>
      <button type="button" aria-pressed={photos} onClick={()=>showPhotos(true)}>AI 실사 시안 {received}/3</button>
      <small>시점·마감·검토 조건을 바꾸면 시안이 초기화됩니다. 먼저 저장하세요.</small>
    </div>}
    <div className={css.grid}>{study.models.map((m,i)=>{
      const actual=photos&&results[m.id],prefix=m.label+' ';
      return <article key={m.id}>
        <header><strong>{m.label}</strong><span>{actual?'AI 실사':'3D 모델'}</span></header>
        <div className={css.view}>
          {actual?<Image unoptimized src={actual} alt={prefix+'실사 시안'} width={840} height={1050}/>:
          <div role="img" aria-label={prefix+'입체도'} ref={el=>{if(el)el.replaceChildren(images[i]);}}/>}
        </div>
        <div className={css.info}>
          <strong>연면적 {fmt(m.gross)} ㎡</strong>
          <small>높이 {fmt(m.height)} m　{m.add?'+'+fmt(m.add)+' ㎡':m.floors.at(-1)?.role==='stair'?'옥탑 포함 '+fmt(m.floors.at(-1)!.top)+' m':''}</small>
          <div>{(['glb','dxf','model','real'] as const).map((key,j)=>{
            const label=['GLB','3D DXF','입체도 PNG','실사 PNG'][j];
            return key==='real'&&!results[m.id]?null:<button type="button" key={key} aria-label={prefix+label+' 저장'} onClick={()=>download(i,key)}>{label}</button>;
          })}</div>
        </div>
      </article>;
    })}</div>
    <small>GLB는 층별 3D 모델입니다. 3D DXF는 원점과 방향을 유지한 mm 단위의 면 도형입니다. ZYXCAD에서 새 도면으로 여세요.</small>
    <div className={css.generate}>
      <div><strong>실사 투시도 비교</strong>
        <p>실행하면 PC의 Codex가 주소와 원본 DWG를 제외한 세 모델 이미지를 OpenAI로 차례로 전송합니다. 구독 사용량을 소모하며 별도 유료 API로 전환하지 않습니다.</p>
        <small>생성 이미지에서 층수·창호·배경이 달라질 수 있습니다. 치수와 형상은 도면 기반 3D에서 확인하세요.</small>
      </div>
      {busy?<button type="button" onClick={()=>pending.current?.abort()}>생성 중지</button>:
        received<3?<button type="button" onClick={generate}>{received?'남은 실사 '+(3-received)+'장 생성':'증축 전후 실사 3장 생성'}</button>:
        <button type="button" onClick={()=>showPhotos(!photos)}>{photos?'3D로 비교':'실사로 비교'}</button>}
    </div>
    <span role="status">{busy||(received===3?'실사 시안 3장 생성 완료':'')}</span>
    {error&&<p role="alert">{error}</p>}
    <RoofPlan study={study}/>
    <Evidence study={study}/>
    <ul className={css.notes}>{study.notes.map((n,i)=><li key={i}>{n}</li>)}</ul>
    <small>평면·단면으로 재구성한 외피 검토 모델입니다. 내부 구조, 설비, 현장 변경과 인허가 적합성은 별도 확인이 필요합니다.</small>
  </>;
}
export default function BuildingReview({scan,detail,scale,context,studies}:BuildingSource){
  const result=useMemo(()=>{
    try{return {study:makeBuildingStudy({scan,detail,scale,context,studies})};}
    catch(e){return {error:fail(e)};}
  },[scan,detail,scale,context,studies]);
  return <section className={css.wrap} aria-label="건물 전체 3D 비교">
    <h3>05-2　건물 전체 3D 비교</h3>
    {result.study?<Viewer study={result.study} key={JSON.stringify([scan.readAt,detail?.readAt,result.study])}/>:<p>{result.error}</p>}
    {result.study&&<PhotoMontage study={result.study} key={'photo'+JSON.stringify([scan.readAt,detail?.readAt,result.study])}/>}
  </section>;
}
