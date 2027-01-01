import type {InteriorPlan,Box,PlanSource} from './cad-plan-types';
import type {Point3Plan as Point,Opening} from './building-types';
import type {Services} from './cad-coordinate-source';

export type Layout={columns:Box[];windows:Box[];fixtures:Box[];risers:Point[];pipes:Point[][]};
export type Conflict={group:'기둥'|'창호'|'위생기구'|'배관';message:string};
export type CoordResult={before:Layout;after:Layout;issues:Conflict[];remaining:Conflict[];reviews:string[]};

// Plan clearances, not regulatory minima. All coordinates are WCS metres.
// Treat the full door quadrant's bounding square as reserved. A model-space
// projection alone is never evidence that a shaft or penetration exists.
const eps=.000001;
const n=(x:number)=>Number(x.toFixed(6));
const point=(x:number,y:number):Point=>[n(x),n(y)];
const width=(b:Box)=>n(b.x1-b.x0),height=(b:Box)=>n(b.y1-b.y0);
const centre=(b:Box)=>point((b.x0+b.x1)/2,(b.y0+b.y1)/2);
const box=(x0:number,y0:number,x1:number,y1:number):Box=>({x0:n(x0),y0:n(y0),x1:n(x1),y1:n(y1)});
const square=([x,y]:Point,r=.075)=>box(x-r,y-r,x+r,y+r);
const clash=(a:Box,b:Box,margin=0)=>Math.min(a.x1-b.x0,b.x1-a.x0,a.y1-b.y0,b.y1-a.y0)>eps-margin;
const near=(a:Box,obs:Box[],margin=0)=>obs.some(b=>clash(a,b,margin));
const fits=(a:Box,b:Box,pad=0)=>Math.min(a.x0-b.x0,b.x1-a.x1,a.y0-b.y0,b.y1-a.y1)>=pad-eps;
const span=(a:Point,b:Point,r=0)=>box(Math.min(a[0],b[0])-r,Math.min(a[1],b[1])-r,
  Math.max(a[0],b[0])+r,Math.max(a[1],b[1])+r);
const bounds=(v:Point[])=>box(Math.min(...v.map(a=>a[0])),Math.min(...v.map(a=>a[1])),
  Math.max(...v.map(a=>a[0])),Math.max(...v.map(a=>a[1])));

// Check both pieces of a stepped northern edge, even for a footprint
// straddling the step. Rings in 06-2 have one straight southern face.
function contains(v:Point[],b:Box){
  if(!fits(b,bounds(v)))return false;
  return v.every(([x,y],i)=>{
    const [u]=v[(i+1)%v.length];
    return u>=x||x<=b.x0+eps||u>=b.x1-eps||y>=b.y1-eps;
  });
}
function doors(p:InteriorPlan){
  const {entry:e,stair:s,door:d,room:r,t}=p;
  return [box(e.x,s.y0-e.width,e.x+e.width,s.y0),
    box(d.x,r.y1-d.width,d.x+d.width,r.y1+t+d.width)];
}
function postIssue(b:Box,p:InteriorPlan,fixed:Box[],others:Box[]){
  if(!contains(p.outer,b))return '수정 외곽 이탈';
  if(clash(b,p.stair,.05))return '기존 계단실 RC와 중첩 또는 근접';
  if(near(b,doors(p),.10))return '문 열림 또는 접근 범위 침범';
  if(near(b,p.walls,.10)||clash(b,p.room))return '칸막이·화장실과 간격 부족';
  if(near(b,fixed,.05))return '입상관 투영점과 근접';
  if(near(b,others,.10))return '다른 기둥과 근접';
  return '';
}
function arrangePosts(p:InteriorPlan,original:Box[],fixed:Box[]){
  const ext=bounds(p.outer),axis=(ext.y0+ext.y1)/2,placed:Box[]=[];
  for(const b of original){
    const [cx,cy]=centre(b);
    const ys=cy<axis?[ext.y0+p.shell/2,ext.y0+p.shell+.125]:
      [ext.y1-p.shell/2,ext.y1-p.shell-.125,p.stair.y0-.125];
    // Preserve grid X first. When an RC wall precludes the north seat,
    // the last trial row is south of the stair, subject to structural review.
    let best=b,score=postIssue(b,p,fixed,placed)?Infinity:0;
    for(const y of ys)for(let i=0;i<=32&&score>0;i++){
      const x=cx+Math.ceil(i/2)*(i%2?.025:-.025);
      const next=square([x,y]),cost=Math.abs(y-cy)+2*Math.abs(x-cx);
      if(cost>=score||postIssue(next,p,fixed,placed))continue;
      // Do not leave a column straddling a new wall finish.
      if(!contains(p.inner,next)&&near(next,[bounds(p.inner)])&&y<ext.y1-p.shell)continue;
      best=next;score=cost;
    }
    placed.push(best);
  }
  return placed;
}

