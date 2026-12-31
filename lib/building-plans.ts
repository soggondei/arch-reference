import type { FloorPlan, Opening, PlanSet, Point3Plan as Point } from './building-types';
import type { CadScan } from './cad-client';
import { overlayCandidates, type CadSite } from './overlay-cad';

type Box = [number,number,number,number];
type Shape = CadScan['shapes'][number];
type Sheet = { handle:string; label:string; title:string; floors:number[]; shift:Point; axes:string[]; verifiedRing:boolean };
type Anchor = { site:CadSite; box:Box; grid:Box; posts:Point[] };

const tol=.002; // metres, only for matching coordinates within the same drawing
const close=(a:number,b:number)=>Math.abs(a-b)<=tol;
const boxOf=(p:Point[]):Box=>{
  let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity;
  for(const [a,b] of p){
    x=Math.min(x,a);y=Math.min(y,b);
    u=Math.max(u,a);v=Math.max(v,b);
  }
  return [x,y,u,v];
};
const center=([x,y,u,v]:Box):Point=>[(x+u)/2,(y+v)/2];
const within=([x,y]:Point,[a,b,c,d]:Box)=>x>=a-tol&&x<=c+tol&&y>=b-tol&&y<=d+tol;
const move=([x,y]:Point,scale:number,[dx,dy]:Point):Point=>[x*scale+dx,y*scale+dy];
function shapeBox(s:Shape,scale:number,shift:Point=[0,0]):Box|undefined {
  const box=s.bounds??(s.ring?.length?boxOf(s.ring):undefined);
  if(!box)return;
  const [x,y,u,v]=box;
  return [...move([x,y],scale,shift),...move([u,v],scale,shift)];
}

// The registry is a cross-check on the structural axes, never a scale factor.
// If two drawings both qualify, do not pick one by its position in the scan.
function anchorFor(site:CadSite,footprint:number):Anchor|undefined {
  const box=boxOf(site.ring);
  const posts=site.supports.flatMap(p=>{
    const b=boxOf(p.ring),[x,y,u,v]=b;
    if(p.ring.length!==4||Math.abs((u-x)*(v-y)-p.area)>1e-6||
       Math.min(u-x,v-y)<.02||Math.max(u-x,v-y)>2)return [];
    return within(center(b),box)?[center(b)]:[];
  });
  if(posts.length<4)return;
  const grid=boxOf(posts),[x,y,u,v]=grid;
  if(Math.abs((u-x)*(v-y)-footprint)>Math.max(.02,footprint*.005))return;
  const corners=[[x,y],[u,y],[x,v],[u,v]];
  if(corners.filter(([a,b])=>posts.some(([c,d])=>close(a,c)&&close(b,d))).length<3)return;
  return {site,box,grid,posts};
}

// Accept reversed winding and a different start vertex, but never rotate,
// mirror, resize, or fit a different parcel to the reference.
function translatedCopy(ring:Point[],target:Point[]){
  if(ring.length!==target.length)return false;
  const n=ring.length;
  return target.some((_,start)=>[1,-1].some(dir=>ring.every(([x,y],i)=>{
    const [u,v]=target[(start+dir*i+n)%n];
    return close(x,u)&&close(y,v);
  })));
}

function axisMatches(scan:CadScan,scale:number,shift:Point,ref:Anchor) {
  const [x,y,u,v]=ref.box;
  const hits=[new Map<string,string>(),new Map<string,string>()];
  for(const s of scan.shapes){
    if(s.type!=='circle'||!/(?:^|[-_.])(WALL?|GRID|AXIS)(?:$|[-_.])|축선/i.test(s.layer))continue;
    const b=shapeBox(s,scale,shift);
    if(!b)continue;
    const p=center(b),[a,c]=p;
    // Grid bubbles sit outside the parcel, with one coordinate aligned to a post.
    const axis=(a>=x&&a<=u&&c>v&&c<v+2*(v-y))?0:
      (c>=y&&c<=v&&a<x&&a>x-(u-x))?1:undefined;
    if(axis===undefined)continue;
    const match=ref.posts.find(q=>close(q[axis],p[axis]));
    if(match)hits[axis].set(match[axis].toFixed(3),s.handle);
  }
  return hits.every(m=>m.size>=2)?hits.flatMap(m=>[...m.values()]):[];
}

