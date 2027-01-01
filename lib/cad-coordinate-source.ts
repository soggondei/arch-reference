import type {CadScan} from './cad-client';
import type {Point3Plan as Point} from './building-types';
import type {Box,PlanSource} from './cad-plan-types';

export type Services={
  fixtures:[Box,Box]; // toilet, basin in the original room
  risers:[Point,Point,Point,Point]; // M1 left/right, M2 left/right. No assignment of individual pipe sizes.
  handles:string[];offset:Point;proposed:boolean;symbols?:Box[];
};
type Shape=CadScan['shapes'][number];
const norm=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase();
const m=(v:number)=>Number(v.toFixed(6));
const same=(a:number,b:number)=>Math.abs(a-b)<=.001001;
const equal=(a:Point,b:Point)=>same(a[0],b[0])&&same(a[1],b[1]);
const width=(b:Box)=>b.x1-b.x0,depth=(b:Box)=>b.y1-b.y0;
const center=(b:Box):Point=>[m((b.x0+b.x1)/2),m((b.y0+b.y1)/2)];
const fits=(b:Box,r:Box)=>b.x0>=r.x0&&b.x1<=r.x1&&b.y0>=r.y0&&b.y1<=r.y1;
const fail=(name:string):never=>{throw new Error(name+' 대조가 필요합니다. 기본평면과 설비 대조도, 기호와 위치 표기를 확인하세요.');};
function one<T>(a:T[],name:string):T{if(a.length!==1)fail(name);return a[0];}
function box(shape:Shape,scale:number,[dx,dy]:Point=[0,0]):Box{
  const [l,b,r,t]=shape.bounds??fail('도형 범위');
  const x0=m(l*scale+dx),x1=m(r*scale+dx),y0=m(b*scale+dy),y1=m(t*scale+dy);
  if(!(x0<x1&&y0<y1)||shape.flat===false)fail('평면 도형');
  if(shape.type==='circle'){
    const [x,y,radius]=shape.circle??fail('원 기호');
    if(!(radius>0&&same((x-radius)*scale+dx,x0)&&same((y-radius)*scale+dy,y0)&&
      same((x+radius)*scale+dx,x1)&&same((y+radius)*scale+dy,y1)))fail('원 중심과 반경');
  }else{
    const ring=shape.ring;
    if(shape.type!=='polyline'||ring?.length!==4||!Number.isFinite(shape.area)||
      Math.abs(shape.area*scale*scale-(x1-x0)*(y1-y0))>1e-5||
      [l,r].some(x=>[b,t].some(y=>!ring.some(([u,v])=>same(u*scale,x*scale)&&same(v*scale,y*scale)))))
      fail('직사각형 기호');
  }
  return {x0,x1,y0,y1};
}

// Register the two plan views with a translation only. The north WC wall
// differs between views, so compare the fixed stair and unedited room faces.
function register(d:CadScan,scale:number,source:PlanSource,refs:string[]):Point{
  const paths=(d.openPaths??[]).flatMap(({layer,handle,points})=>{
    const rc=/기존[-_.]?RC/.test(norm(layer));
    if(!rc&&!/외벽|내벽|칸막이/.test(layer))return [];
    return points.slice(1).map(([x,y],i)=>{
      const [u,v]=points[i];
      return {rc,handle,low:[Math.min(u,x)*scale,Math.min(v,y)*scale] as Point,
        high:[Math.max(u,x)*scale,Math.max(v,y)*scale] as Point};
    });
  });
  const {stair:s,room:r}=source;
  const matches=(rc:boolean,from:Point,to:Point)=>paths.filter(p=>p.rc===rc&&
    same(p.high[0]-p.low[0],to[0]-from[0])&&same(p.high[1]-p.low[1],to[1]-from[1]));
  const origin:Point=[s.x0,s.y1];
  const caps=matches(true,origin,[s.x1,s.y1]);
  const cap=one(caps.filter(c=>!equal(c.low,origin)),'계단실 대조 기준선');
  const offset:Point=[m(origin[0]-cap.low[0]),m(origin[1]-cap.low[1])];
  const check=(rc:boolean,from:Point,to:Point)=>{
    const candidates=matches(rc,from,to);
    for(const [x,y] of [[0,0],offset]){
      const found=one(candidates.filter(l=>equal([l.low[0]+x,l.low[1]+y],from)&&
        equal([l.high[0]+x,l.high[1]+y],to)),'계단실·화장실 좌표');
      refs.push(found.handle);
    }
  };
  check(true,origin,[s.x1,s.y1]);
  check(true,[s.x0,s.y0],origin);
  check(false,[r.x0,r.y0],[r.x0,r.y1]);
  check(false,[r.x0-source.t,r.y0],[r.x0-source.t,r.y1+source.t]);
  return offset;
}

