import type {BuildingStudy} from './building-study';
import type {PhotoPose} from './photo-study';
import {additionWalls} from './building-mesh';
import {collection,describe,facadePair,type Design,type Look} from './facade-series';

export type Orientation=Pick<PhotoPose,'front'|'corner'>;
export const sideLabel=({front,corner}:Orientation)=>(front?'한 면 · 평면 ':'두 면 · 평면 ')+
  (front?['아래','오른쪽','위','왼쪽']:['왼쪽 아래','오른쪽 아래','오른쪽 위','왼쪽 위'])[corner];
export const costLooks:Look[]=[...collection,{finish:'white',pattern:'vertical'}];
export const exampleRates={
  metal:159000,brick:120000,stone:180000,white:80000,window:223667,fin:20000,
  waste:0,common:0,other:0,overhead:0,vat:10
};
export type Rates=typeof exampleRates;
export type RateKey=keyof Rates;
export const rateLabels:Record<RateKey,string>={
  metal:'징크',brick:'벽돌',stone:'석재',white:'백색 미장',window:'창호 세트',fin:'수직 루버',
  waste:'외장재 할증',common:'공통 고정비',other:'기타 공사',overhead:'간접비',vat:'부가세'
};
export const rateKeys=Object.keys(rateLabels) as RateKey[];
export const rateUnit=(key:RateKey)=>['waste','overhead','vat'].includes(key)?'%':
  key==='fin'?'원/m':key==='common'?'원':key==='other'?'원/증축㎡':'원/㎡';
export function validateRates(r:Rates){
  for(const key of rateKeys){
    const n=r[key],pct=rateUnit(key)==='%';
    if(!Number.isFinite(n)||n<0||n>(pct?100:key==='common'?1e12:1e8)||
      (pct?Math.abs(n*100-Math.round(n*100))>1e-6:!Number.isSafeInteger(n)))
      throw new Error(rateLabels[key]+(pct?' 비율을 0~100% 사이에서 소수 둘째 자리까지 입력하세요.':
        key==='common'?'를 원 단위로 0~1조 사이에서 입력하세요.':' 단가를 원 단위로 0~1억 사이에서 입력하세요.'));
    if(!n&&['metal','brick','stone','white','window','fin'].includes(key))
      throw new Error(rateLabels[key]+' 단가는 0원보다 커야 합니다.');
  }
  return r;
}
const measure=(n:number)=>Number(n.toFixed(6));
const won=(n:number)=>{
  const value=Math.round(n+Number.EPSILON*n);
  if(!Number.isSafeInteger(value)||value<0)throw new Error('계산 가능한 금액 범위를 벗어났습니다.');
  return value;
};

export function takeoff(d:Design){
  const level=d.model.floors.at(-1),{add,id:plan}=d.model;
  if(!level||!Number.isFinite(add)||add<=0||!['A','B'].includes(plan))
    throw new Error('두 안의 증축면적과 층 구성을 확인하세요.');
  const walls=additionWalls(level),cuts=walls.flatMap(w=>w.openings);
  const height=level.top-level.bottom;
  const perimeter=walls.reduce((a,w)=>a+w.width,0);
  const gross=perimeter*height;
  const windows=cuts.reduce((a,c)=>a+c.span*c.rise,0);
  const returns=cuts.reduce((a,c)=>a+2*(c.span+c.rise)*c.depth,0);
  const glass=cuts.reduce((a,c)=>a+c.glass,0);
  const fins=cuts.reduce((a,c)=>a+c.fins,0);
  const finLength=cuts.reduce((a,c)=>a+c.fins*c.rise,0);
  if(!cuts.length||!Number.isFinite(gross+windows+returns+finLength+glass)||gross<=windows||
    Math.abs(d.stats.area-windows)>.00001||cuts.length!==d.stats.count)
    throw new Error('입체 모델의 창호와 외벽 물량이 일치하지 않습니다.');
  return {name:describe(d),finish:d.finish,pattern:d.pattern,plan,add,perimeter:measure(perimeter),
    height:measure(height),gross:measure(gross),net:measure(gross-windows),windows:measure(windows),
    count:cuts.length,returns:measure(returns),clad:measure(gross-windows+returns),
    glass:measure(glass),fins,finLength:measure(finLength)};
}

export function measureLooks(study:BuildingStudy,pose:Orientation,looks=costLooks){
  return looks.flatMap((look,i)=>facadePair(study,pose,look).designs.map(d=>({
    key:String(i+1)+d.model.id,...takeoff(d)
  })));
}
export type Quantity=ReturnType<typeof measureLooks>[number];

export function estimate(items:Quantity[],rates:Rates){
  validateRates(rates);
  if(!items.length)throw new Error('외관 대안을 먼저 선택하세요.');
  return items.map(item=>{
    const order=item.clad*(1+rates.waste/100);
    const wallCost=won(order*rates[item.finish]),windowCost=won(item.windows*rates.window);
    const finCost=won(item.finLength*rates.fin);
    const facadeCost=wallCost+windowCost+finCost;
    const commonCost=won(item.add*rates.other)+rates.common;
    const direct=facadeCost+commonCost;
    const indirect=won(direct*rates.overhead/100),tax=won((direct+indirect)*rates.vat/100);
    const total=direct+indirect+tax;
    if(!Number.isSafeInteger(total))throw new Error('입력한 금액 범위를 확인하세요.');
    return {...item,order,wallCost,windowCost,finCost,facadeCost,commonCost,indirect,tax,total,perArea:won(total/item.add)};
  });
}
export type Estimate=ReturnType<typeof estimate>[number];
export function costCsv(rows:Estimate[],r:Rates,pose:Orientation){
  const best=Math.min(...rows.map(x=>x.total));
  const fields:(number|string)[][]=[
    ['LV LAB','05-5 증축 외관 개산','검토용 예시 · 현장 견적 확인 필요','창호 '+sideLabel(pose)],
    ['범위','전 둘레 마감 + 창 주위 네 면 + 창틀 포함 창호 + 루버','기타 공사와 공통 고정비는 입력한 금액만 포함'],
    ['입력값',...rateKeys.map(k=>rateLabels[k]+' ('+rateUnit(k)+')')],
    ['원·비율',...rateKeys.map(k=>r[k])],
    ['코드','디자인','수정안','증축 ㎡','둘레 m','층고 m','전체 벽 ㎡','창 개수','창호 ㎡','순유리 ㎡','불투명 벽 ㎡','창 주위 ㎡','마감 ㎡','할증 후 ㎡','루버 개수','루버 m','마감비 원','창호비 원','루버비 원','외관 직접비 원','추가 공사비 원','간접비 원','부가세 원','합계 원','원/증축㎡','최저 대비 원'],
    ...rows.map(x=>[x.key,x.name,x.plan,x.add,x.perimeter,x.height,x.gross,x.count,x.windows,x.glass,x.net,
      x.returns,x.clad,measure(x.order),x.fins,x.finLength,x.wallCost,x.windowCost,x.finCost,x.facadeCost,
      x.commonCost,x.indirect,x.tax,x.total,x.perArea,x.total-best])
  ];
  return '\ufeff'+fields.map(line=>line.map(v=>typeof v==='number'?v:'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n');
}
