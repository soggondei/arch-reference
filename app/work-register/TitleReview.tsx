'use client';

import {useEffect,useRef,useState} from 'react';
import {prepareTitles,checkTitles,writeTitles,type TitleSet,type TitleFields} from '@/lib/cad-titles';
import base from './CrossReview.module.css';
import s from './TitleReview.module.css';

const cap=12;
const messages={project:'프로젝트명',title:'도면명',number:'도면번호',scale:'축척',date:'작성일',revision:'개정번호'};
const lengths={project:80,title:60,number:24,scale:10,date:10,revision:12};
const common=['project','date','revision'] as const;
const individual=['title','number','scale'] as const;
const errorText=(e:unknown)=>e instanceof Error?e.message:'PC 연결 상태와 도면을 확인하세요.';

// Pick one plan per above-ground floor before including repeated plans or details.
function orderSheets(sheets:TitleFields[]){
  const floors=new Map<number,TitleFields>(),plans:TitleFields[]=[],other:TitleFields[]=[];
  for(const row of sheets){
    const title=row.title.toUpperCase().replace(/\s/g,'');
    if(!/평면|PLAN/.test(title)){other.push(row);continue;}
    const floor=Number(title.match(/(?:^|[^\dB])0*([1-9]\d{0,2})(?:층|F)/)?.[1]);
    if(floor&&!/지하|천장|천정|상세|확대|구조|설비|부분/.test(title)&&!floors.has(floor))floors.set(floor,row);
    else plans.push(row);
  }
  return [...[...floors.keys()].sort((a,b)=>a-b).map(n=>floors.get(n)!),...plans,...other];
}

