'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import VolumeReview from './VolumeReview';
import {readFrame} from '@/lib/cad-volume-source';
import type {Frame65} from '@/lib/cad-volume';
import type {BuildingStudy} from '@/lib/building-study';
import type {Opening,Point3Plan as Point} from '@/lib/building-types';
import type {Box,InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import type {PlanRow} from '@/lib/cad-plan-cost';
import type {Services} from '@/lib/cad-coordinate-source';
import {coordinate,type CoordResult,type Layout} from '@/lib/cad-coordinate';
import {cadPlanDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import s from './PlanCoordination.module.css';

type Props={study:BuildingStudy;rows:(PlanRow&{openings:Opening[]})[];ready:boolean;
  pending:string;setPending:(label:string)=>void};
type Item={p:InteriorPlan;result:CoordResult;changed:boolean;name:string};
type Mode='재배치 전'|'재배치안'|'겹쳐 보기';
const modes:Mode[]=['재배치 전','재배치안','겹쳐 보기'];
const groups=['기둥','창호','위생기구','배관'] as const;
const legend=[['기둥','#8855ae'],['창호','#1189bb'],['위생기구','#08745c'],['배관 경로','#cb5d16'],['입상관 투영','#993c69']];
const scope='기둥은 신설 철골 검토 위치이고 창호는 06-1의 외관 사본 기준입니다. 기존 계단실과 입상관 투영점은 고정합니다.';
const piping='변기·세면기는 상세도 좌표에서 출발합니다. 재배치 전 배관은 M1까지 가정한 경로입니다. M1·M2는 아래층 투영점이며 실제 입상관 연결과 슬래브 천공은 미확정입니다.';
const num=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:3});
const mm=(v:number)=>Number((v*1000).toFixed(3));
const signed=(v:number)=>(v>0?'+':'')+num(v);
const center=(b:Box):Point=>[(b.x0+b.x1)/2,(b.y0+b.y1)/2];
const length=(path:Point[])=>path.reduce((sum,[x,y],i)=>i?sum+Math.hypot(x-path[i-1][0],y-path[i-1][1]):0,0);
const message=(e:unknown)=>e instanceof Error?e.message:'도면의 기둥·창호·위생기구와 배관 정보를 확인하세요.';

function placements(a:Layout){
  return [
    ...a.columns.map((b,i)=>({label:'기둥 '+(i+1),box:b})),
    ...a.windows.map((b,i)=>({label:'창호 '+(i+1),box:b})),
    ...a.fixtures.map((b,i)=>({label:i?'세면기':'변기',box:b}))
  ];
}

