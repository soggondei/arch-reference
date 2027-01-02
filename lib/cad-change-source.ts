import type {CadScan} from './cad-client';
import type {Box,Gap,PlanSource} from './cad-plan-types';
import {identifyPlan} from './cad-plan-source';

type Point=[number,number];
type Edge={handle:string;at:number;lo:number;hi:number};
export type ChangeSource={
  outer:Point[];usable:Point[];usableArea:number;roomArea:number;storageArea:number;wallArea:number;thresholdArea:number;
  room:Box;stair:Box;door:Gap;entry:Gap;windows:Box[];handles:string[];windowHandles:string[];windowNote:string;
};
const round=(n:number)=>Number(n.toFixed(6));
const same=(a:number,b:number)=>Math.abs(a-b)<=.0010001;
const norm=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase();
const stop=(where:string):never=>{throw new Error('원본 '+where+' 확인이 필요합니다. 기본평면의 실 경계·계단실 마감·개구부를 다시 대조하세요.');};
const one=(items:Edge[],name:string)=>items.length===1?items[0]:stop(name);
const equalBox=(a:Box,b:Box)=>same(a.x0,b.x0)&&same(a.y0,b.y0)&&same(a.x1,b.x1)&&same(a.y1,b.y1);
const equalGap=(a:Gap,b:Gap)=>same(a.x,b.x)&&same(a.width,b.width);

function contourLines(d:CadScan,scale:number){
  const wall={x:[] as Edge[],y:[] as Edge[]},finish={x:[] as Edge[],y:[] as Edge[]};
  for(const {handle,layer,points} of d.openPaths??[]){
    const key=norm(layer);
    if(/해치|문자|철거|치수/.test(key))continue;
    const set=/마감/.test(key)?finish:/외벽/.test(key)?wall:null;
    if(!set)continue;
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1].map(n=>round(n*scale)),[u,v]=points[i].map(n=>round(n*scale));
      if(same(x,u)&&!same(y,v))set.x.push({handle,at:x,lo:Math.min(y,v),hi:Math.max(y,v)});
      if(same(y,v)&&!same(x,u))set.y.push({handle,at:y,lo:Math.min(x,u),hi:Math.max(x,u)});
    }
  }
  return {wall,finish};
}

// Count one closed, full-depth frame per opening in the original exterior shell.
// A stair door's jambs and leaf also use the window layer. Keeping only frames
// spanning a measured outer/inner face pair excludes these and translated views.
function windowsOnShell(d:CadScan,scale:number,outer:Box,inner:Box,notchX:number,notchY:number){
  const windows:Box[]=[],windowHandles:string[]=[];
  const between=(a:number,b:number,lo:number,hi:number)=>a>=lo-.001&&b<=hi+.001;
  for(const shape of d.shapes){
    const key=norm(shape.layer);
    if(!/창호|외창|WINDOW|(^|[-_])WIN($|[-_])/.test(key)||/철거|해치|기호|가구|집기|치수|문자|^LV\d/.test(key)||!shape.bounds)continue;
    const [x0,y0,x1,y1]=shape.bounds.map(v=>round(v*scale));
    const across=(same(y0,outer.y0)&&same(y1,inner.y0)&&between(x0,x1,inner.x0,inner.x1))||
      (same(y0,inner.y1)&&same(y1,outer.y1)&&between(x0,x1,notchX,inner.x1));
    const along=(same(x0,outer.x0)&&same(x1,inner.x0)&&between(y0,y1,inner.y0,notchY))||
      (same(x0,inner.x1)&&same(x1,outer.x1)&&between(y0,y1,inner.y0,inner.y1));
    if(!(across&&x1-x0>y1-y0||along&&y1-y0>x1-x0))continue;
    const ring=shape.ring;
    if(shape.type!=='polyline'||shape.flat===false||ring?.length!==4||!Number.isFinite(shape.area)||
      Math.abs(shape.area*scale*scale-(x1-x0)*(y1-y0))>.00001||
      [x0,x1].some(x=>[y0,y1].some(y=>!ring.some(([u,v])=>same(u*scale,x)&&same(v*scale,y)))))stop('외창 외곽선');
    const box={x0,y0,x1,y1};
    if(windows.some(w=>equalBox(w,box)))continue;
    if(windows.some(w=>Math.min(w.x1,x1)-Math.max(w.x0,x0)>.001&&Math.min(w.y1,y1)-Math.max(w.y0,y0)>.001))stop('겹친 외창');
    windows.push(box);windowHandles.push(shape.handle);
  }
  return {windows,windowHandles,windowNote:windows.length?
    '원본 창호 도면층에서 외벽 양면에 걸친 직사각형 외곽을 개구부별로 집계했습니다. 블록과 비정형 창은 별도 확인하세요.':
    '원본 외창 미검출 · 인식한 외벽 관통 창호 도형이 없습니다. 실제 외창 수량은 창호도와 별도 대조하세요.'};
}

