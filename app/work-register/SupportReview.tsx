import {useEffect,useMemo,useRef,useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import type {CoordResult} from '@/lib/cad-coordinate';
import type {InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import type {Frame65,VolumeResult} from '@/lib/cad-volume';
import {readSupport,reviewSupport,type SupportDetail,type SupportResult} from '@/lib/cad-support';
import {cadPlanDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import s from './SupportReview.module.css';
import EvidenceReview from './EvidenceReview';

type Review={p:InteriorPlan;result:CoordResult;changed:boolean;name:string;review:VolumeResult};
type Props={
  study:BuildingStudy;items:Review[];source?:string;stamp?:string;src:PlanSource;frame?:Frame65;
  pending:string;setPending:(label:string)=>void;dirty:boolean;
};
type Item=Review&{r:SupportResult};
type Evidence={detail:SupportDetail;count:number;revalidated:boolean;notes:import('@/lib/cad-client').CadScan['texts']};
const mm=(v:number)=>Number((v*1000).toFixed(3));
const num=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:3});
const dim=(v:number)=>num(mm(v));
const fixed=(v:number|null)=>v===null?'검토 보류':num(v);
const issue=(e:unknown)=>e instanceof Error?e.message:'도면의 좌표와 단위, 연결 상태를 확인하세요.';
const notice='구조 협의용입니다. 기존 구조체의 잔여내력과 접합부 안전성은 미확정입니다. 시공·제작·천공에 사용하지 마세요.';
const mismatch='인용 구조자료 일부에 현장명 불일치가 표시되어 있습니다. 부재 부호와 배근은 서명·날인 도면으로 다시 확인하세요.';
const reference='이전 검토도의 지점력으로 비교한 값입니다. A2 이동 후의 지점 반력과 벽·기초의 잔여내력은 별도로 산정해야 합니다.';
const headers=['층','벽 두께','기둥 중심 편심 Y','−Y 여유','+Y 여유'];
function floorData(r:SupportResult){
  return r.support.walls.map((b,i)=>[i+1,mm(b[4]-b[1]),mm(r.offsets[i]),...r.margins[i].map(mm)]);
}
function exportCsv(props:Props,ev:Evidence,items:Item[]){
  const d=ev.detail;
  const rows:(string|number)[][]=[
    ['LV LAB','06-6 하부 구조와 주각 보강 검토','좌표와 길이 mm · 도면 월드 X·Y · 기존 옥상 RC 상단 Z 0'],
    [notice],[reference],['기본평면도',props.source||'상세도 대조'],
    ['기둥 이설 검토도',props.frame?.name??'',...(props.frame?.refs??[]).map(s=>'#'+s)],
    ['하부벽·주각 상세도',d.name,...d.refs.map(s=>'#'+s)],
    ['모형 객체 수',ev.count,'재검증',ev.revalidated?'예':'해당 없음'],
    ['표제 대조',d.mismatch?mismatch:'대상 구조평면 원본 대조 필요'],
    ['RC 상단 표고 m',d.datum,'슬래브 두께',mm(d.slab)],
    ['위치','X','Y'],['B2′',...d.post.map(mm)],['이전 A2',...d.seat.map(mm)],
    ['벽 투영','Y 시작','Y 끝'],['상부',...d.upper.map(mm)],['하부',...d.lower.map(mm)],['이전 A2 상부',...d.aWall.map(mm)],
    ['이전 A2 하층 개구 X 범위',...d.opening.map(mm)],
    ['강판 가정 X·Y·두께',...d.plate.map(mm)],['앵커 가정 X·Y 간격과 지름',...d.grid.map(mm)],
    ['캡 가정 X·Y',...d.cap.slice(0,2).map(mm)],['개념도 표현용 높이·재킷 한쪽 폭·깊이·그라우트',...d.cap.slice(2).map(mm)],
    ['이전 압축·인발·순인발 목표 kN',...d.reference],
    [],['안','평면','증축 ㎡','A2 X','A2 Y','A2 이동 Y','이전 지점 간격','조정 간격','앵커축 벽 밖','캡 돌출','평면 간섭','3D 간섭','형상 보류','구조 확인']
  ];
  for(const {p,review:w,result,changed,r} of items){
    const c=w.layout.columns[2];
    rows.push([p.plan,changed?'수정':'기준',p.add,mm((c.x0+c.x1)/2),mm((c.y0+c.y1)/2),mm(r.shift),
      mm(r.originalSpan),mm(r.span),mm(r.anchorOutside),mm(r.capOverhang),result.remaining.length,w.remaining.length,r.blocked.length,r.holds.length]);
  }
  rows.push([],['안',...headers,'검토 범위 X0','Y0','Z0','X1','Y1','Z1']);
  for(const {p,r} of items)floorData(r).forEach((f,i)=>rows.push([p.plan,...f,...r.support.walls[i].map(mm)]));
  rows.push([],['안','가정 유효 길이','상부 추가 지압 MPa','하부 최소 MPa','하부 최대 MPa','참고 추가 모멘트 kN·m']);
  for(const {p,r} of items)for(const v of r.bearing)rows.push([p.plan,mm(v.length),v.upper,v.lowerMin??'보류',v.lowerMax??'보류',r.moment]);
  rows.push([],['안','구분','검토 내용']);
  for(const {p,r} of items){
    rows.push([p.plan,'압축',...r.compression],[p.plan,'인발',...r.uplift]);
    for(const plan of r.proposals)rows.push([p.plan,plan.title,plan.condition,...plan.steps]);
    for(const note of r.holds)rows.push([p.plan,'구조 확인',note]);
    for(const note of r.blocked)rows.push([p.plan,'형상 보류',note]);
  }
  const field=(v:string|number)=>typeof v==='number'?v:'"'+(/^[\s\ufeff]*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  const data=rows.map(row=>row.map(field).join(',')).join('\r\n');
  const a=document.createElement('a');
  a.download='LV-LAB_Support_AB.csv';
  a.href=URL.createObjectURL(new Blob(['\ufeff'+data],{type:'text/csv;charset=utf-8'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}


const teal='#13685d',violet='#66558e',amber='#ac521c',ink='#233f47';
function Section({item,d}:{item:Item;d:SupportDetail}){
  const {walls,cap,plate}=item.r.support,c=item.review.layout.columns[3];
  const k=167/Math.max(cap[1],...walls.map((w,i)=>w[4]-w[1]+2*Math.abs(item.r.offsets[i])));
  const x=(pos:number)=>155+(pos-d.post[1])*k;
  const axis=x(d.post[1]);
  return <figure className={s.chart66}>
    <div className={s.row66}><b>층별 하중 전달 검토</b><small>Y 방향 단면</small></div>
    <svg viewBox="0 0 320 286" role="img" aria-label="B2′ 기둥 아래 벽 중심과 3층 전이부·기초 확인 위치">
      <g fontSize="12" fill={ink}>
        <rect x={x(c.y0)} width={(c.y1-c.y0)*k} y="11" height="30" fill="#ded9f0" stroke={violet}/>
        <rect x={axis-plate[1]*k/2} width={plate[1]*k} y="41" height="5" fill={violet}/>
        <rect x={axis-cap[1]*k/2} width={cap[1]*k} y="46" height="13" fill="#c8e7dc" stroke={teal}/>
        <path d="M52 59H263V66H52Z" fill="#c6d9d7" stroke="#6e948e"/>
        <text x={axis} y="29" textAnchor="middle" fontWeight="700">B2′</text>
        <text x="30" y="44" fill={teal} fontWeight="700" textAnchor="middle">압축</text>
        <text x="288" y="44" fill={amber} textAnchor="middle" fontWeight="700">인발</text>
        <path d="M30 54v178m-5-7 5 8 5-8" fill="none" stroke={teal} strokeWidth="2" strokeDasharray="5 3"/>
        <path d="M288 233V55m-5 8 5-8 5 8" fill="none" stroke={amber} strokeWidth="2" strokeDasharray="5 3"/>
        {walls.map((w,i)=>{
          const y=66+33*(walls.length-i-1),a=x(w[1]),b=x(w[4]);
          return <g key={i}>
            <rect x={a} width={b-a} y={y} height="33" fill={i<2?'#c4dfd6':'#deede9'} stroke="#56887b"/>
            <path d={'M'+(a+b)/2+' '+y+'v33'} stroke={teal} strokeWidth="1.7"/>
            <text x="61" textAnchor="middle" y={y+21}>{i+1}층</text>
            <text x="247" textAnchor="middle" y={y+21}>T{dim(w[4]-w[1])}</text>
            {i!==0&&<path d={'M77 '+(y+33)+'h140'} stroke="#56887b"/>}
          </g>;
        })}
        <path d={'M'+axis+' 31V233'} fill="none" stroke={violet} strokeWidth="1.6" strokeDasharray="4 3"/>
        <path d="M59 239H258V270H59Z" fill="#fff1de" stroke={amber} strokeDasharray="5 3"/>
        <text x="158" y="259" textAnchor="middle" fill="#8b4013" fontWeight="700">기초 전달 · 추가 확인</text>
      </g>
    </svg>
    <figcaption>보라 점선은 기둥 중심, 녹색은 벽 중심입니다. 층고는 도식화했으며 압축·인발 경로의 연속성은 확인이 필요합니다.</figcaption>
  </figure>;
}

function Footing({item,d}:{item:Item;d:SupportDetail}){
  const {grid:g,cap,plate}=item.r.support;
  const c=item.review.layout.columns[3];
  const k=Math.min(228/cap[0],186/cap[1]);
  const x=(v:number)=>160+v*k,y=(v:number)=>142-v*k;
  const width=(v:number)=>({x:x(-v/2),width:v*k}),height=(v:number)=>({y:y(v/2),height:v*k});
  const cy=y(d.upper[1]-d.post[1]),h=(d.upper[1]-d.upper[0])*k;
  return <figure className={s.chart66}>
    <div className={s.row66}><b>B2′ 주각 가배치</b><small>평면 · mm</small></div>
    <svg viewBox="0 0 320 286" role="img" aria-label="신설 캡과 주각판, 기둥, 5층 벽 투영 및 선매립봉 가정 위치">
      <g fontSize="12" fill={ink} textAnchor="middle">
        <path d={'M'+x(-cap[0]/2)+' 28h'+k*cap[0]+'m0 -4v9m-'+k*cap[0]+' -9v9'} stroke={teal} fill="none"/>
        <text x="160" y="20" fill={teal} fontWeight="700">캡 {dim(cap[0])} × {dim(cap[1])}</text>
        <rect {...width(cap[0])} {...height(cap[1])} fill="#f3faf7" stroke={teal} strokeWidth="1.6"/>
        <rect x="17" width="286" y={cy} height={h} fill="#c9e2da" stroke="#537d73" strokeDasharray="5 3"/>
        <text x="29" y="146" transform="rotate(-90 29 146)" fontWeight="600">5층 벽</text>
        <rect {...width(plate[0])} {...height(plate[1])} fill="#ffffff60" stroke="#2d5875" strokeWidth="2"/>
        <rect {...width(c.x1-c.x0)} {...height(c.y1-c.y0)} fill="#e3ddf3" stroke={violet} strokeWidth="1.7"/>
        <text x="160" y="147" fontWeight="700" fill={violet}>B2′</text>
        {[-1,1].flatMap(i=>[-1,1].map(j=><circle key={i+'_'+j} cx={x(g[0]*i/2)} cy={y(g[1]*j/2)}
          r={Math.max(3.5,k*g[2]/2)} fill={amber} stroke="white" strokeWidth="1"/>))}
        <text x="161" y="253" fill="#294d6a" fontWeight="700">주각판 {plate.map(dim).join(' × ')}</text>
        <text x="161" y="273" fill={amber}>선매립봉 중심 간격 {dim(g[0])} × {dim(g[1])}</text>
      </g>
    </svg>
    <figcaption>갈색 점은 신설 캡의 선매립봉 가정 위치입니다. 기존 슬래브나 벽의 천공점으로 사용하지 마세요.</figcaption>
  </figure>;
}

function Details({item,d}:{item:Item;d:SupportDetail}){
  const {p,r,review:w,result}=item;
  const [compression,uplift,target]=r.support.reference;
  const issues=[...r.blocked];
  if(result.remaining.length||w.remaining.length)issues.push('06-4 평면 간섭 '+result.remaining.length+'건, 06-5 입체 간섭 '+w.remaining.length+'건을 먼저 확인하세요.');
  return <>
    <div className={s.row66}><h4>{p.plan}안　·　B2′ 하부 지지선</h4>
      <small>A2–B2′ 지점 간격　{dim(r.originalSpan)} → {dim(r.span)} mm</small></div>
    {issues.length>0&&<div role="alert" className={s.blocked66}><b>{p.plan}안의 DWG 생성을 보류했습니다.</b>
      {issues.map((v,i)=><span key={i}>{v}</span>)}</div>}
    <dl className={s.metrics66}>
      <div><dt>A2 이동 Y</dt><dd>{dim(r.shift)} mm</dd></div>
      <div><dt>하층 중심 편심 Y</dt><dd>{dim(r.offsets[0])} mm</dd></div>
      <div><dt>앵커축 벽 밖</dt><dd>{dim(r.anchorOutside)} mm</dd></div>
      <div><dt>캡 돌출</dt><dd>{dim(r.capOverhang)} mm</dd></div>
    </dl>
    <div className={s.diagrams66}><Section item={item} d={d}/><Footing item={item} d={d}/></div>
    <div className={s.table66} role="region" aria-label="층별 벽과 기둥 위치 대조" tabIndex={0}><table>
      <thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{floorData(r).reverse().map(([n,...data])=><tr key={n}><th scope="row">{n}층</th>{data.map((v,i)=><td key={i}>{num(v)}</td>)}</tr>)}</tbody>
    </table></div>
    <small>단위 mm　·　편심은 기둥 중심 Y에서 벽 중심 Y를 뺀 값입니다. 여유는 벽면과 기둥면 사이의 평면 거리입니다.</small>
    <div className={s.paths66}>
      <div><b>압축</b><span>{r.compression.join(' → ')}</span></div>
      <div><b>인발</b><span>{r.uplift.join(' → ')}</span></div>
    </div>
    <h4>보강 방향 비교　·　구조 협의용</h4>
    <div className={s.concepts66}>{r.proposals.map((v,i)=><div key={i}>
      <b>{i+1}　{v.title}</b><strong>{v.condition}</strong>
      <ul>{v.steps.map((note,j)=><li key={j}>{note}</li>)}</ul>
    </div>)}</div>
    <div className={s.alert66}><b>잔여내력 판정 보류</b>
      {r.holds.map((v,i)=><span key={i}>{v}</span>)}
    </div>
    <details className={s.detail66}><summary>기존 하중에 대한 지압 비교와 도면 근거</summary>
      <p>{reference}</p>
      <p>원도 압축 {num(compression)} kN　·　인발 {num(uplift)} kN　·　순인발 목표 {num(target)} kN　·　추가 모멘트 {num(r.moment)} kN·m</p>
      <div className={s.table66} tabIndex={0} role="region" aria-label="유효 길이별 추가 지압 비교"><table>
        <thead><tr><th>가정 길이 mm</th><th>상부 MPa</th><th>하부 최소 MPa</th><th>하부 최대 MPa</th></tr></thead>
        <tbody>{r.bearing.map(v=><tr key={v.length}><th scope="row">{dim(v.length)}</th><td>{fixed(v.upper)}</td><td>{fixed(v.lowerMin)}</td><td>{fixed(v.lowerMax)}</td></tr>)}</tbody>
      </table></div>
      <small>가정한 유효 길이별 국부 응력 증분입니다. 실제 분산 길이와 기존 하중을 포함한 검토가 필요합니다.</small>
      <small>하부벽 검토도 근거 {d.refs.map(v=>'#'+v).join(' ')}</small>
    </details>
  </>;
}


function Export({props,ev,items}:{props:Props;ev:Evidence;items:Item[]}){
  const {source,stamp,src,pending,setPending,dirty}=props;
  const [saved,record]=useState<DwgFile[]>([]),[error,fail]=useState(''),[message,show]=useState('');
  const available=items.filter(v=>v.changed&&!v.review.remaining.length&&!v.result.remaining.length&&!v.r.blocked.length&&
    !saved.some(f=>f.plan===v.p.plan));
  async function write(batch:Item[]){
    if(!props.frame||!stamp||!source||pending||dirty||!batch.length||batch.some(v=>!available.includes(v)))return;
    fail('');setPending('06-6 '+batch.map(v=>v.p.plan).join('·')+'안');
    try{
      const {files}=await cadPlanDwg(source,stamp,src,batch.map(v=>v.p),AbortSignal.timeout(630000),
        batch.map(v=>v.review.layout),batch.map(v=>v.review.volume),batch.map(v=>v.r.support));
      record(old=>[...old,...files]);
    }catch(e){fail(e instanceof Error&&e.name==='TimeoutError'?'주각 검토 DWG 응답이 지연되고 있습니다.':issue(e));}
    finally{setPending('');}
  }
  function save(){
    try{exportCsv(props,ev,items);show('주각 검토표 저장을 요청했습니다.');}
    catch(e){show(issue(e));}
  }
  return <div className={s.files66}>
    <h4>검토표와 ZYXCAD 사본</h4>
    <div className={s.tools66}>
      <button type="button" onClick={save} disabled={dirty}>주각 검토표 CSV 저장</button>
      <small role="status">{message||'도면 근거, 층별 좌표, 하중 가정, 보강안과 확인 사항을 함께 저장합니다.'}</small>
    </div>
    {!source||!stamp?<p>저장된 기본평면도를 06-6 지원 PC 앱에서 다시 대조하세요.</p>:
      pending?<p role="status">{pending} 작업 중입니다. 도면과 화면을 유지하세요.</p>:<>
        <div className={s.tools66}>
          {available.length===2&&<button type="button" disabled={dirty} className={s.primary66} onClick={()=>write(available)}>A·B안 주각 검토 DWG 생성</button>}
          {available.map(v=><button type="button" key={v.p.plan} disabled={dirty} onClick={()=>write([v])}>{v.p.plan}안 주각 검토 DWG 생성</button>)}
          {saved.length>0&&<button type="button" disabled={dirty} onClick={()=>{record([]);fail('');}}>주각 사본 추가 생성 준비</button>}
        </div>
        {!available.length&&!saved.length&&<p>평면을 수정한 뒤 남아 있는 평면·입체 간섭과 주각 형상 보류 항목을 해소하세요.</p>}
        {saved.length>0&&<div role="status" className={s.saved66}><b>주각 검토 DWG 저장·검증 완료</b>
          {saved.map(f=><span key={f.plan}>{f.plan}안　{f.name}</span>)}</div>}
        {error&&<p role="alert">{error} 다시 시도하기 전에 ZYXCAD와 저장 폴더를 확인하세요.</p>}
      </>}
    <small>기존 도면은 유지하고 선택한 수정안을 문서 / Codex / LV-LAB-DWG에 새로 저장합니다. 저장 검증 범위는 사본의 도형과 파일입니다. {notice}</small>
  </div>;
}

export default function SupportReview(props:Props){
  const {items,frame,src,source,study,pending,setPending,dirty}=props;
  const [ev,apply]=useState<Evidence>(),[names,list]=useState<string[]>([]),[name,select]=useState('');
  const [message,show]=useState(''),[error,fail]=useState('');
  const [focus,choose]=useState(()=>Math.max(0,items.findIndex(v=>v.changed)));
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const {rows,problem}=useMemo(()=>{
    if(!ev||!frame)return {};
    try{return {rows:items.map(v=>({...v,r:reviewSupport(v.p,v.review,ev.detail,study)}))};}
    catch(e){return {problem:issue(e)};}
  },[ev,frame,items,study]);
  async function open(scanName?:string){
    if(dirty||pending||!frame||request.current)return;
    const task=new AbortController();
    request.current=task;setPending('하부벽 대조');fail('');show(scanName?'하부벽 도면을 읽고 있습니다.':'열린 DWG를 확인하고 있습니다.');
    try{
      const {cadScan,cadDocuments}=await import('@/lib/cad-client');
      if(!scanName){
        const docs=await cadDocuments(task.signal);
        task.signal.throwIfAborted();
        const options=docs.documents.map(v=>v.name).filter(v=>v!==source&&v!==frame.name&&/\.dwg$/i.test(v));
        const match=options.filter(v=>/하부벽.*주각/.test(v));
        list(options);select(match.length===1?match[0]:'');
        show(options.length?'기본평면도와 구조 도면을 제외하고 '+options.length+'개를 찾았습니다.':'ZYXCAD에서 하부벽 검토와 주각 보강 상세가 함께 있는 DWG를 열고 목록을 다시 불러오세요.');
      }else{
        const scan=await cadScan(scanName,'model',task.signal,(i,n)=>show('하부벽 도면 읽는 중 · '+i+' / '+n));
        task.signal.throwIfAborted();
        const detail=readSupport(scan,src,frame);
        apply({detail,notes:scan.texts,count:scan.total,revalidated:'revalidated' in scan&&scan.revalidated===true});show('');
      }
    }catch(e){if(!task.signal.aborted){show('');fail(issue(e));}}
    finally{request.current=null;setPending('');}
  }
  return <section className={s.panel66} aria-label="하부 구조와 주각 보강 검토" id="support-review">
    <h3>06-6　하부 구조와 주각 보강 검토</h3>
    <p>B2′ 아래 1~5층 벽선을 대조하고 압축·인발 경로와 주각 보강안 두 가지를 비교합니다.</p>
    {!frame?<div className={s.source66}>먼저 06-5에서 B2′ 기둥 이설 구조 도면을 대조하세요. 그다음 하부벽·주각 상세 DWG를 연결할 수 있습니다.</div>:
      <div className={s.source66}>
        {ev?<><b>{ev.detail.name}</b>
          <div className={s.tools66}>
            <span role="status">모형 {num(ev.count)}개　·　근거 {ev.detail.refs.length}개{ev.revalidated&&'　·　다시 읽어 검증 완료'}</span>
            <button type="button" disabled={!!pending} onClick={()=>{apply(undefined);list([]);select('');}}>하부벽 대조 해제</button>
          </div></>:<>
          <div className={s.tools66}>
            <button type="button" onClick={()=>open()} disabled={!!pending||dirty}>하부벽 도면 목록 불러오기</button>
            {names.length>0&&<>
              <select aria-label="하부벽·주각 상세 DWG" value={name} disabled={!!pending||dirty} onChange={e=>{select(e.target.value);fail('');}}>
                <option value="">하부벽·주각 상세 DWG 선택</option>
                {names.map(v=><option value={v} key={v}>{v}</option>)}
              </select>
              <button type="button" className={s.primary66} disabled={!!pending||dirty||!name} onClick={()=>open(name)}>하부벽 대조·보강안 생성</button>
            </>}
          </div>
          {!error&&<small role="status">{message||'ZYXCAD에서 열린 하부벽·주각 상세 도면의 평면과 단면, 치수 주기를 함께 읽습니다.'}</small>}
          {error&&<p role="alert">{error}</p>}
        </>}
      </div>}
    {dirty&&<p role="alert">06-5 검토 조건을 적용한 뒤 하부벽 대조와 저장을 진행하세요.</p>}
    {problem&&<p role="alert">{problem}</p>}
    {ev&&rows&&<>
      <div className={s.alert66}><b>구조 확인 필요　·　시공용 사용 금지</b><span>{notice}</span>{ev.detail.mismatch&&<span>{mismatch}</span>}</div>
      <div className={s.tabs66}>{rows.map(({p,r,changed,result,review},i)=><button key={p.plan} type="button"
        aria-pressed={i===focus} aria-label={p.plan+'안 주각 검토'} onClick={()=>choose(i)}>
        <b>{p.plan}안 · {changed?'수정':'기준'}　{num(p.add)}㎡</b>
        <strong>지점 간격 {dim(r.span)} mm</strong>
        <span>{r.blocked.length||review.remaining.length||result.remaining.length?'형상 보류 · ':''}구조 확인 {r.holds.length}건</span>
      </button>)}</div>
      <Details item={rows[focus]||rows[0]} d={ev.detail}/>
      <Export key={JSON.stringify(rows.map(v=>v.review.volume))} ev={ev} items={rows} props={props}/>
      {frame&&<EvidenceReview key={JSON.stringify(rows.map(v=>[v.p,v.review.volume,v.r.shift]))} items={rows} frame={frame}
        base={ev.notes} detail={ev.detail} src={src} source={source} stamp={props.stamp} dirty={dirty}
        pending={pending} setPending={setPending}/>}
    </>}
  </section>;
}
