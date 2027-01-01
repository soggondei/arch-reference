import type {CadScan} from './cad-client';
import type {Point3Plan} from './building-types';
import type {Box,Gap,PlanSource} from './cad-plan-types';

type Segment={handle:string;at:number;lo:number;hi:number};
type Tag={handle:string;x:number;y:number;text:string};
const norm=(v:string)=>v.normalize('NFKC').replace(/\s/g,'').toUpperCase();
const m=(v:number)=>Number(v.toFixed(6));
const same=(a:number,b:number)=>Math.abs(a-b)<=.0010001;
const inside=(p:{x:number;y:number},b:Box)=>p.x>b.x0&&p.x<b.x1&&p.y>b.y0&&p.y<b.y1;
const stop=(name:string):never=>{throw new Error(name+' 확인이 필요합니다. 같은 좌표의 증축층 기본평면도와 치수·개구부를 대조하세요.');};
function one<T>(list:T[],name:string):T{
  if(list.length!==1)stop(name);
  return list[0];
}
function segments(detail:CadScan,scale:number){
  const wall={x:[] as Segment[],y:[] as Segment[]},rc={x:[] as Segment[],y:[] as Segment[]};
  for(const {points,layer,handle} of detail.openPaths??[]){
    const key=norm(layer);
    if(/철거|해치|치수|문자|마감/.test(key))continue;
    const set=/기존[-_.]?RC/.test(key)?rc:/외벽|내벽|칸막이/.test(key)?wall:null;
    if(!set)continue;
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1].map(n=>m(n*scale)),[u,v]=points[i].map(n=>m(n*scale));
      if(same(x,u)&&!same(y,v))set.x.push({handle,at:x,lo:Math.min(y,v),hi:Math.max(y,v)});
      if(same(y,v)&&!same(x,u))set.y.push({handle,at:y,lo:Math.min(x,u),hi:Math.max(x,u)});
    }
  }
  return {wall,rc};
}

// A gap must have two matching ends on both wall faces. A continuous
// line, a second gap or duplicate fragments invalidate this interpretation.
function gap(lines:Segment[],b:Box,at:number,refs:string[],label:string):Gap{
  const spans=lines.filter(l=>same(l.at,at)&&l.hi>b.x0+.001&&l.lo<b.x1-.001).sort((a,b)=>a.lo-b.lo);
  const [left,right]=spans;
  if(spans.length!==2||!same(left.lo,b.x0)||!same(right.hi,b.x1)||right.lo-left.hi<=.001)stop(label);
  refs.push(left.handle,right.handle);
  return {x:left.hi,width:m(right.lo-left.hi)};
}
function matchGap(a:Gap,b:Gap,label:string){
  if(!same(a.x,b.x)||!same(a.x+a.width,b.x+b.width))stop(label);
}
function stairwell(rc:ReturnType<typeof segments>['rc'],label:Tag,refs:string[]){
  const caps=rc.y.filter(y=>y.at>label.y&&y.lo<label.x&&y.hi>label.x).sort((a,b)=>a.at-b.at);
  if(caps.length!==2)stop('계단실 RC 북측 양면');
  const [inner,outer]=caps.map(cap=>{
    const sides=[cap.lo,cap.hi].map(x=>one(rc.x.filter(l=>same(x,l.at)&&same(l.hi,cap.at)&&l.lo<label.y),'계단실 기존 벽'));
    if(!same(sides[0].lo,sides[1].lo))stop('계단실 남측 벽');
    const box={x0:cap.lo,x1:cap.hi,y0:sides[0].lo,y1:cap.at};
    refs.push(cap.handle,sides[0].handle,sides[1].handle);
    return {box,opening:gap(rc.y,box,box.y0,refs,'계단실 출입구')};
  });
  const stair=outer.box,entry=outer.opening;
  if(inner.box.x0<=stair.x0||inner.box.x1>=stair.x1||inner.box.y0<=stair.y0||inner.box.y1>=stair.y1)
    stop('계단실 RC 안팎 면');
  matchGap(entry,inner.opening,'계단실 문 양면');
  for(const x of [entry.x,entry.x+entry.width]){
    refs.push(one(rc.x.filter(l=>same(l.at,x)&&same(l.lo,stair.y0)&&same(l.hi,inner.box.y0)),'계단실 문 옆선').handle);
  }
  return {stair,entry};
}