function Editor({report,writing,setWriting}:{report:TitleSet;writing:boolean;setWriting:(v:boolean)=>void}){
  const [initial]=useState(()=>orderSheets(report.sheets));
  const [rows,setRows]=useState(initial);
  const [chosen,select]=useState(()=>initial.slice(0,cap).map((_,i)=>i));
  const [active,focus]=useState(0);
  const [useKorean,setKorean]=useState(false);
  const [error,fail]=useState('');
  const [copies,save]=useState<{key:string;name:string;numbers:string[]}[]>([]);
  const lock=useRef(false);
  const pattern=initial[0].number.match(/^(.*?)(\d{1,6})$/);
  const [prefix,setPrefix]=useState(pattern?.[1]??'A-');
  const [start,setStart]=useState(pattern?String(+pattern[2]):'1');
  const [digits,setDigits]=useState(String(pattern?.[2].length??3));
  const selection=chosen.map(i=>rows[i]);
  const issues=selection.length?checkTitles(report,selection):['도곽을 적용할 도면을 한 장 이상 선택하세요.'];
  const key=JSON.stringify({selection,useKorean});
  const previous=copies.find(c=>c.key===key);
  const current=rows[active];
  const mixed=common.filter(k=>selection.some(r=>r[k]!==selection[0][k]));
  const serial=selection.map((_,n)=>prefix+(+start+n).toString().padStart(+digits,'0'));
  const valid=/^\d{1,6}$/.test(start)&&+start+selection.length-1<10**+digits;
  const validPrefix=/^[A-Za-z0-9가-힣._-]*$/.test(prefix)&&prefix.length+(+digits)<=lengths.number;
  function change(index:number,field:typeof individual[number],value:string){
    setRows(rows.map((row,i)=>i===index?{...row,[field]:value}:row));
    focus(index);fail('');
  }
  function batch(field:typeof common[number]|'number',values:string[]){
    const next=rows.slice();
    chosen.forEach((index,i)=>{next[index]={...rows[index],[field]:values[i]};});
    setRows(next);fail('');
    if(!chosen.includes(active))focus(chosen[0]);
  }
  function choose(indices:number[]){
    select(indices.sort((a,b)=>a-b));fail('');
    if(indices.length&&!indices.includes(active))focus(indices[0]);
  }
  async function generate(){
    if(lock.current||writing||previous||issues.length)return;
    lock.current=true;setWriting(true);fail('');
    try{
      const result=await writeTitles(report,selection,useKorean);
      if(!result.verified||!result.name||result.count!==selection.length)
        throw new Error('저장한 사본의 표제란 수를 검증하지 못했습니다. ZYXCAD에서 결과를 확인하세요.');
      save(prev=>[{key,name:result.name,numbers:selection.map(r=>r.number)},...prev]);
    }catch(e){fail(errorText(e));}
    finally{lock.current=false;setWriting(false);}
  }
  return <div className={base.output}>
    <div className={base.head}>
      <h4>표제란 편집 · {chosen.length} / {rows.length}장 선택</h4>
      <div className={base.tools}>
        <button type="button" disabled={writing} onClick={()=>choose(rows.slice(0,cap).map((_,i)=>i))}>추천 선택</button>
        <button type="button" disabled={writing||!chosen.length} onClick={()=>choose([])}>선택 해제</button>
        <button type="button" disabled={writing||rows===initial} onClick={()=>{setRows(initial);fail('');}}>인식값 복원</button>
      </div>
    </div>
    <p>지상층 평면도부터 한 번에 최대 {cap}장을 선택합니다. 사본에 포함할 도면을 확인하세요.</p>
    {!!report.warnings.length&&<div className={base.notice}>
      <p>{report.warnings[0]}</p>
      {report.warnings.length>1&&<details><summary>추가 확인 사항 {report.warnings.length-1}건</summary>
        {report.warnings.slice(1).map((w,i)=><p key={i}>{w}</p>)}
      </details>}
    </div>}
    <div className={s.common}>
      {common.map(field=><label key={field}>{messages[field]}
        <input type={field==='date'?'date':'text'} maxLength={lengths[field]} disabled={writing||!chosen.length}
          value={mixed.includes(field)?'':selection[0]?.[field]??''}
          placeholder={mixed.includes(field)?'도면마다 다름':field==='revision'?'R00':'프로젝트명'}
          onChange={e=>batch(field,selection.map(()=>e.target.value))}/>
      </label>)}
    </div>
    <p>위 세 항목은 변경한 항목만 현재 선택한 모든 장에 반영합니다. 작성일과 개정번호는 발행 전 확인할 초안입니다.</p>
    {!!mixed.length&&<p className={base.notice}>도면마다 {mixed.map(k=>messages[k]).join(' · ')} 값이 다릅니다. 각 장의 미리보기에서 확인하세요.</p>}
    <details className={s.series}>
      <summary>도면번호 연속 적용</summary>
      <div className={s.seriesTools}>
        <label>접두어<input type="text" disabled={writing} value={prefix} maxLength={lengths.number-1} aria-invalid={!validPrefix} placeholder="A-" onChange={e=>setPrefix(e.target.value)}/></label>
        <label>시작 번호<input type="text" inputMode="numeric" disabled={writing} maxLength={6} aria-invalid={!valid} value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>숫자 자릿수<select disabled={writing} value={digits} onChange={e=>setDigits(e.target.value)}>
          {[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n}자리</option>)}
        </select></label>
        <button type="button" disabled={writing||!valid||!validPrefix||!chosen.length} onClick={()=>batch('number',serial)}>선택 {chosen.length}장에 적용</button>
      </div>
      {!validPrefix?<p role="alert">접두어에 한글, 영문, 숫자, 점, 밑줄, 붙임표만 사용하고 도면번호는 전체 24자 이내로 맞춰 주세요.</p>:
        !valid?<p role="alert">시작 번호와 마지막 번호가 자릿수 안에 들어오는지 확인하세요.</p>:!!chosen.length&&
        <p>표 순서대로 번호를 바꿉니다. {serial.join(' · ')}</p>}
    </details>
    <div className={s.table} role="region" tabIndex={0} aria-label="도면별 편집 목록">
      <table aria-label="도면별 표제란">
        <thead><tr><th scope="col">선택</th><th scope="col">도면명</th><th scope="col">도면번호</th>
          <th scope="col">축척</th><th scope="col">미리보기</th></tr></thead>
        <tbody>{rows.map((r,i)=>{
          const checked=chosen.includes(i);
          const duplicate=checked&&r.number.trim()&&selection.some(v=>v!==r&&v.number.trim().toUpperCase()===r.number.trim().toUpperCase());
          return <tr key={i} data-selected={checked} data-active={active===i}>
            <td><input type="checkbox" checked={checked} aria-label={(i+1)+'번 '+r.title+' 선택'}
              disabled={writing||(!checked&&chosen.length>=cap)}
              onChange={e=>{choose(e.target.checked?[...chosen,i]:chosen.filter(n=>n!==i));if(e.target.checked)focus(i);}}/></td>
            {individual.map(field=><td key={field}>
              <input type="text" aria-label={(i+1)+'번 '+messages[field]} placeholder={field==='scale'?'1:100 또는 NTS':messages[field]}
                aria-invalid={checked&&(!r[field].trim()||(field==='number'&&!!duplicate))} value={r[field]}
                disabled={writing} maxLength={lengths[field]} onFocus={()=>focus(i)} onChange={e=>change(i,field,e.target.value)}/>
              {duplicate&&field==='number'&&<small>중복 번호</small>}
            </td>)}
            <td><button type="button" aria-pressed={active===i} aria-label={(i+1)+'번 미리보기'} onClick={()=>focus(i)}>{i+1}번</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className={base.head}>
      <strong>{active+1}번 표기 미리보기 · {chosen.includes(active)?'사본에 포함':'선택 안 함'}</strong>
      <span>원본 객체 #{current.handle}</span>
    </div>
    <dl className={s.preview} aria-label="표제란 미리보기">
      {(Object.keys(messages) as (keyof typeof messages)[]).map(k=><div key={k}>
        <dt>{messages[k]}</dt><dd>{current[k]||'입력 필요'}</dd>
      </div>)}
    </dl>
    <details><summary>인식 근거와 초기값</summary>
      <p>{current.basis}</p>
      <p>{[...common,...individual].map(k=>messages[k]+' '+(initial[active][k]||'없음')).join(' · ')}</p>
    </details>
    {selection.some(r=>r.scale==='NTS')&&<p className={base.notice}>NTS로 표시한 도면은 도곽에 맞춰 크기를 조정합니다. 출력물에서 길이를 재야 한다면 축척을 지정하세요.</p>}
    <div className={base.picker}>
      <label className={base.check}>
        <input type="checkbox" checked={useKorean} disabled={writing}
          onChange={e=>{setKorean(e.target.checked);fail('');}}/>
        사본의 출력 범위 안 한글에 맑은 고딕 적용
      </label>
      <p>기존 SHX 글꼴 때문에 한글이 ‘???’로 보이면 선택하세요. 선택한 도면 범위에서 인식한 모형 공간의 한글 문자 객체를 최대 512개까지 바꿉니다. 원본은 유지합니다.</p>
    </div>
    {!!issues.length&&<div className={base.notice} role="alert">
      {issues.map((v,i)=><p key={i}>{v}</p>)}
    </div>}
    <div className={base.tools}>
      <button type="button" className="primary" disabled={writing||!!issues.length||!!previous} onClick={()=>void generate()}>도곽 적용 DWG 사본 생성</button>
      {writing?<span role="status">사본에 도곽을 적용하고 표제란을 확인합니다…</span>:
        previous?<span>같은 내용으로 저장한 사본이 있습니다.</span>:<span>선택 {selection.length}장 · 원본 유지</span>}
    </div>
    {error&&<p className={base.notice} role="alert">{error}</p>}
    {!!copies.length&&<div role="status" className={s.saved}>
      <strong>DWG 사본 {copies.length}개 저장·검증 완료</strong>
      <p>문서 폴더의 Codex\LV-LAB-DWG에 저장했습니다. ZYXCAD 하단의 LV617-도면번호 배치 탭에서 각 도면을 확인하세요.</p>
      {copies.map(c=><div key={c.name}>{c.name}<p>{c.numbers.length}장 · {c.numbers.join(' · ')}</p></div>)}
    </div>}
  </div>;
}

export default function TitleReview(){
  const [files,setFiles]=useState<string[]>([]);
  const [source,setSource]=useState(''),[template,setTemplate]=useState('');
  const [report,setReport]=useState<TitleSet>();
  const [info,show]=useState(''),[error,fail]=useState('');
  const [reading,setReading]=useState(false),[writing,setWriting]=useState(false);
  const [progress,setProgress]=useState<number>();
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const busy=reading||writing;
  const ready=source&&template&&source!==template;

  function reset(){setReport(undefined);show('');fail('');}
  async function run(list:boolean){
    if(task.current||busy||(!list&&!ready))return;
    const controller=new AbortController(),signal=controller.signal;
    task.current=controller;
    reset();setReading(true);setProgress(undefined);
    show(list?'ZYXCAD에서 열린 도면을 확인합니다.':'두 도면의 모형 공간을 읽습니다.');
    try{
      const {cadDocuments,cadScan}=await import('@/lib/cad-client');
      signal.throwIfAborted();
      if(list){
        setFiles([]);setSource('');setTemplate('');
        const {documents}=await cadDocuments(signal);
        signal.throwIfAborted();
        const names=documents.map(d=>d.name);
        const keys=names.map(n=>n.toUpperCase());
        const unique=names.filter((_,i)=>keys.indexOf(keys[i])===keys.lastIndexOf(keys[i]));
        if(unique.length<2)throw new Error('ZYXCAD에서 이름이 서로 다른 원본과 표준 도곽 DWG를 열어 주세요.');
        const standard=unique.find(name=>name.toUpperCase()==='LVLAB_SHEET_A3.DWG');
        setFiles(unique);
        if(standard){
          setTemplate(standard);
          if(unique.length===2)setSource(unique.find(n=>n!==standard)??'');
        }
        show('도면 '+unique.length+'개를 불러왔습니다.'+(unique.length<names.length?' 이름이 중복된 도면은 제외했습니다.':''));
        return;
      }
      async function read(name:string,index:number){
        const label=(index?'2 / 2 · 표준 도곽':'1 / 2 · 원본')+' · '+name;
        show(label+' 읽는 중');
        const scan=await cadScan(name,'model',signal,(n,total)=>{
          show(label+' · '+n.toLocaleString('ko-KR')+' / '+total.toLocaleString('ko-KR')+'개');
          if(total>0)setProgress((index+n/total)/2);
        });
        signal.throwIfAborted();
        return scan;
      }
      const original=await read(source,0),standard=await read(template,1);
      const result=prepareTitles(original,standard);
      if(!result.sheets.length)throw new Error(result.warnings.join(' ')||'원본의 도면명과 도면번호를 인식하지 못했습니다.');
      setReport(result);show('표제란 후보 '+result.sheets.length+'장을 찾았습니다.');
    }catch(e){
      if(signal.aborted)show('도면 읽기를 취소했습니다.');
      else{show('');fail(errorText(e));}
    }finally{task.current=null;setReading(false);setProgress(undefined);}
  }
  return <section className={base.panel} id="cad-title-review" aria-label="표준 도곽과 표제란">
    <div className={base.head}>
      <h3>06-17 LV LAB 표준 도곽·표제란·도면번호</h3>
      <button type="button" disabled={busy} onClick={()=>void run(true)}>열린 DWG 불러오기</button>
    </div>
    <p>ZYXCAD에서 원본과 LVLAB_A3 블록이 담긴 표준 도곽 DWG를 함께 열어 두세요. 사본에 도면별 A3 배치 탭을 추가하고 첫 번째 비고란에 도면번호와 개정번호를 기록합니다.</p>
    {!!files.length&&<div className={base.picker}>
      <div className={s.inputs}>
        <label>원본 DWG<select aria-label="원본 DWG" disabled={busy} value={source} title={source} onChange={e=>{reset();setSource(e.target.value);}}>
          <option value="">원본 도면 선택</option>
          {files.map(name=><option key={name} disabled={template===name}>{name}</option>)}
        </select></label>
        <label>표준 도곽 DWG<select aria-label="표준 도곽 DWG" disabled={busy} value={template} title={template} onChange={e=>{reset();setTemplate(e.target.value);}}>
          <option value="">표준 도곽 선택</option>
          {files.map(name=><option key={name} disabled={source===name}>{name}</option>)}
        </select></label>
      </div>
      <div className={base.tools}>
        <button type="button" className="primary" disabled={busy||!ready} onClick={()=>void run(false)}>표제란 자동 인식</button>
      </div>
    </div>}
    {reading&&<div className={base.tools}>
      {progress!==undefined&&<progress className={s.progress} aria-label="두 도면 읽기" value={progress} max={1}/>}
      <button type="button" onClick={()=>task.current?.abort()}>읽기 취소</button>
    </div>}
    {info&&<p role="status">{info}</p>}
    {error&&<p role="alert" className={base.notice}>{error}</p>}
    {report&&<Editor report={report} writing={writing} setWriting={setWriting}/>}
    <p className={base.foot}>원본과 표준 도곽은 그대로 유지합니다. 미리보기는 표기 내용만 보여 줍니다. 실제 배치와 출력 축척은 ZYXCAD 사본에서 확인하세요.</p>
  </section>;
}
