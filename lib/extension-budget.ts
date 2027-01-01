import type {BuildingStudy} from './building-study';
import {unionArea} from './cad-union';
import {sideLabel,validateRates,type Orientation,type Rates,type Estimate} from './facade-cost';

// Comparison assumptions, not contractual rates. All unit prices exclude VAT.
export const budgetDefaults={
  intensity:53,steelA:0,steelB:0,slope:10,steel:4000,roof:180000,floor:65000,
  lining:65000,ceiling:60000,finish:30000,partition:2000000,
  electric:100000,mechanical:90000,sanitary:3000000,
  site:8500000,reinforce:0,extras:0,overhead:10,reserve:10,vat:10
};
export type Budget=typeof budgetDefaults;
export type BudgetKey=keyof Budget;
export const budgetLabels:Record<BudgetKey,string>={
  intensity:'철골 가정량',steelA:'A안 철골 지정량',steelB:'B안 철골 지정량',slope:'지붕 경사',
  steel:'철골 제작·설치',roof:'징크 지붕·단열·방수',floor:'바닥 바탕·단열',
  lining:'외벽 내측 마감',ceiling:'천장 마감',finish:'바닥 에폭시',partition:'칸막이·문',
  electric:'전기·조명',mechanical:'기계·냉난방·환기',sanitary:'위생·급배수',
  site:'가설·보양·양중',reinforce:'기존 구조 보강',extras:'기타 추가 공사',
  overhead:'간접비',reserve:'예비비',vat:'부가세'
};
export const budgetKeys=Object.keys(budgetDefaults) as BudgetKey[];
export const budgetUnit=(k:BudgetKey)=>k==='intensity'?'kg/수평㎡':k==='steelA'||k==='steelB'?'kg':
  ['overhead','reserve','vat','slope'].includes(k)?'%':k==='steel'?'원/kg':
  ['site','partition','sanitary','reinforce','extras'].includes(k)?'원/식':'원/㎡';
export const budgetStep=(k:BudgetKey)=>budgetUnit(k).startsWith('원')?1:.01;
export function validateBudget(p:Budget){
  for(const k of budgetKeys){
    const v=p[k],unit=budgetUnit(k),min=budgetDefaults[k]&&unit!=='%'?budgetStep(k):0;
    const max=unit==='%'?100:unit==='kg'?1e7:k==='intensity'?1000:unit==='원/식'?1e12:1e8;
    if(!Number.isFinite(v)||v<min||v>max||(budgetStep(k)===1?!Number.isSafeInteger(v):
      Math.abs(v*100-Math.round(v*100))>.000001))
      throw new Error(budgetLabels[k]+' 입력 범위는 '+min+'~'+max.toLocaleString('ko-KR')+' '+unit+
        (budgetStep(k)===1?'입니다. 정수로 입력하세요.':'입니다. 소수 둘째 자리까지 입력하세요.'));
  }
  return p;
}
const round=(n:number)=>{
  const v=Math.round(n+Number.EPSILON*n);
  if(!Number.isSafeInteger(v)||v<0)throw new Error('물량 또는 금액이 계산 범위를 벗어났습니다.');
  return v;
};
const measure=(n:number)=>round(n*1e6)/1e6;
export const budgetScope='기존 옥상 슬래브 존치, 소규모 증축과 간이화장실 1실 가정. 설계·감리·인허가, 대규모 철거, 신설 슬래브, 내화피복, 소방·주간선 증설은 별도입니다.';
export const budgetRisk='철골 부재표, 기존 구조 보강과 앵커, 지붕 상세, 설비 인입과 전원 여유를 견적 전에 확인하세요. 보강·추가 공사는 입력한 금액만 반영합니다.';
export const budgetLink='05-5의 외장재 할증과 외장재·창호·루버 직접비만 연동합니다. 공통 고정비·기타 공사·간접비·부가세는 가져오지 않습니다.';