function sheets(scan:CadScan,count:number,scale:number,ref:Anchor):Sheet[]{
  const out:Sheet[]=[];
  const [x,y,u,v]=ref.box;
  const titles=scan.texts.flatMap(t=>{
    const match=/^(?:지상)?(\d{1,3})층?(?:[~∼-](\d{1,3})층?)?평면도$/.exec(t.text.normalize('NFKC').replace(/\s/g,''));
    if(!match||!t.position||!t.text.includes('층'))return [];
    const a=Number(match[1]),b=Number(match[2]??a);
    if(a<1||b<a||b>count)return [];
    return [{title:t.text,label:t.handle,pos:move(t.position,scale,[0,0]),
      floors:Array.from({length:b-a+1},(_,i)=>a+i)}];
  });
  for(const s of scan.shapes){
    if(s.type!=='polyline'||Math.abs(s.area*scale*scale-ref.site.area)>.002)continue;
    const b=shapeBox(s,scale);
    if(!b)continue;
    const [a,c,d,e]=b;
    if(!close(d-a,u-x)||!close(e-c,v-y))continue;
    const labels=titles.filter(({pos:[tx,ty]})=>tx>=a&&tx<=d&&ty<c&&ty>=c-2*(e-c));
    if(labels.length!==1)continue;
    const shift:Point=[x-a,y-c];
    if(s.ring&&!translatedCopy(s.ring.map(p=>move(p,scale,shift)),ref.site.ring))continue;
    const axes=axisMatches(scan,scale,shift,ref);
    // Some CAD reads preserve only area and extents after running out of
    // vertex budget. In that case require two independent axes per direction.
    if(!s.ring&&!axes.length)continue;
    const {title,label,floors}=labels[0];
    out.push({handle:s.handle,title,label,floors,shift,axes,verifiedRing:!!s.ring});
    if(out.length>2*count)break;
  }
  return out;
}

type Segment={axis:number;level:number;start:number;end:number;handle:string};
type Frame={handle:string;box:Box;kind:Opening['kind']};
type Face=Omit<Segment,'handle'>&{inward:number};
type Run={start:number;end:number};
type Evidence={opening:Opening;handles:string[];source:'frame'|'jamb'};
const wallLayer=/(?:^|[-_.])(WALL?|FIN|EWALL|EXWALL|CLAD)(?:$|[-_.])|외벽|벽체|마감/i;
const frameLayer=/(?:^|[-_.])(WID|WIN(?:DOW)?|DOOR)(?:$|[-_.])|창호|출입문/i;

function geometry(scan:CadScan,scale:number,sheet:Sheet,ref:Anchor){
  const segments:Segment[]=[],frames:Frame[]=[];
  const {shift}=sheet;
  function lines(handle:string,points:Point[]){
    const p=points.map(a=>move(a,scale,shift));
    if(!p.every(point=>within(point,ref.box)))return;
    for(let i=1;i<p.length;i++){
      const a=p[i-1],b=p[i],axis=close(a[1],b[1])?0:close(a[0],b[0])?1:undefined;
      if(axis===undefined)continue;
      const level=a[1-axis],start=Math.min(a[axis],b[axis]),end=Math.max(a[axis],b[axis]);
      if(end-start>.02)segments.push({axis,level,start,end,handle});
    }
  }
  for(const path of scan.openPaths??[])if(wallLayer.test(path.layer))lines(path.handle,path.points);
  for(const s of scan.shapes){
    if(s.type!=='polyline'||s.handle===sheet.handle)continue;
    if(wallLayer.test(s.layer)&&s.ring)lines(s.handle,[...s.ring,s.ring[0]]);
    if(!frameLayer.test(s.layer))continue;
    const box=shapeBox(s,scale,shift);
    if(!box||!within(center(box),ref.box))continue;
    const kind=/DOOR|출입문/i.test(s.layer)?'door':'window';
    frames.push({handle:s.handle,kind,box});
  }
  return {segments,frames};
}

function wallRuns(face:Face,segments:Segment[]){
  const onWall=segments.filter(s=>s.axis===face.axis&&close(s.level,face.level)&&
    s.end>face.start&&s.start<face.end).sort((a,b)=>a.start-b.start);
  const runs:Run[]=[];
  for(const line of onWall){
    const start=Math.max(face.start,line.start),end=Math.min(face.end,line.end);
    const prev=runs.at(-1);
    if(prev&&start<=prev.end+tol)prev.end=Math.max(prev.end,end);
    else runs.push({start,end});
  }
  return {runs,handles:onWall.map(s=>s.handle)};
}

