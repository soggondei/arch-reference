import {useEffect,useRef,useState,type ChangeEvent} from 'react';
import {cadScan} from '@/lib/cad-client';
import type {DwgFile,SheetPayload,ChangesPayload} from '@/lib/cad-plan-dwg';
import type {PlanSource} from '@/lib/cad-plan-types';
import type {ChangePlan} from '@/lib/cad-changes';
import ChangeReview from './ChangeReview';
import {defaultSheets,parseSheetCsv,sheetFields,type SheetRef} from '@/lib/cad-sheet-audit';
import {encodeSheets,reviewSheets,sheetReport,type SheetBasis,type SheetCheck} from '@/lib/cad-sheet-review';
import s from './EvidenceReview.module.css';

type Props={
  basis:SheetBasis;busy:boolean;blocked:boolean;setPending:(name:string)=>void;
  plans:{name:string;move:number;span:number;before:number;offset:number}[];
  src:PlanSource;revisions:ChangePlan[];
  generate:(sheets:SheetPayload,changes?:ChangesPayload[])=>Promise<DwgFile[]>;
  csv:(name:string,rows:(string|number)[][])=>void;
};
const fail=(e:unknown)=>e instanceof Error?e.message:'도면목록 대조를 완료하지 못했습니다.';
const baseName='기본 목록 · 연계 도면 10종';

