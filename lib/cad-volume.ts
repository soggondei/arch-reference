import {validServicePlan} from './cad-coordinate';
import type {CoordResult,Layout} from './cad-coordinate';
import type {InteriorPlan,Box} from './cad-plan-types';

export type XYZ=[number,number,number];
export type Solid=[number,number,number,number,number,number];
export type VolumeSettings={slab:number;floor:number;gap:number;wc:number;basin:number;wcGrade:number;basinGrade:number;start:number;roof:number;depth:number};
export type Volume={slab:number;floor:number;height:number;beams:Solid[];rises:number[];tops:number[];lines:XYZ[][];diameters:number[];grades:number[]};
export type Frame65={name:string;notes?:import('./cad-client').CadScan['texts'];post:Box;top:number;depth:number;thickness:number;datum:number;span:number;slope:number;beamWidth:number;refs:string[]};
export type Hit={kind:string;id:string;line:number;point:XYZ;reason:string};
export type VolumeResult={volume:Volume;layout:Layout;before:XYZ[][];issues:Hit[];remaining:Hit[];notes:string[];runs:{length:number;rise:number;slope:number;minZ:number;maxZ:number}[];crossings:XYZ[];m2:string};
export const defaultVolume:VolumeSettings={slab:150,floor:250,gap:20,wc:114,basin:60,wcGrade:2,basinGrade:2,start:0,roof:3750,depth:250};
export const volumeLimits:Record<keyof VolumeSettings,[number,number]>={slab:[80,500],floor:[120,1000],gap:[5,60],wc:[50,200],basin:[50,150],wcGrade:[.5,5],basinGrade:[.5,5],start:[-500,900],roof:[2500,7000],depth:[100,800]};
const tol=1e-6;
const round=(x:number)=>Number(x.toFixed(6));
const mm=(x:number)=>Number((x*1000).toFixed(2));
type XY=[number,number];
const mid=(b:Box):XY=>[round((b.x0+b.x1)/2),round((b.y0+b.y1)/2)];
const len=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const pos=(a:number[],z:number):XYZ=>[a[0],a[1],round(z)];
const unit=(s:number)=>s/1000;
const box=(b:Box,z:number,top:number):Solid=>[b.x0,b.y0,z,b.x1,b.y1,top];
const fail=():never=>{throw new Error('구조 도면의 기준축, 높이 또는 배관 입력값을 확인하세요.');};

// Clip a finite segment in the beam's sheared local coordinates. A square
// envelope with a conservative excess at bends is used for tube + clearance.
export function solidHit(a:XYZ,b:XYZ,s:Solid,pad:number,rise=0):XYZ|undefined{
  if(![...a,...b,...s,pad,rise].every(Number.isFinite)||pad<0||
     s[0]>=s[3]||s[1]>=s[4]||s[2]>=s[5])return fail();
  const m=rise/(s[4]-s[1]),outer=[pad,pad,pad*(1+Math.abs(m))];
  let lo=0,hi=1;
  for(let k=0;k<3;k++){
    const x=a[k]-(k===2?(a[1]-s[1])*m:0),d=b[k]-a[k]-(k===2?(b[1]-a[1])*m:0);
    const u=s[k]-outer[k],v=s[k+3]+outer[k];
    if(Math.abs(d)<1e-10){if(x<u-tol||x>v+tol)return;continue;}
    const first=(u-x)/d,last=(v-x)/d;
    lo=Math.max(lo,Math.min(first,last));
    hi=Math.min(hi,Math.max(first,last));
    if(lo>hi+1e-10)return;
  }
  return a.map((x,i)=>round(x+(b[i]-x)*(lo+hi)/2)) as XYZ;
}

