'use client';

import {useMemo,useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import {describe,type Look} from '@/lib/facade-series';
import {costCsv,costLooks,estimate,exampleRates,measureLooks,rateKeys,rateLabels,rateUnit,sideLabel,validateRates,
  type Estimate,type Orientation,type Rates} from '@/lib/facade-cost';
import {rateReferences} from '@/lib/facade-sources';
import ExtensionBudget from './ExtensionBudget';
import css from './FacadeCost.module.css';

const money=(v:number)=>v.toLocaleString('ko-KR');
const quantity=(v:number)=>v.toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:4});
const signed=(n:number)=>(n>0?'+':'')+money(n);
const storage='lv-facade-rates-v1';
const message=(e:unknown)=>e instanceof Error?e.message:'외관 모델과 단가를 확인하세요.';
const fields=(r:Rates)=>Object.fromEntries(rateKeys.map(k=>[k,String(r[k])]));
const editable=(r:Record<string,string>)=>validateRates(Object.fromEntries(
  rateKeys.map(k=>[k,r[k].trim()===''?NaN:Number(r[k])])) as Rates);
function download(content:string){
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='LV-LAB_Facade_Cost.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function Breakdown({row,peer,base,rates}:{row:Estimate;peer:Estimate;base:number;rates:Rates}){
  const delta=(row.total-peer.total)*(row.plan==='B'?1:-1);
  const extra=(row.add-peer.add)*(row.plan==='B'?1:-1);
  const parts=[
    ['외장재',quantity(row.order)+' ㎡ × '+money(rates[row.finish])+'원',row.wallCost],
    ['창호 세트',quantity(row.windows)+' ㎡ × '+money(rates.window)+'원',row.windowCost],
    ['수직 루버',row.fins+'본 · '+quantity(row.finLength)+' m × '+money(rates.fin)+'원',row.finCost],
    ['기타·고정비',row.add.toFixed(3)+' ㎡ × '+money(rates.other)+'원 + '+money(rates.common)+'원',row.commonCost],
    ['간접비','직접비 × '+rates.overhead+'%',row.indirect],
    ['부가세','공급가액 × '+rates.vat+'%',row.tax]
  ] as const;
  return <div className={css.lineItems}>
    <h4>{row.plan}안　{row.name}</h4>
    <small>전체 외벽 {quantity(row.gross)} ㎡ = 마감선 둘레 {quantity(row.perimeter)} m × 층고 {quantity(row.height)} m</small>
    <small>창호 {row.count}곳 {quantity(row.windows)} ㎡를 빼면 {quantity(row.net)} ㎡입니다. 창 주위 네 면 {quantity(row.returns)} ㎡를 더해 마감 {quantity(row.clad)} ㎡를 산출했습니다.</small>
    <small>창틀 포함 면적으로 창호비를 계산합니다. 유리만의 면적 {quantity(row.glass)} ㎡는 참고값입니다.</small>
    <dl>{parts.map(([title,formula,value])=><div key={title}>
      <dt>{title}</dt><dd>{formula}</dd><dd>{money(value)}원</dd>
    </div>)}</dl>
    <div className={css.sum}><strong>합계　{money(row.total)}원</strong><span>최저가 대비 {signed(row.total-base)}원</span></div>
    <p>같은 외관의 B안 − A안　{extra>0?'+':''}{extra.toFixed(3)} ㎡　·　{signed(delta)}원</p>
  </div>;
}

