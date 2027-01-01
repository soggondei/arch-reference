'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import {buildMesh,exportGlb} from '@/lib/building-mesh';
import {renderView,viewFrame} from '@/lib/building-view';
import {facadePair,describe,type Design,type Look} from '@/lib/facade-series';
import {sideLabel,type Orientation,type Rates} from '@/lib/facade-cost';
import type {Budget} from '@/lib/extension-budget';
import {editDesigns,priceDesigns,editReport,type PricedDesign} from '@/lib/cad-edit';
import {parseCadCommand} from '@/lib/cad-edit-command';
import {exportEditDxf} from '@/lib/cad-edit-dxf';
import {exportEditIfc} from '@/lib/cad-edit-ifc';
import s from './CadEdit.module.css';
import PlanEdit from './PlanEdit';

const num=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:4});
const signed=(v:number)=>(v>0?'+':'')+num(v);
const message=(e:unknown)=>e instanceof Error?e.message:'도면과 변경 요청을 확인하세요.';
const examples=['두 안 창 폭을 100mm 줄이고 창턱을 100mm 올려줘','A안 창턱 900mm, 창 높이 2000mm',
  'B안 외장재를 벽돌로 바꿔줘','두 안 창호를 가로 연속창으로 바꿔줘'];
type Props={study:BuildingStudy;pose:Orientation;looks:Look[];rates?:Rates;params?:Budget};
type Step={text:string;designs:Design[]};
type Version={item:PricedDesign;label:string};

function Model({item,label,azimuth}:{azimuth:number}&Version){
  const {design,windows}=item;
  const widths=windows.map(w=>w.width),low=Math.min(...widths),high=Math.max(...widths);
  const canvas=useRef<HTMLCanvasElement>(null),note=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const target=canvas.current,hint=note.current;
    if(!target||!hint)return;
    hint.textContent='';
    const ctx=target.getContext('2d');
    if(!ctx){hint.textContent='3D 미리보기를 사용할 수 없습니다.';return;}
    ctx.clearRect(0,0,target.width,target.height);
    try{
      const level=design.model.floors.at(-1)!;
      const mesh=buildMesh([{...level,bottom:0,top:level.top-level.bottom}],design.finish);
      const frame=viewFrame([mesh],azimuth,'terrace',target.width,target.height);
      const buffer=ctx.createImageData(target.width,target.height);
      buffer.data.set(renderView(mesh,frame,'day'));
      ctx.putImageData(buffer,0,0);
    }catch(e){hint.textContent=message(e);}
  },[azimuth,design]);
  return <figure><canvas ref={canvas} width="620" height="340" aria-label={label+' 증축층 입체도'}/>
    <span ref={note} role="status"/><figcaption><b>{label}</b>　{describe(design)}
      <small>창 폭 {num(low)}{high!==low?'~'+num(high):''} · 높이 {num(windows[0].height)} · 창턱 {num(windows[0].sill)} mm</small>
    </figcaption></figure>;
}