function frameModel(r:CoordResult,l:Layout,s:VolumeSettings,f?:Frame65){
  const axis=r.before.columns.map(mid),columns=l.columns.map(mid);
  const y0=axis[0][1],y1=axis[1][1],span=round(y1-y0);
  if(span<2||span>16||axis.some((a,i)=>Math.abs(a[1]-(i%2?y1:y0))>.01)||
      (f&&Math.abs(span-f.span)>.001))return fail();
  const high=f?.top??unit(s.roof),depth=f?.depth??unit(s.depth),slope=f?.slope??.10;
  const level=(y:number)=>round(high+(y-y1)*slope);
  const beams:Solid[]=[],rises:number[]=[];
  function add(v:Solid,rise=0){beams.push(v.map(round) as Solid);rises.push(round(rise));}
  // 4 transverse frames. The other axes are projections of the reference
  // pitch. Keep original axes to make offsets from revised supports visible.
  for(let i=0;i<8;i+=2){
    const x=axis[i][0],w=i===2?(f?.beamWidth??.25):.15;
    add([x-w/2,y0,level(y0)-depth,x+w/2,y1,level(y0)],span*slope);
  }
  for(const y of [y0,y1])add([axis[0][0],y-.05,level(y)-.15,axis[6][0],y+.05,level(y)]);
  const tops=columns.map(([,y])=>round(level(y)-depth));
  if(tops.some(v=>v<.5||v>high)||beams.some(v=>v[0]>=v[3]||v[2]<=0))return fail();
  return {beams,rises,tops,height:high,slab:f?.thickness??unit(s.slab),floor:unit(s.floor),
    diameters:[s.wc,s.basin].map(unit),grades:[s.wcGrade/100,s.basinGrade/100],lines:[] as XYZ[][]};
}

function lift(path:XY[],z:number,g:number){
  let d=0;
  return path.map((q,j)=>{
    if(j)d+=len(q,path[j-1]);
    return pos(q,z+d*g);
  });
}
type Edge=[XYZ,XYZ];
function edges(line:XYZ[],v:Volume):Edge[]{
  const path=[pos(line[0],-v.slab-.3),...line,pos(line[line.length-1],v.floor)];
  return path.slice(1).map((b,j)=>[path[j],b]);
}
const labels=['변기','세면기'];
// Check the slope per segment, as well as both vertical branches. Do not
// count the two required slab crossings as resolved openings.
export function checkVolume(v:Volume,l:Layout,gap:number):Hit[]{
  const hits:Hit[]=[];
  const hit=(kind:string,id:string,line:number,point:XYZ,reason:string)=>{
    if(!hits.some(h=>h.id===id&&h.line===line))hits.push({kind,id,line,point,reason});
  };
  const members=l.columns.map((c,i)=>box(c,0,v.tops[i])).concat(v.beams);
  for(const [i,line] of v.lines.entries()){
    const radius=v.diameters[i]/2,pad=radius+gap;
    const start=line[0],end=line[line.length-1];
    if(len(start,l.risers[i])>tol||len(end,mid(l.fixtures[i]))>tol)
      hit('연결','M1-'+(i+1),i,start,'입상관 투영 중심 또는 기구 중심과 불일치');
    for(let j=1;j<line.length;j++){
      const a=line[j-1],b=line[j],dist=len(a,b);
      if(dist<tol||Math.abs(b[2]-a[2]-v.grades[i]*dist)>2*tol||b[2]<=a[2])
        hit('구배','G'+i,i,b,labels[i]+' → M1 하향 구배 '+Number((v.grades[i]*100).toFixed(3))+'% 미충족');
      if(Math.min(a[2],b[2])<pad-tol)
        hit('슬래브','SL'+i,i,a,'수평 분기의 관 하단과 RC 상단 사이 여유 부족');
      if(Math.max(a[2],b[2])>v.floor-pad+tol)
        hit('마감','FL'+i,i,b,'관 상단이 바닥 마감 여유 범위를 벗어남');
    }
    for(const [a,b] of edges(line,v)){
      for(const [k,member] of members.entries()){
        const col=k<l.columns.length,j=k-l.columns.length;
        const pt=solidHit(a,b,member,pad,col?0:v.rises[j]);
        if(pt)hit(col?'기둥':'보',col?'C'+(k+1):'R'+(j+1),i,pt,'외경과 여유를 포함한 배관 범위가 구조체와 겹침');
      }
    }
  }
  // Include vertical segments in a conservative pairwise clearance test.
  const sep=(v.diameters[0]+v.diameters[1])/2+gap;
  for(const [a,b] of edges(v.lines[0],v))for(const [c,d] of edges(v.lines[1],v)){
    if(a.every((q,k)=>Math.min(q,b[k])<Math.max(c[k],d[k])+sep-tol&&
      Math.max(q,b[k])>Math.min(c[k],d[k])-sep+tol))
      hit('배관','P1-P2',1,c,'두 분기 또는 수직 연결부 사이 간격 부족');
  }
  return hits;
}

