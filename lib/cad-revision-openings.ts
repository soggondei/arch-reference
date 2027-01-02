import type {CadScan} from './cad-client';
import type {FloorPair} from './cad-revision-floors';
import {geometry,type Box,type Part,type Point} from './cad-revision-geometry';

type Segment={lo:number;hi:number;at:number;handle:string};
type Opening={lo:number;hi:number;at:number;axis:0|1;part:Part};
type Change={a:Part;b:Part;before:string;after:string;delta:string;note:string};
const wall=/(?:^|[-_ ])(?:WAL{1,2}|벽체|내벽|외벽|기존RC)(?:$|[-_ ])/i;
const windowLayer=/(?:^|[-_ ])(?:WID|WIN(?:DOW)?S?|창호|창문|유리창)(?:$|[-_ ])/i;
const excluded=/^(?:LV(?:-?LAB)?[-_]?6(?:1[1-6])[-_]|LV-(?:REVIEW|CHANGE))|(?:^|[-_ ])(?:DIM|NOTE|GRID|TEXT|FRAME|HATCH)(?:$|[-_ ])|치수|주석|철거표기/i;
const near=(a:number,b:number)=>Math.abs(a-b)<=1;
const round=(v:number)=>Math.round(v*100)/100;
const signed=(v:number)=>(v>0?'+':'')+v;

// In each pass, lo/hi run along a wall and at is its transverse coordinate.
// Only actual linework can witness an opening. A bounding box is insufficient.
function intervals(scan:CadScan,box:Box,axis:0|1){
  const sides:Segment[]=[],faces:Segment[]=[],windows:Segment[]=[];
  const other=1-axis;
  function collect(layer:string,handle:string,pts:Point[],closed:boolean){
    const win=windowLayer.test(layer);
    if((!win&&!wall.test(layer))||excluded.test(layer)||pts.length<2)return;
    for(let i=1;i<pts.length+(closed?1:0);i++){
      const a=pts[i-1],b=pts[i%pts.length];
      const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
      if(x<box[0]||x>box[2]||y<box[1]||y>box[3])continue;
      const span=Math.abs(a[axis]-b[axis]),depth=Math.abs(a[other]-b[other]);
      if(!win&&span<.1&&depth>=60&&depth<=800)
        sides.push({lo:Math.min(a[other],b[other]),hi:Math.max(a[other],b[other]),at:(a[axis]+b[axis])/2,handle});
      if(depth<.1&&span>(win?150:10))
        (win?windows:faces).push({lo:Math.min(a[axis],b[axis]),hi:Math.max(a[axis],b[axis]),at:(a[other]+b[other])/2,handle});
    }
  }
  for(const p of scan.openPaths??[])collect(p.layer,p.handle,p.points,false);
  for(const p of scan.shapes)if(p.ring)collect(p.layer,p.handle,p.ring,true);
  const result:Opening[]=[];
  if(!windows.length||!faces.length||!sides.length||sides.length>2000||sides.length*(faces.length+windows.length)>5000000)return result;
  sides.sort((a,b)=>a.at-b.at);
  function ends(s:Segment,edge:'lo'|'hi'){
    return [s.lo,s.hi].every(y=>faces.some(w=>near(w.at,y)&&near(w[edge],s.at)));
  }
  for(let i=0;i<sides.length-1;i++){
    const left=sides[i];
    if(!ends(left,'hi'))continue;
    // Stop at the first wall crossing. Never join two adjacent openings.
    const at=(left.lo+left.hi)/2,lo=left.at;
    let j=i+1;
    while(j<sides.length&&(near(sides[j].at,lo)||sides[j].lo>=at||sides[j].hi<=at))j++;
    const right=sides[j];
    if(!right||!near(right.lo,left.lo)||!near(right.hi,left.hi)||!ends(right,'lo'))continue;
    const hi=right.at,w=hi-lo;
    if(w<200||w>25000||faces.some(p=>p.lo<hi-1&&p.hi>lo+1&&p.at>=left.lo-1&&p.at<=left.hi+1))continue;
    // A frame may be inset from the jambs. Require a window line running
    // nearly the full width within the wall, on both versions independently.
    const inset=Math.min(120,w*.1);
    if(!windows.some(p=>p.at>=left.lo-1&&p.at<=left.hi+1&&Math.abs(p.lo-lo)<=inset&&Math.abs(p.hi-hi)<=inset))continue;
    if(result.some(o=>near(o.lo,lo)&&near(o.hi,hi)&&near(o.at,at)))continue;
    const pts:Point[]=axis===0?[[lo,at],[hi,at]]:[[at,lo],[at,hi]];
    const part:Part={...geometry(pts),pts,key:'opening',closed:false,handle:left.handle,kind:'창',label:'개구 폭·중심 추정'};
    result.push({lo,hi,at,axis,part});
  }
  return result;
}

export function openingChanges(base:CadScan,current:CadScan,f:FloorPair,tolerance:number):Change[]{
  const out:Change[]=[];
  for(const axis of [0,1] as const){
    const left=intervals(base,f.before,axis),right=intervals(current,f.after,axis);
    const shift=axis===0?f.dx:f.dy,across=axis===0?f.dy:f.dx;
    function overlaps(a:Opening,b:Opening){
      const common=Math.min(a.hi+shift,b.hi)-Math.max(a.lo+shift,b.lo);
      return Math.abs(a.at+across-b.at)<=Math.max(3,tolerance)&&common>1;
    }
    for(const a of left){
      const matches=right.filter(b=>overlaps(a,b));
      if(matches.length!==1)continue;
      const b=matches[0];
      if(left.some(o=>o!==a&&overlaps(o,b)))continue;
      const w0=round(a.hi-a.lo),w1=round(b.hi-b.lo);
      const overlap=Math.min(a.hi+shift,b.hi)-Math.max(a.lo+shift,b.lo);
      if(overlap<Math.max(w0,w1)*.6)continue;
      const dx=round(b.part.center[0]-a.part.center[0]-f.dx),dy=round(b.part.center[1]-a.part.center[1]-f.dy);
      const dw=round(w1-w0);
      if(Math.abs(dw)<=tolerance&&Math.hypot(dx,dy)<=tolerance)continue;
      const note='개구폭 '+w0+' > '+w1+' mm';
      const moved=' / X '+signed(dx)+' Y '+signed(dy);
      out.push({a:a.part,b:b.part,before:'폭 '+w0+' mm',after:'폭 '+w1+' mm',
        delta:'폭 '+signed(dw)+' mm · 중심 ΔX '+signed(dx)+' / ΔY '+signed(dy)+' mm',
        note:note.length+moved.length<=42?note+moved:note});
    }
  }
  return out;
}