function jambs(face:Face,segments:Segment[]){
  // Short returns crossing the thickness of the exterior wall.
  return segments.filter(s=>s.axis!==face.axis&&s.end-s.start>=.07&&s.end-s.start<=.6&&
    close(face.inward>0?s.start:s.end,face.level));
}

function openingFor(face:Face,{start,end}:Run,segments:Segment[],frames:Frame[]):Evidence|undefined{
  if(end-start<.16)return;
  const i=face.axis,j=1-i;
  const p=(t:number):Point=>i===0?[t,face.level]:[face.level,t];
  const a=p(start),b=p(end);
  const evidence=frames.filter(({box})=>{
    const inset=Math.max(0,face.level-box[j+2],box[j]-face.level);
    const overlap=Math.min(box[i+2],end)-Math.max(box[i],start);
    return inset<.2&&overlap>tol&&overlap>=(box[i+2]-box[i])*.5-tol;
  });
  if(evidence.length){
    const {kind,handle}=evidence[0];
    if(evidence.some(s=>s.kind!==kind))return;
    return {opening:{a,b,kind,handle},handles:evidence.map(s=>s.handle),source:'frame'};
  }

  // A discontinuity by itself is not a window. Without frames, require
  // wall returns at BOTH ends and the inner faces ending at those returns.
  const ends=jambs(face,segments);
  const handles:string[]=[];
  for(const side of [start,end]){
    const jamb=ends.find(s=>close(s.level,side));
    if(!jamb)return;
    const inner=face.inward>0?jamb.end:jamb.start;
    if(segments.some(s=>s.axis===i&&close(s.level,inner)&&s.start<end-tol&&s.end>start+tol))return;
    const back=segments.find(s=>s.axis===i&&close(s.level,inner)&&close(side===start?s.end:s.start,side));
    if(!back)return;
    handles.push(jamb.handle,back.handle);
  }
  return {opening:{a,b,kind:'window',handle:handles[0]},handles,source:'jamb'};
}

// Some plans omit one face line, but draw both its corners, the two
// opposite inner corners and two parallel jambs. Interpolate that one
// missing face only if all six points agree with the same wall thickness.
function missingFace(face:Face,segments:Segment[]){
  const ends=jambs(face,segments).filter(s=>s.level>face.start+tol&&s.level<face.end-tol)
    .sort((a,b)=>a.level-b.level);
  if(ends.length!==2||!close(ends[0].start,ends[1].start)||!close(ends[0].end,ends[1].end))return;
  if(ends[1].level-ends[0].level<.16||ends[1].level-ends[0].level>(face.end-face.start)*.5)return;
  const inner=face.inward>0?ends[0].end:ends[0].start;
  const depth=ends[0].end-ends[0].start;
  const handles=ends.map(s=>s.handle);
  for(const dir of [1,-1]){
    const corner=dir===1?face.start:face.end;
    const reaches=(t:number,k:number)=>segments.find(s=>s.axis!==face.axis&&close(s.level,t)&&
      close(face.inward>0?s.start:s.end,k)&&s.end-s.start>depth);
    const outer=reaches(corner,face.level),back=reaches(corner+dir*depth,inner);
    if(!outer||!back)return;
    handles.push(outer.handle,back.handle);
  }
  const point=(t:number):Point=>face.axis===0?[t,face.level]:[face.level,t];
  const opening:Opening={a:point(ends[0].level),b:point(ends[1].level),kind:'window',handle:handles[0]};
  return {opening,handles};
}

// Take dimensions only from this storey's lines. Neither the grid nor a
// projection of another floor determines the extent of this floor.
function perimeter(segments:Segment[],grid:Box){
  const pts=segments.filter(s=>s.end-s.start>=.15).flatMap(s=>
    [s.start,s.end].map((t):Point=>s.axis===0?[t,s.level]:[s.level,t]));
  if(!pts.length)return;
  const [x,y,u,v]=boxOf(pts);
  const w=grid[2]-grid[0],h=grid[3]-grid[1];
  if(x>grid[0]+.2*w||y>grid[1]+.2*h||u<grid[2]-.2*w||v<grid[3]-.2*h||
     x<grid[0]-.6||y<grid[1]-.6||u>grid[2]+.6||v>grid[3]+.6)return;
  const ring:Point[]=[[x,y],[u,y],[u,v],[x,v]];
  const faces:Face[]=[
    {axis:0,level:y,start:x,end:u,inward:1},{axis:1,level:u,start:y,end:v,inward:-1},
    {axis:0,level:v,start:x,end:u,inward:-1},{axis:1,level:x,start:y,end:v,inward:1},
  ];
  return {ring,faces};
}