type Props={study:BuildingStudy;pose:Orientation;look?:Look;preview?:(look:Look)=>void};
export default function FacadeCost({study,pose,look,preview}:Props){
  const [looks,change]=useState(costLooks);
  const [inputs,set]=useState(()=>fields(exampleRates));
  const [notice,notify]=useState(''),[choice,select]=useState('');
  const [unit,toggle]=useState(false);
  const {front,corner}=pose;
  const quantities=useMemo(()=>{
    try{return {items:measureLooks(study,{front,corner},looks)};}
    catch(e){return {error:message(e)};}
  },[study,front,corner,looks]);
  const calculation=useMemo(()=>{
    try{
      const rates=editable(inputs);
      return {rates,rows:quantities.items?estimate(quantities.items,rates):undefined};
    }catch(e){return {error:message(e)};}
  },[quantities,inputs]);
  const {rows,rates}=calculation;
  const min=rows&&Math.min(...rows.map(r=>r.total)),minUnit=rows&&Math.min(...rows.map(r=>r.perArea));
  const active=rows?.find(r=>r.key===choice)??rows?.find(r=>r.total===min);
  const pair=rows?.find(r=>r.finish===active?.finish&&r.plan!==active?.plan);
  const value=(r:Estimate)=>unit?r.perArea:r.total;
  const sorted=rows?.slice().sort((a,b)=>value(a)-value(b));
  const max=sorted?value(sorted[sorted.length-1]):1;
  const example=rateKeys.every(k=>Number(inputs[k])===exampleRates[k]);
  const placement=sideLabel(pose);
  function memory(save:boolean){
    try{
      if(save){
        const values=editable(inputs);
        localStorage.setItem(storage,JSON.stringify(values));notify('이 브라우저에 단가와 비율을 저장했습니다.');
      }else{
        const text=localStorage.getItem(storage);
        if(!text)throw new Error('저장한 단가가 없습니다.');
        set(fields(validateRates(JSON.parse(text))));notify('저장한 단가와 비율로 계산했습니다.');
      }
    }catch(e){notify(message(e));}
  }
  return <><section className={css.cost} aria-label="외관 공사비와 경제성 비교">
    <h3>05-5　외관 공사비와 경제성 비교</h3>
    <p>{study.count+1}층 전체 둘레의 외장재를 산출합니다. 창호는 05-4와 같은 면에만 배치합니다. 사진이나 AI 실사를 만들지 않아도 계산됩니다.</p>
    <div className={css.context}><b>창호 {placement}</b><span>총 {looks.length}종 × 수정안 A·B</span>
      {look&&<button type="button" onClick={()=>{
        change(looks.map(item=>item.finish===look.finish?look:item));
        select(String(looks.findIndex(item=>item.finish===look.finish)+1)+'A');
      }}>05-4 선택 적용 · {describe(look)}</button>}
      {looks!==costLooks&&<button type="button" onClick={()=>{change(costLooks);select('');}}>기본 4종으로 복원</button>}
    </div>
    <div className={css.caution}>
      <strong>{example?'예시 단가':'단가·조건 수정됨'} · {rates?.common||rates?.other?'입력한 추가 공사 포함':'외관 공사만 포함'}</strong>
      <small>공개 단가는 시점과 포함 공정이 서로 다릅니다. 현장 견적을 같은 조건으로 맞춘 뒤 비교하세요. 구조 보강·골조·지붕·설비·내부 마감·철거·비계·양중 등은 기본값에서 제외했습니다.</small>
    </div>
    <details className={css.rates}>
      <summary>단가·할증·공사 범위 조정</summary>
      <p>시공비 포함, 부가세 제외 단가를 입력하세요. 외장재 할증은 마감 수량에만 적용합니다. 단가에 손실분이 포함돼 있으면 0%로 두세요.</p>
      <div className={css.fields}>{rateKeys.map(k=><label key={k}>{rateLabels[k]} ({rateUnit(k)})
        <input type="number" inputMode="decimal" value={inputs[k]} step={rateUnit(k)==='%'?.01:1} min={0}
          onChange={e=>{set({...inputs,[k]:e.target.value});notify('');}}/>
      </label>)}</div>
      <small>기타 공사 단가는 각 안의 증축면적에 곱합니다. 고정비는 안마다 한 번 더합니다. 간접비는 두 항목을 포함한 직접비에, 부가세는 간접비를 더한 금액에 적용합니다.</small>
      <div className={css.actions}>
        <button type="button" disabled={!rates} onClick={()=>memory(true)}>이 기기에 단가 저장</button>
        <button type="button" onClick={()=>memory(false)}>저장 단가 불러오기</button>
        <button type="button" onClick={()=>{set(fields(exampleRates));notify('예시 단가로 복원했습니다.');}}>예시 단가 복원</button>
      </div>
      {notice&&<small role="status">{notice}</small>}
    </details>
    {(quantities.error||calculation.error)&&<p role="alert">{quantities.error||calculation.error}</p>}
    {sorted&&rows&&rates&&active&&pair&&min!==undefined&&<>
      <div className={css.actions}>
        <button type="button" aria-pressed={!unit} onClick={()=>toggle(false)}>합계순</button>
        <button type="button" aria-pressed={unit} onClick={()=>toggle(true)}>증축 ㎡당 단가순</button>
        <button type="button" className={css.export} onClick={()=>download(costCsv(rows,rates,pose))}>8개 안 물량·공사비 CSV 저장</button>
      </div>
      <div className={css.summary} aria-live="polite">
        <small>{unit?'증축면적 ㎡당 최저':'합계 최저'} · 부가세 {rates.vat}% 적용</small>
        <strong>{money(value(sorted[0]))}{unit?'원/㎡':'원'}</strong>
        <span>{sorted.filter(r=>value(r)===value(sorted[0])).map(r=>r.plan+'안 '+r.name).join(' / ')}</span>
      </div>
      <small>마감은 할증 전 수량입니다. 창호에는 창틀이 포함됩니다. 막대 길이는 선택한 정렬 기준의 최댓값 대비 비율입니다.</small>
      <div className={css.scroll} tabIndex={0} role="region" aria-label="외관별 물량 및 금액 표">
        <table><thead><tr><th>수정안 · 디자인</th><th>마감 ㎡</th><th>창호 ㎡</th><th>루버 m</th><th>합계 원</th><th>원/증축㎡</th></tr></thead>
        <tbody>{sorted.map(r=><tr key={r.key} className={active.key===r.key?css.selected:undefined}>
          <th scope="row"><button type="button" aria-pressed={active.key===r.key} onClick={()=>select(r.key)}>{r.plan}안　{r.name}</button>
            <span className={css.bar}><span style={{width:(100*value(r)/Math.max(1,max))+'%'}}/></span></th>
          <td>{quantity(r.clad)}</td><td>{quantity(r.windows)}</td><td>{r.fins?quantity(r.finLength):'—'}</td>
          <td className={r.total===min?css.low:undefined}>{money(r.total)}</td>
          <td className={r.perArea===minUnit?css.low:undefined}>{money(r.perArea)}</td>
        </tr>)}</tbody></table>
      </div>
      <small>디자인 이름을 선택하면 산출식과 A·B 차액을 확인할 수 있습니다. 원/증축㎡는 합계를 증축면적으로 나눈 값입니다.</small>
      <Breakdown row={active} peer={pair} rates={rates} base={min}/>
      {preview&&<button className={css.preview} type="button" onClick={()=>preview(active)}>선택한 디자인을 05-4에서 보기</button>}
    </>}
    <details className={css.rates}>
      <summary>산출 기준과 예시 단가 출처</summary>
      <p>증축층 외벽은 수평 상단을 가정합니다. 창의 상하좌우 마감은 실제 모델의 안쪽 깊이를 적용하며 루버는 날개 수와 길이로 계산합니다. 지붕 경사, 난간, 모서리 철물, 후레싱 및 별도 상세는 제외합니다. 물량은 소수 넷째 자리까지 표시하며 공종별 금액은 원 단위로 반올림합니다.</p>
      {rateReferences.map(ref=><p key={ref.url}><a href={ref.url} target="_blank" rel="noreferrer">{ref.name} ↗</a>　{ref.note}</p>)}
    </details>
  </section>
    <ExtensionBudget study={study} rows={rows} rates={rates} pose={pose} looks={looks}/>
  </>;
}
