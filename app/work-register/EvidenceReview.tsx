import {useEffect,useMemo,useRef,useState,type ChangeEvent} from 'react';
import type {CadScan} from '@/lib/cad-client';
import type {InteriorPlan,PlanSource} from '@/lib/cad-plan-types';
import type {Frame65,VolumeResult} from '@/lib/cad-volume';
import type {CoordResult} from '@/lib/cad-coordinate';
import type {SupportResult,SupportDetail} from '@/lib/cad-support';
import {cadPlanDwg,type DwgFile} from '@/lib/cad-plan-dwg';
import {readRegister,readPrior,comparePlan,encodeEvidence,type Previous,type Register} from '@/lib/cad-evidence';
import {compareEvidence,type EvidencePdf,type EvidenceCheck} from '@/lib/cad-evidence-text';
import {reserveRows,reserveSummary,reserveFields,type Margin} from '@/lib/cad-evidence-reserve';
import s from './EvidenceReview.module.css';
import SheetReview from './SheetReview';
import ColumnLinkReview from './ColumnLinkReview';
import type {SheetPayload,ChangesPayload} from '@/lib/cad-plan-dwg';

type Item={p:InteriorPlan;changed:boolean;r:SupportResult;result:CoordResult;review:VolumeResult};
type Props={items:Item[];frame:Frame65;detail:SupportDetail;base:CadScan['texts'];src:PlanSource;source?:string;stamp?:string;
  pending:string;setPending:(s:string)=>void;dirty:boolean};
