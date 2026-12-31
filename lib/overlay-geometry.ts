import type { CadastralMap, XY } from './overlay-provider';
import type { CadSite, CadPath } from './overlay-cad';

export type Evidence=CadPath&{kind:'기둥'|'외곽'|'벽체선'};
type Segment=[XY,XY];
type Hit={point:XY;foot:XY;value:number;source:Evidence};
type Side={a:XY;b:XY;normal:XY;length:number;edge:Segment[]};
export type Limit={id:string;start:XY;end:XY;offset:number};
export type SideResult={
  direction:string;neighbor?:string;road:boolean;side:Side;cad:Side;
  limit?:Limit;actual?:Hit;drawing?:Hit;clear?:Hit;crosses:boolean;
};
const sub=(a:XY,b:XY):XY=>[a[0]-b[0],a[1]-b[1]];
const add=(a:XY,b:XY):XY=>[a[0]+b[0],a[1]+b[1]];
const mul=(v:XY,k:number):XY=>[v[0]*k,v[1]*k];
const dot=(a:XY,b:XY)=>a[0]*b[0]+a[1]*b[1];
const cross=(a:XY,b:XY)=>a[0]*b[1]-a[1]*b[0];
const dist=(a:XY,b:XY)=>Math.hypot(...sub(a,b));
const mix=(a:XY,b:XY,t:number)=>add(a,mul(sub(b,a),t));
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const centroid=(v:XY[])=>mul(v.reduce((s,p)=>add(s,p),[0,0] as XY),1/v.length);
const at=(p:XY,a:XY,b:XY)=>dot(sub(p,a),sub(b,a))/(dot(sub(b,a),sub(b,a))||1);
const foot=(p:XY,a:XY,b:XY)=>mix(a,b,clamp(at(p,a,b)));
const loop=(points:XY[]):Segment[]=>points.map((p,i)=>[p,points[(i+1)%points.length]]);
const path=(points:XY[]):Segment[]=>points.slice(1).map((p,i)=>[points[i],p]);
const signedArea=(ring:XY[])=>loop(ring).reduce((v,[p,q])=>v+cross(sub(p,ring[0]),sub(q,ring[0]))/2,0);
export const ringArea=(ring:XY[])=>Math.abs(signedArea(ring));
const rotate=(p:XY,r:number):XY=>[p[0]*Math.cos(r)-p[1]*Math.sin(r),p[0]*Math.sin(r)+p[1]*Math.cos(r)];

// Drop near-collinear intermediate marks for corner matching only. Keep the
// original finite segments, including all intermediate marks, for clearances.
function sides(ring:XY[]){
  if(ring.length<3||ring.length>256||ringArea(ring)<.01||
      ring.some(p=>p.length!==2||!p.every(Number.isFinite))||loop(ring).some(([a,b])=>dist(a,b)<.0001))return [];
  const sign=Math.sign(signedArea(ring));
  const indices=ring.map((_,i)=>i);
  const between=(i:number,j:number)=>Array.from({length:(j-i+ring.length)%ring.length+1},(_,k)=>ring[(i+k)%ring.length]);
  let changed=true;
  while(changed&&indices.length>3){
    changed=false;
    for(let i=0;i<indices.length;i++){
      const a=indices[(i+indices.length-1)%indices.length],b=indices[(i+1)%indices.length];
      if(between(a,b).every(p=>dist(p,foot(p,ring[a],ring[b]))<=.01)){
        indices.splice(i,1);changed=true;break;
      }
    }
  }
  if(indices.length>48)return [];
  return indices.map((i,k):Side=>{
    const j=indices[(k+1)%indices.length],a=ring[i],b=ring[j];
    const [x,y]=sub(b,a),length=dist(a,b);
    return {a,b,length,normal:mul([-y,x],sign/length),edge:path(between(i,j))};
  });
}
export function alignLots(map:XY[],drawing:XY[]){
  const target=sides(map);
  // Traverse both rings with the same winding. No reflection or fitted scale.
  const origin=sides(signedArea(drawing)*signedArea(map)<0?[...drawing].reverse():drawing);
  if(!target.length||target.length!==origin.length)return [];
  const source=centroid(origin.map(p=>p.a)),center=centroid(target.map(p=>p.a));
  return origin.map((_,shift)=>{
    const from=target.map((_,i)=>origin[(i+shift)%target.length]);
    let x=0,y=0;
    target.forEach(({a},i)=>{
      const u=sub(from[i].a,source),v=sub(a,center);
      x+=dot(u,v);y+=cross(u,v);
    });
    const r=Math.atan2(y,x);
    const project=(p:XY)=>add(center,rotate(sub(p,source),r));
    const residual=target.map(({a},i)=>dist(a,project(from[i].a)));
    const max=Math.max(...residual),rms=Math.sqrt(residual.reduce((s,e)=>s+e*e,0)/target.length);
    return {angle:r*180/Math.PI,project,residual,max,rms,from,target,shift};
  }).sort((a,b)=>a.rms-b.rms);
}

