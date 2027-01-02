'use client';

import {useEffect,useRef,useState} from 'react';
import {prepareTitles,checkTitles,writeTitles,plotWindow,sheetOrder,scaleCaptions,preflightInfo,
  type TitleSet,type TitleFields,type AnnotationReview} from '@/lib/cad-titles';
import base from './CrossReview.module.css';
import s from './TitleReview.module.css';

const cap=12;
const messages={project:'프로젝트명',title:'도면명',number:'도면번호',scale:'축척',date:'작성일',revision:'개정번호'};
const lengths={project:80,title:60,number:24,scale:10,date:10,revision:12};
const common=['project','date','revision'] as const;
const individual=['title','number','scale'] as const;
const errorText=(e:unknown)=>e instanceof Error?e.message:'PC 연결 상태와 도면을 확인하세요.';

const mm=(v:number)=>v.toLocaleString('ko-KR',{maximumFractionDigits:2});

function PlotPreview({rows,current}:{rows:TitleFields[];current:TitleFields}){
  const {modelWidth,modelHeight,valid,width,height,x,y,fits}=plotWindow(current);
  const left=Math.min(...rows.map(r=>r.bounds[0])),bottom=Math.min(...rows.map(r=>r.bounds[1]));
  const right=Math.max(...rows.map(r=>r.bounds[2])),top=Math.max(...rows.map(r=>r.bounds[3]));
  const zoom=Math.min(388/(right-left),265/(top-bottom));
  const dx=(420-(right-left)*zoom)/2,dy=(297-(top-bottom)*zoom)/2;
  const [x0,y0,x1,y1]=current.bounds;
  return <div className={s.plot}>
    <figure>
      <svg viewBox="0 0 420 297" role="img" aria-label={current.number+' 원본에서 인식한 범위'}>
        {rows.map(r=><rect key={r.handle} x={dx+(r.bounds[0]-left)*zoom} y={dy+(top-r.bounds[3])*zoom}
          width={(r.bounds[2]-r.bounds[0])*zoom} height={(r.bounds[3]-r.bounds[1])*zoom}
          fill={r===current?'#26705b':'#deebe5'} stroke="#527b6b" strokeWidth="1.5"/>)}
      </svg>
      <figcaption>원본 내 위치 · {rows.length}장</figcaption>
    </figure>
    <figure>
      <svg viewBox="0 0 420 297" role="img" aria-label={current.number+' A3 출력 범위'}>
        <rect x="17.5" y="18.5" width="392" height="241" stroke="#729b8e" strokeDasharray="7 4" fill="#f5f9f7"/>
        {valid&&<rect x={x} y={y} width={width} height={height} strokeWidth="2"
          fill={fits?'#c0e2d5':'#f9d6c5'} stroke={fits?'#185440':'#963219'}/>}
        <path d="M17.5 264H409.5V286H17.5ZM255 264V286M330 264V286" stroke="#729b8e" fill="none"/>
      </svg>
      <figcaption>A3 가로 · 420 × 297 mm</figcaption>
    </figure>
    <div>
      <strong data-fit={fits}>{valid?fits?'출력 범위 적합':'도곽 범위 초과':'축척 확인 필요'}</strong>
      <p>원본 영역 {mm(modelWidth)} × {mm(modelHeight)} mm</p>
      <p>인쇄 영역 {valid?mm(width)+' × '+mm(height)+' mm':'미정'}</p>
      <p>도곽 내부 한도 392 × 241 mm</p>
      <details>
        <summary>원본 좌표 확인 (mm)</summary>
        <p>좌하단 X {mm(x0)} · Y {mm(y0)}</p>
        <p>우상단 X {mm(x1)} · Y {mm(y1)}</p>
      </details>
    </div>
  </div>;
}