function fixtures(d:CadScan,scale:number,room:Box,refs:string[]):Services['fixtures']{
  const parts=d.shapes.filter(v=>/협의.*화장실/.test(norm(v.layer)));
  if(parts.length!==5||new Set(parts.map(v=>v.layer)).size!==1)fail('위생기구 수량');
  const rects:Box[]=[],circles:Box[]=[];
  for(const item of parts){
    const b=box(item,scale);
    if(!fits(b,room))fail('위생기구 위치');
    (item.type==='circle'?circles:rects).push(b);
    refs.push(item.handle);
  }
  if(rects.length!==3||circles.length!==2)fail('위생기구 윤곽');
  // A tank touches the stem; the bowl circle continues the stem's sides.
  const tank=one(rects.filter(b=>width(b)>depth(b)),'변기 수조');
  const stem=one(rects.filter(b=>same(b.y0,tank.y1)&&b.x0>=tank.x0&&b.x1<=tank.x1),'변기 몸체');
  const bowl=one(circles.filter(b=>same(b.x0,stem.x0)&&same(b.x1,stem.x1)&&
    b.y0>=stem.y0&&b.y0<stem.y1&&b.y1>stem.y1),'변기 전면');
  const toilet={...tank,y1:bowl.y1};
  const sink=one(rects.filter(b=>b!==tank&&b!==stem),'세면대');
  if(!fits(one(circles.filter(b=>b!==bowl),'세면기 내부'),sink)||
    (toilet.x1>sink.x0&&sink.x1>toilet.x0&&toilet.y1>sink.y0&&sink.y1>toilet.y0))fail('세면기 위치');
  return [toilet,sink];
}

function number(text:string){
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text))fail('좌표 치수');
  return Number(text.replace(/,/g,''))*.001;
}

function services(d:CadScan,scale:number,offset:Point,origin:Point,refs:string[]):Services['risers']{
  const pipe=(s:string)=>/대조.*배관/.test(norm(s));
  const items=d.shapes.filter(v=>pipe(v.layer));
  if(items.length!==4||new Set(items.map(v=>v.layer)).size!==1)fail('입상관 기호 수량');
  const note=one(d.texts.filter(t=>/^M1[·•,/]M2\|?위생입상관투영$/.test(norm(t.text))),'위생 입상관 투영 표기');
  refs.push(note.handle);
  const centers=items.map(item=>{
    if(item.type!=='circle')fail('입상관 중심');
    refs.push(item.handle);
    return center(box(item,scale,offset));
  });
  const tags=d.texts.filter(t=>t.layer===items[0].layer);
  const pair=(id:string):[Point,Point]=>{
    const row=one(tags.filter(t=>norm(t.text).startsWith(id+'X')),id+' 좌표');
    const tag=one(tags.filter(t=>norm(t.text)===id),id+' 표기');
    const match=/^M[12]X([\d,.]+)\/([\d,.]+)[·•,]?Y([\d,.]+)(?:MM)?$/.exec(norm(row.text))??fail(id+' 좌표 형식');
    const [a,b,y]=match.slice(1).map(number);
    if(a>=b)fail(id+' 좌표 순서');
    const points=[a,b].map(x=>one(centers.filter(p=>equal(p,[origin[0]+x,origin[1]+y])),id+' 원과 표기 좌표'));
    const [tx,ty]=tag.position??fail(id+' 표기 위치');
    if(Math.hypot(tx*scale+offset[0]-points[1][0],ty*scale+offset[1]-points[1][1])>.8)fail(id+' 표기 위치');
    refs.push(row.handle,tag.handle);
    return [points[0],points[1]];
  };
  const result:Services['risers']=[...pair('M1'),...pair('M2')];
  if(new Set(result).size!==4)fail('입상관 중복');
  return result;
}

