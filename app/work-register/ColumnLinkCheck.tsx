'use client';

import {useEffect,useRef,useState} from 'react';
import type {CadListing,CadScan} from '@/lib/cad-client';
import type {ColumnCheck} from '@/lib/cad-column-check';
import base from './CrossReview.module.css';
import s from './ColumnLinkReview.module.css';

type Batch={id:string;names:string[];label:string;active:boolean};
const mm=(value:number)=>value.toLocaleString('ko-KR',{maximumFractionDigits:3});
const delta=(value:number)=>(value>0?'+':'')+mm(value);
function groups({documents,active}:CadListing){
  const files=new Map<string,Map<string,string>>(),ambiguous=new Set<string>();
  for(const {name} of documents){
    const match=/^LV-LAB_Link_(\d{8}_\d{6}_[a-f\d]{8})_([AB])\.dwg$/i.exec(name);
    if(!match)continue;
    const id=match[1].toLowerCase(),plan=match[2].toUpperCase();
    const pair=files.get(id)??new Map<string,string>();
    if(pair.has(plan))ambiguous.add(id);
    pair.set(plan,name);files.set(id,pair);
  }
  const batches:Batch[]=[];
  for(const [id,pair] of files){
    if(ambiguous.has(id))continue;
    const plans=[...pair.keys()].sort(),names=plans.map(plan=>pair.get(plan)!);
    const [date,time,tag]=id.split('_');
    const label=plans.join('·')+'안 · '+date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6)+' '+
      time.slice(0,2)+':'+time.slice(2,4)+':'+time.slice(4)+' · '+tag;
    batches.push({id,names,label,active:names.includes(active)});
  }
  return batches.sort((a,b)=>Number(b.active)-Number(a.active)||b.id.localeCompare(a.id));
}

function Card({item}:{item:ColumnCheck}){
  const [x,a0,a1,b0,b1]=item.axes;
  return <div data-selected="true">
    <strong className={s.checked}>{item.plan}안 · {item.views}뷰 · 축 {item.witnesses}개 확인</strong>
    <small>{item.name}</small>
    <small>이설 전용 객체 94개 판독{item.skipped>0?' · 전체 도면의 개방 경로 '+item.skipped+'개는 판독 제외':''}</small>
    <dl className={s.metrics}>
      <div><dt>A2 이동</dt><dd>{delta(item.shiftA)}</dd></div>
      <div><dt>B2 → B2′</dt><dd>{delta(item.shiftB)}</dd></div>
      <div><dt>변경 경간</dt><dd>{mm(item.span)}</dd></div>
    </dl>
    <details><summary>이설 전후 좌표 · WCS mm</summary>
      <p>공통 X {mm(x)} · 기존 경간 {mm(Math.abs(b0-a0))}</p>
      <p>A2 Y　{mm(a0)} → {mm(a1)}</p>
      <p>B2 Y　{mm(b0)} → {mm(b1)}</p>
    </details>
    {item.recorded?<p>승인 문서 확인 기록 있음 · 사용자 수동 확인</p>:
      <p className={base.notice}>구조 승인 보류 · 확인 기록 없음</p>}
  </div>;
}

