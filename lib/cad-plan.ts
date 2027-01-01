import type {BuildingStudy} from './building-study';
import type {Point3Plan as Point,Opening} from './building-types';
import type {Box,InteriorPlan,PlanCommand,PlanSource} from './cad-plan-types';
import {massRing} from './design-mass';
import {unionArea} from './cad-union';

const round=(n:number)=>Number(n.toFixed(6));
export const width=(r:Box)=>round(r.x1-r.x0);
export const depth=(r:Box)=>round(r.y1-r.y0);
const rect=(r:Box):Point[]=>[[r.x0,r.y0],[r.x1,r.y0],[r.x1,r.y1],[r.x0,r.y1]];
const overlap=(a:Box,b:Box)=>Math.min(a.x1,b.x1)>Math.max(a.x0,b.x0)+1e-6&&Math.min(a.y1,b.y1)>Math.max(a.y0,b.y0)+1e-6;
const clean=(p:Point[]):Point[]=>massRing(p.map(([x,y])=>[round(x),round(y)]));
const stop=():never=>{throw new Error('직교 외벽과 좌측 상단의 기존 계단실, 우측 하단 화장실이 일치하는 기본평면도를 확인하세요.');};
const area=(p:Point[])=>round(unionArea([p])||stop());

// Inset each orthogonal run towards the interior. Keep the small step on
// the north side. Reject unsupported footprints instead of using a bounding box.
function insideBoundary(outer:Point[],d:number,stair:Box){
  const normals=outer.map(([x,y],i)=>{
    const [a,b]=outer[(i+1)%outer.length];
    if(x!==a&&y!==b)stop();
    return [Math.sign(y-b),Math.sign(a-x)];
  });
  const inner=clean(outer.map(([x,y],i)=>{
    const [u,v]=normals[i],[a,b]=normals[(i+outer.length-1)%outer.length];
    if(Math.abs(u+a)+Math.abs(v+b)!==2||!(u+a)||!(v+b))stop();
    return [x+d*(u+a),y+d*(v+b)];
  }));
  if(Math.abs((unionArea([outer,inner])??0)-area(outer))>.00001)stop();
  const xs=inner.map(p=>p[0]),left=Math.min(...xs),right=Math.max(...xs);
  const south=Math.min(...inner.map(p=>p[1]));
  if(stair.x0>left||stair.x1>=right||stair.x1<=left||stair.y0<=south||
    width(stair)<=0||depth(stair)<=0||Math.abs((unionArea([outer,rect(stair)])??0)-area(outer))>.00001)stop();
  const limits=[...new Set([...xs,stair.x1])].sort((a,b)=>b-a);
  const usable:Point[]=[[left,south],[right,south]];
  let last=south;
  for(let i=1;i<limits.length;i++){
    const x=(limits[i]+limits[i-1])/2;
    const cuts=inner.flatMap(([u,y],j)=>{
      const [v]=inner[(j+1)%inner.length];
      return x>Math.min(u,v)&&x<Math.max(u,v)?[y]:[];
    }).sort((a,b)=>a-b);
    if(cuts.length!==2||cuts[0]!==south)stop();
    if(x<stair.x1&&(cuts[1]>stair.y1||cuts[1]<=stair.y0))stop();
    const top=x<stair.x1?stair.y0:cuts[1];
    if(top!==last){
      if(i>1)usable.push([limits[i-1],last]);
      usable.push([limits[i-1],top]);last=top;
    }
  }
  usable.push([left,last]);
  const ring=clean(usable),usableArea=area(ring);
  const difference=(unionArea([inner,rect(stair)])??0)-width(stair)*depth(stair);
  if(Math.abs(usableArea-difference)>.00001)stop();
  return {inner,usable:ring,usableArea,south,right};
}