// A legend must explicitly designate new posts, and both drawings must
// independently exhibit the stated section and count. Other posts stay fixed.
function proposed(d:CadScan,scale:number,offset:Point,source:PlanSource,refs:string[]){
  const posts=d.shapes.filter(v=>/대조.*기둥/.test(norm(v.layer)));
  if(!source.columns.length||posts.length!==source.columns.length*2||new Set(posts.map(v=>v.layer)).size!==1)return false;
  const tags=d.texts.filter(t=>t.layer===posts[0].layer&&norm(t.text).includes('기둥'));
  if(tags.length!==1)return false;
  const match=/^[□■]?신설([\d,.]+)[X×*]([\d,.]+)(?:MM)?기둥위치(\d+)(?:곳|개)(?:\/상세[A-Z]-?\d+)?$/.exec(norm(tags[0].text));
  if(!match||Number(match[3])!==source.columns.length)return false;
  const [w,h]=match.slice(1,3).map(number);
  const found=new Set<string>();
  for(const item of posts){
    if(item.type!=='polyline')return false;
    const rect=box(item,scale);
    if(!same(width(rect),w)||!same(depth(rect),h))return false;
    const [x,y]=center(rect);
    const before=found.size;
    for(const [i,c] of source.columns.entries()){
      if(!same(width(c),w)||!same(depth(c),h))return false;
      if(equal(center(c),[x,y]))found.add('base'+i);
      if(equal(center(c),[x+offset[0],y+offset[1]]))found.add('copy'+i);
    }
    if(found.size!==before+1)return false;
  }
  if(found.size!==posts.length)return false;
  refs.push(tags[0].handle,...posts.map(t=>t.handle));
  return true;
}

export function identifyServices(detail:CadScan,scale:number,source:PlanSource):Services{
  const units:Record<number,number>={1:.0254,2:.3048,4:.001,5:.01,6:1};
  if(!detail?.openPaths?.length||detail.scope!=='model'||detail.failed||detail.omitted||detail.openPathSkipped||
    !detail.units||units[detail.units]!==scale||!Number.isFinite(scale))fail('설비 도면 단위 및 전체 모형');
  const refs:string[]=[];
  const offset=register(detail,scale,source,refs);
  // Structural symbols mark the original axes, not an instruction to move
  // existing structure. Keep only the outer squares, not their inset lines.
  const legend=one(detail.texts.filter(v=>/원도에□\d+외곽기호가\d+곳/.test(norm(v.text))),'원도 축선 기호');
  const [,dim,count]=/원도에□(\d+)외곽기호가(\d+)곳/.exec(norm(legend.text))!;
  const size=number(dim);
  const symbols=detail.shapes.filter(v=>/원도.*구조기호/.test(norm(v.layer))).flatMap(v=>{
    const b=box(v,scale,offset);
    if(!same(width(b),size)||!same(depth(b),size))return [];
    refs.push(v.handle);
    return [b];
  });
  if(!symbols.length||symbols.length!==Number(count)||symbols.some((s,i)=>symbols.slice(i+1).some(t=>equal(center(s),center(t)))))
    fail('원도 축선 기호 수량');
  const x=Math.min(...symbols.map(b=>b.x0)),y=Math.min(...symbols.map(b=>b.y0));
  const origin=center(one(symbols.filter(b=>same(b.x0,x)&&same(b.y0,y)),'좌하단 축 교점'));
  if(!same(y,source.room.y0)||!same(Math.max(...symbols.map(b=>b.x1)),source.room.x1))fail('원도와 축선 위치');
  refs.push(legend.handle);
  const equipment=fixtures(detail,scale,source.room,refs);
  const risers=services(detail,scale,offset,origin,refs);
  const movable=proposed(detail,scale,offset,source,refs);
  return {fixtures:equipment,risers,offset,handles:[...new Set(refs)],proposed:movable,symbols};
}