function neighborOf(side:Side,map:CadastralMap){
  const labels=new Map<string,string>();
  for(const n of map.near){
    const contacts:[number,number][]=[];
    for(const [p,q] of loop(n.ring)){
      const u=at(p,side.a,side.b),v=at(q,side.a,side.b);
      const start=Math.max(0,Math.min(u,v)),end=Math.min(1,Math.max(u,v));
      if(end<=start)continue;
      if([start,end].every(t=>{
        const x=mix(side.a,side.b,t);return dist(x,foot(x,p,q))<.018;
      }))contacts.push([start,end]);
    }
    let covered=0;
    for(const [lo,hi] of contacts.sort((a,b)=>a[0]-b[0])){
      if(lo>covered+.0005)break;
      covered=Math.max(covered,hi);
    }
    if(covered>.9995)labels.set(n.pnu,n.label);
  }
  return labels.size===1?[...labels.values()][0]:undefined;
}
function lineAt(side:Side,map:CadastralMap){
  const matched:Limit[]=[];
  for(const {id,points} of map.limits){
    for(const [start,end] of path(points)){
      const u=at(start,side.a,side.b),v=at(end,side.a,side.b);
      const left=Math.max(0,Math.min(u,v)),right=Math.min(1,Math.max(u,v));
      if(right-left<.95)continue;
      const a=dot(sub(start,side.a),side.normal),b=dot(sub(end,side.a),side.normal);
      const offset=(a+b)/2;
      // Only near-parallel, positive inward offsets along the subject edge.
      // Neither the opposite block nor a single crossing identifies a setback.
      if(offset<.05||offset>Math.min(10,side.length*.8)||Math.abs(a-b)>.02||
        Math.abs(a-b)/dist(start,end)>.004)continue;
      const mid=mix(start,end,(.5-u)/(v-u));
      if(!inside(mid,map.ring))continue;
      const closest=Math.min(...loop(map.ring).map(([c,d])=>dist(mid,foot(mid,c,d))));
      if(closest+.03<offset)continue;
      matched.push({id,start,end,offset});
    }
  }
  return matched.length===1?matched[0]:undefined;
}
function inside(p:XY,ring:XY[]){
  let yes=false;
  for(const [a,b] of loop(ring)){
    if(dist(p,foot(p,a,b))<1e-7)return true;
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;
  }
  return yes;
}

