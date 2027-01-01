import type {BuildingStudy} from './building-study';
import type {InteriorPlan,PlanSource} from './cad-plan-types';
import type {Frame65,VolumeResult,Solid} from './cad-volume';
import type {CadScan} from './cad-client';

// Geometry in WCS metres, local Z=0 at the RC roof. Source forces in kN.
export type Support={walls:Solid[];plate:number[];cap:number[];grid:number[];reference:number[];seat:number[]};
export type SupportDetail=Omit<Support,'walls'>&{
  name:string;refs:string[];post:[number,number];upper:[number,number];lower:[number,number];
  aWall:[number,number];opening:[number,number];mismatch:boolean;slab:number;datum:number;
};
export type SupportResult={
  support:Support;span:number;originalSpan:number;shift:number;
  offsets:number[];margins:[number,number][];anchorOutside:number;capOverhang:number;
  bearing:{length:number;upper:number;lowerMax:number|null;lowerMin:number|null}[];moment:number;
  compression:string[];uplift:string[];proposals:{title:string;condition:string;steps:string[]}[];
  holds:string[];blocked:string[];
};

const mm=(v:number)=>Number((v*1000).toFixed(2));
const fix=(v:number)=>Number(v.toFixed(6));
const m=(v:number)=>fix(v/1000);
const mid=(p:{x0:number;y0:number;x1:number;y1:number}):[number,number]=>[fix((p.x0+p.x1)/2),fix((p.y0+p.y1)/2)];
const near=(a:number,b:number)=>Math.abs(a-b)<.02; // drawing mm
function error(why:string):never{
  throw new Error(why+' 하부벽·주각 도면의 평면, 단면과 근거 주기를 다시 확인하세요.');
}

