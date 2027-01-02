import type {CadScan} from './cad-client';
import type {FloorPair} from './cad-revision-floors';

export type Point=[number,number];
export type Box=[number,number,number,number];
export type Kind='벽체'|'실'|'창'|'문'|'도형';
export type Part={
  key:string;handle:string;kind:Kind;label:string;pts:Point[];closed:boolean;
  center:Point;width:number;height:number;area?:number;boxOnly?:boolean;
};
export type Pair={a?:Part;b?:Part;held?:boolean};
export function limits(pts:Point[]):Box{
  let x=Infinity,y=x,u=-x,v=u;
  for(const p of pts){x=Math.min(x,p[0]);y=Math.min(y,p[1]);u=Math.max(u,p[0]);v=Math.max(v,p[1]);}
  return [x,y,u,v];
}
export function geometry(pts:Point[]){
  const [x,y,u,v]=limits(pts);
  return {center:[(x+u)/2,(y+v)/2] as Point,width:u-x,height:v-y};
}
const review=/^(?:LV(?:-?LAB)?[-_]?6(?:1[1-6])[-_]|LV-(?:REVIEW|CHANGE)|DEFPOINTS$)|(?:^|[-_ ])(?:DIM|GRID|TEXT|NOTE|HATCH|AXIS|FRAME)(?:$|[-_ ])|치수|주석|도곽|중심선|축선|철거표기/i;
function category(layer:string):Kind{
  if(/창호|창문|유리창|(?:^|[^A-Z])(?:WIN(?:DOW)?S?|WID|GLAZ)(?:$|[^A-Z])/.test(layer))return '창';
  if(/출입문|현관문|방화문|^문$|(?:^|[^A-Z])(?:DOR|DOORS?)(?:$|[^A-Z])/.test(layer))return '문';
  if(/벽체|내벽|외벽|기존RC|신설벽|(?:^|[^A-Z])(?:(?:EX|A|E)?WALL?S?)(?:$|[^A-Z])/.test(layer))return '벽체';
  return '도형';
}
function rect([x,y,u,v]:Box):Point[][]{
  if(x===u||y===v)return [[[x,y],[u,v]]];
  return [[[x,y],[u,y],[u,v],[x,v]]];
}
export function extractParts(s:CadScan,box:Box,roomHandles:Set<string>){
  const parts:Part[]=[];
  let missing=0;
  function push(handle:string,raw:string,pts:Point[],type:string,closed:boolean,area?:number,boxOnly=false){
    if(review.test(raw)||roomHandles.has(handle))return;
    if(pts.length<2){missing++;return;}
    const g=geometry(pts),[x,y]=g.center;
    if(x<box[0]||x>box[2]||y<box[1]||y>box[3]||g.width+g.height<.001)return;
    const layer=raw.normalize('NFKC').toUpperCase().trim(),kind=category(layer);
    const label=raw+(boxOnly?' · 외접 범위':'');
    parts.push({...g,kind,label,handle,key:layer+'|'+type,pts,closed,area,boxOnly});
  }
  for(const e of s.openPaths??[])push(e.handle,e.layer,e.points,'path',false);
  for(const e of s.shapes){
    if(e.ring?.length)push(e.handle,e.layer,e.ring,e.type,true,e.area);
    else if(e.circle){
      const [x,y,r]=e.circle;
      const pts=Array.from({length:32},(_,i):Point=>[x+r*Math.cos(i*Math.PI/16),y+r*Math.sin(i*Math.PI/16)]);
      push(e.handle,e.layer,pts,'circle',true,e.area);
    }else if(e.bounds){
      const [pts]=rect(e.bounds);
      push(e.handle,e.layer,pts,e.type,pts.length>2,e.area,true);
    }else missing++;
  }
  return {parts,missing};
}
export const distance=(a:Point,b:Point,dx:number,dy:number)=>Math.hypot(b[0]-a[0]-dx,b[1]-a[1]-dy);
export function sameShape(a:Part,b:Part,t:number){
  if(a.key!==b.key||a.closed!==b.closed||Math.abs(a.width-b.width)>t||Math.abs(a.height-b.height)>t)return false;
  if(a.area!==undefined&&b.area!==undefined&&Math.abs(a.area-b.area)>Math.max(.001,t*(a.width+a.height)))return false;
  if(a.boxOnly||b.boxOnly)return true;
  const n=a.pts.length;
  if(n!==b.pts.length)return false;
  const dx=b.center[0]-a.center[0],dy=b.center[1]-a.center[1];
  const near=(p:Point,q:Point)=>distance(p,q,dx,dy)<=t;
  // A closed polyline can be stored starting at any corner, in either direction.
  return b.pts.some((q,i)=>near(a.pts[0],q)&&[1,-1].some(sign=>
    (a.closed||i===(sign===1?0:n-1))&&a.pts.every((p,j)=>near(p,b.pts[(i+sign*j+n)%n]))));
}

