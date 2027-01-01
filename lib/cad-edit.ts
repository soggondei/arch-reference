import type {BuildingStudy} from './building-study';
import type {Point3Plan as Point,Storey} from './building-types';
import type {CadCommand} from './cad-edit-command';
import {additionWalls,wallRing} from './building-mesh';
import {revealDepth} from './facade-design';
import {facadePair,describe,type Design} from './facade-series';
import {takeoff,estimate,sideLabel,type Orientation,type Rates} from './facade-cost';
import {editedBudget,budgetScope,budgetRisk,budgetSummary,type Budget} from './extension-budget';

const exact=(n:number)=>Math.round(n*1e9)/1e9;
const mm=(n:number)=>exact(n*1000);
function dimension(old:number,edit:CadCommand['sill']){
  return edit?exact((edit.mode==='delta'?old:0)+edit.m):exact(old);
}

function openingsFor(level:Storey,pattern:Design['pattern'],command:CadCommand){
  const ring=wallRing(level.ring),h=level.top-level.bottom;
  const openings=additionWalls(level).flatMap(({width,openings},i)=>{
    const start=ring[i],end=ring[(i+1)%ring.length];
    const point=(d:number):Point=>[start[0]+d*(end[0]-start[0])/width,start[1]+d*(end[1]-start[1])/width];
    let previous=-Infinity;
    return openings.map(o=>{
      const sill=dimension(o.sill,command.sill),rise=dimension(o.rise,command.height);
      const head=exact(sill+rise);
      const span=dimension(o.span,command.width);
      const l=o.from+(o.span-span)/2,r=l+span;
      if(!Number.isFinite(sill+rise+span)||sill<0||rise<.2||head>h+1e-8)
        throw new Error('창턱은 바닥 이상, 창 높이는 200mm 이상이어야 합니다. 창 상단이 층고 '+mm(h)+'mm를 넘는지도 확인하세요.');
      if(span<.2||l<=0||r>=width)
        throw new Error('창 폭은 200mm 이상이어야 하며 양끝이 벽 모서리 안에 있어야 합니다.');
      if(l<=previous+1e-7)throw new Error('확대한 창이 다른 창과 닿거나 겹칩니다. 창 폭을 줄이세요.');
      previous=r;
      const a=point(l),b=point(r),depth=revealDepth(ring,i,a,b,pattern);
      if(depth<.04)throw new Error('창 주위 마감 깊이가 부족합니다. 창 폭을 줄이세요.');
      return {a,b,kind:'window' as const,section:{sill,head,depth,fins:pattern==='screen'}};
    });
  });
  return openings.map((o,i)=>({...o,handle:'DESIGN-'+(i+1)}));
}