function ReviewResults({items}:{items:AnnotationReview[]}){
  const sum=(field:'before'|'after'|'moved'|'keys')=>items.reduce((n,row)=>n+row[field],0);
  const unresolved=items.filter(row=>row.after>0);
  return <div className={s.review}>
    <strong>주석 검토 · 의심 {sum('before')}개 → 잔여 {sum('after')}개 · 문자 이동 {sum('moved')}개 · 참조번호 {sum('keys')}개</strong>
    {unresolved.length>0&&<p className={base.notice} role="alert">
      {unresolved.map(r=>r.number).join(' · ')}에 겹침이나 잘림 의심 항목이 남았습니다. 배포 전 수정 사본과 PDF를 대조하세요.
    </p>}
    <div role="region" aria-label="도면별 주석 검토 결과" tabIndex={0}>
      <table aria-label="재배치 전후 주석 검토">
        <thead><tr>{['도면번호','검토','문자','치수선','지시선','잘림','이동 전','이동','참조번호','잔여'].map(label=>
          <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{items.map(r=><tr key={r.number}>
          <th scope="row">{r.number}</th><td>{r.checked}</td><td>{r.text}</td><td>{r.dimension}</td><td>{r.leader}</td>
          <td>{r.clip}</td><td>{r.before}</td><td>{r.moved}</td><td>{r.keys}</td><td data-warning={r.after>0}>{r.after}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>문자·치수선·지시선·잘림은 이동 전 의심 유형이며 한 주석이 여러 유형에 포함될 수 있습니다. 전체 건수에는 다른 선과의 겹침도 포함합니다.</p>
  </div>;
}

function Editor({report,writing,setWriting}:{report:TitleSet;writing:boolean;setWriting:(v:boolean)=>void}){
  const initial=report.sheets;
  const [rows,setRows]=useState(initial);
  const [chosen,select]=useState(()=>initial.slice(0,cap).map((_,i)=>i));
  const [active,focus]=useState(0);
  const [useKorean,setKorean]=useState(false);
  const [error,fail]=useState('');
  const [copies,save]=useState<{key:string;name:string;numbers:string[];pdf?:string;review?:AnnotationReview[]}[]>([]);
  const [action,setAction]=useState<'dwg'|'plot'|'review'>('dwg');
  const lock=useRef(false);
  const pattern=initial[0].number.match(/^(.*?)(\d{1,6})$/);
  const [prefix,setPrefix]=useState(pattern?.[1]??'A-');
  const [start,setStart]=useState(pattern?String(+pattern[2]):'1');
  const [digits,setDigits]=useState(String(pattern?.[2].length??3));
  const selection=chosen.map(i=>rows[i]);
  const issues=selection.length?checkTitles(report,selection):['도곽을 적용할 도면을 한 장 이상 선택하세요.'];
  const key=JSON.stringify({selection,useKorean});
  const previous=copies.find(c=>c.key===key&&!c.review);
  const plotted=copies.find(c=>c.key===key&&c.pdf&&!c.review);
  const reviewed=copies.find(c=>c.key===key&&c.review);
  const notes=preflightInfo(report,selection);
  const page=chosen.indexOf(active);
  const captions=scaleCaptions(report,selection).length;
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
    select(indices);fail('');
    if(indices.length&&!indices.includes(active))focus(indices[0]);
  }
  function move(delta:number){
    const next=[...chosen];
    next.splice(page,1);next.splice(page+delta,0,active);
    choose(next);
  }
  async function generate(pdf:boolean,preflight=false){
    if(lock.current||writing||(preflight?reviewed||notes.issue:pdf?plotted:previous)||issues.length)return;
    lock.current=true;setWriting(true);setAction(preflight?'review':pdf?'plot':'dwg');fail('');
    try{
      const result=await writeTitles(report,selection,useKorean,pdf,preflight);
      if(!result.verified||!result.name||result.count!==selection.length||(pdf&&(!result.pdf||result.pages!==selection.length)))
        throw new Error('저장한 사본의 표제란 수를 검증하지 못했습니다. ZYXCAD에서 결과를 확인하세요.');
      save(prev=>[{key,name:result.name,pdf:result.pdf,review:result.review,numbers:selection.map(r=>r.number)},...prev]);
    }catch(e){fail(errorText(e));}
    finally{lock.current=false;setWriting(false);}
  }
  return <div className={base.output}>
    <div className={base.head}>
      <h4>표제란 편집 · {chosen.length} / {rows.length}장 선택</h4>
      <div className={base.tools}>
        <button type="button" disabled={writing} onClick={()=>choose(rows.slice(0,cap).map((_,i)=>i))}>{rows.length>cap?'앞 12장 선택':'전체 선택'}</button>
        <button type="button" disabled={writing||!chosen.length} onClick={()=>choose([])}>선택 해제</button>
        <button type="button" disabled={writing||rows===initial} onClick={()=>{setRows(initial);fail('');}}>인식값 복원</button>
      </div>
    </div>
    <p>도면번호 순으로 한 번에 최대 {cap}장까지 선택합니다. 아래에서 PDF 출력 순서를 조정할 수 있습니다.</p>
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
        <p>출력 순서대로 번호를 바꿉니다. {serial.join(' · ')}</p>}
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
      <h4>06-18 출력 영역 자동 인식 · A3 PDF 일괄 출력</h4>
      <button type="button" disabled={writing||chosen.length<2}
        onClick={()=>choose([...chosen].sort((a,b)=>sheetOrder(rows[a],rows[b])))}>도면번호순 정렬</button>
    </div>
    {!!selection.length&&<>
      <div className={s.sequence} role="group" aria-label="PDF 출력 순서">
        {chosen.map((index,i)=><button type="button" key={index} aria-pressed={active===index} title={rows[index].title}
          onClick={()=>focus(index)}><span>{i+1}쪽</span>{rows[index].number||'미입력'}</button>)}
      </div>
      <div className={base.head}>
        <div className={base.tools}>
          <button type="button" disabled={page<1} onClick={()=>focus(chosen[page-1])}>이전 쪽</button>
          <strong>{page<0?'출력 제외':(page+1)+' / '+selection.length+'쪽'}</strong>
          <button type="button" disabled={page>=selection.length-1} onClick={()=>focus(chosen[page+1])}>다음 쪽</button>
        </div>
        <div className={base.tools}>
          <button type="button" disabled={writing||page<1} onClick={()=>move(-1)}>한 쪽 앞으로</button>
          <button type="button" disabled={writing||page<0||page>=selection.length-1} onClick={()=>move(1)}>한 쪽 뒤로</button>
        </div>
      </div>
    </>}
    <div className={base.head}>
      <strong>{current.number} · {current.title}{page<0?' · 선택 안 함':''}</strong>
      <span>원본 객체 #{current.handle}</span>
    </div>
    <PlotPreview rows={rows} current={current}/>
    <dl className={s.preview} aria-label="표제란 미리보기">
      {(Object.keys(messages) as (keyof typeof messages)[]).map(k=><div key={k}>
        <dt>{messages[k]}</dt><dd>{current[k]||'입력 필요'}</dd>
      </div>)}
    </dl>
    <details><summary>인식 근거와 초기값</summary>
      <p>{current.basis}</p>
      <p>{[...common,...individual].map(k=>messages[k]+' '+(initial[active][k]||'없음')).join(' · ')}</p>
    </details>
    {captions>0&&<p>사본의 출력 범위 안 SCALE 문자 {captions}개도 선택한 축척으로 맞춥니다.</p>}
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
    <p>PDF 일괄 출력은 도곽을 적용한 DWG 사본과 선택한 {selection.length}장을 순서대로 묶은 A3 PDF 한 파일을 함께 만듭니다.</p>
    <div className={base.tools}>
      <button type="button" disabled={writing||!!issues.length||!!previous} onClick={()=>void generate(false)}>도곽 적용 DWG 사본 생성</button>
      <button type="button" className="primary" disabled={writing||!!issues.length||!!plotted} onClick={()=>void generate(true)}>A3 PDF 일괄 출력</button>
    </div>
    {previous&&<p>같은 설정으로 {plotted?'DWG와 PDF를':'DWG 사본을'} 저장했습니다.</p>}
    <div className={s.preflight}>
      <div className={base.head}>
        <h4>06-19 출력 전 문자·치수선·지시선 검토</h4>
        <strong>선택 {selection.length}장 · 문자 {notes.count.toLocaleString('ko-KR')}개</strong>
      </div>
      <p>겹치거나 잘린 재료 주석을 사본의 바깥쪽 여백으로 옮기고 참조번호로 연결합니다. 원래 지시선 끝점과 치수값은 유지합니다.</p>
      <p>치수선과 지시선의 간섭은 선분을 기준으로 추정합니다. 이동 후에도 남은 항목은 도면별로 표시합니다.</p>
      {notes.issue&&!!selection.length&&<p className={base.notice}>{notes.issue}</p>}
      <div className={base.tools}>
        <button type="button" className="primary" disabled={writing||!!issues.length||!!reviewed||!!notes.issue}
          onClick={()=>void generate(true,true)}>자동 검토·재배치 후 A3 PDF 출력</button>
        <span>{reviewed?'같은 설정으로 검토 완료':'수정 DWG 사본과 A3 PDF 저장'}</span>
      </div>
    </div>
    {writing&&<div className={base.tools} role="status">
      <progress className={s.progress} aria-label={action==='review'?'주석 검토 및 재배치 중':action==='plot'?'PDF 일괄 출력 중':'DWG 사본 생성 중'}/>
      <span>{action==='review'?'사본에서 주석을 검토하고 재배치한 뒤 PDF로 출력합니다.':
        action==='plot'?'ZYXCAD에서 도곽을 적용하고 '+selection.length+'장을 PDF로 출력합니다.':'사본에 도곽을 적용하고 표제란을 확인합니다.'} 완료될 때까지 도면을 열어 두세요.</span>
    </div>}
    {error&&<p className={base.notice} role="alert">{error}</p>}
    {!!copies.length&&<div role="status" className={s.saved}>
      <strong>DWG 사본 {copies.length}개 저장·검증 완료</strong>
      <p>문서 폴더의 Codex\LV-LAB-DWG에 저장했습니다. ZYXCAD 하단의 LV617-도면번호 배치 탭에서 각 도면을 확인하세요.</p>
      {copies.map(c=><div key={c.name}>
        {c.pdf&&<strong>A3 PDF {c.numbers.length}쪽 · {c.pdf}</strong>}
        <div>DWG · {c.name}</div>
        <p>{c.numbers.length}장 · {c.numbers.join(' → ')}</p>
        {c.review&&<ReviewResults items={c.review}/>}
      </div>)}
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
    {!report&&<p><strong>06-18 출력 영역 자동 인식 · A3 PDF 일괄 출력</strong>　표제란을 인식하면 도면별 출력 범위와 순서를 확인할 수 있습니다.</p>}
    {!report&&<p><strong>06-19 출력 전 문자·치수선·지시선 검토</strong>　주석의 겹침과 잘림을 찾아 사본에서 재배치합니다.</p>}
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
    <p className={base.foot}>원본과 표준 도곽은 그대로 유지합니다. 미리보기는 도면의 위치와 출력 영역을 도식화합니다. 실제 선과 문자는 ZYXCAD 사본이나 PDF에서 확인하세요.</p>
  </section>;
}