const factors=(text:string)=>text.endsWith('MM')?[.001]:text.endsWith('M')?[1]:[.001,1];
function dimension(text:string){
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text))stop('치수의 숫자 표기');
  return Number(text.replace(/,/g,''));
}
function confirmDimensions(tags:Tag[],room:Box,door:Gap,t:number,refs:string[]){
  const dims=tags.filter(tag=>inside(tag,room)&&/^[\d,.]+[X×*][\d,.]+(?:MM|M)?$/.test(tag.text));
  const size=one(dims,'화장실 내부 폭·깊이');
  const [w,h]=size.text.replace(/MM?$/,'').split(/[X×*]/).map(dimension);
  if(!factors(size.text).some(s=>same(w*s,room.x1-room.x0)&&same(h*s,room.y1-room.y0)))stop('화장실 벽선과 표기 치수');
  const tag=one(tags.filter(p=>/^문개구(?:폭)?[\d,.]+(?:MM|M)?$/.test(p.text)&&
    p.x>door.x&&p.x<door.x+door.width&&Math.abs(p.y-room.y1-t)<.5),'화장실 문 개구 표기');
  const value=dimension(tag.text.replace(/^문개구(?:폭)?|MM?$/g,''));
  if(!factors(tag.text).some(s=>same(value*s,door.width)))stop('화장실 문 양면과 표기 폭');
  refs.push(size.handle,tag.handle);
}

/** Identify a measured south-east wet room and north-west RC stair on the
 * source sheet. Only their X limits are shared with the proposed envelopes.
 * Do not snap the original southern wall to the revised one here. */
export function identifyPlan(detail:CadScan,scale:number,outer:Point3Plan[]):PlanSource{
  if(!detail?.openPaths?.length||detail.failed||detail.omitted||detail.openPathSkipped||
    !Number.isFinite(scale)||scale<=0||outer.length<3||outer.some(p=>!p.every(Number.isFinite)))
    stop('기본평면도 선과 단위');
  const units:Record<number,number>={1:.0254,2:.3048,4:.001,5:.01,6:1};
  if(detail.units&&units[detail.units]!==scale)stop('상세도 단위');
  const {wall,rc}=segments(detail,scale);
  const xx=outer.map(p=>p[0]),yy=outer.map(p=>p[1]),x0=Math.min(...xx),x1=Math.max(...xx);
  const south=one(wall.y.filter(l=>same(l.lo,x0)&&same(l.hi,x1)&&l.at<=Math.min(...yy)+.001),'원안 남측 외벽');
  const east=one(wall.x.filter(l=>same(l.at,x1)&&same(l.lo,south.at)&&l.hi>=Math.max(...yy)-.001),'원안 동측 외벽');
  const shellBox={x0,x1,y0:south.at,y1:east.hi};
  const tags=detail.texts.flatMap(p=>p.position?[{x:p.position[0]*scale,y:p.position[1]*scale,
    text:norm(p.text),handle:p.handle}]:[]).filter(p=>inside(p,shellBox));
  const find=(re:RegExp,name:string)=>one(tags.filter(p=>re.test(p.text)),name);
  const bath=find(/^(?:간이)?화장실$/,'화장실'),steps=find(/^(?:기존)?계단실$/,'계단실'),store=find(/^창고$/,'창고');

  const base=one(wall.y.filter(l=>l.at>south.at+.001&&l.at<bath.y&&l.lo<bath.x&&l.hi>bath.x&&l.hi<x1),'화장실 남측 내면');
  const side=one(wall.x.filter(l=>same(l.at,base.hi)&&same(l.lo,base.at)&&l.hi>bath.y),'화장실 동측 내면');
  const shell=m(east.at-side.at);
  if(shell<=0||!same(base.at-south.at,shell))stop('남·동측 외벽 두께');
  const bounds=wall.x.filter(l=>same(l.lo,base.at)&&l.at>base.lo+.001&&l.at<bath.x&&l.hi>bath.y).sort((a,b)=>b.at-a.at);
  if(bounds.length!==2)stop('화장실 서측 벽 양면');
  const [west,back]=bounds,t=m(west.at-back.at);
  if(t<=0||!same(back.hi-west.hi,t)||back.hi>=side.hi||store.x>=back.at)stop('화장실 경계와 창고');
  const room={x0:west.at,x1:side.at,y0:base.at,y1:west.hi};
  const refs=[south,east,base,side,bath,steps,store,west,back].map(p=>p.handle);
  const door=gap(wall.y,room,west.hi,refs,'화장실 북측 안쪽 문');
  matchGap(door,gap(wall.y,{...room,x0:back.at},back.hi,refs,'화장실 북측 바깥 문'),'화장실 양면 문 위치');
  confirmDimensions(tags,room,door,t,refs);
  const {stair,entry}=stairwell(rc,steps,refs);
  if(stair.x0<x0||stair.x1>back.at||stair.y0<=south.at||stair.y1>east.hi||inside(store,stair))stop('계단실과 실 배치');
  const columns:Box[]=[];
  for(const item of detail.shapes){
    if(!/대조.*기둥/.test(norm(item.layer))||!item.bounds)continue;
    const [x0,y0,x1,y1]=item.bounds.map(v=>m(v*scale));
    if(!inside({x:(x0+x1)/2,y:(y0+y1)/2},shellBox))continue;
    if(item.type!=='polyline'||Math.abs(item.area*scale*scale-(x1-x0)*(y1-y0))>1e-5)stop('기둥 외곽');
    columns.push({x0,x1,y0,y1});refs.push(item.handle);
  }
  return {room,t,shell,door,stair,entry,columns,handles:[...new Set(refs)]};
}
