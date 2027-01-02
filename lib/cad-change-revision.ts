import type {CadScan} from './cad-client';
import type {Box,InteriorPlan} from './cad-plan-types';
import type {Point3Plan as Point} from './building-types';

export type ChangeRevision=Pick<InteriorPlan,
  'plan'|'floor'|'room'|'door'|'entry'|'stair'|'t'|'shell'|'walls'|'outer'|'inner'|
  'roomArea'|'storageArea'|'usableArea'|'wallArea'|'thresholdArea'> & {
  stage:string;windows:Box[];windowHandles:string[];duplicates:number;handles:string[];
};
type Shape=CadScan['shapes'][number];
const round=(v:number)=>Number(v.toFixed(6));
const close=(a:number,b:number)=>Math.abs(a-b)<.0000011;
const width=(r:Box)=>round(r.x1-r.x0);
const depth=(r:Box)=>round(r.y1-r.y0);
const area=(r:Box)=>width(r)*depth(r);
const byPosition=(a:Box,b:Box)=>a.x0-b.x0||a.y0-b.y0||a.x1-b.x1||a.y1-b.y1;
function check(ok:unknown,detail:string):asserts ok{
  if(!ok)throw new Error('수정 도면의 '+detail+'을 확인하세요. ZYXCAD에서 저장한 06-4~06-9 검토 사본이 필요합니다.');
}
function metre(mm:number){
  check(Number.isFinite(mm)&&Math.abs(mm)<=1e10,'모형 좌표 범위');
  return round(mm/1000);
}
function overlap(a:Box,b:Box){
  return Math.max(0,Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0))*
    Math.max(0,Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0));
}
// The writer creates a continuous south wall and at most one step on
// the north. Normalize winding and vertex start, then integrate strips.
function measure(points:Point[],clip?:Box){
  let total=0;
  for(let i=2;i<points.length;i+=2){
    const strip={x0:points[i+1][0],x1:points[i][0],y0:points[0][1],y1:points[i][1]};
    total+=clip?overlap(strip,clip):area(strip);
  }
  return total;
}
function readRing(shape:Shape,shell=false){
  const {ring,bounds,layer}=shape;
  check(shape.type==='polyline'&&ring&&bounds&&(ring.length===4||shell&&ring.length===6),layer+' 폐합 형상');
  const points=ring.map(([x,y]):Point=>[metre(x),metre(y)]);
  const [x0,y0,x1,y1]=bounds.map(metre);
  const sw=points.findIndex(([x,y])=>x===x0&&y===y0);
  check(sw>=0&&x1>x0&&y1>y0,layer+' 좌표');
  const p=points.slice(sw).concat(points.slice(0,sw));
  if(p[1][0]===x0)p.splice(1,p.length-1,...p.slice(1).reverse());
  for(let i=0;i<p.length;i++){
    const a=p[i],b=p[(i+1)%p.length],k=i%2;
    check(a[1-k]===b[1-k]&&Math.abs(a[k]-b[k])>=.0000999&&
      (k===1||(i===0?b[0]>a[0]:b[0]<a[0]))&&(i<2||a[1]>y0),layer+' 직교 경계');
  }
  const size=measure(p);
  check(p[1][0]===x1&&Math.max(...p.map(v=>v[1]))===y1&&size>0&&size<=1e6&&
    close(size,shape.area/1e6),layer+' 면적·범위');
  return {p,box:{x0,y0,x1,y1},size};
}
function envelope(shapes:Shape[]){
  check(shapes.length===2,'내·외곽선 수량');
  const [a,b]=shapes.map(s=>readRing(s,true)).sort((a,b)=>b.size-a.size);
  const outer=a.p,inner=b.p,shell=round(b.box.x0-a.box.x0);
  check(outer.length===inner.length&&shell>=.001&&shell<=3,'외벽 두께');
  outer.forEach(([x,y],i)=>{
    const prev=outer[(i+outer.length-1)%outer.length],next=outer[(i+1)%outer.length];
    check(close(inner[i][0],x+shell*Math.sign(prev[1]-next[1]))&&
      close(inner[i][1],y+shell*Math.sign(next[0]-prev[0])),'외벽 안쪽 경계');
  });
  return {outer,inner,shell};
}
function stairGap(boxes:Box[]){
  // The two short returns at the entry disappear when flush with the jambs.
  check(boxes.length>=3&&boxes.length<=5,'계단실 벽 수량');
  const [left,...mid]=boxes,right=mid.pop()!;
  const stair={x0:left.x0,y0:left.y0,x1:right.x1,y1:left.y1},t=width(left);
  check(left.y0===right.y0&&left.y1===right.y1&&t===width(right)&&left.x1<right.x0&&
    depth(stair)>2*t,'계단실 양측 벽');
  const lintel=mid.find(v=>v.y1===stair.y1);
  check(lintel&&depth(lintel)===t&&lintel.x0===left.x1&&lintel.x1===right.x0,'계단실 상단 벽');
  let x=left.x1,end=right.x0;
  for(const v of mid){
    if(v===lintel)continue;
    check(v.y0===stair.y0&&depth(v)===t&&v.x0>=left.x1&&v.x1<=right.x0,'계단실 출입부');
    if(v.x0===left.x1&&x===left.x1)x=v.x1;
    else if(v.x1===right.x0&&end===right.x0)end=v.x0;
    else check(false,'계단실 문틀');
  }
  const entry={x,width:round(end-x)};
  check(entry.width>=.001&&entry.width<=20&&
    close(t,Math.min(.2,depth(stair)/3,x-stair.x0,stair.x1-end)),'계단실 문 개구폭');
  return {stair,entry};
}
function rooms(inner:Point[],outer:Point[],walls:Box[],core:Box[]){
  const {stair,entry}=stairGap(core);
  check(close(measure(outer,stair),area(stair))&&stair.x0<=inner[0][0]&&stair.x1>inner[0][0]&&
    stair.x1<inner[1][0]&&stair.y0>inner[0][1],'계단실 위치');
  for(let i=2;i<inner.length;i+=2){
    if(inner[i+1][0]<stair.x1)check(inner[i][1]>stair.y0&&inner[i][1]<=stair.y1,'계단실과 내곽의 접점');
  }
  check(walls.length===3,'화장실 칸막이 수량');
  const [west,l,r]=walls,t=width(west);
  const room={x0:west.x1,y0:west.y0,x1:r.x1,y1:r.y0};
  const door={x:l.x1,width:round(r.x0-l.x1)};
  check(t>=.001&&t<=3&&l.x0===west.x1&&l.y1===west.y1&&r.y1===west.y1&&l.y0===r.y0&&
    depth(l)===t&&room.y0===inner[0][1]&&room.x1===inner[1][0]&&
    door.width>=.001&&door.width<=20&&door.width<depth(room),'화장실 문 개구와 칸막이 접점');
  const wet={...room,x0:west.x0,y1:west.y1};
  check(close(measure(inner,wet),area(wet))&&!overlap(wet,stair),'화장실 위치');
  const usableArea=round(measure(inner)-measure(inner,stair));
  const roomArea=round(area(room)),thresholdArea=round(door.width*t);
  const wallArea=round(walls.reduce((a,v)=>a+area(v),0));
  const storageArea=round(usableArea-roomArea-thresholdArea-wallArea);
  check(storageArea>0&&Math.abs(storageArea+area(wet)-usableArea)<.000004,'실별 면적 합계');
  return {t,room,door,entry,stair,walls,roomArea,thresholdArea,wallArea,usableArea,storageArea};
}
function facade(shapes:Shape[],outer:Point[],inner:Point[],shell:number){
  const windows:Box[]=[],windowHandles:string[]=[];
  check(shapes.length&&shapes.length<=500,'창호 윤곽 수량');
  const list=shapes.map(s=>({box:readRing(s).box,handle:s.handle})).sort((a,b)=>byPosition(a.box,b.box));
  for(const {box:w,handle} of list){
    if(windows.some(v=>byPosition(w,v)===0))continue;
    check(windows.length<12&&!windows.some(v=>overlap(w,v)>0),'창호 수량·중복 범위');
    const onEdge=outer.some(([x,y],i)=>{
      const [u,v]=outer[(i+1)%outer.length];
      return y===v?depth(w)===shell&&width(w)>=.05&&w.x0>=Math.min(x,u)&&w.x1<=Math.max(x,u)&&
        (u>x?w.y0:w.y1)===y:width(w)===shell&&depth(w)>=.05&&w.y0>=Math.min(y,v)&&w.y1<=Math.max(y,v)&&
        (v>y?w.x1:w.x0)===x;
    });
    check(onEdge&&close(measure(outer,w),area(w))&&measure(inner,w)<.000001,'창호의 외벽 접점');
    windows.push(w);windowHandles.push(handle);
  }
  return {windows,windowHandles,duplicates:shapes.length-windows.length};
}

