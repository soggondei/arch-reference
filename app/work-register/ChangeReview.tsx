import {useEffect,useRef,useState} from 'react';
import {cadDocuments,cadScan} from '@/lib/cad-client';
import {readChanges,changeReport,areaBasis,windowLimit,type PairResult,type ChangePlan} from '@/lib/cad-changes';
import type {PlanSource,Box} from '@/lib/cad-plan-types';
import type {ChangesPayload,SheetPayload,DwgFile} from '@/lib/cad-plan-dwg';
import s from './EvidenceReview.module.css';

type Props={
  source:string;stamp:string;src:PlanSource;plans:ChangePlan[];busy:boolean;blocked:boolean;
  setPending:(s:string)=>void;csv:(n:string,rows:(string|number)[][])=>void;
  recheck:(signal:AbortSignal,notify:(s:string)=>void)=>Promise<SheetPayload>;
  generate:(sheets:SheetPayload,changes?:ChangesPayload[])=>Promise<DwgFile[]>;
};
const fmt=(n:number)=>n.toLocaleString('ko-KR',{maximumFractionDigits:4});
const signed=(n:number)=>(n>0?'+':'')+fmt(n);
const message=(e:unknown)=>e instanceof Error?e.message:'도면 대조에 실패했습니다.';
function Comparison({result}:{result:PairResult}){
  const [index,select]=useState(0),[showOld,toggle]=useState(true);
  const a=result.original,items=result.items,row=items[index]??items[0],v=row.v;
  const xy=[...a.outer,...v.outer],xs=xy.map(p=>p[0]),ys=xy.map(p=>p[1]);
  const bounds=[Math.min(...xs)-.35,-Math.max(...ys)-.35,Math.max(...xs)-Math.min(...xs)+.7,Math.max(...ys)-Math.min(...ys)+.7];
  const points=(ring:number[][])=>ring.map(([x,y])=>x+','+(-y)).join(' ');
  const rect=(b:Box)=><rect x={b.x0} y={-b.y1} width={b.x1-b.x0} height={b.y1-b.y0}/>;
  function table(group:'areas'|'features'|'moves',label:string){
    return <div className={s.scroll} tabIndex={0} role="region" aria-label={label}>
      <table><thead><tr><th>{label}</th><th>원본</th>{items.map(t=><th key={t.v.plan}>{t.v.plan}안 / 증감</th>)}</tr></thead>
      <tbody>{items[0][group].map((m,i)=><tr key={m.name}><th scope="row">{m.name}</th>
        <td>{group==='features'&&(i===0||i===2)&&!m.before?'미검출':fmt(m.before)}</td>
        {items.map(t=><td key={t.v.plan}>{fmt(t[group][i].after)}　<b>{group==='features'&&(i===0||i===2)&&!m.before?'증감 보류':signed(t[group][i].delta)}</b></td>)}</tr>)}</tbody></table>
    </div>;
  }
  return <>
    <div className={s.box}>
      <div className={s.line}>
        <div className={s.tools}>{items.map((t,i)=><button type="button" key={t.name} aria-pressed={i===index} onClick={()=>select(i)}>{t.v.plan}안 중첩</button>)}</div>
        <label><input type="checkbox" checked={showOld} onChange={()=>toggle(!showOld)}/> 원본 겹쳐 보기</label>
      </div>
      <div className={s.comparePlan}>
        <svg viewBox={bounds.join(' ')} role="img" aria-label={v.plan+'안과 원본 내측 경계, 화장실, 출입문 이동과 외창 위치 비교'} fill="none" strokeWidth=".036">
          {showOld&&<g stroke="#b75919" strokeDasharray=".12 .07" fill="#cf72230b">
            <polygon points={points(a.usable)}/>{rect(a.room)}
            {a.windows.map((w,i)=><g key={i}>{rect(w)}</g>)}
          </g>}
          <g stroke="#105f55"><polygon points={points(v.inner)}/>{rect(v.room)}
            <g fill="#bfd9d0">{v.walls.map((b,i)=><g key={i}>{rect(b)}</g>)}</g></g>
          <g stroke="#7c918b" fill="#e3ebe8">{rect(v.stair)}</g>
          <g stroke="#2058a4" fill="#a5d2f8">{v.windows.map((w,i)=><g key={i}><title>외창 #{v.windowHandles[i]}</title>{rect(w)}</g>)}</g>
          {showOld&&<g stroke="#ab4821" strokeWidth=".047">
            <line x1={a.door.x} y1={-a.room.y1} x2={v.door.x} y2={-v.room.y1}/>
            <circle cx={a.door.x} cy={-a.room.y1} r=".065"/></g>}
          <circle cx={v.door.x} cy={-v.room.y1} r=".087" fill="#105f55"/>
        </svg>
        <div><b>{v.floor}층 {v.plan}안　·　{v.stage}</b>
          <p>주황 점선은 원본, 녹색은 수정안, 파란색은 수정 외창입니다. 두 점은 화장실 문 왼쪽 끝입니다.</p>
          <p>문 이동　X {signed(row.moves[0].delta)} / Y {signed(row.moves[1].delta)} mm</p>
          <p>외창 {v.windows.length}개소　·　중복 윤곽 {v.duplicates}개 제외</p>
          <small>모형 공간 WCS 중첩 · 도식</small>
        </div>
      </div>
      {table('areas','실별 면적 (㎡)')}
      <small>{areaBasis} 원본 창고는 계단실 마감선 기준 {fmt(a.storageArea)}㎡, 공통 RC 기준 {fmt(row.areas[0].before)}㎡입니다.</small>
    </div>
    <div className={s.box}>
      {table('features','창호·문 (개소 / mm)')}
      <div className={s.notice}><b>도면에서 식별한 수량의 변화</b><p>{windowLimit}</p></div>
      <details><summary>위치 변화와 외창별 근거</summary>
        {table('moves','WCS 위치·치수 (mm)')}
        <p>문 위치는 화장실 내측 개구부의 왼쪽 끝입니다. 절대 좌표로 비교해 06-2의 상대 이동량과 다를 수 있습니다.</p>
        {items.map(t=><div key={t.name}><b>{t.v.plan}안 · {t.name}</b>
          {t.openings.map((o,i)=><p key={i}>{o.status}　{[o.oldId,o.newId].map(id=>id?'#'+id:'—').join(' → ')}
            {o.dx!==undefined&&o.dy!==undefined?'　ΔX '+signed(o.dx)+' / ΔY '+signed(o.dy)+' mm':''}</p>)}
        </div>)}
      </details>
    </div>
  </>;
}

export default function ChangeReview({source,stamp,src,plans,blocked,busy,setPending,recheck,generate,csv}:Props){
  const [files,setFiles]=useState<string[]>([]),[chosen,pick]=useState<string[]>([]);
  const [result,setResult]=useState<PairResult>(),[saved,record]=useState<DwgFile[]>([]);
  const [status,show]=useState(''),[error,fail]=useState(''),[working,setWork]=useState('');
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const disabled=busy||!!working,stage=plans.map(t=>t.p.plan).join('·')+'안';
  const compatible=result?.items.every(t=>t.compatible);
  function clear(){setResult(undefined);record([]);fail('');show('');}
  async function run(op:'list'|'compare'|'save'){
    if(disabled||task.current||op==='save'&&(!result||!compatible||blocked||saved.length))return;
    const ctl=new AbortController();task.current=ctl;setWork(op);fail('');show('');
    if(op!=='save')clear();
    setPending('06-9 변경점 대조');
    let writing=false;
    try{
      if(op==='list'){
        setFiles([]);pick([]);show('ZYXCAD 도면 목록을 불러오는 중입니다.');
        const docs=await cadDocuments(ctl.signal);ctl.signal.throwIfAborted();
        const options=docs.documents.map(d=>d.name).filter(n=>n!==source);
        const current=options.filter(n=>/^LV-LAB_Revision_\d{8}_\d{6}_[0-9a-f]{8}_A\.dwg$/i.test(n)&&options.includes(n.slice(0,-5)+'B.dwg')).sort().at(-1);
        if(!options.length)throw new Error('비교할 수정 DWG를 ZYXCAD에서 열어 주세요.');
        setFiles(options);pick(plans.map(t=>current?current.slice(0,-5)+t.p.plan+'.dwg':''));
        show(current?'최근 06-8 A·B안 한 쌍을 선택했습니다. 파일명을 확인하세요.':'비교할 수정 DWG를 각 안에 지정하세요.');
        return;
      }
      const sheets=op==='save'?await recheck(ctl.signal,show):undefined;
      const fresh=await readChanges(source,stamp,src,chosen,plans,cadScan,ctl.signal,show,result&&op==='save'?result.snapshot:undefined);
      ctl.signal.throwIfAborted();setResult(fresh);show('');
      if(sheets){
        if(fresh.items.some(t=>!t.compatible))throw new Error('현재 평면과 수정 DWG가 다릅니다. 다시 대조하세요.');
        writing=true;setWork('writing');setPending('06-9 '+stage);
        show('변경도와 면적표를 저장하고 사본을 다시 열어 검증하는 중입니다.');
        record(await generate(sheets,fresh.items.map(t=>t.payload)));
        show('');
      }
    }catch(e){
      if(!writing)setResult(undefined);
      show('');fail(ctl.signal.aborted?'대조를 취소했습니다.':message(e));
    }finally{task.current=null;setWork('');setPending('');}
  }
  return <section className={s.panel} id="change-review" aria-label="원본과 수정 도면 변경 비교">
    <div className={s.line}><h3>06-9　원본과 수정 도면 변경 비교</h3><span>{stage}</span></div>
    <p>원본　{source}</p>
    <p>같은 기본평면에서 만든 06-4~06-9 사본을 열어 주세요. 창고·화장실·계단실 평면의 벽과 개구부를 비교합니다.</p>
    <div className={s.tools}><button type="button" disabled={disabled} onClick={()=>run('list')}>열린 수정 도면 불러오기</button></div>
    {files.length>0&&<>
      <div className={s.cols}>{plans.map(({p},i)=><label key={p.plan}>{p.plan}안 수정 DWG
        <select className={s.changeFile} value={chosen[i]||''} disabled={disabled} onChange={e=>{clear();const next=[...chosen];next[i]=e.target.value;pick(next);}}>
          <option value="">수정 도면 선택</option>{files.map(n=><option key={n} value={n}>{n}</option>)}
        </select>
      </label>)}</div>
      <div className={s.tools}><button type="button" className={s.primary} disabled={disabled||chosen.length!==plans.length||chosen.some(n=>!n)} onClick={()=>run('compare')}>변경점 비교</button></div>
    </>}
    {working&&working!=='writing'&&<div className={s.tools}><button type="button" onClick={()=>task.current?.abort()}>대조 취소</button></div>}
    {status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}
    {result&&<>
      <Comparison result={result}/>
      {(blocked||!compatible)&&<p role="alert">비교표는 열람할 수 있습니다. 현재 사이트의 적용 평면·창호와 일치하고 간섭이 해결된 사본만 생성할 수 있습니다.</p>}
      <div className={s.tools}>
        <button type="button" disabled={disabled} onClick={()=>csv('LV-LAB_Changes_AB',changeReport(result))}>변경 비교표 CSV 저장</button>
        {!saved.length&&<button type="button" className={s.primary} disabled={disabled||blocked||!compatible} onClick={()=>run('save')}>{stage} 변경 표시 DWG 생성</button>}
      </div>
      {saved.length>0&&<div role="status" className={s.box}><b>변경 표시 DWG 저장·검증 완료</b>{saved.map(f=><p key={f.plan}>{f.plan}안　{f.name}</p>)}</div>}
      <small>원본을 복제한 뒤 현재 적용 평면과 새 비교도를 작성합니다. 기존 수정 사본의 별도 편집은 이월되지 않습니다. 구조 협의용 · 시공용 사용 금지</small>
    </>}
  </section>;
}