// The B2 transfer, base detail, and lower plans are separate drawings on
// separate grids. Require both matches to actual geometry and independent notes.
export function readSupport(scan:CadScan,src:PlanSource,frame:Frame65):SupportDetail{
  if(!frame||src.columns.length!==8||scan.scope!=='model'||scan.units!==4||scan.omitted||scan.failed||
    scan.openPathSkipped||!scan.openPaths?.length)error('모형 전체를 mm 단위로 대조할 수 없습니다.');
  const refs=new Set<string>();
  const single=<T extends {handle:string}>(set:T[],label:string)=>{
    if(set.length!==1)error(label+' 근거가 없거나 중복됩니다.');
    refs.add(set[0].handle);return set[0];
  };
  const values=(pattern:RegExp,label:string,repeated=false)=>{
    const rows=scan.texts.flatMap(t=>{
      const a=pattern.exec(t.text.replace(/,/g,'').replace(/[−–]/g,'-').trim());
      return a?[{handle:t.handle,nums:a.slice(1).map(Number)}]:[];
    });
    if(repeated&&rows.length>1){
      if(rows.length>2||rows[0].nums.some((x,i)=>x!==rows[1].nums[i]))error(label+' 주기가 다릅니다.');
      refs.add(rows.pop()!.handle);
    }
    const a=single(rows,label).nums;
    if(!a.every(Number.isFinite))error(label+' 값이 유효하지 않습니다.');
    return a;
  };
  for(const sheet of ['A-104','A-105','A-205','A-207'])single(scan.texts.filter(t=>t.text.trim()===sheet),sheet);
  const [bx,by]=values(/^B2[′']\s*\|\s*X\s*(\d+)\s*·\s*Y\s*(\d+)$/,'B2′',true);
  const [ax,ay]=values(/^A2\s*\|\s*X\s*(\d+)\s*·\s*Y\s*(\d+)$/,'A2',true);
  const [datum]=values(/기존 옥상 구조 슬래브 상단\s*(?:GL|EL)\s*\+(\d+(?:\.\d+)?)/,'옥상 구조 기준면');
  const [u0,u1,ut]=values(/^3·4·5층 벽면\s*Y(\d+)\s*\/\s*(\d+)\.\s*폭\s*(\d+)/,'상부 벽');
  const [l0,l1,lc,e]=values(/^1·2층 벽면\s*Y(\d+)\s*\/\s*(\d+)\.\s*벽 중심\s*Y(\d+).*?(\d+)\s*mm/,'하부 벽');
  const [a0,a1]=values(/^3·4·5층 벽면\s*Y([+-]?\d+)\s*\/\s*([+-]?\d+)\.\s*X/,'A2 벽선');
  const [start,end]=values(/^1·2층 같은 위치에는 X(\d+)~(\d+)\s*창호/,'저층 창호');
  const [force,lift]=values(/^압축\s*\/\s*인발\s*\(kN\)\s*B2[′']\s*([\d.]+)\s*\/\s*([\d.]+)$/,'B2′ 예비력');
  const [target]=values(/^각 지점 순인발\s*([\d.]+)\s*kN/,'축인발 비교 목표');
  const [checkN,checkT]=values(/^최대 계수압축\s*N\s*=\s*([\d.]+)\s*kN.*?b\s*=\s*(\d+)\s*mm/,'추가 압축');
  const [thick]=values(/^기존\s*T(\d+)\s*슬래브 단독 지지는 제외/,'슬래브');
  const [x,y]=mid(src.columns[0]).map(v=>v*1000);
  const seat=mid(src.columns[2]),post=mid(frame.post);
  if(!near(ax,bx)||!near(x+bx,post[0]*1000)||!near(y+by,post[1]*1000)||
     !near(x+ax,seat[0]*1000)||!near(y+ay,seat[1]*1000)||by<=ay||
     !near(datum*1000,frame.datum*1000)||!near(thick,frame.thickness*1000))error('구조 단면과 지점 또는 기준 높이가 다릅니다.');
  if(u1-u0!==ut||ut!==checkT||ut<100||l1<=l0||l1-l0>1000||a1<=a0||ax<=start||ax>=end||
     !near(lc,(l0+l1)/2)||!near(e,Math.abs(lc-by))||force!==checkN||
     [force,lift,target].some(q=>q<=0||q>10000))error('벽·개구 또는 원안 힘의 주기가 일치하지 않습니다.');
  const rects=scan.shapes.flatMap(q=>{
    if(q.type!=='polyline'||q.ring?.length!==4||!q.bounds)return [];
    const [a,b,c,d]=q.bounds,dx=c-a,dy=d-b;
    if(dx<1||dy<1||Math.abs(q.area-dx*dy)>.05||q.ring.some(([i,j])=>
        (!near(i,a)&&!near(i,c))||(!near(j,b)&&!near(j,d))))return [];
    return [{...q,a,b,c,d,dx,dy,x:(a+c)/2,y:(b+d)/2}];
  });
  src.columns.forEach((b,i)=>{
    const [cx,cy]=i===3?post:mid(b);
    single(rects.filter(q=>q.layer===(i===2||i===3?'신설기둥':'기타기둥')&&near(q.x,cx*1000)&&
      near(q.y,cy*1000)&&near(q.dx,150)&&near(q.dy,150)),'기둥 '+(i+1));
  });
  const marks=scan.shapes.flatMap(q=>q.type==='circle'&&q.circle&&/^A105-(MARK|ALERT)$/.test(q.layer)
    ?[{...q,x:q.circle[0],y:q.circle[1]}]:[]);
  if(marks.length!==4)error('층별 투영 위치를 구분할 수 없습니다.');
  const low=single(marks.filter(q=>q.layer==='A105-ALERT'),'저층 창호 표식');
  const high=single(marks.filter(q=>!near(q.x,low.x)&&near(q.y,low.y)),'상층 지점');
  function wall(xm:number,ym:number,ext?:number){
    single(scan.openPaths!.filter(t=>{
      if(t.layer!=='A105-WALL'||t.points.length!==2)return false;
      const [[x0,y0],[x1,y1]]=t.points;
      if(!near(y0,ym)||!near(y1,ym))return false;
      const min=Math.min(x0,x1),max=Math.max(x0,x1);
      return ext===undefined?min<xm&&max>xm:ext<0?near(max,xm+ext):near(min,xm+ext);
    }),'A-105 벽선');
  }
  for(const [q,w0,w1] of [[high,u0,u1],[low,l0,l1]] as const){
    single(marks.filter(v=>near(v.x,q.x)&&near(v.y,q.y+by-ay)),'층별 B2′');
    wall(q.x,q.y+w0-ay);wall(q.x,q.y+w1-ay);
  }
  for(const v of [a0,a1]){
    wall(high.x,high.y+v-ay);
    wall(low.x,low.y+v-ay,start-ax);wall(low.x,low.y+v-ay,end-ax);
  }

  const bp=rects.filter(q=>q.layer==='신설주각판');
  const bases=rects.filter(q=>q.layer==='신설받침-예비');
  const rc=rects.filter(q=>q.layer==='기존RC-확인대기');
  const top=single(bases.filter(q=>bp.some(v=>near(v.x,q.x)&&near(v.y,q.y)&&v.dx<q.dx&&v.dy<q.dy)),'캡 평면');
  const plate=single(bp.filter(q=>near(q.x,top.x)&&near(q.y,top.y)),'주각판');
  single(rects.filter(q=>q.layer==='신설베이스기둥'&&near(q.x,top.x)&&near(q.y,top.y)&&near(q.dx,150)&&near(q.dy,150)),'주각 기둥');
  const anchors=scan.shapes.flatMap(q=>q.layer==='신설앵커-상부'&&q.circle&&
    Math.abs(q.circle[0]-plate.x)<plate.dx/2&&Math.abs(q.circle[1]-plate.y)<plate.dy/2?
    [{handle:q.handle,x:q.circle[0]-plate.x,y:q.circle[1]-plate.y,r:q.circle[2]}]:[]);
  if(anchors.length!==4)error('주각판 볼트 4곳이 확인되지 않았습니다.');
  const {x:px,y:py,r}=anchors[0];
  for(const i of [px,-px])for(const j of [py,-py]){
    single(anchors.filter(q=>near(q.x,i)&&near(q.y,j)&&near(q.r,r)),'앵커 간격');
  }
  const grout=single(rects.filter(q=>q.layer==='그라우트'),'그라우트');
  const plateCut=single(bp.filter(q=>near(q.b,grout.d)&&near(q.x,grout.x)&&near(q.dx,plate.dy)),'주각판 단면');
  const cap=single(bases.filter(q=>near(q.d,grout.b)&&near(q.x,grout.x)&&near(q.dx,top.dy)),'캡 단면');
  const web=single(rc.filter(q=>near(q.dx,ut)&&near(q.d,cap.b)&&near(q.x,cap.x)),'벽체 단면');
  const left=single(bases.filter(q=>near(q.c,web.a)&&near(q.d,web.d)),'좌측 재킷');
  single(bases.filter(q=>near(q.a,web.c)&&near(q.d,web.d)&&near(q.dx,left.dx)&&near(q.dy,left.dy)),'우측 재킷');
  for(const side of [-1,1])single(rc.filter(q=>near(q.d,web.d)&&near(q.dy,thick)&&
    (side<0?near(q.c,left.a):near(q.a,web.c+left.dx))),'기존 슬래브 단면');
  const [pw,ph,pt,bolt,gx,gy]=values(/^BP PL-(\d+)×(\d+)×(\d+),?\s*4-M(\d+),?\s*중심\s*(\d+)×(\d+)/,'주각판 치수',true);
  const [cw,ch]=values(/캡 평면\s*(\d+)\(X\)×(\d+)\(Y\)/,'캡 치수');
  if([plate.dx,plate.dy,plateCut.dy,r*2,2*Math.abs(px),2*Math.abs(py),top.dx,top.dy].some(
    (q,i)=>!near(q,[pw,ph,pt,bolt,gx,gy,cw,ch][i]))||gx+bolt>=pw||gy+bolt>=ph||pw>=cw||ph>=ch)
    error('도상 주각판 형상과 주기가 일치하지 않습니다.');
  const warnings=scan.texts.filter(t=>/표제에.*적혀|표제.*불일치/.test(t.text));
  warnings.forEach(t=>refs.add(t.handle));
  return {name:scan.name,refs:[...refs],post,seat,datum,slab:m(thick),mismatch:warnings.length>0,
    upper:[m(y+u0),m(y+u1)],lower:[m(y+l0),m(y+l1)],aWall:[m(y+a0),m(y+a1)],opening:[m(x+start),m(x+end)],
    plate:[pw,ph,pt].map(m),grid:[gx,gy,bolt].map(m),reference:[force,lift,target],
    cap:[cw,ch,cap.dy,left.dx,left.dy,grout.dy].map(m)};
}

export function reviewSupport(p:InteriorPlan,review:VolumeResult,d:SupportDetail,study:BuildingStudy):SupportResult{
  const {volume:v,layout:l}=review;
  const floors=study.models[0].floors.filter(t=>t.role==='existing');
  if(floors.length!==5||p.floor!==6||floors.some((q,i)=>q.floor!==i+1||q.top<=q.bottom||
    !Number.isFinite(q.top+q.bottom)||(i>0&&Math.abs(q.bottom-floors[i-1].top)>.001))||
    Math.abs(floors[4].top-d.datum)>.001||Math.abs(p.bottom-d.datum)>.001||
    Math.abs(v.slab-d.slab)>.0001||l.columns.length!==8)error('층별 높이나 슬래브 기준이 일치하지 않습니다.');
  const [x,y]=d.post,[ax,ay]=mid(l.columns[2]),post=l.columns[3];
  const span=fix(y-ay),originalSpan=fix(y-d.seat[1]),shift=fix(ay-d.seat[1]);
  if([x,y,ax,ay,span,originalSpan,...d.upper,...d.lower,...d.seat,...d.grid,...d.cap,...d.plate,...d.reference].some(n=>!Number.isFinite(n))||
     mid(post).some((n,i)=>Math.abs(n-d.post[i])>.00002)||Math.abs(x-ax)>.00002||
     d.upper[1]<=d.upper[0]||d.lower[1]<=d.lower[0]||span<=0||originalSpan<=0)
    error('주각의 중심과 상부 구조 기준축이 일치하지 않습니다.');
  const walls=floors.map(({bottom,top},i):Solid=>{
    const [a,b]=i<2?d.lower:d.upper;
    return [fix(x-d.cap[0]/2),a,fix(bottom-d.datum),fix(x+d.cap[0]/2),b,fix(top-d.datum)];
  });
  const support:Support={walls,cap:d.cap,grid:d.grid,plate:d.plate,reference:d.reference,seat:d.seat};
  const offsets=walls.map(w=>fix(y-(w[1]+w[4])/2));
  const margins=walls.map((w):[number,number]=>[fix(post.y0-w[1]),fix(w[4]-post.y1)]);
  const upper=fix(d.upper[1]-d.upper[0]),lower=fix(d.lower[1]-d.lower[0]);
  const anchorOutside=fix(Math.max(0,d.upper[0]-y+d.grid[1]/2,y+d.grid[1]/2-d.upper[1]));
  const capOverhang=fix(Math.max(d.upper[0]-y+d.cap[1]/2,y+d.cap[1]/2-d.upper[1]));
  // Reproduce only the source envelope's local stress increments. This is
  // not a load combination, a resistance check, or a new support reaction.
  const [n,t]=d.reference,e=Math.abs(offsets[0]),moment=fix(n*e),factor=6*e/lower;
  const bearing=[.30,.45,.60].map(length=>{
    const mid=n/(1000*length*lower);
    return {length,upper:fix(n/(1000*length*upper)),lowerMax:factor>1.000001?null:fix(mid*(1+factor)),
      lowerMin:factor>1.000001?null:fix(Math.max(0,mid*(1-factor)))};
  });

  const blocked:string[]=[],holds:string[]=[];
  if(review.remaining.length)blocked.push('06-5의 미해결 간섭을 먼저 조정하세요.');
  if(margins.some(([a,b])=>Math.min(a,b)<0)||Math.min(d.lower[1],d.upper[1])<=Math.max(d.lower[0],d.upper[0]))
    blocked.push('벽선 연속성 또는 B2′ 투영 범위가 부족합니다. 독립 지지선을 대조하세요.');
  if(factor>1.000001)blocked.push('하층에서 전면 접촉 가정을 벗어나 접촉 해석이 필요합니다.');
  const [cw,ch,capHeight,,,grout]=d.cap;
  const foot=[x-cw/2,y-ch/2,x+cw/2,y+ch/2];
  const overlaps=(a:number,b:number,c:number,f:number)=>foot[0]<c&&foot[2]>a&&foot[1]<f&&foot[3]>b;
  if([p.stair,...p.walls,...l.columns.filter((_,i)=>i!==3),...l.fixtures].some(q=>overlaps(q.x0,q.y0,q.x1,q.y1))||
     overlaps(p.entry.x,p.stair.y0-p.entry.width,p.entry.x+p.entry.width,p.stair.y0)||
     overlaps(p.door.x,p.room.y1-p.door.width,p.door.x+p.door.width,p.room.y1+p.t+p.door.width))
    blocked.push('주각 캡이 기존 계단실·문·기구 또는 구조체 영역과 겹칩니다.');
  if(v.lines.some((line,i)=>line.some((q,k)=>{
    const a=line[Math.max(0,k-1)],r=v.diameters[i]/2;
    return Math.min(q[2],a[2])-r<=capHeight+grout+d.plate[2]&&
      overlaps(Math.min(q[0],a[0])-r,Math.min(q[1],a[1])-r,Math.max(q[0],a[0])+r,Math.max(q[1],a[1])+r);
  })))blocked.push('기구 분기와 주각 보강 범위가 겹칩니다.');
  if(capHeight+grout+d.plate[2]>=v.tops[3])blocked.push('캡과 주각 조립 높이가 기둥 구간을 초과합니다.');
  const compression=['B2′ 기둥','주각판·그라우트','신설 RC 캡','3~5층 벽·보 후보','1·2층 편심 벽선','기초 확인'];
  const uplift=['용접부·주각판','캡 선매립봉','캡 보강근','양면 재킷·연결근','기존 RC·하부 정착 확인'];
  if(d.mismatch)holds.push('상세도에 인용 구조계산서의 일부 표제가 다른 현장으로 표시됐습니다. 서명된 구조평면과 부재 좌표를 먼저 대조하세요.');
  if(shift!==0)holds.push('A2가 원안 대비 Y '+mm(shift)+'mm 이동해 지점 간격이 '+mm(originalSpan)+'mm에서 '+mm(span)+'mm로 바뀝니다. 기존 압축 '+n+'kN·인발 '+t+'kN은 별도 조합의 참고값입니다. 두 안 모두 반력·가새력·전단·모멘트를 다시 산정하세요.');
  if(ay<d.aWall[0]||ay>d.aWall[1])holds.push('새 A2는 원안의 상부 벽 투영 밖입니다. 원안 A2 직하에도 저층 창호가 있어 새 지지선과 3층 전이부를 별도로 확인해야 합니다.');
  if(anchorOutside>0)holds.push('앵커 중심이 기존 벽면에서 최대 '+mm(anchorOutside)+'mm 벗어납니다. 기존 콘크리트 직접 천공은 제외합니다.');
  holds.push('캡·재킷·그라우트의 높이와 두께는 상세도 개념선입니다. 계단 쪽 돌출, 방수와 재킷 시공 공간을 확인하세요.');
  holds.push('층별 건축 벽선과 구조 부재의 일치, 배근·재료, 기존 축력과 양축 휨, 전이부와 기초까지의 잔여내력은 미확정입니다.');
  holds.push('지압 비교는 원안 추가 압축만 적용한 가정입니다. 캡 폭은 유효 지압 길이가 아니며 하부 벽 표시 폭은 국부 절단 범위입니다.');
  const proposals=[
    {title:'신설 RC 캡과 양면 재킷',condition:'기존 벽·보와 기초의 하중 경로와 잔여내력이 확인되는 경우',
      steps:['판·그라우트와 캡을 통해 기존 RC에 압축을 분산하는 안을 검토합니다.',
      '인발은 신설 캡의 선매립봉과 보강근, 재킷 및 연결근으로 나눠 검토합니다.',
      '캡 지압 유효 길이, 정착·접합과 계면 전단, 기존 철근 위치와 계단 여유를 확인합니다.']},
    {title:'독립 전이보·보강기둥 우회',condition:'직하 벽의 연속성·접합·잔여내력 또는 재킷 시공 여유가 부족한 경우',
      steps:['현장에서 확인한 양측 지지부까지 전이하거나 독립 보강기둥으로 기초까지 연결하는 안을 검토합니다.',
      '압축과 인발 양쪽의 지지점·정착을 각각 설계하고 반력과 기초 지지를 다시 검토합니다.',
      '창호 폭으로 경간을 정하지 않습니다. 지점 위치·단면·보강 범위는 구조 검토 후 확정합니다.']}
  ];
  return {support,span,originalSpan,shift,offsets,margins,anchorOutside,capOverhang,bearing,moment,
    compression,uplift,proposals,holds,blocked};
}