type Slot={box:Box;horizontal:boolean;edge:number;lo:number;hi:number;start:number;size:number};
function slot(p:InteriorPlan,o:Opening):Slot{
  const [x,y]=o.a,[u,v]=o.b,horizontal=Math.abs(y-v)<eps;
  const start=n(horizontal?Math.min(x,u):Math.min(y,v)),size=n(horizontal?Math.abs(x-u):Math.abs(y-v));
  if(o.kind!=='window'||!o.section||![x,y,u,v,size].every(Number.isFinite)||size<.05||(!horizontal&&Math.abs(x-u)>eps))
    throw new Error('06-1에서 직교 창호와 단면을 확인하세요.');
  for(let i=0;i<p.outer.length;i++){
    const a=p.outer[i],b=p.outer[(i+1)%p.outer.length];
    const k=horizontal?0:1;
    if(Math.abs(a[1-k]-b[1-k])>eps||Math.abs(a[1-k]-o.a[1-k])>.00001)continue;
    const lo=Math.min(a[k],b[k]),hi=Math.max(a[k],b[k]);
    if(start<lo-eps||start+size>hi+eps)continue;
    const t=Math.sign(b[k]-a[k])*p.shell*(horizontal?1:-1);
    const envelope=horizontal?span([start,a[1]],[start+size,a[1]+t]):span([a[0],start],[a[0]+t,start+size]);
    return {box:envelope,horizontal,edge:i,lo,hi,start,size};
  }
  throw new Error('창호와 수정 외벽의 기준 좌표를 확인하세요.');
}
function translate(s:Slot,v:number){
  const b=s.box;
  return s.horizontal?box(v,b.y0,v+s.size,b.y1):box(b.x0,v,b.x1,v+s.size);
}
function windowIssue(w:Box,p:InteriorPlan,posts:Box[],fixed:Box[],others:Box[]){
  if(!contains(p.outer,w))return '외벽 범위 이탈';
  if(near(w,p.walls,.10))return '칸막이 끝 여유 100mm 미만';
  if(clash(w,p.stair,.10))return '계단실 벽과 간격 부족';
  if(near(w,posts,.10))return '기둥과 여유 100mm 미만';
  if(near(w,fixed,.05))return '입상관 투영 범위와 근접';
  if(near(w,others,.10))return '창 사이 여유 100mm 미만';
  return '';
}

// On each facade keep the order, span and count of the openings. Find the
// least total travel on a 25mm grid using prefix minima over prior positions.
function shiftWindows(slots:Slot[],p:InteriorPlan,posts:Box[],fixed:Box[]){
  const out=slots.map(s=>s.box);
  for(const edge of new Set(slots.map(s=>s.edge))){
    const order=slots.map((s,i)=>({s,i})).filter(e=>e.s.edge===edge).sort((a,b)=>a.s.start-b.s.start);
    type State={end:number;cost:number;path:Box[]};
    let states:State[]=[{end:-Infinity,cost:0,path:[]}];
    for(const {s} of order){
      const next:State[]=[];
      let best:State|undefined,idx=0;
      const limit=Math.min(160,Math.ceil((s.hi-s.lo)/.025));
      for(let i=-limit;i<=limit;i++){
        const v=n(s.start+i*.025);
        if(v<s.lo+.10-eps||v+s.size>s.hi-.10+eps)continue;
        while(idx<states.length&&states[idx].end<=v-.10+eps){
          const q=states[idx++];
          if(!best||q.cost<best.cost)best=q;
        }
        if(!best)continue;
        const w=translate(s,v);
        if(!windowIssue(w,p,posts,fixed,[]))
          next.push({end:v+s.size,cost:best.cost+Math.abs(i),path:[...best.path,w]});
      }
      states=next;
    }
    const final=states.sort((a,b)=>a.cost-b.cost)[0];
    if(final)order.forEach(({i},j)=>{out[i]=final.path[j];});
  }
  return out;
}

function serviceSpace(b:Box,i:number){
  return i===0?box(b.x0,b.y1,b.x1,b.y1+.45):box(b.x0-.45,b.y0,b.x0,b.y1);
}
function fixtureIssue(b:Box,i:number,p:InteriorPlan,l:Layout){
  const access=serviceSpace(b,i),other=l.fixtures[1-i];
  if(!fits(b,p.room,.05))return '변경된 실 경계 이탈 또는 벽 여유 부족';
  if(!fits(access,p.room)||near(access,doors(p),.05)||near(b,doors(p),.05))return '사용 공간·문 회전 범위 간섭';
  if(other&&(clash(b,other,.10)||clash(b,serviceSpace(other,1-i))||clash(other,access)))return '다른 위생기구와 사용 공간 중첩';
  if(near(b,l.windows,.10)||near(b,l.columns,.10)||near(access,l.columns))return '기둥·창호와 여유 부족';
  return '';
}

