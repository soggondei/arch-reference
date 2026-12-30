'use client';

import { useMemo, useState } from 'react';
import type { CadChoice, CadScan } from '@/lib/cad-client';
import { cadDuplicates } from '@/lib/cad-duplicates';
import { classify, roles, type Entry, type Role } from '@/lib/cad-metrics';
import CadBuildingAreas from './CadBuildingAreas';
import CadBounds from './CadBounds';
import s from './CadAreas.module.css';

type Props = {
  scan: CadScan;
  onApply: (choice: CadChoice) => void;
  onInvalidate: () => void;
  disabled: boolean;
  applied: boolean;
};
type Shape = CadScan['shapes'][number];
type Sign = 1 | -1;
const types = {polyline:'닫힌 폴리선',circle:'원',ellipse:'타원',hatch:'해치',region:'영역'};
const units = [
  {id:4, label:'밀리미터 (mm)', m:0.001},
  {id:5, label:'센티미터 (cm)', m:0.01},
  {id:6, label:'미터 (m)', m:1},
  {id:1, label:'인치 (in)', m:0.0254},
  {id:2, label:'피트 (ft)', m:0.3048},
];
const pageSize = 8;
const decimal = new Intl.NumberFormat('en-US',{useGrouping:false, maximumFractionDigits:4});
const display = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:4});
const time = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});
function areaText(m2:number) {
  if (!Number.isFinite(m2)) return '환산 불가';
  if (m2 && Math.abs(m2) < 0.00005) return m2<0?'−0.0001 ㎡ 초과, 0 ㎡ 미만':'0.0001 ㎡ 미만';
  return display.format(m2)+' ㎡';
}

// Sum the native values before converting and rounding so that many small
// objects do not lose precision at four decimal places.
function sum(values:number[]) {
  let total = 0, adjustment = 0;
  for (const value of values) {
    const next = total + value;
    adjustment += Math.abs(total)>=Math.abs(value) ? (total-next)+value : (value-next)+total;
    total = next;
  }
  return total+adjustment;
}

export default function CadAreas(props:Props) {
  return <AreaSelection key={props.scan.name+'|'+props.scan.readAt} {...props}/>;
}

