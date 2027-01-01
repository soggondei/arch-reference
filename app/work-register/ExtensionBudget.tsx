'use client';

import {useState} from 'react';
import type {BuildingStudy} from '@/lib/building-study';
import {sideLabel,type Estimate,type Rates,type Orientation} from '@/lib/facade-cost';
import {budgetCsv,budgetKeys,budgetLabels,budgetStep,budgetUnit,budgetDefaults,budgetLink,budgetRisk,budgetScope,
  extensionBudget,budgetSummary,validateBudget,type Budget,type BudgetRow} from '@/lib/extension-budget';
import {budgetSources} from '@/lib/budget-sources';
import type {Look} from '@/lib/facade-series';
import CadEdit from './CadEdit';
import css from './FacadeCost.module.css';
import sheet from './ExtensionBudget.module.css';

const num=(x:number)=>x.toLocaleString('ko-KR',{maximumFractionDigits:6});
const delta=(x:number)=>(x>0?'+':'')+num(x);
const storage='lv-extension-budget-v1';
const errorText=(e:unknown)=>e instanceof Error?e.message:'단가와 물량을 확인하세요.';
const fields=(p:Budget)=>Object.fromEntries(budgetKeys.map(k=>[k,String(p[k])]));
const parse=(s:Record<string,string>)=>validateBudget(Object.fromEntries(
  budgetKeys.map(k=>[k,s[k].trim()===''?NaN:Number(s[k])])) as Budget);
type Props={study:BuildingStudy;rows?:Estimate[];rates?:Rates;pose:Orientation;looks:Look[]};

