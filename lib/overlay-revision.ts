import type { Evidence, OverlayResult, SideResult } from './overlay-geometry';
import type { XY } from './overlay-provider';

export type Variant='buffer'|'compact';
type Axis=0|1;
type Cut={at:number;move:number};
type Adjustment={index:number;axis:Axis;sign:number;origin:number;move:number;cuts:Cut[];
  finishMove:number;depth?:number;fixedEnd:number;fixedSpan:XY};
export type Revision={
  mode:Variant;margin:number;before:OverlayResult;after:OverlayResult;items:Evidence[];
  changes:{handle:string;layer:string;kind:Evidence['kind'];min:number;max:number}[];
  axis:Axis;adjustments:Adjustment[];hasCore:boolean;width:number;nextWidth:number;
};
export type Attempt={result?:Revision;reason:string};
export const label=(mode:Variant)=>mode==='buffer'?'오차 반영안':'최소 조정안';
export const fixed=(v:Evidence)=>/기존|존치|보존|(?:^|[-_ ])(?:EXIST(?:ING)?|FIXED|KEEP)(?:$|[-_ ])/i.test(v.layer);
const finish=(v:Evidence)=>/마감|(?:^|[-_ ])FIN(?:ISH)?(?:$|[-_ ])/i.test(v.layer);
const dot=(p:XY,q:XY)=>p[0]*q[0]+p[1]*q[1];
const length=(p:XY,q:XY)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const bounds=(vs:number[]):XY=>[Math.min(...vs),Math.max(...vs)];
const ceil=(v:number,grid:number)=>Math.max(0,Math.ceil((v-1e-7)/grid)*grid);
const fail=(reason:string):Attempt=>({reason});
const direction=(v:XY):Axis=>Math.abs(v[0])>Math.abs(v[1])?0:1;
const closed=(e:Evidence)=>e.points.length>2&&length(e.points[0],e.points[e.points.length-1])<1e-7;
const inner=(row:SideResult)=>Math.max(row.limit?.offset??0,row.road||!row.neighbor?0:.50);
const round=(v:number)=>Math.round(v*1e6)/1e6;
const EPS=1e-6;
const complete=(r:SideResult)=>Number.isFinite(r.actual?.value)&&Number.isFinite(r.drawing?.value)&&
  !!r.neighbor&&(!r.limit||Number.isFinite(r.clear?.value)&&Number.isFinite(r.limit.offset));