function AreaSelection({scan, onApply, onInvalidate, applied, disabled}:Props) {
  const duplicates=useMemo(()=>cadDuplicates(scan),[scan]);
  const [restore,setRestore]=useState(false);
  const shapes=useMemo(()=>{
    if(restore||!duplicates.length)return scan.shapes;
    const skip=new Set(duplicates.map(d=>d.handle));
    return scan.shapes.filter(o=>!skip.has(o.handle));
  },[scan,duplicates,restore]);
  const automatic=useMemo(()=>classify(scan,shapes),[scan,shapes]);
  const [edits,setEdits]=useState(new Map<string,Entry>());
  const rows=useMemo(()=>automatic.map(row=>({...row,...edits.get(row.shape.handle)})),[automatic,edits]);
  const byHandle=useMemo(()=>new Map(rows.map(row=>[row.shape.handle,row])),[rows]);
  const [classifiedOnly,setClassifiedOnly]=useState(false);
  const [checked,setChecked]=useState(false);
  const audit=useMemo(()=>['중복 판별 '+duplicates.length+'개 · '+(restore?'모두 복원':'자동 제외'),
    ...duplicates.map(d=>'#'+d.handle+' → #'+d.kept+' · '+d.reason)],[duplicates,restore]);
  const suggested = units.find(u=>u.id===scan.units);
  const [unit,setUnit] = useState(suggested?String(suggested.id):'');
  const [custom,setCustom] = useState('');
  const [scaleChecked,setScaleChecked] = useState(false);
  const [scopeChecked,setScopeChecked] = useState(false);
  const [signs,setSigns] = useState(new Map<string,Sign>());
  const [layer,setLayer] = useState('');
  const [kind,setKind] = useState('');
  const [search,setSearch] = useState('');
  const [selectedOnly,setSelectedOnly] = useState(false);
  const [offset,setOffset] = useState(0);
  const [focus,setFocus] = useState('');
  const meters = unit==='custom'
    ? (/^(?:\d{1,7}(?:\.\d{1,12})?|\.\d{1,12})$/.test(custom.trim()) ? Number(custom) : 0)
    : units.find(u=>u.id===Number(unit))?.m??0;
  const factor = meters*meters;
  const partial = scan.failed>0 || scan.omitted>0;
  const scope = scan.scope==='model'?'모형 공간':'선택 객체';
  const stamp = time.format(new Date(scan.readAt))+' KST';
  const stats = '열린 도형 '+scan.skippedOpen+'개 제외 · 읽기 실패 '+scan.failed+'개 · 기타 제외 '+scan.omitted+'개';
  const grouped = useMemo(()=>{
    const layers = new Map<string,Shape[]>();
    for (const shape of shapes) {
      const group = layers.get(shape.layer);
      if(group) group.push(shape);
      else layers.set(shape.layer,[shape]);
    }
    return Array.from(layers,([name,items])=>({name,items,raw:sum(items.map(item=>item.area))}))
      .sort((a,b)=>b.items.length-a.items.length || a.name.localeCompare(b.name,'ko'));
  },[shapes]);
  const chosen = useMemo(()=>shapes.filter(o=>signs.has(o.handle)),[shapes,signs]);
  const collisions = useMemo(()=>{
    const first = new Map<string,string>(), matches:string[]=[];
    for(const o of chosen) {
      if(!o.bounds) continue;
      const range = o.bounds.join(',');
      const previous = first.get(range);
      if(previous) matches.push('#'+previous+' / #'+o.handle);
      else first.set(range,o.handle);
    }
    return matches;
  },[chosen]);
  const plus = chosen.filter(o=>signs.get(o.handle)===1);
  const minus = chosen.filter(o=>signs.get(o.handle)===-1);
  const net = sum(chosen.map(o=>o.area*signs.get(o.handle)!))*factor;
  const value = decimal.format(net);
  const valid = factor>0 && Number(value)>0 && Number(value)<1e10 && Number.isFinite(net);
  const selectedLayer = grouped.find(g=>g.name===layer);
  const query = search.trim().toUpperCase().replace(/^#/,'');
  const filtered = useMemo(()=>(selectedLayer?.items??shapes).filter(o=>
    (!kind||kind===o.type) && (!selectedOnly||signs.has(o.handle)) && (!classifiedOnly||byHandle.get(o.handle)?.role!=='ignore') &&
    (!query || o.handle.toUpperCase().includes(query) || o.layer.toUpperCase().includes(query))),
    [selectedLayer,shapes,kind,selectedOnly,signs,query,classifiedOnly,byHandle]);
  const start = Math.min(offset,Math.max(0,Math.ceil(filtered.length/pageSize)-1)*pageSize);
  const showArea = (raw:number)=>factor?areaText(raw*factor):raw+' 단위²';
  const bulk = !selectedOnly && (selectedLayer || scan.scope==='selection') && filtered.length>1;
  function locate(handle:string) {
    if(disabled) return;
    setFocus(handle);
    const i=filtered.findIndex(o=>o.handle===handle);
    if(i>=0) setOffset(Math.floor(i/pageSize)*pageSize);
  }

  function reset(scale=false) {
    if (applied) onInvalidate();
    setChecked(false);
    setScopeChecked(false);
    if (scale) setScaleChecked(false);
  }
  function edit(items:Shape[],change:Partial<Entry>){
    const next=new Map(edits);
    for(const o of items){
      const row=byHandle.get(o.handle)!;
      next.set(o.handle,{role:row.role,floor:row.floor,...change,reason:'담당자 지정'});
    }
    reset();setEdits(next);
  }
  function toggleCopies(){
    reset(); setRestore(!restore); setSigns(new Map());setEdits(new Map());
    setOffset(0);setFocus('');setSelectedOnly(false);setClassifiedOnly(false);
  }
  function mark(items:Shape[], sign:Sign|0) {
    const next = new Map(signs);
    for (const item of items) {
      if(sign) next.set(item.handle,sign);
      else next.delete(item.handle);
    }
    reset(); setSigns(next);
  }
  function choice(): CadChoice {
    const count = '포함 '+plus.length+'개 · 공제 '+minus.length+'개';
    const scale = '도면 1단위 = '+meters+' m';
    const text = '레이어 '+new Set(chosen.map(o=>o.layer)).size+'개 · '+
      chosen.slice(0,2).map(o=>(signs.get(o.handle)===1?'+':'−')+'#'+o.handle).join(' ')+
      (chosen.length>2?' 외 '+(chosen.length-2)+'개':'');
    const source = 'ZYXCAD · '+scope+' · '+stamp+' · '+count+' · '+scale+(partial?' · 일부 결과':'');
    return {value,source,text,details:[
      'DWG 산출 내역 · '+scan.name+' · '+scope+' · '+stamp,
      'INSUNITS '+(scan.units??'미확인')+' · '+scale+' · 면적 환산 계수 '+factor,
      '조회 대상 '+scan.total+'개 · 면적 후보 '+shapes.length+'개 · '+stats,
      ...audit,
      ...(collisions.length?['주의 · XY 위치 범위가 같은 도형 '+collisions.length+'쌍, 원본에서 중복 여부 확인 필요']:[]),
      ...chosen.map(o=>[
        signs.get(o.handle)===1?'+ 포함':'− 공제', o.layer, '#'+o.handle, types[o.type],
        '원면적 '+o.area+' 단위²', (o.area*factor)+' ㎡',
      ].join(' · ')),
      count+' · 최종 면적 '+value+' ㎡ (합산 후 소수점 넷째 자리까지 반올림)',
    ]};
  }
  function download() {
    if(disabled||!valid||!scaleChecked) return;
    const content=['LV LAB  /  선택 면적 산출표','선택 도형의 면적 합계입니다. 연면적 산정 범위와 중복은 별도로 확인하세요.','',...choice().details].join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF'+content],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=url; a.download='선택면적산출표_'+scan.readAt.slice(0,10)+'.txt'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function apply() {
    if (disabled || !valid || !scopeChecked || !scaleChecked || applied) return;
    onApply(choice());
  }

  return <fieldset className={s.wrap} disabled={disabled}>
    <legend>건축 면적 검토</legend>
    <div>
      <strong>{scope} {scan.total.toLocaleString('ko-KR')}개 중 면적 후보 {shapes.length.toLocaleString('ko-KR')}개</strong>
      <p>{stamp} · {stats}</p>
      <div className={s.bar}>
        <strong>원본 {scan.shapes.length}개 · 중복 {restore?'복원':'자동 제외'} {duplicates.length}개 · 검토 {shapes.length}개</strong>
        {!!duplicates.length&&<button type="button" onClick={toggleCopies}>{restore?'중복 다시 제외':'중복 도형 복원'}</button>}
      </div>
      <details><summary>중복 판별 근거와 범위</summary>
        <p>같은 레이어에서 검증된 평면 직선 폐합선의 경로 또는 원의 중심과 반지름을 비교합니다. 같은 층의 복사 뷰는 기둥 규격·수량, 배열과 표제의 이동이 일치할 때만 제외합니다. 복원하거나 다시 제외하면 선택과 수동 분류가 초기화됩니다.</p>
        <p>해치는 같은 레이어와 평면의 직사각형 전체를 채울 때만 외곽선과 중복으로 봅니다. 면적이나 외접 범위만 같으면 유지합니다. 원본 DWG는 변경되지 않습니다.</p>
        <p>정밀 비교 가능한 경계 {scan.shapes.filter(o=>o.ring||o.circle).length}개 / {scan.shapes.length}개</p>
        {duplicates.slice(0,60).map((d,i)=><p key={d.handle}>{audit[i+1]}</p>)}
        {duplicates.length>60&&<p>전체 목록은 검토표에 포함됩니다.</p>}
      </details>
      {shapes.length>0&&shapes.every(o=>o.type==='hatch')&&
        <p className={s.warn}>면적 후보가 모두 해치입니다. 표의 음영이나 강조 표시도 면적을 가지므로 도면에서 실제 경계인지 확인하세요.</p>}
      {partial&&<p className={s.warn} role="alert">일부 객체를 읽지 못했습니다. 누락된 경계를 확인하거나 필요한 도형만 선택해서 다시 읽으세요.</p>}
    </div>
    <CadBuildingAreas scan={scan} rows={rows} audit={audit} factor={factor} meters={meters} scaleChecked={scaleChecked}
      checked={checked} confirm={setChecked} applied={applied} invalidate={reset} apply={onApply} />
    {!shapes.length ? <p>면적을 읽을 수 있는 닫힌 도형이 없습니다. 모형 공간에서 경계를 확인하세요.</p> : <>
      <div className={s.scale}>
        <div className={s.fields}>
          <label>도면 길이 단위
            <select value={unit} onChange={e=>{reset(true);setUnit(e.target.value);}}>
              <option value="">단위 선택</option>
              {units.map(u=><option key={u.id} value={u.id}>{u.label}{suggested===u?' · 도면 설정':''}</option>)}
              <option value="custom">실제 길이 직접 입력</option>
            </select>
          </label>
          {unit==='custom'&&<label>도면 1단위의 실제 길이 (m)
            <input inputMode="decimal" value={custom} maxLength={20} placeholder="0.001"
              onChange={e=>{reset(true);setCustom(e.target.value);}}/>
          </label>}
        </div>
        <p>INSUNITS {scan.units??'미확인'} · {suggested?.label??'직접 확인 필요'}. 도면 설정과 실제 축척이 다를 수 있습니다.</p>
        {unit==='custom'&&!factor&&<p className={s.warn}>0보다 큰 길이를 소수로 입력하세요.</p>}
        <label className={s.check}><input type="checkbox" checked={scaleChecked} disabled={!factor}
          onChange={e=>{reset();setScaleChecked(e.target.checked);}}/>
          {meters?'도면 1단위가 실제 '+meters+' m임을 치수와 대조했습니다.':'길이 단위와 실제 축척 확인'}</label>
      </div>
      <div className={s.list}>
        <div className={s.bar}><strong>도형 분류 및 선택 면적 산출</strong>
          {!!edits.size&&<button type="button" onClick={()=>{reset();setEdits(new Map());}}>자동 분류로 복원</button>}
        </div>
        <p>분류와 층을 바꾸면 위의 도형 산출값이 갱신됩니다. 아래 + 포함과 − 공제는 별도 수동 합계에만 적용됩니다.</p>
        <label>레이어별 면적 후보
          <select value={layer} onChange={e=>{setLayer(e.target.value);setOffset(0);}}>
            <option value="">전체 레이어 {grouped.length}개</option>
            {grouped.map(g=><option key={g.name} value={g.name}>{g.name} · {g.items.length}개 · {showArea(g.raw)}</option>)}
          </select>
        </label>
        <div className={s.fields}>
          <select aria-label="도형 종류" value={kind} onChange={e=>{setKind(e.target.value);setOffset(0);}}>
            <option value="">모든 도형</option>
            {Object.entries(types).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
          <input type="search" aria-label="레이어 또는 핸들 검색" placeholder="레이어 또는 #핸들" value={search} maxLength={160}
            onChange={e=>{setSearch(e.target.value);setOffset(0);}}/>
        </div>
        <div className={s.bar}>
          <label className={s.check}><input type="checkbox" checked={classifiedOnly} onChange={e=>{setClassifiedOnly(e.target.checked);setOffset(0);}}/>분류·확인 대상만</label>
          <label className={s.check}><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setOffset(0);}}/>산출에 쓴 도형만</label>
          <span>{filtered.length?start+1:0}–{Math.min(start+pageSize,filtered.length)} / {filtered.length}개</span>
        </div>
        <CadBounds items={filtered} signs={signs} disabled={disabled} focus={focus} locate={locate}/>
        {bulk&&<div className={s.bar}>
          <label>검색 결과 {filtered.length}개 일괄 분류<select value="" onChange={e=>edit(filtered,{role:e.target.value as Role})}>
            <option value="" disabled>분류 선택</option>
            {Object.entries(roles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select></label>
          <button type="button" onClick={()=>mark(filtered,1)}>검색 결과 {filtered.length}개 모두 포함</button>
          <button type="button" onClick={()=>mark(filtered,0)}>검색 결과 해제</button>
        </div>}
        {!filtered.length&&<p>조건에 맞는 도형이 없습니다.</p>}
        {filtered.slice(start,start+pageSize).map(o=>{
          const sign = signs.get(o.handle);
          const row=byHandle.get(o.handle)!;
          return <div key={o.handle} className={s.row} data-sign={sign} data-focus={focus===o.handle}>
            <div>
              <strong>{showArea(o.area)}</strong> <span>{types[o.type]}</span>
              {!!factor&&<p>CAD 원면적 {display.format(o.area)} 단위²{!scaleChecked?' · 환산값은 단위 확인 전입니다.':''}</p>}
              <p>{o.layer} · {o.bounds?<button type="button" className={s.handle}
                aria-label={'#'+o.handle+' 위치 표시'} aria-pressed={focus===o.handle}
                onClick={()=>locate(focus===o.handle?'':o.handle)}>#{o.handle}</button>:'#'+o.handle}</p>
            </div>
            <div className={s.assigned}>
              <select aria-label={'#'+o.handle+' 건축 면적 분류'} value={row.role}
                onChange={e=>edit([o],{role:e.target.value as Role})}>
                {Object.entries(roles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
              </select>
              {['count','noFar','far'].includes(row.role)&&<input aria-label={'#'+o.handle+' 층'} value={row.floor} maxLength={20}
                placeholder={row.role==='far'?'층 또는 전체':'층 입력 (1F, B1F)'} onChange={e=>edit([o],{floor:e.target.value})}/>}
              {row.role!=='ignore'&&<p>{row.reason}</p>}
            </div>
            <div className={s.picks} role="group" aria-label={o.layer+' #'+o.handle+' 면적 처리'}>
              <button type="button" aria-pressed={sign===1} onClick={()=>mark([o],sign===1?0:1)}>+ 포함</button>
              <button type="button" aria-pressed={sign===-1} onClick={()=>mark([o],sign===-1?0:-1)}>− 공제</button>
            </div>
          </div>;
        })}
        {filtered.length>pageSize&&<div className={s.bar}>
          <button type="button" disabled={!start} onClick={()=>setOffset(start-pageSize)}>이전</button>
          <span>{1+start/pageSize} / {Math.ceil(filtered.length/pageSize)}</span>
          <button type="button" disabled={start+pageSize>=filtered.length} onClick={()=>setOffset(start+pageSize)}>다음</button>
        </div>}
      </div>
      <div className={s.summary} aria-live="polite">
        <div className={s.bar}><span>포함 {plus.length}개</span><b>{showArea(sum(plus.map(o=>o.area)))}</b></div>
        <div className={s.bar}><span>공제 {minus.length}개</span><b>{showArea(sum(minus.map(o=>o.area)))}</b></div>
        <div className={s.net}><b>{scaleChecked?'산출 면적':'단위 확인 전'}</b><strong>{chosen.length&&factor?areaText(net):'—'}</strong></div>
        {chosen.length>0&&factor>0&&!valid&&<p className={s.warn}>공제 후 값이 양수이고 정수부 10자리, 소수부 4자리 범위여야 합니다.</p>}
        {!!collisions.length&&<p className={s.warn}>XY 위치 범위가 같은 도형이 있습니다. {collisions[0]}{collisions.length>1?' 외 '+(collisions.length-1)+'쌍':''}의 중복 여부를 원본에서 확인하세요.</p>}
        <p>모든 페이지의 선택을 단순 합산합니다. 부분 중첩, 해치와 외곽선의 중복, 이미 빠진 개구부의 이중 공제에 유의하세요.</p>
        <div className={s.bar}>
          <button type="button" disabled={!valid||!scaleChecked} onClick={download}>선택 면적 산출표 받기</button>
          <span>실·구역별 산출에도 사용 · TXT</span>
        </div>
      </div>
      <label className={s.check}><input type="checkbox" checked={scopeChecked} disabled={!valid||!scaleChecked}
        onChange={e=>{if(applied)onInvalidate();setScopeChecked(e.target.checked);}}/>
        {partial?'누락 항목과 ':''}대상 층, 중복과 공제 범위를 확인해 선택한 도형을 연면적 대조에 사용합니다.</label>
      <div className={s.bar}>
        <button type="button" className={s.apply} disabled={!valid||!scopeChecked||!scaleChecked||applied} onClick={apply}>
          {applied?'도면 연면적에 반영됨':'산출값을 도면 연면적에 반영'}</button>
        <button type="button" disabled={!chosen.length} onClick={()=>{mark(chosen,0);setSelectedOnly(false);setOffset(0);}}>전체 선택 해제</button>
      </div>
    </>}
  </fieldset>;
}