// Match unchanged shapes before consulting handles. Independent DWGs can reuse
// a handle for unrelated geometry. Require mutual evidence for inferred moves.
export function matchGeometry(left:Part[],right:Part[],f:FloorPair,t:number):Pair[]{
  const byHandle=new Map(right.map(v=>[v.handle,v]));
  const leftOver=new Set(left),rightOver=new Set(right),pairs:Pair[]=[];
  const gap=(a:Part,b:Part)=>distance(a.center,b.center,f.dx,f.dy);
  const samePlace=(a:Part,b:Part)=>gap(a,b)<=t&&sameShape(a,b,t);
  const take=(a:Part,b:Part)=>{leftOver.delete(a);rightOver.delete(b);};
  let common=0;
  for(const a of left){
    const b=byHandle.get(a.handle);
    if(b&&samePlace(a,b)){common++;take(a,b);}
  }
  const groups=new Map<string,Part[]>();
  for(const b of rightOver){const list=groups.get(b.key)??[];list.push(b);groups.set(b.key,list);}
  for(const a of leftOver){
    const b=groups.get(a.key)?.find(v=>rightOver.has(v)&&samePlace(a,v));
    if(b)take(a,b);
  }
  for(const a of leftOver){
    const b=byHandle.get(a.handle);
    if(!b||!rightOver.has(b)||a.key!==b.key)continue;
    if(common>=Math.max(2,Math.min(left.length,right.length)*.2)||
       (gap(a,b)<=Math.max(1000,a.width,a.height)&&
        (sameShape(a,b,t)||a.kind!=='도형'||gap(a,b)<=t))){
      pairs.push({a,b});take(a,b);
    }
  }
  const choices=new Map<Part,Part[]>(),counts=new Map<Part,number>();
  const busy=new Set<Part>();
  let checked=0;
  for(const a of leftOver){
    const possible:Part[]=[];
    for(const b of groups.get(a.key)??[]){
      if(++checked>2000000)return [...pairs,...Array.from(leftOver,a=>({a,held:true})),...Array.from(rightOver,b=>({b,held:true}))];
      if(!rightOver.has(b)||gap(a,b)>Math.max(3000,Math.hypot(a.width,a.height)))continue;
      const modifiedOpening=(a.kind==='창'||a.kind==='문')&&gap(a,b)<=Math.max(180,Math.max(a.width,a.height)/2);
      if(!sameShape(a,b,t)&&!modifiedOpening)continue;
      possible.push(b);counts.set(b,(counts.get(b)??0)+1);busy.add(b);
    }
    choices.set(a,possible);
  }
  for(const a of leftOver){
    const opts=choices.get(a)!;
    if(opts.length===1&&counts.get(opts[0])===1){
      pairs.push({a,b:opts[0]});rightOver.delete(opts[0]);
    }else pairs.push({a,held:opts.length>0});
  }
  for(const b of rightOver)pairs.push({b,held:busy.has(b)});
  return pairs;
}