const parts=(path:Point[])=>path.slice(1).map((v,i)=>span(path[i],v,.06));
function pipeIssue(line:Point[],i:number,p:InteriorPlan,l:Layout){
  const start=line[0],end=line[line.length-1];
  if(!start||!end||line.length<2||start.some((x,j)=>Math.abs(x-l.risers[i][j])>eps)||
     !fits(square(end,0),l.fixtures[i]))return '입상관 투영점과 기구 사이 경로 불연속';
  let crossings=0;
  for(const [k,a] of parts(line).entries()){
    const [x,y]=line[k],[u,v]=line[k+1];
    if((x===u)===(y===v))return '직교 배관 경로 확인 필요';
    if(!contains(p.inner,a))return '수정 외벽 이탈';
    if(clash(a,p.stair)||near(a,doors(p)))return '기존 계단실·문 회전 또는 접근 범위 통과';
    if(near(a,l.columns)||near(a,l.windows))return '기둥·창호와 중첩';
    if(clash(a,l.fixtures[1-i]))return '다른 기구와 중첩';
    if(near(a,p.walls.slice(1)))return '북측 벽 관통';
    if(clash(a,p.walls[0])){
      const wall=p.walls[0];
      // Permit only a marked, perpendicular crossing of the new west partition.
      // This is a sleeve reservation for review, never a drilling instruction.
      if(y!==v||x>wall.x0-.06+eps||u<wall.x1+.06-eps||
         y<p.room.y0+.10-eps||y>p.room.y1-.10+eps)return '서측 칸막이 관통부와 간섭';
      crossings++;
    }
    if(near(a,l.risers.filter((_,j)=>j!==i).map(v=>square(v,.06))))return '다른 입상 위치와 중첩';
  }
  if(crossings!==1)return '칸막이 관통 후보 위치를 결정할 수 없음';
  return '';
}
function routesCross(lines:Point[][]){
  const b=parts(lines[1]);
  return parts(lines[0]).some(a=>near(a,b));
}
function route(start:Point,end:Point,y:number):Point[]{
  return [start,point(start[0],y),point(end[0],y),end].filter((v,i,a)=>!i||v[0]!==a[i-1][0]||v[1]!==a[i-1][1]);
}

function arrangeServices(p:InteriorPlan,src:PlanSource,l:Layout){
  const c=p.room;
  const options=l.fixtures.map((f,i)=>{
    const w=width(f),h=height(f),x=c.x1-(src.room.x1-f.x0),y=c.y0+f.y0-src.room.y0;
    const candidates:Box[]=[];
    // Retain orientation: WC faces north, basin faces west.
    for(let k=0;k<=96;k++){
      const d=Math.ceil(k/2)*(k%2?.05:-.05);
      for(const step of [0,.025,.05]){
        const u=i?x-step:x+d,v=i?y+d:y+step;
        const b=box(u,v,u+w,v+h);
        if(!fixtureIssue(b,i,p,{...l,fixtures:[]}))candidates.push(b);
      }
    }
    return candidates.slice(0,16);
  });
  let fallback:Layout|undefined;
  for(const toilet of options[0])for(const sink of options[1]){
    const current={...l,fixtures:[toilet,sink]};
    if(fixtureIssue(toilet,0,p,current)||fixtureIssue(sink,1,p,current))continue;
    const pipes=current.fixtures.map((f,i)=>{
      const mid=centre(f),start=l.risers[i];
      const tracks=new Set<number>([mid[1],start[1],n(toilet.y1+.075),n(c.y1-p.door.width-.075)]);
      for(let k=0;k<=Math.min(100,Math.floor((height(c)-.2)/.05));k++)tracks.add(n(c.y0+.1+k*.05));
      return [...tracks].map(y=>route(start,mid,y)).filter(line=>!pipeIssue(line,i,p,current));
    });
    if(!fallback)fallback={...current,pipes:current.fixtures.map((b,i)=>route(l.risers[i],centre(b),centre(b)[1]))};
    for(const a of pipes[0])for(const b of pipes[1])if(!routesCross([a,b]))return {...current,pipes:[a,b]};
  }
  return fallback??l;
}
// Recheck a detail-driven post shift and candidate pipe offsets with the
// same plan reservations as the 2D solve, before accepting any change in Z.
export function validServicePlan(p:InteriorPlan,l:Layout){
  const fixed=l.risers.map(v=>square(v));
  return l.columns.every((b,i)=>!postIssue(b,p,fixed,l.columns.slice(0,i)))&&
    l.windows.every(w=>!near(w,l.columns,.10))&&
    l.fixtures.every((b,i)=>!fixtureIssue(b,i,p,l))&&
    l.pipes.every((path,i)=>!pipeIssue(path,i,p,l))&&!routesCross(l.pipes);
}
const fixtures=['변기','세면기'];
function diagnose(p:InteriorPlan,l:Layout,slots:Slot[]){
  const result:Conflict[]=[];
  const add=(group:Conflict['group'],label:string,reason:string)=>{
    if(reason)result.push({group,message:label+' · '+reason});
  };
  const fixed=l.risers.map(a=>square(a));
  l.columns.forEach((b,i)=>add('기둥','신설 후보 '+(i+1),postIssue(b,p,fixed,l.columns.slice(0,i))));
  l.windows.forEach((b,i)=>{
    const {horizontal,lo,hi}=slots[i];
    const margin=Math.min((horizontal?b.x0:b.y0)-lo,hi-(horizontal?b.x1:b.y1));
    add('창호','창 '+(i+1),margin<.10-eps?'외벽 모서리 여유 100mm 미만':windowIssue(b,p,l.columns,fixed,l.windows.slice(0,i)));
  });
  l.fixtures.forEach((b,i)=>add('위생기구',fixtures[i],fixtureIssue(b,i,p,l)));
  l.pipes.forEach((line,i)=>add('배관',fixtures[i]+' 분기',pipeIssue(line,i,p,l)));
  if(routesCross(l.pipes))add('배관','두 분기','분기 경로의 검토 폭이 겹칩니다.');
  return result;
}