function Comparison({base,after,focus,choose,pose,preview}:{
  base:PricedDesign[];after:PricedDesign[];focus:number;choose:(i:number)=>void;pose:Orientation;preview:boolean;
}){
  const src=base[focus],dst=after[focus];
  const azimuth=270+90*pose.corner-(pose.front?14:45);
  const quantities:[string,number,number][]=[
    ['창호 수량 (곳)',src.cost.count,dst.cost.count],['창호 (㎡)',src.cost.windows,dst.cost.windows],
    ['외장재 (㎡)',src.cost.clad,dst.cost.clad],['루버 (m)',src.cost.finLength,dst.cost.finLength],
    ['외관 직접비 (원)',src.cost.facadeCost,dst.cost.facadeCost],
    ['증축 총액 (원)',src.budget.total,dst.budget.total]
  ];
  return <>
    <div className={s.editPair}>{after.map(({budget:b},i)=><button key={b.plan} type="button"
      aria-label={b.plan+'안 수정 비교'} aria-pressed={focus===i} onClick={()=>choose(i)}>
      <span>{b.plan}안　·　{num(b.add)}㎡</span>
      <strong>{num(b.total)}원</strong><span>기준 대비 {signed(b.total-base[i].budget.total)}원</span>
    </button>)}</div>
    <div className={s.editPair}>
      <Model item={src} label="기준" azimuth={azimuth}/>
      <Model item={dst} label={preview?'미리보기':'수정 사본'} azimuth={azimuth}/>
    </div>
    <div className={s.gridWrap} role="region" tabIndex={0} aria-label="수정 전후 외관 물량 및 공사비">
      <table><thead><tr><th>{dst.budget.plan}안</th><th>기준</th><th>{preview?'미리보기':'수정 사본'}</th><th>증감</th></tr></thead>
        <tbody>{quantities.map(([k,a,b])=><tr key={k}><th scope="row">{k}</th>
          <td>{num(a)}</td><td>{num(b)}</td><td>{signed(b-a)}</td></tr>)}</tbody>
      </table>
    </div>
    <small>05-5의 할증 전 외장 면적과 05-6의 현 단가·예비비·부가세를 사용합니다. 창턱만 옮기면 면적과 금액은 같습니다.</small>
    <details className={s.specs}><summary>창호별 치수 비교 · mm</summary>
      <small>외곽선을 따라 벽과 창 번호를 매깁니다. 배치 유형이 바뀌면 번호와 창 위치도 바뀔 수 있습니다.</small>
      <div className={s.gridWrap} role="region" tabIndex={0} aria-label="창호별 치수표"><table>
        <thead><tr><th>구분</th><th>번호</th><th>벽</th><th>폭</th><th>높이</th><th>창턱</th><th>상단</th></tr></thead>
        <tbody>{[src,dst].map((item,i)=>item.windows.map(o=><tr key={i+o.id}>
          <th scope="row">{i?'수정':'기준'}</th><td>{o.id}</td><td>{o.wall}</td>
          <td>{num(o.width)}</td><td>{num(o.height)}</td><td>{num(o.sill)}</td><td>{num(o.head)}</td>
        </tr>))}</tbody>
      </table></div>
    </details>
  </>;
}
function download(data:string|Uint8Array<ArrayBuffer>,name:string){
  const blob=new Blob([data],{type:name.endsWith('.csv')?'text/csv;charset=utf-8':'application/octet-stream'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='LV-LAB_Edit_'+name;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function Editor({study,pose,looks,rates,params}:Props){
  const [index,change]=useState(()=>Math.max(0,looks.findIndex(l=>l.finish==='white')));
  const [focus,choose]=useState(0),[text,type]=useState('');
  const [steps,commit]=useState<Step[]>([]),[draft,preview]=useState<Step>();
  const [error,report]=useState(''),[notice,notify]=useState('');
  const {front,corner}=pose;
  const start=useMemo(()=>{
    try{return {designs:facadePair(study,{front,corner},looks[index]).designs};}
    catch(e){return {error:message(e)};}
  },[study,front,corner,looks,index]);
  const current=steps.at(-1)?.designs??start.designs;
  const target=draft?.designs??current;
  function compare(){
    if(!rates||!params)return {error:'05-5와 05-6의 단가·물량을 먼저 확인하세요.'};
    if(!start.designs||!target)return {error:start.error};
    try{
      const base=priceDesigns(study,start.designs,rates,params);
      return {base,after:priceDesigns(study,target,rates,params)};
    }catch(e){return {error:message(e)};}
  }
  const priced=compare();
  function resetEntry(value=''){
    type(value);preview(undefined);report('');notify('');
  }
  function run(){
    if(!current)return;
    resetEntry(text);
    try{
      const cmd=parseCadCommand(text);
      const designs=editDesigns(study,pose,current,cmd);
      if(cmd.plan!=='both')choose(cmd.plan==='B'?1:0);
      preview({text:text.trim(),designs});
    }catch(e){report(message(e));}
  }
  const ready=steps.length>0&&!draft&&!text.trim()&&!!priced.after;
  function save(kind:'dxf'|'ifc'|'glb'|'csv'){
    if(!ready||!priced.base||!priced.after||!params)return;
    const item=priced.after[focus],d=item.design;
    report('');notify('');
    try{
      if(kind==='csv'){
        download(editReport(priced.base,priced.after,pose,params,steps.map(v=>v.text)),'AB.csv');
      }else{
        const file=d.model.id+'.'+kind;
        if(kind==='dxf')download(exportEditDxf(priced.base[focus].design,d),file);
        if(kind==='ifc')download(exportEditIfc(d),file);
        if(kind==='glb')download(exportGlb(buildMesh(d.model.floors,d.finish,study.material)),file);
      }
      notify((kind==='csv'?'A·B 변경표':d.model.id+'안 '+kind.toUpperCase())+' 저장을 요청했습니다.');
    }catch(e){report(message(e));}
  }
  return <><section className={s.edit} id="cad-edit" aria-label="자연어 CAD 수정과 BIM 내보내기">
    <h3>06-1　자연어 CAD 수정과 BIM 내보내기</h3>
    <p>{study.count+1}층 외관 사본을 편집합니다. 원본 DWG와 05-6 기준안은 유지됩니다.</p>
    <div className={s.baseline}><label>기준 외관
      <select value={index} disabled={!!steps.length||!!draft} onChange={e=>{change(Number(e.target.value));resetEntry();}}>
        {looks.map((l,i)=><option key={i} value={i}>{describe(l)}</option>)}
      </select></label><small>창호 {sideLabel(pose)}　·　수정은 해당 면의 모든 창에 적용됩니다.</small></div>
    <label className={s.instruction}>수정 요청
      <input value={text} maxLength={240} placeholder={examples[0]} onChange={e=>resetEntry(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(!e.nativeEvent.isComposing&&!draft&&steps.length<30&&text.trim()&&!priced.error)run();}}}/>
    </label>
    <div className={s.samples}>{examples.map(x=><button key={x} type="button" onClick={()=>resetEntry(x)}>{x}</button>)}</div>
    <small>첫머리에 A안, B안 또는 두 안을 적고 치수에 mm, cm, m를 붙이세요. 폭은 중심을 고정하고 바꾸며 창턱은 창 전체를 이동합니다. 창호 유형 변경 시 기본 배치와 치수로 재생성합니다.</small>
    <small>외장재는 징크·벽돌·석재·백색 미장, 창호는 가로 연속창·세로 분절창·수직 루버창을 지원합니다. 한 번에 한 대상에 대한 요청만 입력하세요.</small>
    <div className={s.tools}>
      <button type="button" className={s.main} disabled={!text.trim()||!!draft||!!priced.error||steps.length>=30} onClick={run}>수정 미리보기</button>
      {draft&&<><button type="button" className={s.main} disabled={!!priced.error} onClick={()=>{
        commit([...steps,draft]);resetEntry();notify('사본에 반영했습니다. 내보내기에서 수정 파일을 저장하세요.');
      }}>사본에 반영</button><button type="button" onClick={()=>resetEntry()}>미리보기 취소</button></>}
      {!draft&&steps.length>0&&<><button type="button" onClick={()=>{commit(steps.slice(0,-1));resetEntry();}}>한 단계 취소</button>
        <button type="button" onClick={()=>{commit([]);resetEntry();}}>기준안으로 초기화</button></>}
    </div>
    {draft&&<p role="status" className={s.tip}>미리보기 중입니다. {draft.text}　·　변경 내용을 확인한 뒤 사본에 반영하세요.</p>}
    {steps.length>0&&<details className={s.specs}><summary>이번 사본의 변경 이력 · {steps.length}/30건</summary>
      <ol>{steps.map((v,i)=><li key={i}>{v.text}</li>)}</ol></details>}
    {(error||priced.error)&&<p role="alert">{error||priced.error}</p>}
    {priced.base&&priced.after&&(draft||steps.length>0)&&<>
      <Comparison base={priced.base} after={priced.after} preview={!!draft} pose={pose} focus={focus} choose={choose}/>
      {ready&&<><h4>{focus?'B':'A'}안 사본 내보내기</h4>
        <div className={s.tools}>{(['dxf','ifc','glb','csv'] as const).map((k,i)=>
          <button key={k} type="button" onClick={()=>save(k)}>{['전후 평면·입면 DXF','증축층 IFC4','전체 3D GLB','A·B 변경표 CSV'][i]} 저장</button>)}</div>
        <small>DXF는 mm 단위로 수정안을 원래 평면 좌표에 둡니다. IFC는 m 단위 증축층 외벽과 창호의 개념 모델입니다. 벽 두께 200mm와 창호 두께 20mm를 가정하며 루버는 속성으로 기록합니다.</small>
      </>}
    </>}
    {notice&&<small role="status">{notice}</small>}
    <small>사본은 현재 화면에만 남습니다. 도면·창호 배치면·05-4 외관을 바꾸거나 새로고침하기 전에 저장하세요. 구조 간섭, 방화·채광과 인허가 조건은 별도 검토가 필요합니다.</small>
  </section>
    <PlanEdit study={study} designs={current} rates={rates} params={params}/>
  </>;
}
export default function CadEdit(props:Props){
  return <Editor key={JSON.stringify([props.pose.front,props.pose.corner,props.looks.map(describe)])} {...props}/>;
}