function readSheet(scan:CadScan,scale:number,sheet:Sheet,ref:Anchor){
  const {segments,frames}=geometry(scan,scale,sheet,ref);
  if(segments.length>16000)return;
  const outline=perimeter(segments,ref.grid);
  if(!outline)return;
  const openings:Opening[]=[];
  const handles=[sheet.label,sheet.handle,...sheet.axes,ref.site.handle,...ref.site.supports.map(p=>p.handle)];
  let missing=0,inferred=0,bridged=false;
  for(const face of outline.faces){
    const {runs,handles:lines}=wallRuns(face,segments);
    if(runs.length>257)return;
    if(!runs.length){
      if(bridged)return;
      const fallback=missingFace(face,segments);
      if(!fallback)return;
      openings.push(fallback.opening);
      handles.push(...fallback.handles);
      bridged=true;
      inferred++;
      continue;
    }
    if(runs[0].start-face.start>.1||face.end-runs[runs.length-1].end>.1)return;
    if(runs.reduce((n,r)=>n+r.end-r.start,0)<.15*(face.end-face.start))return;
    handles.push(...lines);
    for(let i=1;i<runs.length;i++){
      const gap={start:runs[i-1].end,end:runs[i].start};
      const match=openingFor(face,gap,segments,frames);
      if(match){
        openings.push(match.opening);
        handles.push(...match.handles);
        if(match.source==='jamb')inferred++;
      }else if(gap.end-gap.start>.16)missing++;
    }
  }
  if(openings.length>256)return;
  const alignment=sheet.verifiedRing?'대지 꼭짓점 일치':'대지 꼭짓점 누락, 면적·폭·깊이 및 두 방향 축선 일치';
  const basis=sheet.title+' #'+sheet.label+' · '+alignment+' · 외벽선 기준'+
    (bridged?' · 한 면은 모서리와 개구부 옆선으로 보간':'')+
    ' · 창틀 '+(openings.length-inferred)+'곳, 측벽선 추정 '+inferred+'곳'+
    (missing?', 미확인 '+missing+'곳 제외':'');
  return {ring:outline.ring,handles:[...new Set(handles)],openings,basis};
}

export function existingPlans(scan:CadScan,count:number,footprint:number,scale:number):PlanSet {
  const plans:FloorPlan[]=[],notes:string[]=[];
  if(!Number.isInteger(count)||count<1||count>100||!Number.isFinite(scale)||scale<=0||
     !Number.isFinite(footprint)||footprint<=0)
    return {plans,notes:['기존 지상층 수·건축면적·CAD 단위를 확인하세요.']};
  if(!scan.openPaths?.length)
    return {plans,notes:['외벽 선분이 없습니다. 최신 연결 프로그램으로 평면도를 다시 읽으세요.']};
  const anchors=overlayCandidates(scan,undefined,scale).sites.flatMap(s=>anchorFor(s,footprint)??[]);
  if(anchors.length!==1)
    return {plans,notes:['기둥 축간 면적과 건축면적이 일치하는 기준 대지를 하나로 특정하지 못했습니다.']};
  const ref=anchors[0],found=sheets(scan,count,scale,ref);
  if(found.length>2*count)return {plans,notes:['평면도 후보가 너무 많습니다. 해당 건물만 선택해 주세요.']};
  const cache=new Map<Sheet,ReturnType<typeof readSheet>>();
  for(let floor=1;floor<=count;floor++){
    const matches=found.filter(s=>s.floors.includes(floor));
    if(matches.length!==1){
      notes.push(floor+'층 평면도의 도면명과 대지 경계를 하나로 특정하지 못했습니다.');
      continue;
    }
    const sheet=matches[0];
    if(!cache.has(sheet))cache.set(sheet,readSheet(scan,scale,sheet,ref));
    const plan=cache.get(sheet);
    if(!plan)notes.push(floor+'층 평면도 외곽의 벽·마감선이 불충분합니다.');
    else plans.push({...plan,floor});
  }
  if(plans.length){
    notes.push('층별 대지를 평행 이동해 외벽선 기준 직사각형 외곽을 구성했습니다. 마감 두께와 돌출부는 원본에서 확인하세요.');
    notes.push('창틀 또는 양쪽 벽체 끝선에서 개구부 폭을 읽었습니다. 창·문 구분, 높이와 세부 형태는 추정입니다.');
  }
  return {plans,notes};
}