export function coordinate(p:InteriorPlan,src:PlanSource,services:Services,openings:Opening[]):CoordResult{
  if(!services.proposed||src.columns.length!==8||src.columns.some(b=>Math.abs(width(b)-.15)>eps||Math.abs(height(b)-.15)>eps))
    throw new Error('신설 검토 기둥 8개의 크기와 근거를 확인하세요. 기존 구조물은 자동으로 옮기지 않습니다.');
  if(services.fixtures.length!==2||services.risers.length!==4||
     services.risers.some(a=>!a.every(Number.isFinite))||!openings.length||openings.length>12)
    throw new Error('위생기구·입상관 투영점과 06-1 창호를 모두 확인하세요.');
  const slots=openings.map(o=>slot(p,o)),risers=services.risers;
  const before:Layout={columns:src.columns,windows:slots.map(s=>s.box),fixtures:services.fixtures,risers,
    pipes:services.fixtures.map((b,i)=>route(risers[i],centre(b),centre(b)[1]))};
  const fixed=risers.map(v=>square(v)),columns=arrangePosts(p,src.columns,fixed);
  const windows=shiftWindows(slots,p,columns,fixed);
  const after=arrangeServices(p,src,{...before,columns,windows});
  const issues=diagnose(p,before,slots),remaining=diagnose(p,after,slots);
  const reviews=[
    '신설 기둥 8개의 위치 후보입니다. 기존 RC는 고정했습니다. B1·B2와 하부 지지점, 접합·보강 및 가새는 구조 검토가 필요합니다.',
    '창호는 06-1의 계획 창호입니다. 같은 외벽 안에서 폭과 수량을 유지하고 옮겼습니다. 칸막이·기둥과 100mm 여유를 가정했습니다.',
    '변기·세면기는 원도의 예시 외곽으로 검토했습니다. 기구 전면 450mm와 문 회전 사각 범위는 계획 가정입니다.',
    'M1·M2는 5층 S100·D50 쌍을 투영한 고정점입니다. M1 좌·우와 변기·세면기의 대응, 배관 검토 폭 120mm는 가정입니다.',
    '재배치 전 배관은 원도 기구까지 꺾어 연결한 비교선입니다. M1 연장, 기울기·높이와 새 칸막이 관통 후보 2곳은 설비 협의가 필요합니다.',
    'M2는 연장하지 않았습니다. 외벽과 투영 위치, 샤프트 및 슬래브 천공 가능 여부는 실측 전 미확정입니다.',
    '기둥·설비 조정에 따른 구조 보강비와 이설비는 06-2 금액에 포함하지 않았습니다.'
  ];
  if(services.symbols?.length)reviews.push('원도 □100 구조 기호 '+services.symbols.length+'곳은 별도 대조 대상입니다. 신설 기둥과 동일시하지 않았습니다.');
  return {before,after,issues,remaining,reviews};
}
