import {useState} from 'react';
import {generalRevisionCsv,type GeneralRevisionReport} from '@/lib/cad-general-revision';
import s from './CadLispSync.module.css';

function RevisionTable({label,columns,rows}:{label:string;columns:string[];rows:(string|number)[][]}){
  return <div className={s.scroll}>
    <table aria-label={label}>
      <caption>{label}</caption>
      <thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>
        <td key={j}>{typeof v==='number'?v.toLocaleString('ko-KR',{maximumFractionDigits:6}):v||'—'}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

type Props={
  name:string; files:string[]; busy:boolean; watch:boolean;
  compare:(base:string,wcs:boolean)=>Promise<GeneralRevisionReport|null>;
  save:(csv:string,file:string)=>void;
};
export default function GeneralRevision({name,files,busy,watch,compare,save}:Props){
  const [base,setBase]=useState(''),[wcs,setWcs]=useState(false);
  const [diff,show]=useState<GeneralRevisionReport|null>(null);
  const choices=files.filter(n=>n.toUpperCase()!==name.toUpperCase());
  async function run(){
    show(null);
    show(await compare(base,wcs));
  }
  return <details className={s.revision}>
    <summary>일반 도면 개정 비교</summary>
    <p>같은 층의 평면 한 장씩 준비해 두 도면에서 각각 LVSYNC를 실행하세요. 양쪽에서 한 번씩만 나온 실명을 연결합니다. 변경량은 현재 도면에서 기준 도면의 값을 뺀 값입니다.</p>
    <p>현재 도면　<b>{name}</b></p>
    {choices.length?<div className={s.tools}>
      <label>기준 DWG
        <select aria-label="기준 DWG" value={base} disabled={busy} onChange={e=>{setBase(e.target.value);setWcs(false);show(null);}}>
          <option value="">도면 선택</option>
          {choices.map(n=><option value={n} key={n}>{n}</option>)}
        </select>
      </label>
      <label className={s.watch}><input type="checkbox" checked={wcs} disabled={busy||!base}
        onChange={e=>{setWcs(e.target.checked);show(null);}}/>두 도면의 원점과 좌표축이 같음 (WCS)</label>
      <button type="button" disabled={!base||busy||watch} onClick={()=>void run()}>두 도면 비교</button>
    </div>:<p>기준 도면을 ZYXCAD에서 열고 리습 도면 불러오기를 다시 실행하세요.</p>}
    {watch&&<p>비교하려면 자동 갱신을 해제하세요. 다시 대조하면 비교 결과가 초기화됩니다.</p>}
    {diff&&<div className={s.revisionReport}>
      <div className={s.head}>
        <b>{diff.floor} · 실명 {diff.rooms.length}건 · 중복 보류 {diff.held}건</b>
        <button type="button" onClick={()=>save(generalRevisionCsv(diff),'LV-LAB_Revision.csv')}>개정 비교표 CSV 저장</button>
      </div>
      <p>기준 {diff.base.name} → 현재 {diff.current.name}</p>
      <p>갱신 번호 {diff.base.token} → {diff.current.token}</p>
      <div className={s.notice}>
        <strong>비교 시 확인 사항</strong>
        {diff.warnings.slice(0,2).map(w=><p key={w}>{w}</p>)}
        {diff.warnings.length>2&&<details open={!!diff.held||diff.warnings.some(w=>w.includes('불완전'))}>
          <summary>도면별 주의 사항 {diff.warnings.length-2}건</summary>
          {diff.warnings.slice(2).map((w,i)=><p key={i}>{w}</p>)}
        </details>}
      </div>
      <RevisionTable label="실별 개정 내역" columns={diff.roomColumns} rows={diff.rooms}/>
      <RevisionTable label="창호 검출 수와 폭 변화" columns={diff.openingColumns} rows={diff.openings}/>
    </div>}
  </details>;
}
