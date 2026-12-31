import type { XY } from './overlay-provider';
import { ringArea, type Evidence } from './overlay-geometry';
import { traceEnvelope } from './overlay-outline';
import { fixed, type Revision } from './overlay-revision';
import { discrepancies, evaluateExtension, type Context, type Scenario } from './extension-review';

export type AreaContext={ctx:Context;scenario:Scenario};
export type Section={length:number;width:number};
export type FloorTrace={ring:XY[];parts:Section[];area:number;sourceArea:number;anchors:string[];joint:string[]};
export type Review45=ReturnType<typeof evaluateExtension>&{scenario:Scenario};
export type AreaStudy={
  reason:string;outer?:XY[];outerArea?:number;handles:string[];sourceOuter?:number;floor?:FloorTrace;
  review?:Review45;stress?:Review45;prior?:Review45;notes:string[];
};
const eq=(a:number,b:number,tol=.001)=>Math.abs(a-b)<=tol+1e-9;
const round=(n:number)=>Number(n.toFixed(6));
const bounds=(v:number[]):XY=>[Math.min(...v),Math.max(...v)];
const pairs=(p:XY[])=>p.map((a,i)=>[a,p[(i+1)%p.length]]);
const rectilinear=(p:XY[])=>pairs(p).every(([a,b])=>eq(a[0],b[0],.00001)||eq(a[1],b[1],.00001));
function center(e:Evidence):XY|undefined{
  if(e.kind!=='기둥'||e.points.length!==5)return;
  const p=e.points.slice(0,4);
  if(!rectilinear(p)||!e.points[4].every((v,i)=>eq(v,p[0][i])))return;
  const [x,u]=bounds(p.map(p=>p[0])),[y,v]=bounds(p.map(p=>p[1]));
  if(u-x<.02||v-y<.02||!eq((u-x)*(v-y),ringArea(p),.000001))return;
  return [(x+u)/2,(y+v)/2];
}
// Follow the *verified original schedule grid* through the displacement;
// never divide by the old enclosing rectangle to infer a new floor area.
function grid(source:Evidence[],r:Revision,original:XY[],outer:XY[],scheduled:number):FloorTrace|undefined{
  if(original.length!==4||![4,6].includes(outer.length)||!rectilinear(original)||!rectilinear(outer))return;
  const uv=([x,y]:XY):XY=>r.axis===1?[x,y]:[y,x];
  const posts=source.flatMap((e,i)=>{
    const a=center(e),b=center(r.items[i]);
    return a&&b?[{a:uv(a),b:uv(b),handle:e.handle}]:[];
  });
  if(posts.length<4||posts.length!==source.filter(e=>e.kind==='기둥').length||
    posts.some(p=>!eq(p.a[0],p.b[0])))return;
  const [lo,hi]=bounds(posts.map(p=>p.a[0])),[left,right]=bounds(posts.map(p=>p.a[1]));
  const sourceArea=(right-left)*(hi-lo);
  if(!eq(sourceArea,scheduled,.005)||sourceArea<=0)return;
  const old=original.map(uv),now=outer.map(uv);
  const xb=bounds(old.map(p=>p[0])),yb=bounds(old.map(p=>p[1]));
  if(![lo-xb[0],xb[1]-hi,left-yb[0],yb[1]-right].every(d=>d>.001&&d<1)||
    !now.every(([x])=>x>=xb[0]-.001&&x<=xb[1]+.001))return;
  const sides=[left,right].map(d=>posts.filter(p=>eq(p.a[1],d)));
  const corners=sides.reduce((n,s)=>n+[lo,hi].filter(x=>s.some(p=>eq(p.a[0],x))).length,0);
  if(corners<3)return;
  // Only one real step is supported. Tie its location to two parallel
  // retained wall faces crossing the changed column bay, never to its midpoint.
  const cuts=pairs(now).filter(([a,b])=>eq(a[0],b[0])&&a[0]>lo&&a[0]<hi);
  const joint:string[]=[];
  let station:number|undefined;
  if(now.length===6){
    if(cuts.length!==1)return;
    const at=cuts[0][0][0];
    const faces=r.items.filter(fixed).flatMap(e=>{
      const p=e.points.map(uv);
      return p.slice(1).flatMap(([x,y],i)=>{
        const [x0,y0]=p[i];
        if(!eq(x,x0)||Math.abs(x-at)>.6||Math.abs(y-y0)<.35)return [];
        return [{x,span:bounds([y,y0]),id:e.handle}];
      });
    });
    const candidates=faces.flatMap((a,i)=>faces.slice(i+1).flatMap(b=>{
      const thick=Math.abs(a.x-b.x),overlap=Math.min(a.span[1],b.span[1])-Math.max(a.span[0],b.span[0]);
      const u=(a.x+b.x)/2;
      if(thick<.08||thick>.45||overlap<.30||u<=lo||u>=hi||
        Math.min(...cuts[0].map(p=>Math.abs(p[1]-a.span[0])).concat(cuts[0].map(p=>Math.abs(p[1]-a.span[1]))))>.60)return [];
      return [{u,a,b}];
    }));
    if(candidates.length!==1)return;
    station=candidates[0].u;
    joint.push(candidates[0].a.id,candidates[0].b.id);
  }
  const sections=station===undefined?[lo,hi]:[lo,station,hi];
  const parts:Section[]=[],edges:XY[]=[];
  for(let i=1;i<sections.length;i++){
    const a=sections[i-1],b=sections[i];
    const next=sides.map(group=>{
      if(!group.length)return NaN;
      const ys=group.filter(p=>p.a[0]>=a-.001&&p.a[0]<=b+.001).map(p=>p.b[1]);
      if(!ys.length||ys.some(y=>!eq(y,ys[0])))return NaN;
      return ys[0];
    });
    const [l,h]=next;
    if(!Number.isFinite(l+h)||h-l<.1||l<left-.001||h>right+.001)return;
    // Confirm the whole strip fits. A re-entrant edge can fall between posts.
    const breaks=[a,...now.map(p=>p[0]).filter(x=>x>a&&x<b),b].sort((x,y)=>x-y);
    for(let k=1;k<breaks.length;k++){
      if(breaks[k]-breaks[k-1]<.00001)continue;
      const x=(breaks[k]+breaks[k-1])/2;
      const crossings=pairs(now).filter(([s,t])=>(s[0]>x)!==(t[0]>x)).map(([p])=>p[1]).sort((a,b)=>a-b);
      if(crossings.length!==2||l<crossings[0]||h>crossings[1])return;
    }
    parts.push({length:round(b-a),width:round(h-l)});
    edges.push([l,h]);
  }
  if(edges.length===2&&(!eq(edges[0][0],edges[1][0]))===(!eq(edges[0][1],edges[1][1])))return;
  const line=(i:number):XY[]=>[[lo,edges[0][i]],...(station!==undefined&&!eq(edges[0][i],edges[1][i])?
    [[station,edges[0][i]],[station,edges[1][i]]] as XY[]:[]),[hi,edges[edges.length-1][i]]];
  const ring=[...line(0),...line(1).reverse()].map(uv);
  if(r.axis===0)ring.reverse();
  const area=round(ringArea(ring));
  if(!eq(area,parts.reduce((n,p)=>n+p.width*p.length,0),.0001)||area<=0||area>scheduled+.005)return;
  return {ring,area,parts,sourceArea:round(sourceArea),joint,anchors:sides.flat().map(p=>p.handle)};
}