function normal(row:SideResult):XY{
  if(!row.limit)return row.side.normal;
  const {start:a,end:b}=row.limit;
  const v:XY=[a[1]-b[1],b[0]-a[0]];
  const k=Math.sign(dot(v,row.side.normal))/length(a,b);
  return [v[0]*k,v[1]*k];
}
// Work in the model's own axes. For each parallel facade choose up to two
// empty coordinate intervals, keeping column sections and wall pairs rigid.
// Never scale a whole drawing to make its reported setbacks fit.
function bands(items:Evidence[],x:(p:XY)=>number,width:number,move:number){
  const spans=items.filter(e=>e.kind==='기둥'||(e.kind==='벽체선'&&closed(e))).map(e=>bounds(e.points.map(x)));
  const levels=[...new Set(items.flatMap(e=>e.points.map(p=>round(x(p)))))].sort((a,b)=>a-b);
  const gaps:{at:number;cap:number}[]=[];
  for(let i=1;i<levels.length;i++){
    const a=levels[i-1],b=levels[i],at=(a+b)/2;
    if(a>width*.46||b-a<.36||spans.some(([lo,hi])=>lo<at&&hi>at))continue;
    gaps.push({at,cap:Math.min((b-a)*.62,b-a-.30)});
  }
  // Distribute a deep retreat across two bays if there is room to do so.
  if(move>=.5){
    const two=gaps.filter(g=>g.cap+EPS>=move/2).slice(0,2);
    if(two.length===2)return two.map(({at})=>({at,move:move/2}));
  }
  const g=gaps.find(g=>g.cap+EPS>=move);
  return g?[{at:g.at,move}]:[];
}
function displace(p:XY,e:Evidence,a:Adjustment){
  if(fixed(e))return 0;
  const x=(p[a.axis]-a.origin)*a.sign;
  if(a.depth!==undefined){
    // Where the finish wraps a retained core only the outer build-up can
    // change. The coordinate of the concrete face itself must stay fixed.
    if(finish(e))return a.finishMove*Math.max(0,1-x/a.depth)*a.sign;
    // Ends abutting the inside face of a fixed core stay on that face.
    const y=p[a.axis===0?1:0];
    if(e.kind==='벽체선'&&x>=a.fixedEnd-EPS&&x<a.fixedEnd+.30&&
      y>=a.fixedSpan[0]-.30&&y<=a.fixedSpan[1]+.30)return 0;
    if(e.kind==='기둥'&&x<=a.fixedEnd+EPS){
      const [lo,hi]=bounds(e.points.map(q=>q[a.axis===0?1:0]));
      if(lo<=a.fixedSpan[1]&&hi>=a.fixedSpan[0])return 0;
    }
  }
  return a.cuts.reduce((sum,g)=>sum+(x<g.at?g.move:0),0)*a.sign;
}
function stable(before:Evidence,after:Evidence){
  for(let i=1;i<before.points.length;i++){
    const p=before.points[i-1],q=before.points[i],r=after.points[i-1],s=after.points[i];
    const u:XY=[q[0]-p[0],q[1]-p[1]],v:XY=[s[0]-r[0],s[1]-r[1]];
    if(dot(u,v)<=0||length(r,s)<Math.min(.02,length(p,q))-EPS)return false;
    if((before.kind==='기둥'||(closed(before)&&before.kind==='벽체선'))&&length(u,v)>EPS)return false;
  }
  return !fixed(before)||before.points.every((p,i)=>length(p,after.points[i])<EPS);
}
export function planRevision(before:OverlayResult,items:Evidence[],mode:Variant,
  recheck:(items:Evidence[])=>OverlayResult|undefined):Attempt{
  const {rows,fit}=before;
  if(items.length>650||items.reduce((a,e)=>a+e.points.length,0)>4000)return fail('한 층의 외곽과 기둥만 담은 상세도로 범위를 줄이세요.');
  if(!items.some(e=>e.kind!=='기둥'&&!fixed(e))||items.length!==before.mapped.length)
    return fail('외벽이나 건물 외곽을 포함한 전체 도면이 필요합니다.');
  if(before.boundaryAlert||!Number.isFinite(fit.max)||rows.some(r=>!complete(r)))
    return fail('경계 이탈, 미확인 인접 필지 또는 지정선 투영 범위를 먼저 확인하세요.');
  if(items.some((e,i)=>e.points.length!==before.mapped[i].points.length||e.handle!==before.mapped[i].handle||
    e.points.some((p,j)=>!p.every(Number.isFinite)||length(fit.project(p),before.mapped[i].points[j])>EPS)))
    return fail('원본과 중첩 좌표가 달라 다시 읽어야 합니다.');
  const margin=mode==='buffer'?Math.max(.10,fit.max):.05;
  const adjustments:Adjustment[]=[];
  const pinned=items.filter(fixed);
  for(const [index,row] of rows.entries()){
    const target=inner(row);
    if(!target)continue;
    const axis=direction(row.cad.normal),other=axis===0?1:0;
    const sign=Math.sign(row.cad.normal[axis]);
    const angle=fit.angle*Math.PI/180;
    const v:XY=axis===0?[Math.cos(angle)*sign,Math.sin(angle)*sign]:[-Math.sin(angle)*sign,Math.cos(angle)*sign];
    const gain=dot(v,row.side.normal),lineGain=dot(v,normal(row));
    const needed=Math.max((target+margin-row.actual!.value)/gain,
      (target+margin-row.drawing!.value)/Math.abs(row.cad.normal[axis]),
      row.clear?(margin-row.clear.value)/lineGain:0);
    if(needed<=EPS)continue;
    if(!Number.isFinite(needed)||Math.min(gain,lineGain,Math.abs(row.cad.normal[axis]))<.97)
      return fail('대지 변과 도면 축의 각도 차이가 커 수동 배치가 필요합니다.');
    if(adjustments.some(a=>a.axis!==axis||a.sign===sign))return fail('여러 방향의 수정이 겹칩니다. 한 쌍의 마주 보는 경계만 자동 조정합니다.');
    const move=ceil(needed,needed>.4?.05:.01);
    const [low,high]=bounds(items.flatMap(e=>e.points.map(p=>p[axis])));
    const origin=sign===1?low:high,width=high-low;
    const x=(p:XY)=>(p[axis]-origin)*sign;
    const cuts=bands(items,x,width,move);
    if(!cuts.length||move>width*.30)return fail('기둥 단면과 내부 구간을 유지할 조정 폭이 부족합니다.');
    const a:Adjustment={index,axis,sign,origin,move,cuts,finishMove:0,fixedEnd:0,fixedSpan:[0,0]};
    if(pinned.length){
      const core=pinned.flatMap(e=>e.points);
      const [depth,end]=bounds(core.map(x));
      if(depth<cuts[cuts.length-1].at){
        if(depth<.04||end>width*.5||!items.some(e=>finish(e)&&e.points.some(p=>x(p)<.001)))
          return fail('고정 구조체와 수정 구간이 겹칩니다. 구조체와 마감 경계를 확인하세요.');
        const skins=items.filter(finish);
        const skin=recheck(skins)?.rows[index];
        if(!skin?.actual||!skin.drawing||!complete(skin)||row.limit&&!skin.clear)return fail('고정 구조체의 마감 거리를 확인할 수 없습니다.');
        a.depth=depth;a.fixedEnd=end;a.fixedSpan=bounds(core.map(p=>p[other]));
        a.finishMove=ceil(Math.max((target+margin-skin.actual.value)/gain,
          (target+margin-skin.drawing.value)/Math.abs(row.cad.normal[axis]),skin.clear?(margin-skin.clear.value)/lineGain:0),.01);
        if(depth-a.finishMove<.04999||a.finishMove>move+EPS)
          return fail('기존 구조를 유지하면 마감 공간이 부족합니다. 구조와 외피 상세를 다시 검토하세요.');
      }
    }
    adjustments.push(a);
  }
  if(!adjustments.length)return fail('확인된 건축한계선과 인접대지 거리에서 이 조건으로 조정할 부분이 없습니다.');
  const axis=adjustments[0].axis;
  const [low,high]=bounds(items.flatMap(e=>e.points.map(p=>p[axis])));
  const width=high-low;
  // A shared interval may close from both ends; once the cuts cross, reject.
  if(adjustments.reduce((t,a)=>t+a.move,0)>width*.32||adjustments.reduce((t,a)=>t+a.cuts[a.cuts.length-1].at,0)>width+EPS)
    return fail('양쪽 조정 구간이 겹치거나 축소 폭이 큽니다. 수동 재배치가 필요합니다.');
  const moved=items.map(e=>({...e,points:e.points.map(p=>{
    const q:XY=[...p];
    for(const a of adjustments)q[axis]+=displace(p,e,a);
    return q;
  })}));
  if(moved.some((e,i)=>!stable(items[i],e)))return fail('도형이 역전되거나 기둥·부속의 단면이 달라져 생성을 중단했습니다.');
  const after=recheck(moved);
  if(!after||after.boundaryAlert||after.fit.shift!==fit.shift||after.rows.length!==rows.length)
    return fail('수정 후 경계에 닿거나 정렬이 달라졌습니다. 원본을 확인하세요.');
  for(const [i,r] of after.rows.entries()){
    const orig=rows[i],goal=inner(orig);
    if(!r.actual||!r.drawing||!complete(r)||r.neighbor!==orig.neighbor||r.limit?.id!==orig.limit?.id||
      (orig.limit&&(!r.clear||r.clear.value+EPS<margin))||
      (goal>0&&Math.min(r.actual.value,r.drawing.value)+EPS<goal+margin))
      return fail(orig.direction+'측 재검토에서 목표 여유를 확보하지 못했습니다. 원본과 고정 영역을 확인하세요.');
  }
  const changes=moved.flatMap((e,i)=>{
    const [min,max]=bounds(e.points.map((p,j)=>p[axis]-items[i].points[j][axis]));
    return Math.max(Math.abs(min),Math.abs(max))>EPS?[{layer:e.layer,handle:e.handle,kind:e.kind,min,max}]:[];
  });
  const [lo,hi]=bounds(moved.flatMap(e=>e.points.map(p=>p[axis])));
  return {reason:'',result:{mode,margin,before,after,items:moved,changes,axis,adjustments,hasCore:!!pinned.length,width,nextWidth:hi-lo}};
}