export default function SheetReview({basis,busy,blocked,setPending,plans,generate,csv,src,revisions}:Props){
  const [reference,setRef]=useState<SheetRef[]>(),[list,setList]=useState(baseName);
  const [checked,setChecked]=useState<SheetCheck>(),[saved,setSaved]=useState<DwgFile[]>([]);
  const [error,setError]=useState(''),[status,show]=useState(''),[reading,setReading]=useState(false);
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const disabled=busy||reading;
  const audit=checked?.audit;
  const counts=audit?encodeSheets(audit).counts:[];
  const names=plans.map(p=>p.name).join('·');
  function reset(){
    setRef(undefined);setChecked(undefined);setList(baseName);setError('');show('');setSaved([]);
  }
  async function upload(e:ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0];e.target.value='';
    if(!file||disabled||task.current)return;
    reset();setList('');setReading(true);
    try{
      if(!file.size||file.size>1000000)throw new Error('1 MB 이하의 UTF-8 CSV를 선택하세요.');
      const buffer=await file.arrayBuffer();
      const rows=parseSheetCsv(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
      setRef(rows);setList(file.name);show('기준 목록 '+rows.length+'종을 읽었습니다. 도면목록 대조를 실행하세요.');
    }catch(e){setError(e instanceof TypeError?'파일을 UTF-8 CSV 형식으로 저장해 주세요.':fail(e));}
    finally{setReading(false);}
  }
  function template(){
    const rows=reference??defaultSheets;
    csv('LV-LAB_SheetList_template',[sheetFields,...rows.map(r=>[r.id,r.title||
      audit?.rows.find(t=>t.id===r.id&&t.title)?.title||'도면명 입력',r.revision])]);
  }
  async function run(save:boolean){
    if(task.current||disabled||!list||!basis.source||!basis.stamp||save&&(!checked||blocked||saved.length))return;
    const ctl=new AbortController();task.current=ctl;
    setError('');setSaved([]);if(!save)setChecked(undefined);
    setPending('06-8 도면목록 대조');setReading(true);
    let writing=false;
    try{
      const fresh=await reviewSheets(basis,reference,cadScan,ctl.signal,show,save?checked:undefined);
      ctl.signal.throwIfAborted();setChecked(fresh);
      if(save){
        writing=true;setReading(false);setPending('06-8 '+names+'안');
        show('연계 도면을 다시 확인했습니다. ZYXCAD에서 사본을 저장하고 검증 중입니다.');
        setSaved(await generate(encodeSheets(fresh.audit)));
      }
      show('');
    }catch(e){
      if(!writing)setChecked(undefined);
      show('');setError(ctl.signal.aborted?'대조를 취소했습니다.':fail(e));
    }finally{task.current=null;setReading(false);setPending('');}
  }
  return <><section id="sheet-review" aria-label="도면목록 대조와 변경 표시" className={s.panel}>
    <div className={s.line}><h3>06-8　도면목록 대조와 변경 표시</h3><span>{basis.address}</span></div>
    <p>기본평면·기둥 이설 검토도·하부벽 상세도의 LV LAB 표제란을 읽습니다. 구조자료 본문에 인용한 개정번호는 제외합니다.</p>
    <div className={s.box}>
      <div className={s.line}><h4>기준 도면목록</h4><span>{list||'다시 선택 필요'}</span></div>
      <p>{reference?'사용자 목록 '+reference.length+'종과 도면명·개정번호를 비교합니다. 승인 여부는 별도 확인하세요.':'기본 목록은 A-101~105, A-203~207의 수록 여부를 확인합니다. 도면명과 개정번호는 승인 목록 CSV를 연결해 대조하세요.'}</p>
      <div className={s.tools}>
        <button type="button" disabled={disabled} onClick={template}>기준 목록 양식</button>
        <label>기준 목록 CSV<input type="file" accept=".csv" disabled={disabled} onChange={upload}/></label>
        {(reference||!list)&&<button type="button" disabled={disabled} onClick={reset}>기본 목록 사용</button>}
      </div>
      <small>UTF-8 · 도면번호, 도면명, 개정번호 순서 · 최대 500행. 대조 후 양식을 받으면 인식한 도면명이 채워집니다. 파일은 PC에서만 처리합니다.</small>
      <div className={s.tools}><button type="button" className={s.primary} onClick={()=>run(false)}
        disabled={disabled||!list||!basis.source||!basis.stamp}>도면목록 대조</button>
        {reading&&status&&<button type="button" onClick={()=>task.current?.abort()}>대조 취소</button>}
      </div>
    </div>
    {(!basis.source||!basis.stamp)&&<p role="alert">저장된 기본평면도를 다시 연결하세요.</p>}
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert">{error}</p>}
    {audit&&<>
      <div className={s.box}>
        <div className={s.line}><h4>표제란 {audit.found}개　·　기준 {audit.expected}종</h4>
          <button type="button" disabled={disabled} onClick={()=>csv('LV-LAB_SheetReview_'+plans.map(p=>p.name).join(''),sheetReport(audit,list,basis.address))}>도면 대조표 CSV 저장</button>
        </div>
        <div className={s.tags}>{['누락','목록 외','중복','현장 불일치','현장 미확인','도면명 확인','개정 불일치','개정 미확인']
          .map((title,i)=><span key={title} data-clear={counts[i+2]===0}>{title} {counts[i+2]}</span>)}</div>
        <p>건수는 도면번호별 집계입니다. 표제란에서 인식하지 못한 번호는 원도면과 대조하세요.</p>
        <small className={s.mobileHint}>표를 좌우로 밀어 개정번호와 대조 결과를 확인하세요.</small>
        <div className={s.scroll+' '+s.sheets} tabIndex={0} role="region" aria-label="표제란별 대조 결과">
          <table><thead><tr><th>번호</th><th>도면명 · 출처</th><th>개정<br/>기준 → 도면</th><th>대조 결과</th></tr></thead>
            <tbody>{audit.rows.map((r,i)=><tr key={i}><th scope="row">{r.id}</th>
              <td>{r.title||'미확인'}{r.expectedTitle&&r.expectedTitle!==r.title&&<small>기준　{r.expectedTitle}</small>}
                {r.file&&<small>{r.file}　#{r.handle}　{r.address}</small>}</td>
              <td>{r.expectedRevision||'—'} → {r.revision||'—'}</td>
              <td data-issue={!!r.flags}>{r.issues.join(' · ')||'입력 목록과 일치'}</td>
            </tr>)}</tbody></table>
        </div>
      </div>
      <div className={s.cols}>{plans.map(p=><div key={p.name}><h4>{p.name}안 · 2축 기둥 이설</h4>
        <strong>경간 {p.before.toLocaleString('ko-KR')} → {p.span.toLocaleString('ko-KR')} mm</strong>
        <p>A2* 이동 ΔY {p.move} mm　·　B2′ 하부 1~2층 편심 {p.offset} mm</p>
      </div>)}</div>
      <div className={s.notice}><b>구조 협의용　·　내력 판정 보류　·　천공·시공 금지</b>
        <p>원본을 유지하고 각 안의 새 사본에 대조 요약과 2축 평면·단면·주각 변경도를 함께 표시합니다. 기본 10종 외 도면별 결과는 CSV를 참조하세요. 개정 미확인·불일치는 승인 전 확인 대상입니다.</p></div>
      {blocked&&<p role="alert">평면 수정을 적용하고 미해결 간섭을 확인한 뒤 사본을 생성하세요.</p>}
      {!saved.length?<div className={s.tools}><button type="button" className={s.primary} disabled={disabled||blocked}
        onClick={()=>run(true)}>{names}안 변경 표시 DWG 생성</button></div>:
        <div role="status" className={s.box}><b>변경 표시 DWG 저장·검증 완료</b>
          {saved.map(f=><p key={f.plan}>{f.plan}안　{f.name}</p>)}<small>문서 / Codex / LV-LAB-DWG　·　추가 생성은 도면목록을 다시 대조하세요.</small></div>}
    </>}
  </section>
    {checked?<ChangeReview source={basis.source} stamp={basis.stamp} src={src} plans={revisions} busy={disabled}
      blocked={blocked} setPending={setPending} csv={csv} generate={generate}
      recheck={async(signal,notify)=>encodeSheets((await reviewSheets(basis,reference,cadScan,signal,notify,checked)).audit)}/>:
      <p>06-8 도면목록 대조 후 06-9에서 원본과 수정 DWG의 면적·창호를 비교할 수 있습니다.</p>}
  </>;
}