// Apply a single-storey vertical extension to the register once. An ambiguous
// FAR inclusion or uncertain footprint is not silently replaced with gross.
export function recalculate({ctx,scenario}:AreaContext,addition:number,stress=false):Review45|undefined{
  const {building:b,plan:p}=ctx;
  if(!p||!p.added||!p.floor||!p.address||!p.lotArea||!b.gross||!b.footprint||!b.above||
    !p.before.gross||!p.after.gross||!p.before.footprint||!p.after.footprint||
    !eq(p.after.gross-b.gross,p.added,.000001)||!eq(p.before.footprint,p.after.footprint,.000001)||
    !eq(b.footprint,p.before.footprint,.000001)||discrepancies(ctx).length||
    p.floor!==b.above+1||p.after.above!==p.floor||!Number.isFinite(addition)||addition<=0||
    (!stress&&addition>p.added+.005))return;
  const add=round(addition);
  const fullyIncluded=p.before.far!==undefined&&p.after.far!==undefined&&b.farArea!==undefined&&
    eq(p.after.far-p.before.far,p.added,.000001)&&eq(p.before.far,b.farArea,.000001);
  const gross=round(b.gross+add),far=fullyIncluded?round(b.farArea!+add):undefined;
  const next:Scenario={...scenario,above:p.floor,gross,far,footprint:b.footprint};
  const result=evaluateExtension({...ctx,plan:{...p,added:add,after:{...p.after,gross,far}}},next);
  return {...result,scenario:next};
}
export function studyArea(source:Evidence[],r:Revision,context?:AreaContext):AreaStudy{
  const trace=traceEnvelope(r.items);
  const out:AreaStudy={reason:trace.reason,outer:trace.ring,handles:trace.handles,notes:[]};
  if(!trace.ring)return out;
  out.outerArea=round(ringArea(trace.ring));
  const base=traceEnvelope(source);
  if(base.ring)out.sourceOuter=round(ringArea(base.ring));
  const stop=(reason:string)=>({...out,reason});
  if(!base.ring)return stop('원안 외곽을 확인할 수 없어 면적표와 대조하지 않았습니다.');
  if(!context?.ctx.plan?.added)return stop('변경 전후의 면적표가 있는 주 도면을 연결하세요.');
  if(r.items.length!==source.length||source.some((e,i)=>e.handle!==r.items[i].handle||e.layer!==r.items[i].layer))
    return stop('원안과 수정안의 객체가 일치하지 않습니다.');
  const {ctx,scenario}=context;
  const floor=grid(source,r,base.ring,trace.ring,context.ctx.plan.added);
  if(!floor)return stop('원안 면적표와 일치하는 기둥축 또는 단차 기준을 특정하지 못했습니다. 기둥과 기존 벽체가 표시된 상세도를 대조하세요.');
  out.floor=floor;
  out.notes.push('원안 증축면적과 일치한 기둥 중심 치수축을 수정안에 적용한 추정치입니다. 법정 구획 중심선, 외단열 특례와 돌출부 산입 여부를 확인하세요.');
  if(floor.joint.length)out.notes.push('단차는 기존 벽체 '+floor.joint.map(h=>'#'+h).join('·')+' 두 면의 중심으로 잡았습니다.');
  if(source.some(e=>/부속|돌출/.test(e.layer)))out.notes.push('외부 부속은 외곽 면적에서 분리했고, 한계선과 이격 검토에는 포함했습니다.');
  const review=recalculate(context,floor.area);
  if(!review)return stop('대장과 도면의 기존 수치, 한 층 수직증축 여부 및 건축면적 유지 조건을 확인하세요.');
  if(review.errors.length)return stop(review.errors.join(' '));
  out.review=review;
  out.prior=recalculate(context,ctx.plan!.added!);
  out.stress=recalculate(context,out.outerArea,true);
  out.notes.push('하부층 투영 범위 안에 수직증축한다고 가정해 기존 건축면적을 유지했습니다. 하부층 수평투영 및 처마·차양을 확인하세요.',
    review.scenario.far===undefined?'원안의 용적률 산입 범위가 불명확해 용적률 재산정을 보류합니다.':
      '원안 면적표처럼 증축분 전부를 연면적과 용적률 산정용 면적에 각각 한 번 더했습니다.',
    '기존 제외 옥탑은 따로 더하지 않았습니다. 증축층 계단실 편입과 공제 범위를 확인하세요.',
    '원안 입력란에서 대지·높이·용도·한도·주차 누계를 바꾸면 두 안에도 반영됩니다. 층수·건축면적·연면적·용적률 산정용 면적은 수정안 계산값을 사용합니다.');
  if(scenario.area!==ctx.plan!.lotArea)out.notes.push('산정 대지면적을 원안과 다르게 입력했습니다.');
  return out;
}
