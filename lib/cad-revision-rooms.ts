import type {CadScan} from './cad-client';
import {unionArea} from './cad-union';

type Point=[number,number];
type Box=[number,number,number,number];
type Tag={name:string;handle:string;position:Point};
export type RevisionRoom=Tag&{ring:Point[];area:number|null;method:string};
const inside=([x,y]:Point,[l,b,r,t]:Box)=>x>=l&&x<=r&&y>=b&&y<=t;
const mm=(n:number)=>Math.round(n*1000)/1000;
const sqm=(n:number)=>Math.round(n)/1e6;
const walls=/(?:^|[-_ ])(?:WALL?|벽체|벽|내벽|외벽|기존RC|마감)(?:$|[-_ ])/i;
const returns=/(?:^|[-_ ])(?:WID|WIN(?:DOW)?|DOR|DOOR|COL|FIN|창호|창문|출입문|기둥)(?:$|[-_ ])/i;
const boundary=/(?:^|[-_ ])(?:ROOM|SPACE|RM|ROOMAREA|AREA|BOUNDARY|실면적|실경계|면적|실구획|실명|공간)(?:$|[-_ ])/i;
const skipLayer=/^(?:LV61[1-9]-|DEFPOINT)|(?:도곽|일람|외곽|공용면적|연면적|건축면적|대지|표제|SHEET|TABLE|SITE)/i;
function roomName(text:string,layer:string){
  const name=text.normalize('NFKC').trim().replace(/\s+/g,' ');
  const t=name.replace(/\s+/g,'');
  if(skipLayer.test(layer)||name.length>32||!t||/평면|단면|상세|검토|면적|층고|축척|[㎡²=]|M2$|^(?:UP|DN|ELEV\.?|EL|FL|GL|RF|PH|\d+층)$/i.test(t))return;
  if(!/^[\p{L}\d][\p{L}\d .()·~_′'/-]*$/u.test(name))return;
  if(/^(?:[A-Z]?\d{1,4}(?:[~-]\d{1,4})?호(?:실)?|[가-힣A-Z0-9-]{1,14}실|(?:[A-Z0-9-]{0,5})(?:현관|거실|복도|계단|로비|창고|주방|소매점|사무소|판매점|상가|공동취사장|식당|홀|방|욕실|다용도실|테라스|발코니|주차장|라운지|점포|서재|침실|작업장|휴게공간|사무공간)(?:[-A-Z0-9]{0,5})?|(?:OFFICE|ROOM|HALL|STORE|STORAGE|KITCHEN|BEDROOM|LOBBY|WC|TOILET|STAIR)[A-Z0-9-]*)$/iu.test(t))return name;
  if(/(?:^|[-_ ])(?:ROOMS?|RM|SPACE|실명|실이름)(?:$|[-_ ])/i.test(layer)&&/[\p{L}\d]/u.test(t))return name;
}

// Boundary points and shared annotations are ambiguous. Never assign the
// whole area to a label that merely touches a closed line.
function contains(ring:Point[],[x,y]:Point){
  let yes=false;
  for(let i=0;i<ring.length;i++){
    const [u,v]=ring[i],[a,b]=ring[(i+1)%ring.length];
    if(Math.abs((x-u)*(b-v)-(y-v)*(a-u))<=.001*Math.hypot(a-u,b-v)&&
      x>=Math.min(a,u)-.001&&x<=Math.max(a,u)+.001&&y>=Math.min(b,v)-.001&&y<=Math.max(b,v)+.001)return false;
    if((v>y)!==(b>y)&&x<u+(y-v)*(a-u)/(b-v))yes=!yes;
  }
  return yes;
}

type Line={at:number;spans:Point[]};
function axes(s:CadScan,b:Box){
  const maps=[new Map<number,Point[]>(),new Map<number,Point[]>()];
  const bridges=[new Map<number,Point[]>(),new Map<number,Point[]>()];
  for(const path of s.openPaths??[]){
    if(skipLayer.test(path.layer))continue;
    const target=walls.test(path.layer)?maps:returns.test(path.layer)?bridges:undefined;
    if(!target)continue;
    for(let i=1;i<path.points.length;i++){
      const a=path.points[i-1],z=path.points[i];
      if(!inside(a,b)||!inside(z,b))continue;
      for(const k of [0,1]){
        if(Math.abs(a[k]-z[k])>.1)continue;
        const u=a[1-k],v=z[1-k],at=mm((a[k]+z[k])/2);
        if(Math.abs(u-v)<10)continue;
        const parts=target[k].get(at)??[];
        parts.push([mm(Math.min(u,v)),mm(Math.max(u,v))]);target[k].set(at,parts);
      }
    }
  }
  return maps.map((m,i)=>[...m].map(([at,parts])=>{
    // Only fill a gap when both ends coincide with independent fragments
    // of the same wall face. A window or column is never a wall by itself.
    const fill=(bridges[i].get(at)??[]).filter(([u,v])=>
      parts.some(p=>p[1]===u)&&parts.some(p=>p[0]===v));
    const spans:Point[]=[];
    for(const part of [...parts,...fill].sort((a,b)=>a[0]-b[0])){
      const last=spans.at(-1);
      if(last&&part[0]<=last[1]+.01)last[1]=Math.max(last[1],part[1]);
      else spans.push(part);
    }
    return {at,spans};
  }));
}

// A short jamb or a column edge by itself cannot define a room. A broken
// wall needs separated fragments near both corners, or a long dominant run.
function support(line:Line,lo:number,hi:number,perpendicular?:Line[]){
  const span=hi-lo;
  let len=0,l=hi,r=lo,parts=0,longest=0;
  for(const [u,v] of line.spans){
    const a=Math.max(u,lo),z=Math.min(v,hi);
    if(z<=a)continue;
    len+=z-a;parts++;l=Math.min(l,a);r=Math.max(r,z);longest=Math.max(longest,z-a);
  }
  if(longest>=.55*span||len>=.65*span)return 2;
  if(parts>=2&&len>=.08*span&&l-lo<=.15*span&&hi-r<=.15*span){
    if(len>=.3*span)return 1;
    // Where most of a side is missing, require actual jamb returns. This
    // rejects a row of disconnected column faces as a false room boundary.
    let returns=0;
    for(const p of perpendicular??[]){
      if(p.at<lo||p.at>hi||!line.spans.some(([a,b])=>a===p.at||b===p.at))continue;
      if(p.spans.some(([a,b])=>b-a>=60&&b-a<=350&&(a===line.at||b===line.at)))returns++;
    }
    if(returns>=2)return 1;
  }
  return 0;
}
function sides(lines:Line[],center:number,cross:number,direction:number){
  return lines.filter(p=>(p.at-center)*direction>1&&
    p.spans.some(([a,b])=>a<=cross+2500&&b>=cross-2500&&(b-a>=300||p.spans.length>=2)))
    .sort((a,b)=>direction*(a.at-b.at)).slice(0,8);
}
function divides(p:Line,lo:number,hi:number){
  // A partial return into a plan can create a stepped room. Even an open
  // U or L partition invalidates the area of its outer bounding rectangle.
  return support(p,lo,hi)===2||p.spans.some(([u,v])=>
    Math.min(v,hi)-Math.max(u,lo)>=Math.max(600,.2*(hi-lo)));
}
function inferred(lines:Line[][],tag:Tag,tags:Tag[]):Box|undefined{
  const [x,y]=tag.position;
  const west=sides(lines[0],x,y,-1),east=sides(lines[0],x,y,1);
  const south=sides(lines[1],y,x,-1),north=sides(lines[1],y,x,1);
  let best:Box|undefined,size=Infinity;
  for(const w of west)for(const e of east)for(const s of south)for(const n of north){
    const l=w.at,r=e.at,b=s.at,t=n.at,area=(r-l)*(t-b);
    if(area>=size||Math.min(r-l,t-b)<600||area<1e6)continue;
    const v0=support(w,b,t,lines[1]),v1=support(e,b,t,lines[1]);
    if(!v0||!v1)continue;
    const h0=support(s,l,r,lines[0]),h1=support(n,l,r,lines[0]);
    if(!h0||!h1||v0+v1+h0+h1<6)continue;
    const box:Box=[l,b,r,t];
    if(tags.some(q=>q!==tag&&inside(q.position,box)))continue;
    if(lines[0].some(p=>p.at>l+1&&p.at<r-1&&divides(p,b,t))||
      lines[1].some(p=>p.at>b+1&&p.at<t-1&&divides(p,l,r)))continue;
    best=box;size=area;
  }
  return best;
}

export function revisionRooms(s:CadScan,bounds:Box):{rooms:RevisionRoom[];warnings:string[]}{
  const tags:Tag[]=[],warnings:string[]=[];
  for(const t of s.texts){
    if(!t.position||!inside(t.position,bounds))continue;
    const name=roomName(t.text,t.layer);
    if(name)tags.push({name,position:t.position,handle:t.handle});
  }
  const rooms:RevisionRoom[]=[],lines=axes(s,bounds);
  const explicit=new Map<Tag,RevisionRoom[]>(),ambiguous=new Set<Tag>();
  for(const shape of s.shapes){
    if(shape.type!=='polyline'||!shape.ring||shape.flat===false||!boundary.test(shape.layer)||
      skipLayer.test(shape.layer)||!shape.ring.every(p=>inside(p,bounds)))continue;
    const ring=shape.ring.map(([x,y]):Point=>[x,y]);
    if(ring.length&&ring[0][0]===ring.at(-1)![0]&&ring[0][1]===ring.at(-1)![1])ring.pop();
    const area=unionArea([ring]);
    if(!area||Math.abs(area-shape.area)>Math.max(1,area*.0001))continue;
    const enclosed=tags.filter(t=>contains(ring,t.position));
    if(enclosed.length!==1){for(const t of enclosed)ambiguous.add(t);continue;}
    const t=enclosed[0],candidates=explicit.get(t)??[];
    candidates.push({...t,handle:shape.handle,ring,area:sqm(area),method:'실명·폐합 경계'});
    explicit.set(t,candidates);
  }
  let estimated=0,held=0;
  const heavy=tags.length>150||lines.some(axis=>axis.length>750);
  for(const tag of tags){
    const candidates=explicit.get(tag)??[];
    if(candidates.length===1){rooms.push(candidates[0]);continue;}
    const box=!heavy&&!candidates.length&&!ambiguous.has(tag)&&inferred(lines,tag,tags);
    if(box){
      const [l,b,r,t]=box;
      rooms.push({...tag,ring:[[l,b],[r,b],[r,t],[l,t]],area:sqm((r-l)*(t-b)),method:'벽선 직사각형 추정'});
      estimated++;
    }else{
      rooms.push({...tag,ring:[],area:null,method:'실명 확인 · 경계 보류'});held++;
    }
  }
  if(estimated)warnings.push('벽선 직사각형 추정 '+estimated+'실 · 개구부를 이은 비교용 면적으로 돌출부·기둥·부속 공간을 확인하세요.');
  if(held)warnings.push('경계 근거가 부족하거나 중복된 '+held+'실은 면적 비교를 보류합니다.');
  if(heavy)warnings.push('복잡한 평면의 벽선 추정을 생략했습니다.');
  return {rooms,warnings};
}
