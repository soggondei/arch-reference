'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import type {Opening} from '@/lib/building-types';
import type {Budget} from '@/lib/extension-budget';
import type {Rates} from '@/lib/facade-cost';
import type {Design} from '@/lib/facade-series';
import {priceDesigns} from '@/lib/cad-edit';
import {exportGlb} from '@/lib/building-mesh';
import {renderView,viewFrame} from '@/lib/building-view';
import type {Box,InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import {initialPlans,revisePlans,width,depth,windowConflicts} from '@/lib/cad-plan';
import {parsePlanCommand} from '@/lib/cad-plan-command';
import {planMesh,planDxf} from '@/lib/cad-plan-export';
import {cadPlanDwg,updateDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import {mm,planDefaults,planLabels,planKeys,planScope,planPricing,planLimits,planAlert,
  pricePlan,schedule,planCsv,type PlanRow} from '@/lib/cad-plan-cost';
import s from './PlanEdit.module.css';
import PlanCoordination from './PlanCoordination';

const num=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:4});
const delta=(n:number)=>(n>0?'+':'')+num(n);
const issue=(e:unknown)=>e instanceof Error?e.message:'도면과 평면 수정 요청을 확인하세요.';
const examples=[
  ['벽 이동','두 안 화장실 서측 벽을 서쪽으로 200mm 이동해줘'],
  ['실 크기','두 안 화장실 크기를 3000mm × 1800mm로 바꿔줘'],
  ['문 이동','두 안 화장실 출입문을 왼쪽으로 200mm 옮겨줘'],
  ['세 가지 함께','두 안 화장실 서측 벽을 왼쪽으로 650mm 옮기고 깊이를 1800mm로 바꾸고 출입문을 왼쪽으로 200mm 이동해줘']
];
type Props={study:BuildingStudy;designs?:Design[];rates?:Rates;params?:Budget};
type Step={text:string;plans:InteriorPlan[]};