// Each command returns new addition geometry. Keep the drawing and prior
// revisions immutable, including when an edit on the second plan fails.
export function editDesigns(study:BuildingStudy,pose:Orientation,current:Design[],cmd:CadCommand){
  if(!cmd.plan)throw new Error('수정 대상 A안, B안 또는 두 안을 문장 앞에 적어 주세요.');
  if(current.length!==2||current[0].model.id!=='A'||current[1].model.id!=='B')
    throw new Error('A안과 B안을 함께 불러오세요.');
  const result=current.map((prior,i)=>{
    if(cmd.plan!=='both'&&cmd.plan!==prior.model.id)return prior;
    const finish=cmd.finish??prior.finish,pattern=cmd.pattern??prior.pattern;
    // A pattern change regenerates the bays before explicit dimensions are applied.
    const src=pattern===prior.pattern?prior:facadePair(study,pose,{finish,pattern}).designs[i];
    const level=src.model.floors.at(-1)!;
    if(level.role!=='addition'||level.floor!==study.count+1)throw new Error('증축층을 확인하세요.');
    const openings=cmd.width||cmd.height||cmd.sill?openingsFor(level,pattern,cmd):level.openings;
    const changed={...level,openings};
    const model={...src.model,floors:[...src.model.floors.slice(0,-1),changed]};
    const cuts=additionWalls(changed).flatMap(w=>w.openings);
    const area=cuts.reduce((s,c)=>s+c.span*c.rise,0);
    const first=openings[0]?.section;
    if(!first||cuts.length!==openings.length)throw new Error('창호 배치를 확인하세요.');
    const stats={count:cuts.length,area,sill:first.sill,head:first.head};
    const design={model,stats,pattern,finish,id:src.id+'-edit'};
    takeoff(design);
    return design;
  });
  if(result.every((d,i)=>d.finish===current[i].finish&&d.pattern===current[i].pattern&&
    JSON.stringify(windowList(d))===JSON.stringify(windowList(current[i]))))
    throw new Error('현재 사본과 같은 사양입니다. 다른 치수나 마감을 지정하세요.');
  return result;
}
export function windowList(d:Design){
  let n=0;
  return additionWalls(d.model.floors.at(-1)!).flatMap((wall,i)=>wall.openings.map(o=>({
    id:'W'+String(++n).padStart(2,'0'),wall:i+1,from:mm(o.from),width:mm(o.span),height:mm(o.rise),
    sill:mm(o.sill),head:mm(o.sill+o.rise),fins:o.fins,area:exact(o.span*o.rise)
  })));
}
export function priceDesigns(study:BuildingStudy,designs:Design[],rates:Rates,params:Budget){
  const costs=estimate(designs.map(d=>({key:'Edit-'+d.model.id,...takeoff(d)})),rates);
  const budgets=editedBudget(study,costs,rates,params);
  return designs.map((design,i)=>({design,cost:costs[i],budget:budgets[i],windows:windowList(design)}));
}
export type PricedDesign=ReturnType<typeof priceDesigns>[number];

export function editReport(base:PricedDesign[],edited:PricedDesign[],pose:Orientation,p:Budget,history:string[]){
  const rows:(string|number)[][]=[
    ['LV LAB','06-1 증축층 외관 수정 사본','창호 '+sideLabel(pose),'치수 mm · 면적 ㎡ · 금액 원'],
    ['판단 범위','외곽과 층고는 유지합니다. 구조·법규·성능 검토 전 비교용입니다.'],
    [budgetScope],[budgetRisk],
    ...history.map((v,i)=>['반영 '+(i+1),v]),
    ['안','구분','외관','창 수','창호 ㎡','외장재 ㎡','루버 m','증축 ㎡','개략 총액 원','기준 대비 원'],
  ];
  for(const [i,after] of edited.entries()){
    for(const [k,item] of [base[i],after].entries()){
      const {design:d,cost:c,budget:b}=item;
      rows.push([b.plan,k?'수정':'기준',describe(d),c.count,c.windows,c.clad,c.finLength,b.add,b.total,b.total-base[i].budget.total]);
    }
  }
  rows.push([],['안','구분','창 번호','벽 번호','시작 mm','폭 mm','높이 mm','창턱 mm','상단 mm','루버 본','창호 ㎡']);
  for(const [i,after] of edited.entries()){
    for(const [k,item] of [base[i],after].entries()){
      for(const o of item.windows)rows.push([item.budget.plan,k?'수정':'기준',o.id,o.wall,o.from,o.width,o.height,o.sill,o.head,o.fins,o.area]);
    }
  }
  rows.push([],['안','공종','단위','기준량','수정량','기준 단가','수정 단가','기준 금액','수정 금액','증감','수정 산출 기준']);
  edited.forEach(({budget:b},i)=>{
    const prev=base[i].budget;
    b.lines.forEach((l,j)=>{
      const was=prev.lines[j];
      rows.push([b.plan,l.label,l.unit,was.qty,l.qty,was.price,l.price,was.amount,l.amount,l.amount-was.amount,l.basis]);
    });
    for(const [key,label] of budgetSummary(p))rows.push([b.plan,label,'','','','','',prev[key],b[key],b[key]-prev[key]]);
  });
  const field=(v:number|string)=>typeof v==='number'?v:'"'+(/^\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  return '\ufeff'+rows.map(row=>row.map(field).join(',')).join('\r\n');
}