export default function ColumnLinkCheck(){
  const [batches,list]=useState<Batch[]>([]),[id,select]=useState('');
  const [result,save]=useState<ColumnCheck[]>([]);
  const [info,show]=useState(''),[error,fail]=useState(''),[busy,setBusy]=useState(false);
  const [progress,update]=useState<number>();
  const task=useRef<AbortController|null>(null);
  useEffect(()=>()=>task.current?.abort(),[]);
  const current=batches.find(b=>b.id===id);
  function clear(){show('');fail('');save([]);update(undefined);}
  async function run(refresh:boolean){
    if(task.current||busy||(!refresh&&!current))return;
    const controller=new AbortController(),signal=controller.signal;
    task.current=controller;setBusy(true);clear();
    show(refresh?'ZYXCAD에서 열린 이설 사본을 찾습니다.':'선택한 사본의 모형 공간을 읽습니다.');
    if(refresh){list([]);select('');}
    try{
      const {cadDocuments,cadRevisionScan}=await import('@/lib/cad-client');
      signal.throwIfAborted();
      if(refresh){
        const found=groups(await cadDocuments(signal));
        signal.throwIfAborted();
        if(!found.length)throw new Error('ZYXCAD에서 06-20으로 만든 LV-LAB_Link 이설 사본을 여세요. 이름이 중복된 사본은 제외합니다.');
        list(found);select(found[0].id);show('이설 사본 '+found.length+'묶음을 찾았습니다.');
        return;
      }
      if(!current)return;
      const {verifyColumnCopies}=await import('@/lib/cad-column-check');
      const scans:CadScan[]=[];
      for(const [i,name] of current.names.entries()){
        signal.throwIfAborted();
        const label=(i+1)+' / '+current.names.length+' · '+name;
        show(label+' 읽는 중');
        const scan=await cadRevisionScan(name,signal,(done,total)=>{
          show(label+' · '+mm(done)+' / '+mm(total)+'개');
          if(total>0)update((i+done/total)/current.names.length);
        });
        signal.throwIfAborted();scans.push(scan);
      }
      const checked=verifyColumnCopies(scans);
      if(checked.length!==scans.length||checked.some(row=>!current.names.includes(row.name)))
        throw new Error('선택한 사본과 재대조 결과가 다릅니다. 열린 파일을 다시 확인하세요.');
      save(checked);show('평면·단면·상세 재대조 완료 · '+checked.length+'개 사본 · Y축 이동 및 경간 단위 mm');
    }catch(e){
      if(signal.aborted)show('이설 사본 읽기를 취소했습니다.');
      else{show('');fail(e instanceof Error?e.message:'도면 및 PC 연결 상태를 확인하세요.');}
    }finally{task.current=null;update(undefined);setBusy(false);}
  }
  return <section className={base.panel} id="column-link-check" aria-label="기둥 이설 사본 재대조">
    <div className={base.head}>
      <h3>06-20 기둥 이설 사본 재대조</h3>
      <button type="button" disabled={busy} onClick={()=>void run(true)}>열린 이설 사본 불러오기</button>
    </div>
    <p>평면 편집에서 06-7 구조자료를 대조한 뒤 06-20 기둥 이설에서 연동 검토 DWG를 생성하세요. ZYXCAD에 열린 A·B안은 같은 작업에서 만든 사본끼리 묶습니다. 한 안만 열어도 됩니다.</p>
    {!!batches.length&&<div className={base.picker}>
      <div className={s.listing}>
        <label>검토할 이설 사본
          <select aria-label="검토할 이설 사본" value={id} disabled={busy} onChange={e=>{clear();select(e.target.value);}}>
            {batches.map(b=><option key={b.id} value={b.id}>{b.label}{b.active?' · 현재 도면':''}</option>)}
          </select>
        </label>
        {current?.names.map(name=><small key={name}>{name}</small>)}
      </div>
      <div className={base.tools}>
        <button type="button" className="primary" disabled={busy||!current} onClick={()=>void run(false)}>평면·단면·상세 재대조</button>
      </div>
    </div>}
    {busy&&<div className={base.tools}>
      <progress className={s.loading} value={progress} max={1} aria-label="이설 사본 읽기"/>
      <button type="button" onClick={()=>task.current?.abort()}>읽기 취소</button>
    </div>}
    {info&&<p role="status">{info}</p>}
    {error&&<p role="alert" className={base.notice}>{error}</p>}
    {!!result.length&&<div className={s.options}>{result.map(row=><Card key={row.name} item={row}/>)}</div>}
    <p className={base.foot}>검토용 사본의 축 위치와 경간을 읽어 대조합니다. 파일을 변경하지 않으며 구조 안전성, 승인 문서의 효력, 시공 가능 여부는 별도 확인이 필요합니다.</p>
  </section>;
}