type Fixed=Pick<InteriorPlan,'plan'|'floor'|'bottom'|'height'|'outer'|'inner'|'usable'|'usableArea'|'add'>;
function arrange(f:Fixed,source:PlanSource,room:Box,x:number):InteriorPlan{
  const {t,shell,door:{width:w},stair,entry}=source;
  const {x0,y0,x1,y1}=room;
  const left=round(x0-t),north=round(y1+t),end=round(x+w);
  const fail=(m:string):never=>{throw new Error(f.plan+'안 · '+m);};
  if(![x0,y0,x1,y1,x,w,t,shell].every(Number.isFinite)||Math.min(t,shell,w,width(room),depth(room))<=0)
    fail('유효한 벽 두께와 실 치수를 입력하세요.');
  if(x<=x0+.000001||end>=x1-.000001)fail('문 개구가 칸막이 끝을 벗어납니다. 문을 옮기거나 실 폭을 늘리세요.');
  if(depth(room)<w+.000001)fail('안여닫이문 회전 공간보다 화장실 깊이가 작습니다.');
  const zone={x0:left,x1,y0,y1:north};
  if(overlap(zone,stair))fail('기존 계단실과 겹칩니다.');
  if(Math.abs((unionArea([f.usable,rect(zone)])??0)-f.usableArea)>.000002)
    fail('칸막이가 증축층 실내 경계를 벗어납니다.');
  const access={x0:entry.x,x1:entry.x+entry.width,y0:stair.y0-entry.width,y1:stair.y0};
  if(overlap(access,zone))fail('기존 계단 출입문 앞의 계획 여유 공간과 겹칩니다.');
  const approach={x0:x,x1:end,y0:north,y1:round(north+w)};
  if(Math.abs((unionArea([f.usable,rect(approach)])??0)-f.usableArea)>.000002)
    fail('화장실 문 앞에 문 폭만큼의 계획 여유 공간을 확보하세요.');
  const walls:Box[]=[{x0:left,x1:x0,y0,y1:north},{x0,x1:x,y0:y1,y1:north},{x0:end,x1,y0:y1,y1:north}];
  const swing={x0:x,x1:end,y0:y1-w,y1:north};
  if(source.columns.some(c=>walls.some(b=>overlap(c,b))||overlap(c,swing)||overlap(c,approach)))
    fail('칸막이 또는 출입문 영역이 상세도의 기둥과 겹칩니다.');
  const wallHeight=Math.min(f.height,2.7),doorHeight=2.1;
  if(wallHeight<=doorHeight||w>depth(room))fail('칸막이와 문 높이·회전 범위를 확인하세요.');
  const roomArea=round(width(room)*depth(room));
  const wallArea=round(walls.reduce((s,b)=>s+width(b)*depth(b),0));
  const thresholdArea=round(w*t);
  const storageArea=round(f.usableArea-roomArea-wallArea-thresholdArea);
  if(storageArea<=0||Math.abs(area(rect(zone))-roomArea-wallArea-thresholdArea)>.000003)
    fail('창고와 화장실의 면적 합계를 확인하세요.');
  const notes:string[]=[];
  if(source.columns.some(c=>Math.abs((unionArea([f.outer,rect(c)])??0)-area(f.outer))>.00001))
    notes.push('상세도 기둥 중 일부가 수정 외곽에 걸리거나 벗어납니다. 기둥은 원위치 기준이며 이설·보강을 검토하세요.');
  if(!source.columns.length)notes.push('대조할 기둥이 없어 기둥 간섭은 확인하지 못했습니다.');
  return {...f,room,door:{x,width:w},t,shell,stair,entry,wallHeight,doorHeight,walls,roomArea,
    wallArea,thresholdArea,storageArea,notes};
}

export function initialPlans(study:BuildingStudy){
  const src=study.interior;
  if(!src)throw new Error(study.interiorIssue||'증축층의 창고·화장실과 기존 계단실이 함께 표시된 기본평면도를 상세도 대조에 추가하세요.');
  return (['A','B'] as const).map(plan=>{
    const model=study.models.find(m=>m.id===plan),level=model?.floors.at(-1);
    if(!level||level.role!=='addition'||!model||level.floor!==study.count+1||
      study.models.filter(m=>m.id===plan).length!==1||![level.top,level.bottom,model.add].every(Number.isFinite)||
      level.top<=level.bottom||model.add<=0)return stop();
    const outer=clean(level.ring);
    const {inner,usable,usableArea,south,right}=insideBoundary(outer,src.shell,src.stair);
    if(Math.abs(right-src.room.x1)>.001)return stop();
    const room={x0:round(right-width(src.room)),x1:right,y0:south,y1:round(south+depth(src.room))};
    return arrange({plan,floor:level.floor,bottom:level.bottom,height:round(level.top-level.bottom),
      outer,inner,usable,usableArea,add:model.add},src,room,round(src.door.x+right-src.room.x1));
  });
}

export function revisePlans(plans:InteriorPlan[],src:PlanSource,cmd:PlanCommand){
  if(plans.length!==2||plans[0].plan!=='A'||plans[1].plan!=='B')stop();
  let changed=false;
  const revision=plans.map(prev=>{
    if(cmd.plan!=='both'&&cmd.plan!==prev.plan)return prev;
    const room={...prev.room};
    let x=prev.door.x;
    for(const op of cmd.ops){
      if(op.kind==='size'){
        if(op.width!==undefined)room.x0=round(room.x1-op.width);
        if(op.depth!==undefined)room.y1=round(room.y0+op.depth);
      }else if(op.kind==='wall'){
        if(op.axis==='x')room.x0=round(room.x0+op.delta);
        else room.y1=round(room.y1+op.delta);
      }else if(op.axis==='x')x=round(x+op.delta);
      else stop();
    }
    if(room.x0===prev.room.x0&&room.y1===prev.room.y1&&x===prev.door.x)return prev;
    changed=true;
    return arrange(prev,src,room,x);
  });
  if(!changed)throw new Error('현재 사본과 같은 치수입니다. 다른 변경량을 입력하세요.');
  return revision;
}

// Compare proposed junctions to actual window spans from the current façade.
// Window positions are conceptual, so report conflicts without relocating them.
export function windowConflicts(p:InteriorPlan,openings:Opening[]){
  const clash=new Set<string>();
  for(const o of openings){
    if(!o.section||o.section.sill>=p.wallHeight)continue;
    const x0=Math.min(o.a[0],o.b[0]),x1=Math.max(o.a[0],o.b[0]);
    const y0=Math.min(o.a[1],o.b[1]),y1=Math.max(o.a[1],o.b[1]);
    if(Math.abs(y0-(p.room.y0-p.shell))<.001&&Math.abs(y1-y0)<.001&&x0<p.room.x0-1e-6&&x1>p.room.x0-p.t+1e-6)
      clash.add('서측 칸막이 끝이 남측 창호 구간과 겹칩니다.');
    if(Math.abs(x1-(p.room.x1+p.shell))<.001&&Math.abs(x1-x0)<.001&&y0<p.room.y1+p.t-1e-6&&y1>p.room.y1+1e-6)
      clash.add('북측 칸막이 끝이 동측 창호 구간과 겹칩니다.');
  }
  return [...clash];
}