export function extensionBudget(study:BuildingStudy,facades:Estimate[],rates:Rates,p:Budget){
  for(const f of facades){
    const pair=facades.filter(x=>x.finish===f.finish&&x.pattern===f.pattern);
    if(pair.length!==2||!pair.some(x=>x.plan!==f.plan))throw new Error('외관별 A·B안을 모두 확인하세요.');
  }
  return priceRows(study,facades,rates,p);
}

// The editor can change the finish or pattern of only one plan.
export function editedBudget(study:BuildingStudy,facades:Estimate[],rates:Rates,p:Budget){
  if(facades.length!==2||facades[0].plan!=='A'||facades[1].plan!=='B')
    throw new Error('수정 사본은 A안과 B안 순서로 대조하세요.');
  return priceRows(study,facades,rates,p);
}

function priceRows(study:BuildingStudy,facades:Estimate[],rates:Rates,p:Budget){
  validateBudget(p);
  validateRates(rates);
  if(!facades.length||new Set(facades.map(f=>f.key)).size!==facades.length)
    throw new Error('외관 대안을 다시 확인하세요.');
  const plans=study.models.filter(m=>m.id==='A'||m.id==='B').map(m=>{
    const level=m.floors.at(-1);
    const area=level?.role==='addition'&&level.floor===study.count+1&&unionArea([level.ring]);
    if(!area||!Number.isFinite(area)||area<=0||!level||!(m.add>0&&Number.isFinite(m.add)))
      throw new Error('증축층 외곽선과 면적을 확인하세요.');
    const roofPlan=measure(area),roofArea=measure(roofPlan*Math.hypot(1,p.slope/100));
    const specified=m.id==='A'?p.steelA:p.steelB;
    const steelKg=specified||measure(roofPlan*p.intensity);
    const perimeter=measure(level.ring.reduce((sum,[x,y],i,a)=>{
      const [u,v]=a[(i+1)%a.length];
      return sum+Math.hypot(x-u,y-v);
    },0));
    return {plan:m.id,roofPlan,roofArea,steelKg,specified,perimeter,add:m.add,height:measure(level.top-level.bottom)};
  });
  return facades.map(f=>{
    const model=plans.find(m=>m.plan===f.plan);
    if(!model||model.add!==f.add||
      model.perimeter!==f.perimeter||model.height!==f.height||!(f.net>0&&f.windows>0&&f.order>0&&f.finLength>=0)||
      Math.abs(f.net+f.windows-f.gross)>.000002||Math.abs(f.order-f.clad*(1+rates.waste/100))>1e-6)
      throw new Error('증축 모델과 A·B 외관 물량이 일치하지 않습니다.');
    const {roofArea,steelKg,specified,add}=model;
    const line=(id:string,label:string,unit:string,qty:number,price:number,basis:string)=>
      ({id,label,unit,qty,price,basis,amount:round(qty*price)});
    const lines=[
      line('steel',budgetLabels.steel,'kg',steelKg,p.steel,specified?'직접 입력한 철골 중량':
        '지붕 수평면적 × '+p.intensity+' kg/㎡ 가정'),
      line('roof',budgetLabels.roof,'㎡',roofArea,p.roof,'수평면적 × √(1 + ('+p.slope+'/100)²) · 처마 제외'),
      line('floor',budgetLabels.floor,'㎡',add,p.floor,'증축면적 · 기존 슬래브 위 바탕'),
      line('wall','외장재','㎡',f.order,rates[f.finish],'순벽 + 창 주위 마감에 '+rates.waste+'% 할증'),
      line('window','창호 세트','㎡',f.windows,rates.window,'창틀 포함 개구부 '+f.count+'곳'),
      line('fin','루버','m',f.finLength,rates.fin,'수직 날개 '+f.fins+'본 길이 합계'),
      line('lining',budgetLabels.lining,'㎡',f.net,p.lining,'외벽 면적 − 창호 · 내측 보드·도장 추정'),
      line('ceiling',budgetLabels.ceiling,'㎡',add,p.ceiling,'증축면적 · 천장틀·보드·도장'),
      line('finish',budgetLabels.finish,'㎡',add,p.finish,'증축면적 · 바탕 제외 상부 마감'),
      line('partition',budgetLabels.partition,'식',1,p.partition,'화장실 구획·문과 계단 연결 방화문 가정'),
      line('electric',budgetLabels.electric,'㎡',add,p.electric,'증축면적 · 분기 배선·조명·콘센트'),
      line('mechanical',budgetLabels.mechanical,'㎡',add,p.mechanical,'증축면적 · 개별 냉난방·환기'),
      line('sanitary',budgetLabels.sanitary,'식',1,p.sanitary,'화장실 기구·인근 입상관 접속 가정'),
      line('site',budgetLabels.site,'식',1,p.site,'가설·보양·장비·운반 공통 예산'),
      line('reinforce',budgetLabels.reinforce,'식',1,p.reinforce,p.reinforce?'입력한 보강비':'미반영 · 구조 검토 필요'),
      line('extras',budgetLabels.extras,'식',1,p.extras,p.extras?'입력한 별도 공사':'미반영')
    ];
    if(lines.slice(3,6).reduce((n,x)=>n+x.amount,0)!==f.facadeCost)throw new Error('05-5 외관 단가를 확인하세요.');
    const direct=round(lines.reduce((sum,v)=>sum+v.amount,0));
    return {...model,key:f.key,name:f.name,windows:f.windows,lines,...budgetTotals(direct,p,add)};
  });
}
export function budgetTotals(direct:number,p:Budget,add:number){
  if(!Number.isSafeInteger(direct)||direct<0||!(add>0))throw new Error('직접공사비와 증축면적을 확인하세요.');
  const indirect=round(direct*p.overhead/100);
  const reserve=round((direct+indirect)*p.reserve/100),supply=round(direct+indirect+reserve);
  const tax=round(supply*p.vat/100),total=round(supply+tax);
  return {direct,indirect,reserve,supply,tax,total,perArea:round(total/add)};
}
export type BudgetRow=ReturnType<typeof extensionBudget>[number];
export const budgetSummary=(p:Budget)=>[
  ['direct','직접공사비'],['indirect','간접비 '+p.overhead+'%'],['reserve','예비비 '+p.reserve+'%'],
  ['supply','공급가액'],['tax','부가세 '+p.vat+'%'],['total','예상 총공사비'],['perArea','원/증축㎡']
] as const;
export function budgetCsv(rows:BudgetRow[],p:Budget,pose:Orientation){
  const summary=budgetSummary(p);
  const fields:(string|number)[][]=[
    ['LV LAB','05-6 증축 개략공사비','견적 전 비교용 · 원','창호 '+sideLabel(pose)],
    [budgetScope],[budgetRisk],[budgetLink],
    ['간접비는 직접비 기준, 예비비는 직접비와 간접비의 합계 기준, 부가세는 예비비 포함 공급가액 기준'],
    ['조건',...budgetKeys.map(k=>budgetLabels[k]+' ('+budgetUnit(k)+')')],
    ['값',...budgetKeys.map(k=>p[k])],
    ['코드','디자인','수정안','증축 ㎡','지붕 수평 ㎡','지붕 경사면 ㎡','철골 kg',...summary.map(([,name])=>name),'B − A 원'],
    ...rows.map(r=>[r.key,r.name,r.plan,r.add,r.roofPlan,r.roofArea,r.steelKg,...summary.map(([k])=>r[k]),
      r.plan==='B'?r.total-rows.find(x=>x.name===r.name&&x.plan==='A')!.total:'']),
    [],['코드','디자인','수정안','공종','단위','수량','단가 원','금액 원','산출 근거'],
    ...rows.flatMap(r=>r.lines.map(l=>[r.key,r.name,r.plan,l.label,l.unit,l.qty,l.price,l.amount,l.basis]))
  ];
  return '\ufeff'+fields.map(row=>row.map(v=>typeof v==='number'?v:'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n');
}