function trialPaths(path:XY[]){
  const options=[path];
  const a=path[0],b=path[path.length-1],j=path.findIndex((q,i)=>i>0&&q[0]!==path[i-1][0]);
  if(j<0)return options;
  for(const offset of [-.025,.025,-.05,.05,-.10,.10,-.15,.15,-.20,.20,-.30,.30]){
    const y=round(path[j][1]+offset);
    const pts:XY[]=[a,[a[0],y],[b[0],y],b];
    options.push(pts.filter((p,i)=>!i||len(p,pts[i-1])>.001));
  }
  return options;
}
function solve(v:Volume,l:Layout,p:InteriorPlan,gap:number){
  const run=(pipes:XY[][],shift:number[])=>pipes.map((q,i)=>lift(q,v.diameters[i]/2+gap+shift[i],v.grades[i]));
  const initial=run(l.pipes,[0,0]);
  let lines=initial,left=checkVolume({...v,lines},l,gap);
  let layout=l;
  if(!left.length)return {lines,left,layout};
  // Only shift reservations in plan if the first full-height check fails.
  // Reapply all 06-4 constraints to every alternative.
  const [wc,basin]=l.pipes.map(trialPaths);
  for(const a of wc)for(const b of basin){
    const candidate={...l,pipes:[a,b]};
    if(!validServicePlan(p,candidate))continue;
    for(const offsets of [[0,0],[.025,0],[0,.025],[.05,0],[0,.05],[.1,0],[0,.1]]){
      const ts=run(candidate.pipes,offsets);
      const rest=checkVolume({...v,lines:ts},candidate,gap);
      if(rest.length<left.length){left=rest;lines=ts;layout=candidate;}
      if(!left.length)return {lines,left,layout};
    }
  }
  return {lines,left,layout};
}
export function reviewVolume(p:InteriorPlan,result:CoordResult,settings:VolumeSettings,frame?:Frame65):VolumeResult{
  for(const key of Object.keys(volumeLimits) as (keyof VolumeSettings)[]){
    const [lo,hi]=volumeLimits[key],v=settings[key];
    if(!Number.isFinite(v)||v<lo||v>hi)throw new Error('입력한 치수와 구배가 검토 가능 범위에 있는지 확인하세요.');
  }
  const l=result.after;
  if(frame&&(![frame.span,frame.datum,frame.top,frame.thickness,frame.depth,frame.slope,frame.beamWidth,
    frame.post.x0,frame.post.y0,frame.post.x1,frame.post.y1].every(Number.isFinite)||
    frame.top<2.5||frame.top>7||frame.thickness<.08||frame.thickness>.5||frame.depth<.1||frame.depth>.8||
    frame.slope<0||frame.slope>.25||frame.beamWidth<.08||frame.beamWidth>.6||
    Math.abs(frame.post.x1-frame.post.x0-.15)>tol||Math.abs(frame.post.y1-frame.post.y0-.15)>tol))return fail();
  if(l.columns.length!==8||result.before.columns.length!==8||l.risers.length!==4||
    l.fixtures.length!==2||l.pipes.length!==2||l.pipes.some(q=>q.length<2||q.length>10)||
    [...l.pipes.flat(),...l.risers].some(q=>q.length!==2||!q.every(Number.isFinite))||
    l.pipes.some(path=>path.some((q,j)=>j&&len(q,path[j-1])<tol))||
    [...l.columns,...l.fixtures,...result.before.columns].some(b=>![b.x0,b.y0,b.x1,b.y1].every(Number.isFinite)||
      b.x1<=b.x0||b.y1<=b.y0))return fail();
  const base={...l,columns:l.columns.map((c,i)=>frame&&i===3?frame.post:c)};
  const v=frameModel(result,base,settings,frame),gap=unit(settings.gap);
  const before=base.pipes.map(q=>lift(q,unit(settings.start),0));
  const issues=checkVolume({...v,lines:before},base,gap);
  const {layout,lines,left:remaining}=solve(v,base,p,gap);
  if(result.remaining.length||!validServicePlan(p,layout)){
    remaining.push({kind:'평면',id:'XY',point:pos(mid(base.columns[3]),0),line:0,reason:'06-4 평면 또는 이설 기둥 간섭을 먼저 확인하세요.'});
  }
  const volume={...v,lines};
  const runs=lines.map(q=>{
    const length=round(q.slice(1).reduce((d,b,j)=>d+len(b,q[j]),0));
    const rise=round(q[q.length-1][2]-q[0][2]);
    return {length,rise,slope:round(rise/length),minZ:q[0][2],maxZ:q[q.length-1][2]};
  });
  const crossings=layout.risers.slice(0,2).map(q=>pos(q,0));
  const m2='M2 두 점은 하부층 투영입니다. 외벽·샤프트 단면과 연장 가능 여부가 미확정이라 연결에서 제외했습니다.';
  const b2=mid(layout.columns[3]),a2=mid(layout.columns[2]);
  const notes=[
    frame?'이설도 기준 RC 상단 EL +'+frame.datum.toFixed(3)+'m가 Z 0입니다. B2′는 06-4 대비 Y '+mm(b2[1]-mid(l.columns[3])[1])+'mm, A2–B2′의 평면 Y 간격은 '+mm(b2[1]-a2[1])+'mm입니다. 기존 구조 계산값은 전용할 수 없습니다.':
      '추가 구조 도면이 없어 RC 상단을 가정 기준 Z 0으로 두고 06-4 기둥을 유지했습니다. 보 단면·물매와 슬래브 두께는 계획 가정입니다.',
    '기둥 8개와 4개 축의 경사보·처마보 2개를 검토합니다. 2축 외 경사보와 처마보는 추정입니다. 원래 보 축과 조정 기둥 중심의 편심, 주각·가새·하부 지지는 별도 검토하세요.',
    '06-4는 높이가 없는 평면입니다. 조정 전은 입력한 비교 높이에서 구배 0%를 가정한 결과입니다. 기구에서 M1 방향으로 각 구간이 낮아지도록 중심선을 조정합니다.',
    'M1 두 투영점과 기구 중심을 연결한 후보입니다. 관통 2곳은 잔여 간섭과 별개입니다. 기존 입상관의 실제 높이·관경·샤프트·슬리브·천공 가능 여부는 현장 확인이 필요합니다.',
    '마감 높이와 외경·여유·구배는 검토 입력값입니다. 바닥 단차, 방수층, 트랩·접합부·보온재, 보강 및 아래층 여유는 반영하지 않았습니다. 시공·천공 지시로 사용할 수 없습니다.'
  ];
  if(frame)notes.push('구조 도면 근거 '+frame.refs.map(h=>'#'+h).join(' '));
  return {volume,layout,before,issues,remaining,notes,runs,crossings,m2};
}