function report(items:Item[],services:Services,source?:string){
  const data:(string|number)[][]=[
    ['LV LAB','06-4 간섭 검토 및 재배치','검토용','도면 월드 좌표 mm'],
    ['기준 상세도',source||'상세도 대조'],['도면 근거',...services.handles.map(h=>'#'+h)],
    ['상세도 대조 오프셋 mm',...services.offset.map(mm)],[scope],[piping],
    [],['안','외관','증축 ㎡','화장실 ㎡','창고 ㎡','재배치 전 건수','재배치안 건수','평면 수정 여부']];
  for(const {p,name,result:r,changed} of items)data.push([p.plan,name,p.add,p.roomArea,p.storageArea,r.issues.length,r.remaining.length,changed?'수정':'기준']);
  data.push([],['안','구분','대상','검토 내용']);
  for(const {p,result:r} of items){
    for(const v of r.issues)data.push([p.plan,'재배치 전',v.group,v.message]);
    for(const v of r.remaining)data.push([p.plan,'재배치안',v.group,v.message]);
    for(const v of r.reviews)data.push([p.plan,'추가 확인','',v]);
  }
  data.push([],['안','구분','대상','중심 X','중심 Y','폭 X','깊이 Y','ΔX','ΔY']);
  for(const {p,result:{before,after}} of items){
    const original=placements(before);
    for(const [stage,layout] of [before,after].entries()){
      for(const [i,{box:b,label}] of placements(layout).entries()){
        const [x,y]=center(b),[u,v]=center(original[i].box);
        data.push([p.plan,stage?'재배치안':'재배치 전',label,mm(x),mm(y),mm(b.x1-b.x0),mm(b.y1-b.y0),mm(x-u),mm(y-v)]);
      }
    }
    after.risers.forEach(([x,y],i)=>data.push([p.plan,'입상관 투영',i<2?'M1':'M2',mm(x),mm(y)]));
  }
  data.push([],['안','구분','배관 경로','평면 길이 mm','꼭짓점 순번','X','Y']);
  for(const {p,result:r} of items){
    for(const [stage,layout] of [r.before,r.after].entries()){
      layout.pipes.forEach((path,j)=>path.forEach(([x,y],i)=>data.push([
        p.plan,stage?'재배치안':'재배치 전',j+1,mm(length(path)),i+1,mm(x),mm(y)
      ])));
    }
  }
  const field=(v:number|string)=>typeof v==='number'?v:'"'+(/^\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  const blob=new Blob(['\ufeff'+data.map(line=>line.map(field).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.download='LV-LAB_Coord_AB.csv';a.href=URL.createObjectURL(blob);a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

function shape(b:Box){
  return {x:b.x0,y:b.y0,width:b.x1-b.x0,height:b.y1-b.y0};
}
function ServicesLayer({layout:a,ghost=false}:{layout:Layout;ghost?:boolean}){
  const stroke=(i:number)=>ghost?'#ad5948':legend[i][1];
  return <g strokeWidth=".032" strokeDasharray={ghost?'.08 .055':undefined} opacity={ghost ? .8 : 1}>
    {a.windows.map((b,i)=><rect key={i} {...shape(b)} fill={ghost?'none':'#a6e2fa'} stroke={stroke(1)}
      strokeWidth=".05"><title>창호 {i+1}</title></rect>)}
    {a.columns.map((b,i)=><rect key={i} {...shape(b)} fill={ghost?'none':stroke(0)} stroke={ghost?stroke(0):'#41205f'}
      strokeWidth=".04"><title>기둥 {i+1}</title></rect>)}
    {a.fixtures.map((b,i)=>{
      const [cx,cy]=center(b);
      return <g key={i} fill={ghost?'none':'#b6e7d3'} stroke={stroke(2)}>
        <title>{i?'세면기':'변기'}</title><rect {...shape(b)} rx=".048"/>
        {!ghost&&<ellipse cx={cx} cy={cy} rx={(b.x1-b.x0)*.31} ry={(b.y1-b.y0)*.29} fill="white"/>}
      </g>;
    })}
    {a.pipes.map((path,i)=><polyline key={i} points={path.join(' ')} fill="none" stroke={stroke(3)}
      strokeWidth=".042" strokeLinejoin="round" strokeLinecap="round"><title>배관 경로 {i+1}</title></polyline>)}
    {!ghost&&a.risers.map(([x,y],i)=><circle key={i} cx={x} cy={y} r=".067" stroke={stroke(4)} fill="#ffd9e7">
      <title>{i<2?'M1':'M2'} 투영점</title></circle>)}
  </g>;
}

function Diagram({item}:{item:Item}){
  const [mode,select]=useState<Mode>('재배치안'),[detail,zoom]=useState(false);
  const {p,result:{before,after}}=item,{room:r,stair:c,door:d,entry:e}=p;
  // Keep the same frame for both states, including components that lie outside
  // the revised shell. The wet room view also includes the original fixtures.
  const layouts=[before,after];
  const boxes=detail?[r,...layouts.flatMap(v=>v.fixtures)]:layouts.flatMap(v=>placements(v).map(t=>t.box));
  const points:Point[]=[...boxes.flatMap(b=>[[b.x0,b.y0],[b.x1,b.y1]] as Point[]),
    ...(detail?after.risers.slice(0,2):[...p.outer,...after.risers,...layouts.flatMap(a=>a.pipes.flat())])];
  const xs=points.map(o=>o[0]),ys=points.map(o=>o[1]);
  const margin=detail ? .55 : .38,x=Math.min(...xs)-margin,y=Math.max(...ys)+margin;
  const w=Math.max(...xs)-x+margin,h=y-Math.min(...ys)+margin;
  const shown=mode==='재배치 전'?before:after;
  function swing(u:number,v:number,radius:number,side:number){
    return <path d={['M',u,v,'v',radius*side,'a',radius,radius,0,0,side<0?1:0,radius,-radius*side].join(' ')}
      fill="none" stroke="#715630" strokeWidth=".036"/>;
  }
  return <figure className={s.graph64}>
    <div className={s.row64}>
      <div className={s.tools64} role="group" aria-label="배치 비교">
        {modes.map(t=><button type="button" key={t} aria-pressed={mode===t} onClick={()=>select(t)}>{t}</button>)}
      </div>
      <button type="button" aria-pressed={detail} onClick={()=>zoom(!detail)}>{detail?'전체 평면':'화장실 확대'}</button>
    </div>
    <svg viewBox={[x,-y,w,h].join(' ')} role="img" aria-label={p.plan+'안 '+mode+(detail?' 화장실 상세':' 간섭 검토 평면')}>
      <g transform="scale(1 -1)">
        <polygon points={p.outer.join(' ')} fill="#52695f"/>
        <polygon points={p.usable.join(' ')} fill="#f1eee6"/>
        <rect {...shape(c)} fill="#d2dbdc" stroke="#84959a" strokeWidth=".025"/>
        <rect {...shape(r)} fill="#e1f1e9"/>
        {p.walls.map((b,i)=><rect key={i} {...shape(b)} fill="#244e42"/>)}
        {swing(d.x,r.y1,d.width,-1)}
        {swing(e.x,c.y0,e.width,1)}
        {mode==='겹쳐 보기'&&<ServicesLayer layout={before} ghost/>}
        <ServicesLayer layout={shown}/>
      </g>
      <g fontSize={detail ? .14 : .24} fontWeight="700" fill="#324940" textAnchor="middle">
        {!detail&&<text x={c.x0+(c.x1-c.x0)*.37} y={-center(c)[1]+.08}>기존 계단실</text>}
        {!detail&&<text x={c.x0+(c.x1-c.x0)*.48} y={-(r.y0+c.y0)/2}>창고 {num(p.storageArea)}㎡</text>}
        {shown.risers.map(([u,v],i)=>i===0||(!detail&&i===2)?
          <text key={i} x={i?u+.075:u-(detail ? .14 : .19)} y={-v+(i ? .5 : .075)} fill="#773653"
            stroke="#fafbf9" strokeWidth=".038" paintOrder="stroke" textAnchor={i?'middle':'end'}>{i?'M2':'M1'}</text>:null)}
      </g>
    </svg>
    <figcaption className={s.legend64}>
      {legend.map(([name,color])=><span key={name}><i style={{color}}/>{name}</span>)}
      {mode==='겹쳐 보기'&&<span><i className={s.dash64}/>재배치 전</span>}
    </figcaption>
  </figure>;
}

function Checks({item,services}:{item:Item;services:Services}){
  const {p,result:r}=item;
  const before=placements(r.before),after=placements(r.after);
  const moved=(i:number)=>{
    const [x,y]=center(before[i].box),[a,b]=center(after[i].box);
    return [mm(a-x),mm(b-y)];
  };
  const counts=[r.before.columns,r.before.windows,r.before.fixtures,r.before.pipes];
  const tally=(i:number)=>{
    if(i===3)return r.after.pipes.filter((v,j)=>JSON.stringify(v)!==JSON.stringify(r.before.pipes[j])).length;
    const offset=counts.slice(0,i).reduce((n,v)=>n+v.length,0);
    return counts[i].filter((_,j)=>moved(offset+j).some(n=>n!==0)).length;
  };
  return <>
    <div className={s.table64} role="region" tabIndex={0} aria-label="항목별 간섭과 재배치 수">
      <table><thead><tr><th>{p.plan}안</th><th>대상</th><th>조정 전</th><th>조정 후</th><th>이동</th></tr></thead>
        <tbody>{groups.map((group,i)=>{
          const a=r.issues.filter(c=>c.group===group).length,b=r.remaining.filter(c=>c.group===group).length;
          return <tr key={group}><th scope="row">{group}</th><td>{counts[i].length}</td>
            <td>{a}건</td><td className={b?s.issue64:undefined}>{b}건</td><td>{tally(i)}</td></tr>;
        })}</tbody>
      </table>
    </div>
    <small>간섭은 항목별 검출 건수입니다. 이동은 중심이 바뀐 기둥·창호·위생기구 수와 경로가 바뀐 배관 수입니다.</small>
    {r.remaining.length>0&&<div role="alert">
      <b>{p.plan}안에 간섭이 남아 조정 DWG 생성을 보류했습니다.</b>
      <ul>{r.remaining.map((c,i)=><li key={i}>{c.message}</li>)}</ul>
    </div>}
    <details className={s.detail64}><summary>재배치 전 간섭 · {r.issues.length}건</summary>
      {r.issues.length?<ul>{r.issues.map((c,i)=><li key={i}>{c.group}　{c.message}</li>)}</ul>:
        <small>검토한 평면 범위에서 간섭이 검출되지 않았습니다.</small>}
    </details>
    <details className={s.detail64}><summary>중심 이동량과 배관 경로 · mm</summary>
      <div className={s.table64} role="region" tabIndex={0} aria-label="중심 이동량과 수정 좌표">
        <table><thead><tr><th>대상</th><th>ΔX</th><th>ΔY</th><th>조정 X</th><th>조정 Y</th></tr></thead>
          <tbody>{after.map(({label,box},i)=>{
            const [dx,dy]=moved(i),[x,y]=center(box);
            return <tr key={label}><th scope="row">{label}</th><td>{signed(dx)}</td><td>{signed(dy)}</td>
              <td>{num(mm(x))}</td><td>{num(mm(y))}</td></tr>;
          })}</tbody>
        </table>
      </div>
      {r.after.pipes.map((path,i)=><small key={i}>배관 {i+1} 평면 길이　{num(mm(length(r.before.pipes[i])))} → {num(mm(length(path)))}mm</small>)}
      <small>설비 대조도 정렬　X {signed(mm(services.offset[0]))}mm · Y {signed(mm(services.offset[1]))}mm · 도면 근거 {services.handles.length}개</small>
    </details>
    <div className={s.review64}><b>구조·설비 협의 사항</b>
      <ul>{r.reviews.map((v,i)=><li key={i}>{v}</li>)}</ul>
    </div>
  </>;
}

function Copies({items,source,stamp,src,pending,setPending}:Pick<Props,'pending'|'setPending'>&{
  items:Item[];source?:string;stamp?:string;src:PlanSource;
}){
  const [saved,record]=useState<DwgFile[]>([]),[error,fail]=useState('');
  const available=items.filter(v=>v.changed&&!v.result.remaining.length&&!saved.some(f=>f.plan===v.p.plan));
  async function create(batch:Item[]){
    if(!source||!stamp||pending||!batch.length||!batch.every(v=>available.includes(v)))return;
    fail('');setPending('06-4 '+batch.map(i=>i.p.plan).join('·')+'안');
    try{
      const {files}=await cadPlanDwg(source,stamp,src,batch.map(i=>i.p),AbortSignal.timeout(330000),batch.map(i=>i.result.after));
      record(old=>[...old,...files]);
    }catch(e){
      fail(e instanceof Error&&e.name==='TimeoutError'?'조정 DWG 응답이 지연되고 있습니다.':message(e));
    }finally{setPending('');}
  }
  return <div className={s.saveArea64}>
    <h4>ZYXCAD 조정 사본</h4>
    <small>원본과 06-3 파일은 유지합니다. 재배치안은 문서 / Codex / LV-LAB-DWG에 새 파일로 저장합니다.</small>
    {!source||!stamp?<p>06-4 지원 PC 연결 앱에서 저장된 mm 단위 기본평면도를 다시 대조하세요.</p>:
      pending?<p role="status">{pending==='하부벽 대조'?'06-6 하부벽 도면 대조 중입니다.':pending==='구조 도면 대조'?'06-5 구조 도면 대조 중입니다.':pending+' DWG 저장·검증 중입니다. 작업이 끝날 때까지 도면과 화면을 유지하세요.'}</p>:<>
        <div className={s.tools64}>
          {available.length===2&&<button type="button" className={s.save64} onClick={()=>create(available)}>A·B안 조정 DWG 생성</button>}
          {available.map(v=><button type="button" key={v.p.plan} onClick={()=>create([v])}>{v.p.plan}안 조정 DWG 생성</button>)}
          {saved.length>0&&<button type="button" onClick={()=>{record([]);fail('');}}>조정 사본 추가 생성 준비</button>}
        </div>
        {saved.length>0&&<div role="status" className={s.notice64}>
          <b>조정 DWG 저장·검증 완료</b>{saved.map(f=><span key={f.plan}>{f.plan}안　{f.name}</span>)}
        </div>}
        {error&&<p role="alert">{error} 재시도 전에 ZYXCAD와 저장 폴더를 확인하세요.</p>}
      </>}
    <small>06-2에서 변경한 안 중 평면 간섭이 남지 않은 안만 저장할 수 있습니다. 기둥 재배치는 구조 검토용 제안입니다.</small>
  </div>;
}

function SpatialStudy({items,src,study,pending,setPending}:Pick<Props,'study'|'pending'|'setPending'>&{
  items:Item[];src:PlanSource;
}){
  const [docs,list]=useState<string[]>([]),[name,select]=useState('');
  const [frame,apply]=useState<Frame65>(),[message,setMessage]=useState(''),[error,fail]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  async function connect(scan:boolean){
    if(request.current||pending)return;
    const task=new AbortController();
    request.current=task;
    fail('');setMessage(scan?'구조 도면을 읽고 있습니다.':'열린 도면을 확인합니다.');
    setPending('구조 도면 대조');
    try{
      const {cadScan,cadDocuments}=await import('@/lib/cad-client');
      if(scan){
        const d=await cadScan(name,'model',task.signal,(i,n)=>setMessage('구조 도면 읽는 중 · '+i+' / '+n));
        task.signal.throwIfAborted();
        apply({...readFrame(d,src),notes:d.texts});
      }else{
        const d=await cadDocuments(task.signal);
        task.signal.throwIfAborted();
        const names=d.documents.map(x=>x.name).filter(x=>x!==study.interiorDrawing&&/\.dwg$/i.test(x));
        list(names);
        const matches=names.filter(x=>/B2.*(?:이설|이동)/i.test(x));
        select(matches.length===1?matches[0]:'');
        if(!names.length)fail('ZYXCAD에서 구조 평면·단면 DWG를 먼저 열어 주세요.');
      }
    }catch(e){if(!task.signal.aborted)fail(e instanceof Error?e.message:'열린 도면을 다시 확인하세요.');}
    finally{request.current=null;setMessage('');setPending('');}
  }
  const controls=<div className={s.frame65}>
    <b>구조 평면·단면 대조</b>
    <small>기본평면도와 같은 좌표계의 B2 이설 검토도를 선택하세요. 대조하면 기존 기둥 8개 위치를 확인하고 이설 중심과 RC·경사보 단면을 적용합니다. 검토 조건은 초기화됩니다.</small>
    {frame?<><p role="status">{frame.name} · 기준축 일치 · RC {Math.round(frame.thickness*1000)}mm · 경사보 춤 {Math.round(frame.depth*1000)}mm · 근거 {frame.refs.length}개</p>
      <button disabled={!!pending} type="button" onClick={()=>apply(undefined)}>구조 도면 대조 해제</button></>:
      <div className={s.tools64}>
        <button disabled={!!pending} type="button" onClick={()=>connect(false)}>{docs.length?'구조 도면 목록 갱신':'구조 도면 목록 불러오기'}</button>
        {!!docs.length&&<><select aria-label="구조 검토 DWG" value={name} disabled={!!pending} onChange={e=>{select(e.target.value);fail('');}}>
          <option value="">구조 도면 선택</option>{docs.map(d=><option key={d} value={d}>{d}</option>)}
        </select>
          <button disabled={!name||!!pending} className={s.save64} type="button" onClick={()=>connect(true)}>구조 도면 대조·적용</button></>}
      </div>}
    {message&&<small role="status">{message}</small>}
    {error&&<p role="alert">{error} 구조 도면이 반영되지 않았습니다.</p>}
    {(!study.interiorDrawing||!study.interiorStamp)&&<small>DWG 생성은 저장된 기본평면도가 필요합니다. 미저장 표시가 있으면 해당 작업을 유지하고 저장된 검토용 사본을 열어 상세도 대조에 사용하세요.</small>}
  </div>;
  return <VolumeReview key={frame?.name??''} items={items} study={study} src={src} source={study.interiorDrawing}
    stamp={study.interiorStamp} frame={frame} pending={pending} setPending={setPending} frameControl={controls}/>;
}

function Results({items,services,src,study,pending,setPending}:Pick<Props,'study'|'pending'|'setPending'>&{
  items:Item[];services:Services;src:PlanSource;
}){
  const [focus,choose]=useState(()=>Math.max(0,items.findIndex(v=>v.changed)));
  const [csv,status]=useState('');
  const item=items[focus],p=item.p;
  function save(){
    try{report(items,services,study.interiorDrawing);status('A·B안 간섭 검토표 저장을 요청했습니다.');}
    catch(e){status(message(e));}
  }
  return <>
    <p>{scope}</p>
    <div className={s.tabs64}>{items.map(({p:v,result:r,changed},i)=>
      <button type="button" aria-label={v.plan+'안 간섭 검토'} key={v.plan} aria-pressed={focus===i} onClick={()=>choose(i)}>
        <b>{v.plan}안 · {changed?'수정':'기준'}</b><span>증축 {num(v.add)}㎡</span>
        <strong>간섭 {r.issues.length} → {r.remaining.length}건</strong>
      </button>)}</div>
    <div className={s.row64}>
      <h4>{p.plan}안　·　{item.name}</h4>
      <small>화장실 {num(p.roomArea)}㎡　·　창고 {num(p.storageArea)}㎡</small>
    </div>
    <Diagram item={item}/>
    <Checks item={item} services={services}/>
    <div className={s.tools64}>
      <button type="button" onClick={save}>간섭 검토표 CSV 저장</button>
      <small role="status">{csv||'두 안의 전후 좌표·경로와 간섭 검토 내역이 포함됩니다.'}</small>
    </div>
    <Copies items={items} source={study.interiorDrawing} stamp={study.interiorStamp} src={src} pending={pending} setPending={setPending}/>
    <SpatialStudy items={items} src={src} study={study} pending={pending} setPending={setPending}/>
  </>;
}

export default function PlanCoordination({study,rows,ready,pending,setPending}:Props){
  const {interior:src,interiorServices:services,interiorServiceIssue}=study;
  const {items,error}=useMemo(()=>{
    if(!ready||rows.length!==2||!src||!services)return {};
    try{
      const items=rows.map(({base,next:p,openings,row})=>({
        p,name:row.name,result:coordinate(p,src,services,openings),
        changed:p.room.x0!==base.room.x0||p.room.y1!==base.room.y1||p.door.x!==base.door.x
      }));
      return {items};
    }catch(e){return {error:message(e)};}
  },[ready,rows,src,services]);
  return <section id="plan-coordination" className={s.coord64} aria-label="간섭 자동 검토와 재배치">
    <h3>06-4　간섭 자동 검토와 재배치</h3>
    {!services||!src?<p>{interiorServiceIssue||'기둥·위생기구·입상관이 표시된 기본평면도와 설비 대조도를 확인하세요.'}</p>:
      error?<p role="alert">{error}</p>:
      !items?<p>06-2에서 평면을 수정하고 사본에 반영하면 기둥·창호·위생기구·배관 간섭을 비교합니다. 06-5에서 구조 단면과 배관 구배를 검토하고 06-6에서 하부벽·주각 상세를 대조할 수 있습니다.</p>:
      <Results key={JSON.stringify([study.interiorStamp,study.interiorDrawing,services,items])}
        items={items} services={services} src={src} study={study} pending={pending} setPending={setPending}/>}
  </section>;
}
