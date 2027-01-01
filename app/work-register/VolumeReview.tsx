import {useMemo,useRef,useState,type ReactNode} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import type {Box,InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import type {CoordResult} from '@/lib/cad-coordinate';
import {cadPlanDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import {defaultVolume,reviewVolume,volumeLimits,type VolumeSettings,type VolumeResult,type Frame65,type XYZ,type Solid} from '@/lib/cad-volume';
import SupportReview from './SupportReview';
import s from './VolumeReview.module.css';

type Item={p:InteriorPlan;result:CoordResult;changed:boolean;name:string};
type Review=Item&{review:VolumeResult};
type Props={
  study:BuildingStudy;items:Item[];source?:string;stamp?:string;src:PlanSource;frame?:Frame65;frameControl?:ReactNode;
  pending:string;setPending:(label:string)=>void;
};
type Field=keyof VolumeSettings;
type XY=[number,number];
const fields:[Field,string][]=[
  ['slab','슬래브 두께'],['floor','슬래브 상단~마감면'],['gap','검토 여유'],['start','조정 전 M1 접속 중심 Z'],
  ['wc','변기 배관 외경'],['basin','세면기 배관 외경'],['wcGrade','변기 구배'],['basinGrade','세면기 구배'],
  ['roof','보 상단 기준 높이'],['depth','보 춤']
];
const unit=(k:Field)=>k.endsWith('Grade')?'%':'mm';
const mm=(x:number)=>Number((x*1000).toFixed(3));
const percent=(x:number)=>Number((x*100).toFixed(3));
const num=(x:number)=>x.toLocaleString('ko-KR',{maximumFractionDigits:3});
const fixture=['변기','세면기'];
const stages=['조정 전','재배치안'];
const legend=[['기둥','#7962a7'],['보','#336780'],['슬래브','#8baaa2'],['변기 배관','#c45118'],['세면기 배관','#007865'],['관통 후보','#9a4176'],['검출 지점','#bc262e']];
const color=(i:number)=>legend[i][1];
const basis='슬래브 상단을 Z 0으로 두고 06-4 평면 경로에 접속 높이와 무구배를 가정해 비교합니다.';
const scope='M1은 아래층 투영점입니다. 실제 입상관 접속과 관통 가능 여부는 현장·구조·설비 확인이 필요합니다.';
const message=(e:unknown)=>e instanceof Error?e.message:'설정한 치수와 평면 자료를 다시 확인하세요.';
const branch=(i:number)=>fixture[i]??'공통';
const stage=(item:Review,after:boolean)=>after?item.review.volume.lines:item.review.before;

function csv(props:Props,items:Review[],settings:VolumeSettings){
  const rows:(number|string)[][]=[
    ['LV LAB','06-5 구조체와 배관 3D 간섭 검토','검토용','X·Y 도면 월드 좌표 / Z 슬래브 상단 기준 / mm'],
    ['상세도',props.source||'상세도 대조'],['06-4 근거',...(props.study.interiorServices?.handles??[]).map(v=>'#'+v)],
    ['추가 대조',props.frame?.name||'없음',...(props.frame?.refs??[]).map(v=>'#'+v)],[basis],[scope],['배관 좌표는 M1에서 기구 순서입니다. 배수는 기구에서 M1 방향입니다.'],
    [],['공통 가정','값','단위'],...fields.map(([k,label])=>[label,settings[k],unit(k)]),
    [],['안','평면','외관','증축 ㎡','평면 미해결','3D 조정 전','3D 재배치안','M1 관통 후보','M2']
  ];
  for(const {p,name,changed,result,review:r} of items)
    rows.push([p.plan,changed?'수정':'기준',name,p.add,result.remaining.length,r.issues.length,r.remaining.length,r.crossings.length,r.m2]);
  rows.push([],['안','구분','배관','대상','식별자','사유','X','Y','Z']);
  for(const {p,review:r} of items){
    for(const [i,hits] of [r.issues,r.remaining].entries())
      for(const hit of hits)rows.push([p.plan,stages[i],branch(hit.line),hit.kind,hit.id,hit.reason,...hit.point.map(mm)]);
    r.crossings.forEach((q,i)=>rows.push([p.plan,'별도 확인',branch(i),'슬래브','M1','관통 후보',...q.map(mm)]));
    for(const note of r.notes)rows.push([p.plan,'검토 조건','','','',note]);
  }
  rows.push([],['안','기구','외경','평면길이','낙차','구배 %','M1 중심 Z','기구 측 중심 Z','분기 관 하단 최저 Z','분기 관 상단 최고 Z']);
  for(const {p,review:r} of items)r.runs.forEach((v,i)=>{
    const line=r.volume.lines[i];
    rows.push([p.plan,branch(i),mm(r.volume.diameters[i]),mm(v.length),mm(v.rise),percent(v.slope),
      mm(line[0][2]),mm(line[line.length-1][2]),mm(v.minZ-r.volume.diameters[i]/2),mm(v.maxZ+r.volume.diameters[i]/2)]);
  });
  rows.push([],['안','구분','배관','순번','X','Y','Z']);
  for(const item of items)for(const [i,after] of [false,true].entries())
    stage(item,after).forEach((line,k)=>line.forEach((q,j)=>rows.push([item.p.plan,stages[i],branch(k),j+1,...q.map(mm)])));
  rows.push([],['안','부재','번호','X0','Y0','Z0','X1','Y1','Z1','Y1 측 추가 높이']);
  for(const {p,review:r} of items){
    r.layout.columns.forEach((b,i)=>rows.push([p.plan,'기둥',i+1,...post(b,r.volume.tops[i]).map(mm),0]));
    r.volume.beams.forEach((v,i)=>rows.push([p.plan,'보',i+1,...v.map(mm),mm(r.volume.rises[i])]));
    p.outer.forEach((q,i)=>rows.push([p.plan,'슬래브 외곽점',i+1,...q.map(mm),-mm(r.volume.slab),...q.map(mm),0,0]));
  }
  const field=(v:string|number)=>typeof v==='number'?v:'"'+(/^\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  const blob=new Blob(['\ufeff'+rows.map(row=>row.map(field).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.download='LV-LAB_Volume_AB.csv';link.href=URL.createObjectURL(blob);link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

function post(b:Box,top:number):Solid{return [b.x0,b.y0,0,b.x1,b.y1,top];}
function ring([x,y,z,u,v,w]:Solid,rise:number,top:boolean):XYZ[]{
  const h=top?w:z;
  return [[x,y,h],[u,y,h],[u,v,h+rise],[x,v,h+rise]];
}
function faces(bottom:XYZ[],top:XYZ[]){
  return [bottom,...top.map((q,i)=>{
    const n=(i+1)%top.length;
    return [bottom[i],bottom[n],top[n],q];
  }),top];
}

function Model({item,after}:{item:Review;after:boolean}){
  const [yaw,rotate]=useState(-22),[detail,zoom]=useState(false);
  const drag=useRef<{x:number;angle:number} | null>(null);
  const {p,review:r}=item,{volume:v,layout}=r,lines=stage(item,after);
  const hits=after?r.remaining:r.issues;
  const polar=yaw*Math.PI/180,pitch=detail ? .47 : .62;
  const c=Math.cos(polar),d=Math.sin(polar),h=Math.sin(pitch),u=Math.cos(pitch);
  // Orthographic projection. Keep the same camera for both stages.
  const project=([x,y,z]:XYZ):XY=>[c*x+d*y,h*(d*x-c*y)-u*z];
  const xy=(line:XYZ[])=>line.map(project).join(' ');
  const center=([x,y]:XY)=>({cx:x,cy:y});
  const slab=(z:number)=>p.outer.map(([x,y]):XYZ=>[x,y,z]);
  const shapes=[
    ...layout.columns.map((b,i)=>({b:post(b,v.tops[i]),rise:0,type:0,id:i+1})),
    ...v.beams.map((b,i)=>({b,rise:v.rises[i],type:1,id:i+1}))
  ];
  const allLines=[...v.lines,...r.before];
  const down=([x,y]:XYZ):XYZ=>[x,y,-v.slab-.30];
  const up=([x,y]:XYZ):XYZ=>[x,y,v.floor];
  const corners=[...allLines.flat(),...allLines.flatMap(l=>[down(l[0]),up(l[l.length-1])])];
  if(!detail)corners.push(...slab(-v.slab),...shapes.flatMap(({b,rise})=>ring(b,rise,true)));
  const projected=corners.map(project),xs=projected.map(q=>q[0]),ys=projected.map(q=>q[1]);
  const cx=(Math.max(...xs)+Math.min(...xs))*.5,cy=(Math.max(...ys)+Math.min(...ys))*.5;
  const scale=Math.max((Math.max(...xs)-Math.min(...xs))/740,(Math.max(...ys)-Math.min(...ys))/342,.001);
  const viewBox=[cx-420*scale,cy-210*scale,840*scale,420*scale].join(' ');
  const edges=[
    {rings:faces(slab(-v.slab),slab(0)),type:2,id:1},
    ...shapes.map(({b,rise,type,id})=>({rings:faces(ring(b,rise,false),ring(b,rise,true)),type,id}))
  ].flatMap(({rings,type,id})=>rings.map(q=>({
    points:xy(q),type,id,depth:q.reduce((t,[x,y,z])=>t+u*(d*x-c*y)+h*z,0)/q.length
  }))).sort((a,b)=>a.depth-b.depth);
  const m2=layout.risers.slice(2).map(([x,y]):XYZ=>[x,y,0]);
  const mark=(q:XYZ,text:string,right=false)=>{
    const [x,y]=project(q);
    return <text x={x+(right?13:-13)*scale} y={y-12*scale} fill="#723853" fontWeight="700"
      stroke="white" strokeWidth={5*scale} paintOrder="stroke" fontSize={18*scale} textAnchor={right?'start':'end'}>{text}</text>;
  };
  return <figure className={s.scene65}>
    <div className={s.row65}>
      <div className={s.tools65} role="group" aria-label="3D 회전">
        <button type="button" onClick={()=>rotate(yaw-30)}>왼쪽 30°</button>
        <button type="button" onClick={()=>rotate(yaw+30)}>오른쪽 30°</button>
        <button type="button" onClick={()=>{rotate(-22);zoom(false);}}>시점 복원</button>
      </div>
      <button type="button" aria-pressed={detail} onClick={()=>zoom(!detail)}>{detail?'전체 구조 보기':'배관 확대'}</button>
    </div>
    <svg viewBox={viewBox} role="img" aria-label={p.plan+'안 '+stages[Number(after)]+(detail?' 배관 확대':' 구조체와 배관 3D')}
      onPointerDown={e=>{
        e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,angle:yaw};
      }}
      onPointerMove={e=>{
        if(drag.current)rotate(drag.current.angle+(e.clientX-drag.current.x)*180/e.currentTarget.clientWidth);
      }}
      onLostPointerCapture={()=>{drag.current=null;}}>
      <g strokeLinejoin="round" strokeWidth={scale*1.2}>
        {edges.map(({points,type,id},i)=><polygon key={i} points={points} stroke={color(type)} fill={color(type)}
          fillOpacity={type===2 ? .10 : detail ? .06 : .25} strokeOpacity={detail ? .44 : .76}>
          <title>{legend[type][0]} {id}</title>
        </polygon>)}
      </g>
      <g strokeLinecap="round" strokeLinejoin="round" fill="none">
        {lines.map((line,i)=>{
          const a=line[0],b=line[line.length-1],tone=color(i+3);
          const diameter=Math.max(4*scale,v.diameters[i]);
          return <g key={i}>
            <title>{branch(i)}에서 M1로 배수</title>
            <polyline points={xy([down(a),a])} stroke={tone} strokeWidth={diameter} strokeDasharray={7*scale+' '+6*scale}/>
            <polyline points={xy([...line,up(b)])} stroke="white" strokeWidth={diameter+3*scale}/>
            <polyline points={xy([...line,up(b)])} stroke={tone} strokeWidth={diameter}/>
            <circle {...center(project(up(b)))} r={6*scale} stroke={tone} strokeWidth={3*scale} fill="white"/>
          </g>;
        })}
        {r.crossings.map((q,i)=><circle key={i} {...center(project(q))} r={7*scale} stroke={color(5)} strokeWidth={2.5*scale}>
          <title>M1 {branch(i)} 관통 후보</title></circle>)}
        {!detail&&m2.map((q,i)=><circle key={i} {...center(project(q))} r={4*scale} fill="white" stroke={color(5)} strokeWidth={2*scale}/>)}
        {hits.map((hit,i)=><circle key={i} {...center(project(hit.point))} r={11*scale} stroke={color(6)} strokeWidth={3*scale}>
          <title>{branch(hit.line)} · {hit.reason}</title></circle>)}
      </g>
      {mark(lines[0][0],'M1')}
      {!detail&&m2[0]&&mark(m2[0],'M2',true)}
    </svg>
    <figcaption className={s.key65}>{legend.map(([label,tone],i)=>i!==6||hits.length?
      <span key={label}><i style={{color:tone}}/>{label}</span>:null)}</figcaption>
  </figure>;
}

function Profiles({item,after}:{item:Review;after:boolean}){
  const {volume:v}=item.review;
  const all=[...item.review.before,...v.lines].flat().map(p=>p[2]),padding=Math.max(...v.diameters)/2;
  const zMin=Math.min(-v.slab,Math.min(...all)-padding),zMax=Math.max(v.floor,Math.max(...all)+padding);
  const y=(z:number)=>9+89*(zMax-z)/(zMax-zMin);
  return <div className={s.runs65}>{stage(item,after).map((line,i)=>{
    const a=line[0][2],b=line[line.length-1][2],tone=color(i+3);
    const lengths=[0];
    line.slice(1).forEach(([x,y],j)=>lengths.push(lengths[j]+Math.hypot(x-line[j][0],y-line[j][1])));
    const length=lengths[lengths.length-1],slope=length?(b-a)/length:0,radius=v.diameters[i]/2;
    const path=(d:number)=>line.map((q,j):XY=>[28+266*lengths[j]/(length||1),y(q[2]+d)]);
    const shape=[...path(radius),...path(-radius).reverse()];
    return <figure key={i} className={s.profile65}>
      <div className={s.row65}>
        <b style={{color:tone}}>{branch(i)} → M1</b><span>구배 {num(percent(slope))}%　·　낙차 {num(mm(b-a))}mm</span>
      </div>
      <svg viewBox="0 0 322 108" role="img" aria-label={branch(i)+' 배관 종단 · M1 접속 중심 Z '+num(mm(a))+'mm'}>
        <rect y={y(0)} width="322" height={y(-v.slab)-y(0)} fill="#d5e4df"/>
        <path d={'M0 '+y(0)+'h322'} stroke="#68827b"/>
        <path d={'M0 '+y(v.floor)+'h322'} stroke="#68827b" strokeDasharray="5 3"/>
        <path d={['M28',y(a),'V',102,'M294',y(b),'V',y(v.floor)].join(' ')} fill="none" stroke={tone} strokeDasharray="3 3" strokeWidth="2"/>
        <polygon points={shape.join(' ')} fill={tone} fillOpacity=".16" stroke={tone} strokeWidth=".9"/>
        <polyline points={path(0).join(' ')} fill="none" stroke={tone} strokeWidth="1.5"/>
        {path(0).map(([x,y],j)=><circle key={j} cx={x} cy={y} r="2.4" fill={tone}/>)}
      </svg>
      <figcaption className={s.row65}>
        <b>M1　Z {num(mm(a))}mm</b><span>{branch(i)} 측　Z {num(mm(b))}mm</span>
      </figcaption>
      <small>평면 길이 {num(mm(length))}mm　·　외경 {num(mm(v.diameters[i]))}mm</small>
    </figure>;
  })}</div>;
}

function Compare({item}:{item:Review}){
  const [after,select]=useState(true);
  const {p,review:r,result}=item;
  const groups=Array.from(new Set(['기둥','보','슬래브','마감','배관','연결','구배',...[...r.issues,...r.remaining].map(h=>h.kind)]));
  const hits=after?r.remaining:r.issues;
  return <>
    <div className={s.row65}>
      <h4>{p.plan}안　·　기둥 {r.layout.columns.length}개　보 {r.volume.beams.length}개</h4>
      <div className={s.tools65} role="group" aria-label="배관 경로 비교">
        {stages.map((v,i)=><button type="button" key={v} aria-pressed={after===!!i} onClick={()=>select(!!i)}>{v}</button>)}
      </div>
    </div>
    <Model item={item} after={after}/>
    <small>좌우로 끌어 회전할 수 있습니다. 투명한 구조체와 배관을 겹쳐 표시합니다. 점선은 가정한 입상 연결 구간이며 M2는 투영 위치만 표시합니다.</small>
    <div className={s.row65}>
      <h4>{stages[Number(after)]}　·　배관 종단</h4>
      <small>기구에서 M1로 배수　/　중심선 높이</small>
    </div>
    <Profiles item={item} after={after}/>
    <small>수직 방향을 확대했습니다. 색 띠는 배관 외경, 회녹색은 슬래브, 가로 점선은 마감면입니다. 길이와 낙차는 분기 구간만 계산합니다.</small>
    <div className={s.table65} tabIndex={0} role="region" aria-label="3D 검출 항목과 재배치 결과">
      <table><thead><tr><th>검출 항목</th><th>조정 전</th><th>재배치안</th></tr></thead>
        <tbody>{groups.map(k=>{
          const before=r.issues.filter(h=>h.kind===k),remaining=r.remaining.filter(h=>h.kind===k);
          return <tr key={k}><th scope="row">{k}</th><td>{before.length}건</td><td className={remaining.length?s.issue65:undefined}>{remaining.length}건</td></tr>;
        })}
          <tr><th scope="row">합계</th><td>{r.issues.length}건</td><td>{r.remaining.length}건</td></tr>
        </tbody>
      </table>
    </div>
    {hits.length>0&&<div className={s.note65}><b>{stages[Number(after)]} 검출 위치 · {hits.length}건</b>
      <ul>{hits.map((h,i)=><li key={i}>{branch(h.line)} · {h.id}　{h.reason}　({h.point.map(v=>num(mm(v))).join(' / ')} mm)</li>)}</ul>
    </div>}
    {(result.remaining.length>0||r.remaining.length>0)&&<p role="alert">{p.plan}안에 평면 {result.remaining.length}건, 3D {r.remaining.length}건이 남아 이 안의 DWG 생성을 보류했습니다.</p>}
    <div className={s.note65}>
      <b>M1 슬래브 관통 후보 {r.crossings.length}곳은 검출 합계와 별도로 확인하세요.</b>
      <div>{scope} {r.m2}</div>
      <div>{r.notes[0]}</div>
      <div>재배치안 M1 접속 중심　{r.volume.lines.map((line,i)=>branch(i)+' Z '+num(mm(line[0][2]))+'mm').join('　·　')}</div>
    </div>
    <details className={s.detail65}><summary>검토 근거와 구조·설비 협의 사항</summary>
      <ul>{r.notes.slice(1).map((note,i)=><li key={i}>{note}</li>)}</ul>
    </details>
  </>;
}

function Export({props,items,settings,dirty}:{props:Props;items:Review[];settings:VolumeSettings;dirty:boolean}){
  const {pending,setPending,source,stamp,src}=props;
  const [saved,record]=useState<DwgFile[]>([]),[error,fail]=useState(''),[notice,notify]=useState('');
  const available=items.filter(v=>v.changed&&!v.result.remaining.length&&!v.review.remaining.length&&!saved.some(f=>f.plan===v.p.plan));
  async function write(batch:Review[]){
    if(dirty||!source||!stamp||pending||!batch.length||batch.some(v=>!available.includes(v)))return;
    fail('');setPending('06-5 '+batch.map(v=>v.p.plan).join('·')+'안');
    try{
      const {files}=await cadPlanDwg(source,stamp,src,batch.map(v=>v.p),AbortSignal.timeout(630000),
        batch.map(v=>v.review.layout),batch.map(v=>v.review.volume));
      record(old=>[...old,...files]);
    }catch(e){
      fail(e instanceof Error&&e.name==='TimeoutError'?'3D 검토 DWG 응답이 지연되고 있습니다.':message(e));
    }finally{setPending('');}
  }
  function save(){
    try{csv(props,items,settings);notify('3D 간섭 검토표 저장을 요청했습니다.');}
    catch(e){notify(message(e));}
  }
  return <div className={s.files65}>
    <h4>3D 검토 자료와 ZYXCAD 사본</h4>
    <div className={s.tools65}>
      <button type="button" disabled={dirty} onClick={save}>3D 간섭 검토표 CSV 저장</button>
      <small role="status">{notice||'조정 전후 배관 좌표와 구조체 치수, 구배 및 검토 근거를 포함합니다.'}</small>
    </div>
    {!source||!stamp?<p>06-5 지원 PC 앱에서 저장된 mm 단위 상세도를 다시 대조하세요. 미저장 변경이 있으면 별도 사본을 저장해 사용하세요.</p>:
      pending?<p role="status">{pending==='하부벽 대조'?'06-6 하부벽 도면 대조 중입니다.':pending==='구조 도면 대조'?'구조 도면을 대조한 후 검토 사본을 저장할 수 있습니다.':pending+' DWG 저장·검증 중입니다. 작업이 끝날 때까지 도면과 화면을 유지하세요.'}</p>:<>
        <div className={s.tools65}>
          {available.length===2&&<button type="button" className={s.save65} disabled={dirty} onClick={()=>write(available)}>A·B안 3D 검토 DWG 생성</button>}
          {available.map(v=><button type="button" key={v.p.plan} disabled={dirty} onClick={()=>write([v])}>{v.p.plan}안 3D 검토 DWG 생성</button>)}
          {saved.length>0&&<button type="button" disabled={dirty} onClick={()=>{record([]);fail('');}}>3D 사본 추가 생성 준비</button>}
        </div>
        {saved.length>0&&<div className={s.saved65} role="status"><b>3D 검토 DWG 저장·검증 완료</b>
          {saved.map(f=><span key={f.plan}>{f.plan}안　{f.name}</span>)}</div>}
        {error&&<p role="alert">{error} 재시도 전에 ZYXCAD와 저장 폴더를 확인하세요.</p>}
      </>}
    <small>수정한 안 중 평면과 3D 검출 항목이 해소된 안만 문서 / Codex / LV-LAB-DWG에 새로 저장합니다. 원본과 이전 사본은 유지합니다. 시공·천공 지시로 사용할 수 없습니다.</small>
  </div>;
}

function defaults(frame?:Frame65):VolumeSettings{
  return frame?{...defaultVolume,slab:Math.round(mm(frame.thickness)),roof:Math.round(mm(frame.top)),depth:Math.round(mm(frame.depth))}:defaultVolume;
}
export default function VolumeReview(props:Props){
  const {items,frame,pending,frameControl}=props;
  const [focus,choose]=useState(()=>Math.max(0,items.findIndex(v=>v.changed)));
  const [settings,set]=useState(()=>defaults(frame)),[draft,edit]=useState(settings);
  const dirty=fields.some(([k])=>settings[k]!==draft[k]);
  const invalid=fields.find(([k])=>!Number.isFinite(draft[k])||draft[k]<volumeLimits[k][0]||draft[k]>volumeLimits[k][1]);
  const {reviews,error}=useMemo(()=>{
    try{return {reviews:items.map(v=>({...v,review:reviewVolume(v.p,v.result,settings,frame)}))};}
    catch(e){return {error:message(e)};}
  },[settings,items,frame]);
  function reset(){const v=defaults(frame);edit(v);set(v);}
  return <section className={s.panel65} aria-label="구조체와 배관 3D 간섭 검토" id="volume-review">
    <h3>06-5　구조체와 배관 3D 간섭 검토</h3>
    <p>{basis} 기둥·보·슬래브를 고정한 상태에서 배관 경로와 구배를 조정합니다.</p>
    {frameControl}
    <details className={s.options65}>
      <summary>검토 조건　·　슬래브 {settings.slab}mm　마감 높이 {settings.floor}mm　구배 {settings.wcGrade}% / {settings.basinGrade}%</summary>
      <small>두 안에 공통으로 적용하는 계획값입니다. M1 중심 Z 입력값은 조정 전 비교에만 쓰며, 제안 접속 높이는 배관별로 다시 계산합니다.
        {frame&&' 슬래브 두께, 보 상단 높이와 춤은 추가 대조 도면에서 읽었습니다.'}</small>
      <div className={s.fields65}>{fields.map(([k,label])=>{
        const [min,max]=volumeLimits[k];
        return <label key={k}>{label} ({unit(k)})
          <input type="number" required min={min} max={max} step="any" disabled={!!pending||!!frame&&['slab','roof','depth'].includes(k)}
            value={Number.isFinite(draft[k])?draft[k]:''} onChange={e=>edit({...draft,[k]:e.target.valueAsNumber})}/>
        </label>;
      })}</div>
      {invalid&&<p role="alert">{invalid[1]} 입력 범위는 {volumeLimits[invalid[0]].join('~')}{unit(invalid[0])}입니다.</p>}
      <div className={s.tools65}>
        <button type="button" disabled={!!pending||!dirty||!!invalid} className={s.save65} onClick={()=>set(draft)}>조건 적용·재검토</button>
        <button type="button" disabled={!!pending} onClick={reset}>기본 조건 복원</button>
      </div>
    </details>
    {dirty&&<p role="alert">아래 결과는 변경 전 조건입니다. 검토 조건을 적용한 뒤 저장하세요.</p>}
    {error&&<p role="alert">{error}</p>}
    {reviews&&<>
      <div className={s.tabs65}>{reviews.map(({p,review:r,changed},i)=><button key={p.plan} type="button"
        aria-label={p.plan+'안 3D 간섭 검토'} aria-pressed={i===focus} onClick={()=>choose(i)}>
        <b>{p.plan}안 · {changed?'수정':'기준'}</b>
        <span>증축 {num(p.add)}㎡</span>
        <strong>검출 {r.issues.length} → {r.remaining.length}건</strong>
      </button>)}</div>
      <Compare item={reviews[focus]}/>
      <Export key={JSON.stringify(settings)} props={props} items={reviews} settings={settings} dirty={dirty}/>
      <SupportReview key={'support-'+JSON.stringify(settings)} items={reviews} frame={frame} src={props.src}
        source={props.source} stamp={props.stamp} pending={pending} setPending={props.setPending} dirty={dirty} study={props.study}/>
    </>}
  </section>;
}
