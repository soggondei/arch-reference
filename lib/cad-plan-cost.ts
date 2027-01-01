import {budgetTotals,budgetScope,budgetRisk,type Budget,type BudgetRow} from './extension-budget';
import type {InteriorPlan,PlanSource} from './cad-plan-types';
import {depth,width} from './cad-plan';

export const planDefaults={partition:95000,wet:60000,relocate:0};
export type PlanRates=typeof planDefaults;
export const planLabels={partition:'칸막이 증감 (원/㎡)',wet:'습식 마감 차액 (원/㎡)',relocate:'문 좌우 이동 추가비 (원/식)'};
export const planKeys=Object.keys(planLabels) as (keyof PlanRates)[];
export const planScope='남동쪽 내벽 기준으로 화장실을 재배치합니다. 계단실은 기존 위치에 두고 외곽과 증축면적을 유지합니다.';
export const planLimits='실내 배분 면적은 외벽 안쪽에서 계단실을 뺀 추정치입니다. 기둥·집기와 배관 공간을 추가 공제하지 않았습니다.';
export const planPricing='05-6 칸막이·문 1식은 유지하고 기준 대비 칸막이 시공면적과 습식 마감 면적 차이만 조정합니다. 문 좌우 이동 추가비는 여러 번 이동해도 최종 위치에 한 번 적용합니다.';
export const planAlert='내력·방화·피난·유효폭, 위생기구, 배관·전원 이설과 현장 시공 조건은 별도 검토하세요.';
const round=(x:number)=>Number(x.toFixed(6));
export const mm=(x:number)=>round(1000*x);
export function planMeasures(p:InteriorPlan){
  const length=round(width(p.room)+depth(p.room)+p.t);
  return {length,face:round(length*p.wallHeight-p.door.width*p.doorHeight)};
}
export function pricePlan(base:InteriorPlan,next:InteriorPlan,row:BudgetRow,p:Budget,r:PlanRates){
  if(base.plan!==next.plan||row.plan!==next.plan||row.add!==next.add||base.add!==next.add||
    base.usableArea!==next.usableArea)throw new Error('기준 평면과 공사비의 수정안이 일치하지 않습니다.');
  for(const k of planKeys){
    const n=r[k];
    if(!Number.isSafeInteger(n)||n<0||n>(k==='relocate'?1e10:1e8))
      throw new Error(planLabels[k]+'에 0 이상의 정수 금액을 입력하세요. 단가 상한은 1억원, 이동비 상한은 100억원입니다.');
  }
  const wall=round(planMeasures(next).face-planMeasures(base).face);
  const wet=round(next.roomArea-base.roomArea);
  const moved=Math.abs(next.door.x-base.door.x)>.000001;
  const signed=(n:number)=>Math.sign(n)*Math.round(Math.abs(n)+Math.abs(n)*Number.EPSILON);
  const wallCost=signed(wall*r.partition),wetCost=signed(wet*r.wet),doorCost=moved?r.relocate:0;
  if(p.partition+wallCost<0||row.lines.find(l=>l.id==='finish')!.amount+wetCost<0)
    throw new Error('절감액이 기준 공종 금액을 초과합니다. 기준 금액과 증감 단가를 대조하세요.');
  const result=budgetTotals(row.direct+wallCost+wetCost+doorCost,p,next.add);
  return {...result,wall,wet,moved,wallCost,wetCost,doorCost,change:result.total-row.total};
}

export type PlanRow={base:InteriorPlan;next:InteriorPlan;row:BudgetRow;cost:ReturnType<typeof pricePlan>;
  conflicts:string[];previous:string[]};
export function schedule(p:InteriorPlan){
  return {
    '화장실 폭 mm':mm(width(p.room)),'화장실 깊이 mm':mm(depth(p.room)),
    '화장실 ㎡':p.roomArea,'창고 ㎡':p.storageArea,'칸막이 바닥 ㎡':p.wallArea,'문턱 ㎡':p.thresholdArea,
    '실내 배분 합계 ㎡':p.usableArea,'증축 산정면적 ㎡':p.add,
    '칸막이 중심선 m':planMeasures(p).length,'문 제외 칸막이 ㎡':planMeasures(p).face,
    '문 개구 mm':mm(p.door.width),'문 왼쪽 끝 X mm':mm(p.door.x),'문 안쪽선 Y mm':mm(p.room.y1)
  };
}
export function planCsv(rows:PlanRow[],src:PlanSource,r:PlanRates,p:Budget,history:string[]){
  const data:(string|number)[][]=[
    ['LV LAB','06-2 내부 평면 사본','설계 검토용','좌표는 원본 CAD 기준 mm'],[planScope],[planLimits],[planPricing],[planAlert],
    [budgetScope],[budgetRisk],['DWG 근거',...src.handles.map(h=>'#'+h)],
    ['원안 화장실 안목 폭·깊이 mm',mm(width(src.room)),mm(depth(src.room))],
    ['벽 높이 mm',mm(rows[0].base.wallHeight),'벽 두께 mm',mm(src.t),'문 높이 mm',mm(rows[0].base.doorHeight)],
    ...history.map((s,i)=>['변경 '+(i+1),s]),
    ['예시 또는 입력 단가',...planKeys.map(k=>planLabels[k]),'간접비 %','예비비 %','부가세 %'],
    ['값',...planKeys.map(k=>r[k]),p.overhead,p.reserve,p.vat],
    [],['수정안','구분','외관','원안 화장실 Y 이동 mm',...Object.keys(schedule(rows[0].base)),
      '직접비 원','간접비 원','예비비 원','공급가 원','부가세 원','총액 원','기준 대비 원','검토사항']
  ];
  for(const {base,next,row,cost,conflicts,previous} of rows){
    const line=(v:InteriorPlan,b:BudgetRow|typeof cost,label:string,notes:string[])=>[
      v.plan,label,row.name,mm(base.room.y0-src.room.y0),...Object.values(schedule(v)),b.direct,b.indirect,b.reserve,b.supply,
      b.tax,b.total,b.total-row.total,[...v.notes,...notes].join(' ')];
    data.push(line(base,row,'기준',previous),line(next,cost,'수정',conflicts));
  }
  data.push([],['안','공종','단위','증감량','단가 원','직접비 증감 원']);
  for(const {next,cost:c} of rows)data.push(
    [next.plan,'칸막이','㎡',c.wall,r.partition,c.wallCost],[next.plan,'습식 마감 차액','㎡',c.wet,r.wet,c.wetCost],
    [next.plan,'문 좌우 이동','식',Number(c.moved),r.relocate,c.doorCost]);
  const field=(v:number|string)=>typeof v==='number'?v:'"'+(/^\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  return '\ufeff'+data.map(line=>line.map(field).join(',')).join('\r\n');
}