function nearest(side:Side,items:Evidence[]){
  let best:Hit|undefined;
  const update=(p:XY,q:XY,source:Evidence)=>{
    const value=dist(p,q);
    if(!best||value<best.value)best={value,point:p,foot:q,source};
  };
  for(const source of items)for(const [p,q] of path(source.points))for(const [a,b] of side.edge){
    const e=sub(b,a),d=sub(q,p),det=cross(e,d);
    if(Math.abs(det)>1e-12){
      const t=cross(sub(p,a),d)/det,u=cross(sub(p,a),e)/det;
      if(t>=0&&t<=1&&u>=0&&u<=1){const hit=mix(a,b,t);update(hit,hit,source);}
    }
    update(p,foot(p,a,b),source);update(q,foot(q,a,b),source);
    update(foot(a,p,q),a,source);update(foot(b,p,q),b,source);
  }
  return best;
}
// Signed clearance of the most exposed point. Clip each segment to the actual
// line span first, so an extension of a short line cannot create a violation.
function setback(side:Side,limit:Limit,items:Evidence[]){
  const {start,end}=limit;
  const [x,y]=sub(end,start),perp:XY=[-y,x];
  const normal=mul(perp,Math.sign(dot(perp,side.normal))/dist(start,end));
  let best:Hit|undefined;
  for(const source of items)for(const [p,q] of path(source.points)){
    const u=at(p,start,end),v=at(q,start,end);
    if(Math.max(u,v)<0||Math.min(u,v)>1)continue;
    const ends=Math.abs(v-u)<1e-10?[0,1]:[clamp((0-u)/(v-u)),clamp((1-u)/(v-u))];
    for(const t of ends){
      const point=mix(p,q,t),value=dot(sub(point,start),normal);
      if(!best||value<best.value)best={point,value,foot:foot(point,start,end),source};
    }
  }
  return best;
}
export function evidence(s:CadSite):Evidence[]{
  const out:Evidence[]=[];
  for(const p of [...s.supports,...s.outlines]){
    out.push({handle:p.handle,layer:p.layer,points:[...p.ring,p.ring[0]],kind:s.outlines.includes(p)?'외곽':'기둥'});
  }
  for(const w of s.walls)out.push({...w,kind:'벽체선'});
  return out;
}
export function reviewOverlay(map:CadastralMap,site:CadSite,items:Evidence[],shift?:number){
  const choices=alignLots(map.ring,site.ring);
  const error=(message:string)=>({message,choices,output:undefined});
  if(!choices.length)return error('대응하는 대지 꼭짓점을 찾지 못했습니다. 같은 필지의 지적경계와 닫힌 대지선을 확인하세요.');
  if(!items.length)return error('대지 부근에서 검토할 건물 외곽·벽체선·기둥을 찾지 못했습니다.');
  if(items.reduce((n,i)=>n+i.points.length,0)>15000||items.some(i=>i.points.length<2||i.points.some(p=>!p.every(Number.isFinite))))
    return error('검토할 선분의 수나 좌표 범위를 확인하세요.');
  const fit=shift===undefined?choices[0]:choices.find(c=>c.shift===shift);
  if(!fit||fit.max>.30||fit.rms>.20||Math.abs(site.area/ringArea(map.ring)-1)>.10)
    return error('대지 형상·축척 또는 방향 차이가 큽니다. 단위와 필지를 다시 확인하세요.');
  if(shift===undefined&&choices.length>1&&choices[1].rms-fit.rms<=.04)
    return error('비슷한 정렬 방향이 여러 개입니다. 대지와 도로 방향을 확인하고 회전각을 선택하세요.');
  const mapped=items.map(e=>({...e,points:e.points.map(fit.project)}));
  const outside=mapped.some(e=>e.points.some(p=>!inside(p,map.ring)));
  const rows=fit.target.map((side,i):SideResult=>{
    const cad=fit.from[i];
    const neighbor=neighborOf(side,map),road=!!neighbor&&/도$/.test(neighbor);
    const [x,y]=side.normal;
    const direction=Math.abs(x)>Math.abs(y)?(x>0?'서':'동'):(y>0?'남':'북');
    const actual=nearest(side,mapped),drawing=nearest(cad,items);
    const limit=lineAt(side,map);
    const clear=limit&&setback(side,limit,mapped);
    return {side,cad,direction,neighbor,road,actual,drawing,limit,clear,crosses:!!actual&&actual.value<1e-7};
  });
  return {message:'',choices,output:{fit,rows,mapped,base:site.ring.map(fit.project),outside,
    boundaryAlert:outside||rows.some(row=>row.crosses)}};
}
export type OverlayResult=NonNullable<ReturnType<typeof reviewOverlay>['output']>;
export function statusOf(row:SideResult,uncertainty:number){
  const u=Math.max(.001,uncertainty);
  if(row.crosses)return '경계 접촉·교차 확인';
  if(row.limit){
    if(!row.clear)return '한계선 범위 확인';
    if(row.clear.value < -u)return '침범 의심';
    return row.clear.value>u?'선 안쪽 후보':'오차 범위 내';
  }
  if(!row.neighbor||row.road||!row.actual)return row.road?'도로 기준 확인':'인접 필지 확인';
  if(row.actual.value<.5-u)return '0.5m 미만 추정';
  return row.actual.value>.5+u?'0.5m 이상 추정':'0.5m 경계 확인';
}
