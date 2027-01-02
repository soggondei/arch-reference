'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {preferredLispFiles,readLispFiles,lispCsv,type LispSummary} from '@/lib/cad-lisp-sync';
import s from './CadLispSync.module.css';

const commands=[
  ['LVAREA','실별 면적 계산'],['LVROOM','실명·면적 표기'],['LVWIN','외창·출입문 집계'],
  ['LVCLEAN','중복 객체 점검 및 선택 정리'],['LVCOMPARE','06-9 변경 부위 확대·강조'],
  ['LVTABLE','면적·창호표 작성'],['LVSYNC','사이트 대조용 수량 갱신'],
];
const number=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:6});
const time=(at:string)=>new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
function save(rows:LispSummary[]){
  const url=URL.createObjectURL(new Blob([lispCsv(rows)],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='LV-LAB_LVSYNC.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export default function CadLispSync(){
  const [files,setFiles]=useState<string[]>([]),[chosen,pick]=useState(['','']);
  const [rows,setRows]=useState<LispSummary[]>([]);
  const [busy,setBusy]=useState(false),[watch,setWatch]=useState(false);
  const [status,show]=useState(''),[error,fail]=useState('');
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);

  const run=useCallback(async(op:'list'|'check')=>{
    if(current.current)return;
    const task=new AbortController();
    current.current=task;setBusy(true);setRows([]);fail('');
    show(op==='list'?'열린 도면을 찾고 있습니다.':'리습 수량을 대조합니다.');
    try{
      const {cadDocuments,cadScan}=await import('@/lib/cad-client');
      task.signal.throwIfAborted();
      if(op==='list'){
        setWatch(false);setFiles([]);pick(['','']);
        const listing=await cadDocuments(task.signal);
        task.signal.throwIfAborted();
        if(!listing.documents.length)throw new Error('ZYXCAD에서 06-9 수정 DWG를 열어 주세요.');
        setFiles(listing.documents.map(d=>d.name));pick(preferredLispFiles(listing));
        show('도면을 확인하세요. 한 안만 보려면 두 번째 선택을 비우세요.');
      }else{
        const items=await readLispFiles(chosen.filter(Boolean),cadScan,task.signal,show);
        task.signal.throwIfAborted();
        setRows(items);show('LVSYNC 대조 완료 · '+items.length+'개 도면의 실별 면적과 창호 수량이 일치합니다.');
      }
    }catch(e){
      if(task.signal.aborted)show(document.hidden?'자동 갱신을 잠시 멈췄습니다.':'대조를 취소했습니다.');
      else{
        show('');setWatch(false);
        fail(e instanceof Error?e.message:'리습 수량 대조에 실패했습니다.');
      }
    }finally{current.current=null;setBusy(false);}
  },[chosen]);
  // Schedule after each completed read, so slow CAD scans never overlap.
  useEffect(()=>{
    if(!watch)return;
    let timer:number|undefined;
    function schedule(){
      window.clearTimeout(timer);
      if(document.hidden)current.current?.abort();
      else if(!busy)timer=window.setTimeout(()=>{if(!document.hidden)void run('check');},30000);
    }
    schedule();document.addEventListener('visibilitychange',schedule);
    return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
  },[watch,busy,run]);

  function choose(i:number,value:string){
    const next=chosen.slice();next[i]=value;pick(next);
    setWatch(false);setRows([]);show('');fail('');
  }
  return <section id="cad-lisp-sync" className={s.panel} aria-label="ZYXCAD 리습 연동">
    <div className={s.head}>
      <h3>06-10　ZYXCAD 리습 연동</h3>
      <button type="button" disabled={busy} onClick={()=>void run('list')}>리습 도면 불러오기</button>
    </div>
    <p>ZYXCAD에서 LV LAB 06-9 수정 사본을 열고 각 도면에 <b>LVSYNC</b>를 실행하세요. PC 연결 앱으로 모형을 읽어 수량을 대조합니다.</p>
    <details><summary>리습 명령어 7개와 대조 기준</summary>
      <dl className={s.commands}>{commands.map(([command,label])=>
        <div key={command}><dt>{command}</dt><dd>{label}</dd></div>)}</dl>
      <p>창고·화장실·계단실 평면만 지원합니다. 중복 창틀을 한 번만 세고 출입문은 개구부로 셉니다. 면적은 설계 검토용입니다.</p>
      <p>결과는 이 화면에만 표시합니다. 도면 변경 후에는 LVSYNC를 다시 실행하세요. 자동 갱신 중에는 이 탭이 보일 때만 대조가 끝난 뒤 30초마다 다시 읽습니다. 오류가 나면 자동 갱신을 중지합니다.</p>
    </details>
    {files.length>0&&<>
      <div className={s.fields}>
        {['첫 번째 DWG','두 번째 DWG'].map((caption,i)=><label key={caption}>{caption}
          <select aria-label={caption} value={chosen[i]} disabled={busy} onChange={e=>choose(i,e.target.value)}>
            <option value="">{i?'선택 안 함':'도면 선택'}</option>
            {files.map((name,j)=><option key={j} value={name}>{name}</option>)}
          </select>
        </label>)}
      </div>
      <div className={s.tools}>
        <button type="button" className="primary" disabled={busy||!chosen[0]} onClick={()=>void run('check')}>LVSYNC 결과 대조</button>
        <label className={s.watch}><input type="checkbox" checked={watch} disabled={!chosen[0]||(busy&&!watch)}
          onChange={e=>{setWatch(e.target.checked);if(e.target.checked)void run('check');else current.current?.abort();}}/>자동 갱신</label>
        {!!rows.length&&<button type="button" onClick={()=>save(rows)}>리습 대조표 CSV 저장</button>}
      </div>
    </>}
    {busy&&<div><button type="button" onClick={()=>{setWatch(false);current.current?.abort();}}>대조 취소</button></div>}
    {status&&<p role="status">{status}</p>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    {!!rows.length&&<div className={s.results}>
      {rows.map(row=><div key={row.plan} className={s.card}>
        <b>{row.floor}층 {row.plan}안</b>　<small>{time(row.readAt)} KST</small>
        <p>{row.name}</p>
        <dl>
          <div><dt>창고</dt><dd>{number(row.storageArea)}㎡</dd></div>
          <div><dt>화장실</dt><dd>{number(row.roomArea)}㎡</dd></div>
          <div><dt>외창</dt><dd>{row.windows}개소</dd></div>
          <div><dt>외창 폭 합계</dt><dd>{number(row.width)}mm</dd></div>
          <div><dt>출입문 개구부</dt><dd>{row.doors}개소</dd></div>
          <div><dt>중복 창틀 제외</dt><dd>{row.duplicates}개</dd></div>
        </dl>
        <small>LVSYNC #{row.handle}　·　갱신 번호 {row.token}</small>
      </div>)}
    </div>}
  </section>;
}