function calculate({study,rows,rates}:Props,values:Record<string,string>){
  if(!rows||!rates)return {error:'05-5에서 외관 물량과 단가를 먼저 확인하세요.'};
  try{
    const params=parse(values);
    const results=extensionBudget(study,rows,rates,params);
    return {params,results};
  }catch(e){return {error:errorText(e)};}
}
function saveCsv(rows:BudgetRow[],params:Budget,pose:Orientation){
  const blob=new Blob([budgetCsv(rows,params,pose)],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='LV-LAB_Total_Cost.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function Statement({a,b,p}:{a:BudgetRow;b:BudgetRow;p:Budget}){
  const diff=b.add-a.add;
  return <>
    <div className={sheet.billTitle}>
      <h4>{a.name}　·　공종별 내역서</h4>
      <span>B안 − A안　{delta(diff)} ㎡　{delta(b.total-a.total)}원</span>
    </div>
    <div className={sheet.figures}>
      {[a,b].map(r=><div key={r.key}>
        <b>{r.plan}안　{num(r.total)}원</b>
        <small>증축 {num(r.add)}㎡　·　지붕 수평 {num(r.roofPlan)}㎡</small>
        <small>철골 {num(r.steelKg)}kg　·　지붕 시공 {num(r.roofArea)}㎡</small>
      </div>)}
    </div>
    <div className={css.scroll+' '+sheet.bill} tabIndex={0} role="region" aria-label="A안과 B안의 공종별 개략공사비 내역서">
      <table><thead><tr><th>공종 · 산출 기준</th><th>단위</th><th>단가 원</th><th>A 수량</th><th>B 수량</th>
        <th>A 금액 원</th><th>B 금액 원</th><th>B − A 원</th></tr></thead>
        <tbody>{a.lines.map((l,i)=>{
          const peer=b.lines[i];
          return <tr key={l.id}>
            <th scope="row">{l.label}<small>{l.basis===peer.basis?l.basis:'A '+l.basis+' / B '+peer.basis}</small></th>
            <td>{l.unit}</td><td>{num(l.price)}</td>
            <td>{num(l.qty)}</td><td>{num(peer.qty)}</td>
            <td>{num(l.amount)}</td><td>{num(peer.amount)}</td><td>{delta(peer.amount-l.amount)}</td>
          </tr>;
        })}</tbody>
        <tfoot>{budgetSummary(p).map(([k,label])=><tr key={k} className={k==='total'?sheet.grand:undefined}>
          <th scope="row" colSpan={5}>{label}</th><td>{num(a[k])}</td><td>{num(b[k])}</td>
          <td>{delta(b[k]-a[k])}</td>
        </tr>)}</tfoot>
      </table>
    </div>
    <small>각 공종은 수량 × 단가를 원 단위로 반올림합니다. 직접비에 간접비를 더한 뒤 예비비를 적용하고, 이 합계에 부가세를 한 번 적용합니다. 수량은 소수 여섯째 자리까지 표시합니다.</small>
  </>;
}
function Comparison({rows,params,pose}:{rows:BudgetRow[];params:Budget;pose:Orientation}){
  const [choice,select]=useState('');
  const pairs=rows.filter(r=>r.plan==='A').map(a=>({a,b:rows.find(r=>r.plan==='B'&&r.name===a.name)!}));
  const min=Math.min(...rows.map(r=>r.total)),unit=Math.min(...rows.map(r=>r.perArea));
  const selected=pairs.find(x=>x.a.key===choice)??pairs.find(x=>Math.min(x.a.total,x.b.total)===min)!;
  const winners=(key:'total'|'perArea',value:number)=>rows.filter(r=>r[key]===value).map(r=>r.plan+'안 '+r.name).join(' / ');
  return <>
    <div className={sheet.figures} aria-live="polite">
      <div className={css.summary}><small>총공사비 최저 · 부가세 {params.vat}% 적용</small>
        <strong>{num(min)}원</strong><span>{winners('total',min)}</span></div>
      <div className={css.summary}><small>증축면적 ㎡당 최저</small>
        <strong>{num(unit)}원/㎡</strong><span>{winners('perArea',unit)}</span></div>
    </div>
    <div className={css.actions}><small>외관을 선택하면 아래 내역서가 바뀝니다. 금액 단위는 원입니다.</small>
      <button className={css.export} type="button" onClick={()=>saveCsv(rows,params,pose)}>8개 안 전체 내역서 CSV 저장</button></div>
    <div className={css.scroll} tabIndex={0} role="region" aria-label="외관별 증축 총공사비 비교">
      <table><thead><tr><th>외관 · 창호</th><th>A 총액</th><th>B 총액</th><th>B − A</th><th>A 원/㎡</th><th>B 원/㎡</th></tr></thead>
        <tbody>{pairs.map(({a,b})=><tr key={a.key} className={a===selected.a?css.selected:undefined}>
          <th scope="row"><button type="button" aria-pressed={a===selected.a} onClick={()=>select(a.key)}>{a.name}</button></th>
          <td className={a.total===min?css.low:undefined}>{num(a.total)}</td>
          <td className={b.total===min?css.low:undefined}>{num(b.total)}</td><td>{delta(b.total-a.total)}</td>
          <td className={a.perArea===unit?css.low:undefined}>{num(a.perArea)}</td>
          <td className={b.perArea===unit?css.low:undefined}>{num(b.perArea)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <Statement {...selected} p={params}/>
  </>;
}

export default function ExtensionBudget(props:Props){
  const [values,set]=useState(()=>fields(budgetDefaults));
  const [notice,notify]=useState('');
  const {params,results,error}=calculate(props,values);
  function remember(save:boolean){
    try{
      if(save){
        const {steelA,steelB,...common}=parse(values);
        localStorage.setItem(storage,JSON.stringify(common));
        notify('05-6 공통값을 이 기기에 저장했습니다.'+(steelA||steelB?' 안별 철골 지정량은 저장하지 않습니다.':''));
      }else{
        const text=localStorage.getItem(storage);
        if(!text)throw new Error('저장한 05-6 값이 없습니다.');
        set(fields(validateBudget({...JSON.parse(text),steelA:0,steelB:0})));
        notify('저장한 05-6 공통값을 적용하고 철골 중량을 자동 환산했습니다.');
      }
    }catch(e){notify(errorText(e));}
  }
  return <><section id="extension-budget" className={css.cost} aria-label="증축 전체 개략공사비">
    <h3>05-6　증축 전체 개략공사비</h3>
    <p>{props.study.count+1}층 수정안 A·B와 외관 4종을 조합해 공종별로 비교합니다. 창호는 {sideLabel(props.pose)} 기준입니다.</p>
    <div className={css.caution}>
      <strong>예산 검토용 · 현장 견적 확인 필요{params&&!params.reinforce?' · 기존 구조 보강비 미반영':''}</strong>
      <small>{budgetScope} {budgetRisk}</small>
    </div>
    <details className={css.rates}>
      <summary>철골량·지붕 경사·공종별 단가와 비율 조정</summary>
      <p>{budgetLink} 05-6 단가는 시공비 포함, 부가세 제외 기준입니다.</p>
      <p>철골 지정량이 0인 안은 지붕 수평면적에 철골 가정량을 곱합니다. 부재표가 있으면 해당 안의 총 kg을 입력하세요. 지붕 경사 10%는 수평 10에 높이 1을 뜻합니다.</p>
      <div className={css.fields}>{budgetKeys.map(k=><label key={k}>{budgetLabels[k]} ({budgetUnit(k)})
        <input type="number" inputMode="decimal" value={values[k]} min={0} step={budgetStep(k)}
          onChange={e=>{set({...values,[k]:e.target.value});notify('');}}/>
      </label>)}</div>
      <div className={css.actions}>
        <button type="button" onClick={()=>remember(true)} disabled={!params}>05-6 공통값 저장</button>
        <button type="button" onClick={()=>remember(false)}>05-6 공통값 불러오기</button>
        <button type="button" onClick={()=>{set(fields(budgetDefaults));notify('05-6 예시값으로 복원했습니다.');}}>05-6 예시값 복원</button>
      </div>
      <small>이 기기에만 저장합니다. 공통값을 불러오면 A·B 철골 지정량은 0으로 초기화됩니다. 외관 단가는 05-5에서 관리합니다.</small>
      {notice&&<small role="status">{notice}</small>}
    </details>
    {error&&<p role="alert">{error}</p>}
    {results&&params&&<>
      <small>지붕 물매 {params.slope}%　·　철골 {params.intensity}kg/수평㎡ 가정{(params.steelA||params.steelB)?' (지정량 우선)':''}　·　간접비 {params.overhead}%　·　예비비 {params.reserve}%　·　부가세 {params.vat}%</small>
      <Comparison rows={results} params={params} pose={props.pose}/>
    </>}
    <details className={css.rates}>
      <summary>물량 산출 방법과 단가 참고자료</summary>
      <p>{budgetLink} 외관별 시공 범위와 단가 기준일은 05-5에서 확인하세요. 배면 바탕과 단열 사양을 동등하게 맞춰야 합니다.</p>
      <p>05-2의 증축층 마감선 안쪽 전체를 지붕 수평면적으로 사용합니다. 철골 예시는 경량 철골의 기둥·경사보·퍼린·처마재 약 46kg/㎡에 가새·접합분 15%를 가정해 53kg/㎡로 반올림한 값입니다. 구조설계 물량은 부재표로 확인하세요.</p>
      <p>한 방향 물매는 지붕 면적에만 적용합니다. 외벽 높이는 기존 3D 모델을 유지합니다. 외벽 안쪽 마감은 창호를 뺀 외측 면적을 사용합니다. 바닥·천장·전기·기계 수량은 증축면적으로 추산해 계단·화장실·단차별 실제 시공 면적과 다를 수 있습니다.</p>
      <p>예시 단가는 비교용입니다. 특히 가설·양중, 칸막이·방화문, 전기·기계·위생은 소규모 공사에 임의로 배정한 예산으로 현장 조건과 업체 견적에 따라 조정하세요. 주각 정착과 하부 보강은 구조 검토 후 별도 입력하세요.</p>
      {budgetSources.map(r=><p key={r.url}><a href={r.url} target="_blank" rel="noreferrer">{r.name} ↗</a>　{r.note}</p>)}
    </details>
  </section>
    <CadEdit study={props.study} pose={props.pose} looks={props.looks} rates={props.rates} params={params}/>
  </>;
}