function View({p,title,openings}:{p:InteriorPlan;title:string;openings:Opening[]}){
  const ref=useRef<HTMLCanvasElement>(null),hint=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const canvas=ref.current,info=hint.current;
    if(!canvas||!info)return;
    info.textContent='';
    try{
      const {width:w,height:h}=canvas,ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('3D 미리보기를 표시할 수 없습니다.');
      ctx.clearRect(0,0,w,h);
      const mesh=planMesh(p);
      for(let i=2;i<mesh.positions.length;i+=3)mesh.positions[i]+=.1-p.bottom;
      const buf=ctx.createImageData(w,h);
      buf.data.set(renderView(mesh,viewFrame([mesh],310,'aerial',w,h),'day'));
      ctx.putImageData(buf,0,0);
    }catch(e){info.textContent=issue(e);}
  },[p]);
  const {room:r,door:d,stair:c,entry:e}=p;
  const xs=p.outer.map(a=>a[0]),ys=p.outer.map(a=>a[1]);
  const x=Math.min(...xs),y=Math.max(...ys),w=Math.max(...xs)-x,h=y-Math.min(...ys);
  const box=(b:Box,color:string,key=0)=><rect key={key} x={b.x0} y={b.y0} width={width(b)} height={depth(b)} fill={color}/>;
  const swing=(u:number,v:number,a:number,side:number)=><path fill="none" stroke="#b45a0d" strokeWidth=".052"
    d={['M',u,v,'v',a*side,'a',a,a,0,0,side<0?1:0,a,-a*side].join(' ')}/>;
  return <figure className={s.sheet62}>
    <figcaption><b>{title}</b>　{mm(width(r))} × {mm(depth(r))} mm</figcaption>
    <svg viewBox={[x-.32,-y-.32,w+.64,h+.64].join(' ')} role="img" aria-label={title+' 평면도'}>
      <g transform="scale(1 -1)">
        <polygon points={p.outer.join(' ')} fill="#304c49"/>
        <polygon points={p.usable.join(' ')} fill="#f4f1e9"/>
        {box(c,'#cad5da',1)}{box(r,'#9edcca',2)}
        {p.walls.map((b,i)=>box(b,'#134f44',i+3))}
        {openings.filter(o=>o.kind==='window').map(({a,b},i)=><line key={i} x1={a[0]} y1={a[1]}
          x2={b[0]} y2={b[1]} stroke="#1ba5d3" strokeWidth=".13"/>)}
        {swing(d.x,r.y1,d.width,-1)}{swing(e.x,c.y0,e.width,1)}
      </g>
      <g fontSize=".33" fontWeight="600" fill="#1a423b" textAnchor="middle">
        <text x={c.x0+width(c)*.37} y={-(c.y0+c.y1)/2+.11}>기존 계단실</text>
        <text x={x+w*.29} y={-c.y0+1.45}>창고 {num(p.storageArea)}㎡</text>
        <text x={(r.x0+r.x1)/2} y={-r.y0-.22} fontSize={Math.min(.3,width(r)/10)}>화장실 {num(p.roomArea)}㎡</text>
      </g>
    </svg>
    <canvas width="620" height="350" ref={ref} aria-label={title+' 실내 3D'}/><span role="status" ref={hint}/>
  </figure>;
}
function Figures({item,title}:{item:PlanRow;title:string}){
  const {base,next,row,cost}=item;
  const a=schedule(base),b=schedule(next);
  const data:[string,number,number][]=[
    ...Object.entries(a).map(([k,v]):[string,number,number]=>[k,v,b[k as keyof typeof b]]),
    ['직접비 원',row.direct,cost.direct],['간접비 원',row.indirect,cost.indirect],['예비비 원',row.reserve,cost.reserve],
    ['부가세 원',row.tax,cost.tax],['증축 합계 원',row.total,cost.total]
  ];
  return <div className={s.table62} role="region" aria-label="실별 면적과 증축 공사비" tabIndex={0}>
    <table><thead><tr><th>{next.plan}안</th><th>기준</th><th>{title}</th><th>증감</th></tr></thead>
      <tbody>{data.map(([k,v,w])=><tr key={k}><th scope="row">{k}</th><td>{num(v)}</td><td>{num(w)}</td>
        <td>{delta(Number((w-v).toFixed(6)))}</td></tr>)}</tbody>
    </table>
  </div>;
}
function DwgCopies({source,stamp,src,base,plans,ready,pending,setPending}:{
  source?:string;stamp?:string;src:PlanSource;base:InteriorPlan[];plans:InteriorPlan[];
  ready:boolean;pending:string;setPending:(label:string)=>void;
}){
  const [saved,record]=useState<{version:InteriorPlan;file:DwgFile}[]>([]);
  const [failure,fail]=useState<{plans:InteriorPlan[];message:string}>();
  const edited=plans.filter((p,i)=>p.room.x0!==base[i].room.x0||p.room.y1!==base[i].room.y1||p.door.x!==base[i].door.x);
  const confirmed=saved.filter(r=>edited.includes(r.version));
  const available=edited.filter(p=>!confirmed.some(r=>r.version===p));
  async function create(batch:InteriorPlan[]){
    if(!source||!stamp||pending||!ready||!batch.length||!batch.every(p=>available.includes(p)))return;
    setPending(batch.map(p=>p.plan).join('·')+'안');
    fail(undefined);
    try{
      const {files}=await cadPlanDwg(source,stamp,src,batch,AbortSignal.timeout(330000));
      record([...confirmed,...files.map((file,i)=>({version:batch[i],file}))]);
    }catch(e){
      const message=e instanceof Error&&e.name==='TimeoutError'?'연결 앱의 응답이 지연되고 있습니다.':issue(e);
      fail({plans,message});
    }finally{setPending('');}
  }
  return <section className={s.dwg63} aria-label="ZYXCAD DWG 사본 생성">
    <h3>06-3　ZYXCAD에 DWG 사본 생성</h3>
    <small>기준 상세도　{source||'기본평면도 확인 필요'}　·　저장 위치　문서 / Codex / LV-LAB-DWG</small>
    {!source||!stamp?<p>{updateDwg} 저장된 mm 단위 원본의 모형 공간을 열어 두세요.</p>:<>
      <p>저장된 mm 단위 원본을 열어 두세요. 새 사본에서 기존 도면층을 끄고 수정 평면의 벽체와 문을 새 도면층에 작성합니다.</p>
      {pending?<p role="status">{pending==='하부벽 대조'?'06-6 하부벽 도면 대조 중입니다.':pending==='구조 도면 대조'?'06-5 구조 도면 대조 중입니다.':pending+' DWG 생성·검증 중입니다. 완료될 때까지 도면과 화면을 유지하세요.'}</p>:
        !ready||!edited.length?<small>06-2에서 평면을 수정하고 사본에 반영하면 변경한 안을 생성할 수 있습니다.</small>:
        <div className={s.bar62}>
          {available.length===2&&<button type="button" className={s.go62} onClick={()=>create(available)}>A·B안 DWG 생성</button>}
          {available.map(p=><button key={p.plan} type="button" onClick={()=>create([p])}>{p.plan}안 DWG 생성</button>)}
          {confirmed.length>0&&<button type="button" onClick={()=>{record([]);fail(undefined);}}>추가 사본 생성 준비</button>}
        </div>}
      {ready&&confirmed.length>0&&<div className={s.done63} role="status">
        <b>DWG 저장·검증 완료</b>
        {confirmed.map(({file:f})=><p key={f.plan}>{f.plan}안　{f.name}</p>)}
        <small>ZYXCAD에서 열린 사본을 검토하세요. 기둥·창호 간섭과 시공 조건은 별도 확인이 필요합니다.</small>
      </div>}
      {failure?.plans===plans&&ready&&<p role="alert">{failure.message} 재시도 전에 저장 폴더와 ZYXCAD에서 사본 생성 여부를 확인하세요.</p>}
    </>}
  </section>;
}
function Workspace({study,designs,rates,params,src,base}:Props&{src:PlanSource;base:InteriorPlan[]}){
  const [steps,setSteps]=useState<Step[]>([]),[draft,preview]=useState<Step>();
  const [text,type]=useState(''),[error,report]=useState(''),[notice,notify]=useState('');
  const [focus,choose]=useState(0),[unit,setUnit]=useState(planDefaults);
  const [pending,setPending]=useState('');
  const current=steps.at(-1)?.plans??base,target=draft?.plans??current;
  function compare(){
    if(!rates||!params||!designs)return {error:'05-5·05-6 단가와 06-1 기준 외관을 확인하세요.'};
    try{
      const priced=priceDesigns(study,designs,rates,params);
      const rows=target.map((next,i)=>{
        const item=priced.find(it=>it.budget.plan===next.plan);
        if(!item)throw new Error(next.plan+'안의 외관과 평면을 대조할 수 없습니다.');
        const openings=item.design.model.floors.at(-1)!.openings;
        return {base:base[i],next,row:item.budget,cost:pricePlan(base[i],next,item.budget,params,unit),
          conflicts:windowConflicts(next,openings),previous:windowConflicts(base[i],openings),openings};
      });
      return {rows};
    }catch(e){return {error:issue(e)};}
  }
  const {rows,error:priceError}=compare(),item=rows?.[focus];
  function change(value=''){
    type(value);preview(undefined);report('');notify('');
  }
  const canRun=!pending&&!draft&&!!text.trim()&&steps.length<30&&!!rows;
  function run(){
    if(!canRun)return;
    change(text);
    try{
      const cmd=parsePlanCommand(text);
      const plans=revisePlans(current,src,cmd);
      if(cmd.plan!=='both')choose(cmd.plan==='A'?0:1);
      preview({text:text.trim(),plans});
    }catch(e){report(issue(e));}
  }
  const ready=steps.length>0&&!draft&&!text.trim()&&!!rows;
  function save(kind:'csv'|'dxf'|'glb'){
    if(!ready||!item||!rows||!params)return;
    notify('');report('');
    try{
      const data=kind==='csv'?planCsv(rows,src,unit,params,steps.map(s=>s.text)):
        kind==='glb'?exportGlb(planMesh(item.next)):planDxf(item.base,item.next);
      const blob=new Blob([data],{type:kind==='csv'?'text/csv;charset=utf-8':'application/octet-stream'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download='LV-LAB_Plan_'+(kind==='csv'?'AB':item.next.plan)+'.'+kind;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      notify(a.download+' 저장을 요청했습니다.');
    }catch(e){report(issue(e));}
  }
  const title=draft?'미리보기':'평면 사본';
  return <>
    <p>{base[0].floor}층 창고와 간이화장실의 면적을 조정합니다. {planScope}</p>
    <label className={s.request62}>평면 수정 요청
      <textarea disabled={!!pending} rows={2} maxLength={240} value={text} placeholder={steps.length?'현재 평면 사본에서 추가로 변경할 내용을 입력하세요.':'예시　'+examples[3][1]}
        onChange={e=>change(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();run();}
        }}/>
    </label>
    <div className={s.bar62}><small>예문</small>{examples.map(([name,t])=>
      <button key={name} type="button" disabled={!!pending} onClick={()=>change(t)}>{name}</button>)}</div>
    <small>A안, B안 또는 두 안으로 시작하세요. 화장실 서측·북측 칸막이 이동, 안목 폭·깊이 지정, 북측 문 좌우 이동을 지원합니다. 단위는 mm, cm, m입니다.</small>
    <div className={s.bar62}>
      <button type="button" className={s.go62} disabled={!canRun} onClick={run}>평면 미리보기</button>
      {draft&&<><button type="button" className={s.go62} disabled={!rows} onClick={()=>{
        setSteps([...steps,draft]);change();notify('평면 사본에 반영했습니다. 변경표와 도면을 저장할 수 있습니다.');
      }}>평면 사본에 반영</button><button type="button" onClick={()=>change()}>평면 미리보기 취소</button></>}
      {!draft&&steps.length>0&&<><button type="button" disabled={!!pending} onClick={()=>{setSteps(steps.slice(0,-1));change();}}>평면 한 단계 취소</button>
        <button type="button" disabled={!!pending} onClick={()=>{setSteps([]);change();}}>평면 초기화</button></>}
    </div>
    {steps.length>0&&<details className={s.more62}><summary>평면 수정 이력 · {steps.length}/30건</summary>
      <ol>{steps.map((v,i)=><li key={i}>{v.text}</li>)}</ol></details>}
    {(error||priceError)&&<p role="alert">{error||priceError}</p>}
    {notice&&<p role="status">{notice}</p>}
    {rows&&item&&<>
      <div className={s.tabs62}>{rows.map(({next:p,cost:c},i)=><button key={p.plan} type="button" aria-pressed={focus===i}
        aria-label={'평면 '+p.plan+'안 보기'} onClick={()=>choose(i)}>
        <b>{p.plan}안　·　{num(p.add)}㎡</b><strong>{num(c.total)}원</strong><span>기준 대비 {delta(c.change)}원</span>
      </button>)}</div>
      <h4>{item.next.plan}안　·　{item.row.name}　/　{title}</h4>
      <div className={s.views62}>
        <View p={item.base} title="기준" openings={item.openings}/>
        <View p={item.next} title={title} openings={item.openings}/>
      </div>
      <p>기준 대비 문 위치　X {delta(mm(item.next.door.x-item.base.door.x))}mm · Y {delta(mm(item.next.room.y1-item.base.room.y1))}mm</p>
      <small>파랑은 06-1 외관 사본의 창호, 주황은 문 열림입니다. 문은 북측 칸막이를 따라 이동합니다. 3D는 내부를 볼 수 있도록 외벽을 300mm까지만 표시합니다.</small>
      <div className={s.notes62}>
        <b>창호와 칸막이 접점　</b>기준 {item.previous.length}곳 → {title} {item.conflicts.length}곳 겹침
        {item.conflicts.map(v=><div key={v}>{v}</div>)}
        {item.next.notes.map(v=><div key={v}>{v}</div>)}
      </div>
      <h4>면적표와 개략공사비</h4>
      <Figures item={item} title={title}/>
      <p>직접비 증감　칸막이 {delta(item.cost.wallCost)}원 · 습식 마감 {delta(item.cost.wetCost)}원 · 문 이동 {delta(item.cost.doorCost)}원</p>
      {ready&&<><div className={s.bar62}>
        <button type="button" onClick={()=>save('dxf')}>평면 DXF 저장</button>
        <button type="button" onClick={()=>save('glb')}>실내 3D GLB 저장</button>
        <button type="button" onClick={()=>save('csv')}>평면 변경표 CSV 저장</button>
      </div><small>{item.next.plan}안 DXF는 수정 평면을 원좌표에, 기준 평면을 왼쪽에 둡니다. GLB는 증축층 실내 모델이며 변경표는 두 안 모두 포함합니다.</small></>}
    </>}
    <details className={s.more62}><summary>증감 단가 조정 · 예시 금액</summary>
      <div className={s.bar62}>{planKeys.map(k=><label key={k}>{planLabels[k]}
        <input type="number" min="0" step="1" value={Number.isFinite(unit[k])?unit[k]:''}
          onChange={e=>{setUnit({...unit,[k]:e.target.valueAsNumber});notify('');}}/>
      </label>)}<button type="button" onClick={()=>{setUnit(planDefaults);notify('');}}>예시 단가 복원</button></div>
      <small>{planPricing} 간접비·예비비·부가세는 05-6 비율로 다시 계산합니다.</small>
    </details>
    <small>상세도 근거 {src.handles.length}개 · 화장실 {mm(width(src.room))} × {mm(depth(src.room))}mm · 문 폭 {mm(src.door.width)}mm ·
      벽 두께 {mm(src.t)}mm · 원안에서 북쪽으로 {base.map(p=>p.plan+'안 '+num(mm(p.room.y0-src.room.y0))+'mm').join(', ')} 배치</small>
    <small>칸막이 높이 {mm(base[0].wallHeight)}mm, 문 높이 {mm(base[0].doorHeight)}mm, 계단실 벽 최대 200mm와 문 열림 방향은 가정입니다. {planLimits} {planAlert}</small>
    <small>원본 DWG는 유지됩니다. 현재 화면의 사본은 새로고침, 도면 재조회 또는 05-4 배치 변경 전에 저장하세요. 06-1의 확정 외관과 단가 변경은 다시 계산에 반영됩니다.</small>
    <DwgCopies source={study.interiorDrawing} stamp={study.interiorStamp} src={src} base={base}
      plans={current} ready={ready} pending={pending} setPending={setPending}/>
    {rows&&<PlanCoordination study={study} rows={rows} ready={ready} pending={pending} setPending={setPending}/>}
  </>;
}
export default function PlanEdit(props:Props){
  const {study}=props;
  const {base,error}=useMemo(()=>{
    try{return {base:initialPlans(study)};}catch(e){return {error:issue(e)};}
  },[study]);
  return <section className={s.layout62} id="plan-edit" aria-label="자연어 평면 수정">
    <h3>06-2　자연어 평면 수정</h3>
    {base&&study.interior?<Workspace key={JSON.stringify([base,study.interior,study.interiorDrawing,study.interiorStamp])}
      {...props} src={study.interior} base={base}/>:<p>{error}</p>}
  </section>;
}