// Read closed geometry only on generated layers. Original background sheets,
// opening centre lines, arc symbols and printed room areas are not quantities.
export function readChangeRevision(scan:CadScan):ChangeRevision{
  check(scan.scope==='model'&&scan.units===4&&scan.failed===0&&scan.omitted===0&&
    !scan.openPathSkipped&&scan.total>=scan.shapes.length+scan.texts.length,'전체 모형·단위와 읽기 상태');
  const labels=scan.texts.filter(v=>v.layer==='LV63-NOTE'&&/^LV\s+LAB\s*\//i.test(v.text.trim()));
  check(labels.length===1,'검토도 제목 수량');
  const m=/^LV\s+LAB\s*\/\s*(\d{1,3})(?:층\s*증축\s*([AB])안|F\s*\/\s*PLAN\s+([AB]))\s*\/\s*(06-[4-9])$/i.exec(labels[0].text.trim());
  check(m&&+m[1]>=1&&+m[1]<=300,'층·대안·단계 표기');
  const plan=(m[2]||m[3]).toUpperCase() as 'A'|'B';
  const handles=[labels[0].handle];
  function take(layer:string){
    const matches=scan.shapes.filter(s=>s.layer===layer);
    for(const s of matches)handles.push(s.handle);
    return matches;
  }
  const boundary=envelope(take('LV63-EXT'));
  const boxes=(layer:string)=>take(layer).map(v=>readRing(v).box).sort(byPosition);
  const zones=rooms(boundary.inner,boundary.outer,boxes('LV63-WALL'),boxes('LV63-STAIR'));
  const openings=facade(take('LV64-WINDOW'),boundary.outer,boundary.inner,boundary.shell);
  check(handles.every(h=>/^[A-F\d]{1,32}$/i.test(h))&&new Set(handles.map(h=>h.toUpperCase())).size===handles.length,'도형 식별값');
  return {plan,floor:+m[1],stage:m[4],...boundary,...zones,...openings,handles};
}