type Plan=Item&ReturnType<typeof comparePlan>;
const mm=(x:number)=>Math.round(x*1000);
const nf=(x:number)=>x.toLocaleString('ko-KR',{maximumFractionDigits:2,minimumFractionDigits:2});
const pair=(a:number[])=>a.map(nf).join(' / ');
const issue=(e:unknown)=>e instanceof Error?e.message:'연결 상태와 선택한 도면을 확인하세요.';
const scope='단순 지지 연속보의 수직 정적 평형 비교입니다. 현장 설계하중, 전체 골조 해석 및 시공 승인을 대신할 수 없습니다.';
const limits='주요 지점의 이동 영향만 비교합니다. 기존 지붕 투영 범위와 재하 구역을 고정하고 철골 자중, 처마 추가분, 도리 집중반력, 벽체·가새 및 수평력은 제외했습니다.';
const hold='잔여내력 보류 · 부재별 기존 응력, 변경 후 조합별 요구력, 축력·양축휨 상관검토와 전단·정착·기초 내력이 필요합니다.';
const checks=['B2′ 직하 5층 벽체와 1·2층 편심 지지','이동한 A2의 직하 지지와 3층 개구 전이부','주각판·앵커·재킷의 접합 및 정착','하부 기둥·기초의 지지력과 인발'];
function csv(name:string,rows:(string|number)[][]){
  const data=rows.map(row=>row.map(v=>typeof v==='number'?Number(v.toFixed(6)):
    '"'+(/^[\s\ufeff]*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"').join(',')).join('\r\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff'+data],{type:'text/csv;charset=utf-8'}));
  a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function exportReport(props:Props,reg:Register,data:Plan[],check:EvidenceCheck,margins:Margin[],prior?:Previous){
  const rows:(string|number)[][]=[
    ['LV LAB','06-7 기둥 이설 검토',reg.address,'구조 협의용 · 제작·천공·시공 금지'],[scope],[limits],
    ['기본 평면',props.source||''],['구조도',props.frame.name],['하부벽',props.detail.name,'인용 개정',reg.revision],
    ['대조 객체',...reg.refs],['구조자료 PDF 쪽수',check.pages],...check.warnings.map(v=>['대조 보류',v]),
    ['구분','파일','쪽','근거','상태'],...check.rows.map(q=>[q.kind,q.file,q.page||'도면',q.value,q.warning?'확인 필요':'추출']),
    [],['예비력 kN · 각관 / H형강','각관','H형강'],['S-601 이설 전 B측 내부기둥',...(prior?prior.values:['미연결'])],
    ['S-601',prior?.name||'',...prior?.refs??[]],['A-204 B2′ 보 반력 [1]',...reg.beam],['A-204 B2′ 주각 압축 [1]',...reg.bearing],
    ['A-204 A2 인발 [2]',...reg.forces.slice(2)],['A-204 B2′ 인발 [3]',...reg.uplift],
    ['단면·하중이 달라 원도면 사이의 증감값은 산정하지 않습니다.'],['A-207 예비력','압축','인발'],
    ['A2',...reg.forces.slice(0,2)],['B2′',...props.detail.reference.slice(0,2)],['인발 비교 목표 kN',props.detail.reference[2]],
    ['B2 이전 m','B2′ m','부담폭 m','D kPa','S1 kPa','S2 kPa','W kPa'],reg.axis,
    [],['평면','증축 ㎡','A2 이동 mm','경간 mm','조합 [2] 외력 고정 · 각관 인발 kN','H형강 인발 kN','비고']];
  for(const {p,r,sensitivity} of data)rows.push([p.plan,p.add,mm(r.shift),mm(r.span),...sensitivity,'민감도 · 설계반력 미확정']);
  rows.push([],['평면','비교조합','단계','경간 mm','후경간 kN/m','내민부 kN/m','A2 kN','B측 kN','A2 변화 kN','B측 변화 kN','합력 kN','원점 기준 kN·m','전달력 양수 하향 · 음수 인발']);
  for(const {p,cases} of data)for(const c of cases)for(const v of c.rows)rows.push([p.plan,c.label,v.step,mm(v.span),c.back,c.outer,v.a,v.b,v.a-c.rows[0].a,v.b-c.rows[0].b,v.total,v.moment]);
  rows.push([],['하부 구조 검토',hold],...checks.map(t=>['별도 확인',t]),[reg.memberNote||'조합별 원본 필요'],
    ['안','검토 범위','단위','기존 여유','수정 여유','기존 요구/내력','수정 요구/내력','PDF','쪽','검토자']);
  for(const v of margins)rows.push([v.plan,v.key,v.unit,v.beforeLeft,v.afterLeft,v.before,v.after,v.file,v.page,v.reviewer]);
  csv('LV-LAB_Evidence_AB',rows);
}
function Comparison({data,reg,prior,target}:{data:Plan[];reg:Register;prior?:Previous;target:number}){
  const [choice,select]=useState(0);
  const [old,moved,width,d,s1,s2,w]=reg.axis;
  const common=data[0].cases[choice];
  const steps=[...common.rows.slice(0,2),...data.map(v=>({...v.cases[choice].rows[2],step:v.p.plan+'안 · A2 이동'}))];
  const max=Math.max(1,...steps.flatMap(v=>[Math.abs(v.a),Math.abs(v.b)]));
  function cell(value:number){
    return <td className={s.bar}><span style={{width:Math.abs(value)/max*100+'%',background:value<0?'#f7d8b6':'#b4ded7'}}/><b>{nf(value)}</b></td>;
  }
  return <>
    <div className={s.box}>
      <h4>이설 전후 도면의 예비력 <small>kN · 각관 / H형강 순서</small></h4>
      <div className={s.cols}>
        <div><b>이설 전　S-601</b><strong>{prior?pair(prior.values):'DXF 미연결'}</strong>B측 내부기둥 예비 압축</div>
        <div><b>이설 후　A-204</b><strong>{pair(reg.bearing)}</strong>B2′ 주각 압축 · 조합 1</div>
      </div>
      <p>강재 규격과 재하 조건이 달라 두 표의 차이를 이설 효과로 해석할 수 없습니다. 각관·H형강은 두 평면 대안과 별개입니다.</p>
      <details><summary>A-204의 지점별 요구력과 A-207 비교 목표</summary>
        <p>조합 1　B2′ 보 반력 {pair(reg.beam)} kN · 조합 2　A2 인발 {pair(reg.forces.slice(2))} kN · 조합 3　B2′ 인발 {pair(reg.uplift)} kN</p>
        <p>A-207의 A2 압축과 인발은 각각 {pair(reg.forces.slice(0,2))} kN입니다. 인발 목표 {target} kN은 개념 비교값입니다. 서로 다른 조합의 극값을 합산하지 않습니다.</p>
      </details>
    </div>
    <h4>같은 면하중으로 본 위치 이동의 영향</h4>
    <div className={s.tools}>{data[0].cases.map((c,i)=><button type="button" key={c.label} aria-pressed={choice===i}
      onClick={()=>select(i)}>{i+1}　{c.label}</button>)}</div>
    <div className={s.scroll} role="region" aria-label="지점별 수직 전달력 비교" tabIndex={0}>
      <table><thead><tr><th>지점 상태</th><th>경간 mm</th><th>A2 kN</th><th>B측 kN</th><th>A2 증감</th><th>B측 증감</th></tr></thead>
        <tbody>{steps.map(v=><tr key={v.step}><th>{v.step}</th><td>{mm(v.span).toLocaleString('ko-KR')}</td>
          {cell(v.a)}{cell(v.b)}<td>{nf(v.a-steps[0].a)}</td><td>{nf(v.b-steps[0].b)}</td></tr>)}</tbody></table>
    </div>
    <p>＋ 하향　− 인발　·　증감은 이설 전 대비 kN입니다. 두 지점의 합계는 {nf(common.rows[0].total)} kN입니다. {limits}</p>
    <details><summary>적용한 면하중과 단순화 조건</summary>
      <p>{scope} A-204 비교값을 사용했습니다. Y 0~{moved}m와 {moved}~{old}m에 각각 {nf(common.back)}, {nf(common.outer)} kN/m를 재하합니다. A2 이동 뒤에도 원래 지붕의 왼쪽 끝까지 하중을 유지합니다.</p>
      <p>부담폭 {width}m　·　D {d} kPa　·　S {s1} / {s2} kPa　·　W 상향 {w} kPa. 조합 2의 적설은 내민부에만, 풍흡상은 후경간에만 적용합니다. 조합 3은 전체 풍흡상입니다.</p>
      <p>B측 전달력은 A2 기준 하중 모멘트를 지점 간격으로 나눕니다. A2 전달력은 총 하중에서 B측 전달력을 뺀 값입니다.</p>
    </details>
    <div className={s.box}>
      <h4>조합 2의 기존 외력을 유지한 A2 인발 민감도</h4>
      <div className={s.cols}>{data.map(({p,r,sensitivity})=><div key={p.plan}><b>{p.plan}안 · A2 이동 {mm(r.shift)} mm</b>
        <strong>{pair(sensitivity)} kN</strong>{Math.max(...sensitivity)>target?'기존 비교 목표 초과':'목표와 비교 · 내력 확인 별도'}</div>)}</div>
      <p>위 면하중 표와 별도로, A-204의 A2 인발값에 기존 경간 / 변경 경간을 곱했습니다. B2′ 기준 외력 모멘트가 일정하다는 가정입니다. {target} kN은 내력이 아니며 이동 후 실제 반력은 다시 해석해야 합니다.</p>
    </div>
  </>;
}

export default function EvidenceReview(props:Props){
  const {frame,detail,base,items,pending,setPending,src,source,stamp,dirty}=props;
  const [docs,loadDocs]=useState<EvidencePdf[]>([]),[prior,setPrior]=useState<Previous>();
  const [margins,update]=useState<Margin[]>([]),[status,show]=useState(''),[error,fail]=useState('');
  const [saved,record]=useState<DwgFile[]>([]),[loading,read]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const result=useMemo(()=>{
    try{
      const reg=readRegister(frame,detail,base);
      const data=items.map(v=>({...v,...comparePlan(reg,v.r)}));
      const check=compareEvidence(docs,reg.address,reg.notes);
      return {reg,data,check};
    }catch(e){return {problem:issue(e)};}
  },[frame,detail,base,items,docs]);
  if(!result.reg)return <div role="alert">06-7　{result.problem}</div>;
  const {reg,data,check}=result;
  const blocked=data.filter(v=>v.r.blocked.length||v.review.remaining.length||v.result.remaining.length||!v.changed);
  const busy=loading||!!pending||dirty;
  const eligible=check.matched&&!check.incomplete&&!detail.mismatch&&check.pages>0&&!!reg.revision;
  function clear(){record([]);show('');fail('');}
  async function upload(e:ChangeEvent<HTMLInputElement>,mode:'pdf'|'prior'|'reserve'){
    const files=Array.from(e.target.files||[]);e.target.value='';
    if(!files.length||request.current||busy)return;
    const ctl=new AbortController();request.current=ctl;read(true);clear();
    if(mode==='pdf'){loadDocs([]);update([]);}
    if(mode==='prior')setPrior(undefined);
    if(mode==='reserve')update([]);
    try{
      if(mode==='pdf'){
        const {readEvidencePdfs}=await import('@/lib/cad-evidence-pdf');
        const pdfs=await readEvidencePdfs(files,ctl.signal,(name,n,t)=>show(name+' · '+n+' / '+t+'쪽'));
        ctl.signal.throwIfAborted();loadDocs(pdfs);show('PDF '+pdfs.length+'개 대조 완료');
      }else{
        const f=files[0];
        if(!f.size||f.size>(mode==='prior'?16000000:2000000))throw new Error('파일이 비어 있거나 크기 한도를 넘었습니다.');
        const text=await f.text();ctl.signal.throwIfAborted();
        if(mode==='prior'){
          setPrior(readPrior(f.name,text,reg));show('기존 철골 비교도 대조 완료');
        }else{
          if(!eligible)throw new Error(hold);
          update(reserveRows(text,reg,docs,check,Object.fromEntries(data.map(v=>[v.p.plan,mm(v.r.shift)]))));
          show('입력한 조합의 요구력·내력 대조 완료');
        }
      }
    }catch(ex){show('');fail(ctl.signal.aborted?'파일 대조를 취소했습니다. 도면 근거만 유지합니다.':issue(ex));}
    finally{read(false);request.current=null;}
  }
  const payloads=data.map(v=>encodeEvidence(reg,check,prior,eligible?reserveSummary(margins,v.p.plan):[]));
  async function generate(sheets?:SheetPayload,changes?:ChangesPayload[]){
    if(!source||!stamp||blocked.length||dirty)throw new Error('평면 수정과 원본 대조 상태를 확인하세요.');
    const out=await cadPlanDwg(source,stamp,src,data.map(v=>v.p),AbortSignal.timeout(630000),data.map(v=>v.review.layout),
      data.map(v=>v.review.volume),data.map(v=>v.r.support),payloads,sheets,changes);
    return out.files;
  }
  async function write(){
    if(!source||!stamp||busy||blocked.length||request.current||saved.length)return;
    clear();setPending('06-7 '+data.map(v=>v.p.plan).join('·')+'안');
    try{
      record(await generate());
    }catch(ex){fail(issue(ex));}
    finally{setPending('');}
  }
  return <><section className={s.panel} aria-label="구조자료와 기둥 이설 검토" id="evidence-review">
    <div className={s.line}><h3>06-7　구조자료와 기둥 이설 검토</h3><span>{reg.address}</span></div>
    <div className={s.notice}>
      <b>구조 협의용　·　제작·천공·시공 금지</b>
      <p>이설 검토도 A-204와 하부벽 상세 A-207을 연결했습니다. 원본 PDF와 이설 전 S-601을 추가하면 해당 자료의 근거가 비교표에 표시됩니다.</p>
    </div>
    <div className={s.cols}>
      <label>구조도·구조계산서 PDF
        <input type="file" accept=".pdf,application/pdf" multiple disabled={busy} onChange={e=>upload(e,'pdf')}/>
        <small>{docs.length?'연결됨 · '+docs.map(d=>d.name+' ('+d.pages.length+'쪽)').join(' / '):'여러 파일을 한 번에 선택합니다. 다시 선택하면 기존 PDF를 교체합니다.'}</small>
      </label>
      <label>이설 전 철골 비교 DXF
        <input type="file" accept=".dxf" disabled={busy} onChange={e=>upload(e,'prior')}/>
        <small>{prior?prior.name+'　'+prior.refs.join(' '):'S-601의 지번, R1 경간, B측 예비 압축을 대조합니다.'}</small>
      </label>
    </div>
    <p>파일은 이 브라우저에서만 읽습니다. CAD 연결 앱에는 도면 이름, 확인값과 검토 수치만 보냅니다.</p>
    {loading&&<div className={s.tools}><button type="button" onClick={()=>request.current?.abort()}>불러오기 취소</button></div>}
    {status&&<p role="status">{status}</p>}
    {!!(docs.length||prior)&&<div className={s.tools}><button type="button" disabled={busy} onClick={()=>{
      clear();loadDocs([]);setPrior(undefined);update([]);
    }}>추가 자료 해제</button></div>}
    <div className={s.box}>
      <h4>구조자료 대조 <small>{reg.revision||'개정 미확인'} · PDF {check.pages}쪽</small></h4>
      <div className={s.tags}>
        <span>{check.siteMismatch?'현장명 불일치':'현장명 대조'}</span>
        <span>{check.revisionMismatch?'개정 차이':'개정 이력 확인 필요'}</span>
        <span>{check.barMismatch?'일람·출력 배근 차이':'배근 원본 확인'}</span>
        <span>{check.members.join(' · ')||'부재 미확인'}</span>
      </div>
      <ul>{check.warnings.map(t=><li key={t}>{t}</li>)}</ul>
      <details><summary>도면·계산서에서 찾은 근거 {check.rows.length}건</summary>
        <div className={s.records}>{check.rows.map((v,i)=><div key={i}><b>{v.file} {v.page?v.page+'쪽':'인용'} {v.warning?'· 확인 필요':''}</b><p>{v.value}</p></div>)}</div>
      </details>
    </div>
    <Comparison data={data} reg={reg} prior={prior} target={detail.reference[2]}/>
    <div className={s.box}>
      <h4>하부 구조체 잔여내력 <small>{margins.length?'입력 조합 한정':'산정 보류'}</small></h4>
      <p>{reg.memberNote||'이전 해석 출력과 조합별 설계 원문을 대조하세요.'}</p>
      <ul>{checks.map(t=><li key={t}>{t} · 별도 확인</li>)}</ul>
      {!margins.length&&<p>{hold}</p>}
      <details><summary>구조 검토자가 확인한 부재별 검토표 연결</summary>
        <p>대조가 끝난 PDF와 같은 현장·개정·이동량의 UTF-8 CSV만 사용합니다. 원문 쪽에 부재·층·패널·조합과 입력 수치가 있어야 합니다. 검토자가 해당 조합의 열 순서와 단위를 확인한 후 마지막 칸에 ‘확인’을 입력하세요. 확인 표기는 전자서명 검증을 대신하지 않습니다.</p>
        <p>전단·정착은 kN, 지압·지지력은 MPa 또는 kPa입니다. 요구와 내력은 절댓값으로 입력합니다. 축력·양축휨은 별도 해석한 상관비와 한계 1을 단위 ‘비’로 입력합니다. 여유는 해당 항목 내력에서 요구를 뺀 값입니다. 전체 건물의 추가 허용하중으로 해석할 수 없습니다.</p>
        <div className={s.tools}><button type="button" onClick={()=>csv('LV-LAB_Reserve_template',[reserveFields])}>부재별 검토표 양식</button>
          <label>확인 검토표 CSV<input type="file" accept=".csv" disabled={busy||!eligible} onChange={e=>upload(e,'reserve')}/></label></div>
        {!eligible&&<p>현장명·개정·배근·누락 경고가 없는 구조 원본과 해당 DWG를 다시 대조한 뒤 연결할 수 있습니다.</p>}
      </details>
      {margins.length>0&&<div className={s.records}>{margins.map(v=><div key={v.plan+v.key}><b>{v.plan}안 {v.key}</b><p>
        여유 {nf(v.beforeLeft)} → {nf(v.afterLeft)} {v.unit} · 수정 요구/내력 {nf(v.after)} {v.after>1?'· 초과':''} · {v.file} {v.page}쪽</p></div>)}</div>}
    </div>
    {blocked.length>0&&<p>미적용 평면 또는 미해결 간섭이 있는 안을 조정한 뒤 저장하세요.</p>}
    {error&&<p role="alert">{error}</p>}
    {pending&&<p role="status">{pending} 작업 중입니다. 도면과 화면을 유지하세요.</p>}
    <div className={s.tools}>
      <button type="button" disabled={busy} onClick={()=>{exportReport(props,reg,data,check,margins,prior);show('이설 검토표 저장을 요청했습니다.');}}>이설 검토표 CSV 저장</button>
      {!saved.length?<button type="button" className={s.primary} disabled={busy||!!blocked.length||!source||!stamp}
        onClick={write}>{data.map(v=>v.p.plan).join('·')}안 이설 검토 DWG 생성</button>:
        <button type="button" disabled={busy} onClick={clear}>이설 검토 사본 추가 생성 준비</button>}
    </div>
    {saved.length>0&&<div role="status" className={s.box}><b>이설 검토 DWG 저장·검증 완료</b>
      {saved.map(f=><p key={f.plan}>{f.plan}안　{f.name}</p>)}</div>}
    <small>원본을 유지하고 문서 / Codex / LV-LAB-DWG에 새 파일을 만듭니다. DWG에는 조합 1의 전달력과 조합 2의 인발 민감도, 자료 확인 상태가 표시됩니다. 저장 검증은 도면의 파일과 도형에 한정됩니다.</small>
  </section>
    <SheetReview key={JSON.stringify([source,stamp,frame.name,detail.name,payloads])}
      src={src} revisions={data.map(({p,review})=>({p,windows:review.layout.windows}))}
      basis={{source:source||'',stamp:stamp||'',address:reg.address,frame,lower:{name:detail.name,notes:base}}}
      plans={data.map(({p,r})=>({name:p.plan,move:mm(r.shift),span:mm(r.span),before:mm(reg.axis[0]),offset:mm(r.offsets[0])}))}
      csv={csv} busy={busy} blocked={!!blocked.length} generate={generate} setPending={setPending}/>
    <ColumnLinkReview key={JSON.stringify([source,stamp,frame.name,detail.name,reg.revision,payloads,eligible,loading,dirty,
      data.map(v=>[v.p.plan,v.r.shift,v.r.span,v.r.support.grid,blocked.includes(v)])])}
      source={source} stamp={stamp} src={src} busy={busy} setPending={setPending}
      eligible={eligible} revision={reg.revision} warnings={check.warnings}
      items={data.map((v,i)=>({plan:v.p,layout:v.review.layout,volume:v.review.volume,support:v.r.support,
        evidence:payloads[i],blocked:blocked.includes(v)}))}/>
  </>;
}
