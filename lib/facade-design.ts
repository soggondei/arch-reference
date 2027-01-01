import {wallRing} from './building-mesh';
import type {Storey,Opening,Point3Plan as Point} from './building-types';

export type Pattern='ribbon'|'vertical'|'screen';
const heights={ribbon:[.57,.89],vertical:[.19,.85],screen:[.14,.91]};
const fail=():never=>{throw new Error('증축층 높이와 선택한 면의 창호 배치 가능 폭을 확인하세요.');};

function distance([x,y]:Point,a:Point,b:Point){
  const u=b[0]-a[0],v=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((x-a[0])*u+(y-a[1])*v)/(u*u+v*v)));
  return Math.hypot(x-a[0]-t*u,y-a[1]-t*v);
}

// Bound the reveal by half the clearance to other walls. Apply the same
// corner checks when an existing window is widened in the CAD editor.
export function revealDepth(ring:Point[],i:number,a:Point,b:Point,pattern:Pattern){
  let depth=pattern==='screen'?.18:.11;
  ring.forEach((c,j)=>{
    if(i===j)return;
    const d=ring[(j+1)%ring.length];
    depth=Math.min(depth,.48*Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b)));
  });
  return depth;
}

// Leave short returns intact. A ribbon is one continuous high window,
// vertical lights are individual punched openings, and the screen spans
// wider glazed bays separated by solid piers.
function bays(w:number,pattern:Pattern){
  if(w<1.25)return [];
  const vertical=pattern==='vertical';
  const n=vertical?Math.max(1,Math.round(w/2)):pattern==='screen'?Math.ceil(w/5.5):Math.ceil(w/16);
  const gap=vertical?Math.min(1.12,.54*w/n):Math.min(.60,.25*w/n);
  const side=vertical?gap/2:Math.min(.66,w*.19);
  const width=(w-2*side-(n-1)*gap)/n;
  return Array.from({length:n},(_,i)=>({start:side+i*(width+gap),width}));
}

/** Concept windows on the chosen photo façades. Uses the same CCW wall
 * runs as buildMesh. Returns gross opening area (including frames), in m².
 * The source outline, level data and drawing handles are never edited. */
export function designStorey(level:Storey,corner:number,front:boolean,pattern:Pattern){
  const height=level.top-level.bottom;
  if(level.role!=='addition'||!Number.isFinite(height)||height<2||height>12||
    ![0,1,2,3].includes(corner)||typeof front!=='boolean'||!Object.hasOwn(heights,pattern))fail();
  const ring=wallRing(level.ring);
  const [sill,head]=heights[pattern].map(k=>Math.round(height*k*100)/100);
  const openings:Opening[]=[];
  let area=0;
  ring.forEach((p,i)=>{
    const q=ring[(i+1)%ring.length],u=q[0]-p[0],v=q[1]-p[1],w=Math.hypot(u,v);
    // A CCW edge along +X faces -Y (corner 0). Round oblique segments
    // to the closest face, independently of the stored first vertex.
    const side=(Math.round(Math.atan2(v,u)*2/Math.PI)+4)%4;
    if(side!==corner&&(front||side!==(corner+3)%4))return;
    if(w>150)fail();
    const point=(x:number):Point=>[p[0]+x*u/w,p[1]+x*v/w];
    for(const {start,width} of bays(w,pattern)){
      const a=point(start),b=point(start+width);
      const depth=revealDepth(ring,i,a,b,pattern);
      if(depth<.04)continue;
      if(openings.length>=192)fail();
      openings.push({a,b,kind:'window',handle:'DESIGN-'+(openings.length+1),
        section:{sill,head,depth,fins:pattern==='screen'}});
      area+=width*(head-sill);
    }
  });
  if(!openings.length)fail();
  return {storey:{...level,openings},count:openings.length,area,sill,head};
}