export function readChangeSource(scan:CadScan,src:PlanSource):ChangeSource{
  const scale=scan.units===4?.001:scan.units===6?1:0;
  if(!scale||scan.scope!=='model'||!scan.openPaths?.length||scan.failed||scan.omitted||scan.openPathSkipped)stop('모형의 단위·도면 읽기');
  const {wall,finish}=contourLines(scan,scale);
  const southFace=one(wall.y.filter(l=>same(l.at,src.room.y0)&&same(l.hi,src.room.x1)&&l.lo<src.stair.x1),'남측 내면');
  const west=southFace.lo,east=southFace.hi,south=southFace.at;
  const left=one(wall.x.filter(l=>same(l.at,west)&&same(l.lo,south)),'서측 내면');
  const right=one(wall.x.filter(l=>same(l.at,east)&&same(l.lo,south)),'동측 내면');
  const north=right.hi,notchY=left.hi;
  const top=one(wall.y.filter(l=>same(l.at,north)&&same(l.hi,east)),'북측 내면');
  const notchX=top.lo;
  const base=one(wall.y.filter(l=>same(l.at,south-src.shell)&&same(l.hi,east+src.shell)&&same(l.lo,west-src.shell)),'남측 외면');
  const side=one(wall.x.filter(l=>same(l.at,base.hi)&&same(l.lo,base.at)&&same(l.hi,north+src.shell)),'동측 외면');
  const outer:Point[]=[[base.lo,base.at],[base.hi,base.at],[base.hi,side.hi],[base.lo,side.hi]];
  // Re-identify both faces of each door opening and the wet-room dimensions
  // from the current scan rather than trusting the previous plan selection.
  const {room,stair,entry,door,t,shell,handles}=identifyPlan(scan,scale,outer);
  if(!equalBox(src.room,room)||!equalBox(src.stair,stair)||!equalGap(src.door,door)||
      !equalGap(src.entry,entry)||!same(src.t,t)||!same(src.shell,shell))stop('기준 평면 변경');
  if(!(west<notchX&&notchX<room.x0-t&&room.y1+t<notchY&&notchY<north&&
      stair.x1<notchX&&stair.y0>notchY&&stair.x0<=west&&stair.y1>=north))stop('계단실 위치');
  const refs=[...handles,left.handle,top.handle];
  function edge(lines:Edge[],at:number,lo:number,hi:number,name:string){
    const seg=one(lines.filter(l=>same(l.at,at)&&l.hi>lo+.001&&l.lo<hi-.001),name);
    if(!same(seg.lo,lo)||!same(seg.hi,hi))stop(name);
    refs.push(seg.handle);
  }
  edge(wall.x,base.lo,base.at,notchY,'서측 외면');
  edge(finish.x,base.lo,notchY,side.hi,'계단실 서측 마감');
  edge(finish.y,side.hi,base.lo,notchX,'계단실 북측 마감');
  edge(wall.y,side.hi,notchX,base.hi,'북측 외면');
  edge(finish.x,notchX,notchY,side.hi,'계단실 동측 마감');
  // Bridge exactly the measured stair opening. Its reveal is outside this
  // clear-area polygon and must not be counted a second time as storage.
  const bottom=finish.y.filter(l=>same(l.at,notchY)&&l.lo<notchX-.001&&l.hi>base.lo+.001);
  if(bottom.length!==2)stop('계단실 문 앞 마감');
  edge(bottom,notchY,base.lo,entry.x,'계단실 문 왼쪽 마감');
  edge(bottom,notchY,entry.x+entry.width,notchX,'계단실 문 오른쪽 마감');
  for(const x of [entry.x,entry.x+entry.width])edge(finish.x,x,notchY,stair.y0,'계단실 문 마감 깊이');
  const usable:Point[]=[[west,south],[east,south],[east,north],[notchX,north],[notchX,notchY],[west,notchY]];
  const usableArea=round((east-west)*(north-south)-(notchX-west)*(north-notchY));
  const width=room.x1-room.x0,depth=room.y1-room.y0;
  const roomArea=round(width*depth),thresholdArea=round(t*door.width);
  const wallArea=round(t*(width-door.width+depth+t));
  const storageArea=round(usableArea-roomArea-wallArea-thresholdArea);
  if(!(roomArea>0&&wallArea>0&&storageArea>0&&thresholdArea>0))stop('실별 면적');
  const found=windowsOnShell(scan,scale,{x0:base.lo,y0:base.at,x1:base.hi,y1:side.hi},
    {x0:west,y0:south,x1:east,y1:north},notchX,notchY);
  return {usable,outer,usableArea,roomArea,storageArea,wallArea,thresholdArea,room,stair,door,entry,...found,
    handles:[...new Set([...refs,...found.windowHandles])]};
}
