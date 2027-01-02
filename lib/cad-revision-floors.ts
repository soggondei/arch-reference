import type {CadScan} from './cad-client';
import {architectural,labelsOf} from './cad-cross-multilevel';

type Box=[number,number,number,number];
type Label=ReturnType<typeof labelsOf>[number];
type Grid={x:number;y:number;steps:number[];sheet:string;code:Label};
type Frame={floor:string;box:Box;title?:Label;grid?:Grid};
export type FloorPair={floor:string;before:Box;after:Box;dx:number;dy:number;basis:string};
const round=(x:number)=>Math.round(x*1000)/1000;
const inside=(b:Box,x:number,y:number)=>x>=b[0]&&y>=b[1]&&x<=b[2]&&y<=b[3];
const tag=/(?:^|[^A-Z0-9])(?:(?:지상|지하|B|PH)?[1-9]\d{0,2}(?:층|F)|옥상층?|옥탑지붕층?|옥탑층?|지붕층?|RF)(?=$|[^A-Z0-9])/giu;

function floorNames(s:string){
  const all=new Set<string>();
  for(const m of s.normalize('NFKC').toUpperCase().replace(/\s+/g,'').matchAll(tag)){
    const part=m[0].replace(/^[^A-Z0-9가-힣]/,'');
    const n=part.match(/\d+/)?.[0];
    if(!n){all.add(part.includes('옥탑')&&!part.includes('지붕')?'PH1F':'RF');continue;}
    all.add((/지하|B/.test(part)?'B':/PH/.test(part)?'PH':'')+n+'F');
  }
  return [...all];
}

function planTag(t:Label){
  const s=t.text.replace(/\s+/g,'').toUpperCase();
  if(s.length>50||/단면|상세|일람|대조|입면|천장|SECTION|DETAIL|ELEVATION/.test(s))return;
  const m=/^(?:지상)?([1-9]\d{0,2})(?:층|F)?[~-](\d{1,3})(?:층|F)평면도?$/.exec(s);
  if(m&&+m[2]>=+m[1]&&+m[2]-+m[1]<24)
    return Array.from({length:+m[2]-+m[1]+1},(_,i)=>+m[1]+i+'F').join('+');
  if(!/평면도?$|PLAN$/.test(s)&&!/^(?:지상|지하|B|PH)?[1-9]\d{0,2}(?:층|F)$|^(?:RF|옥상층?|옥탑층?)$/.test(s))return;
  const names=floorNames(t.text.replace(/(?:FLOOR\s*)?PLAN$/i,''));
  return names.length===1?names[0]:undefined;
}

function geoBoxes(s:CadScan){
  const boxes:Box[]=[];
  for(const shape of s.shapes){
    if(shape.bounds)boxes.push(shape.bounds);
    else if(shape.ring?.length)boxes.push(extent(shape.ring));
  }
  for(const p of s.openPaths??[])if(p.points.length)boxes.push(extent(p.points));
  return boxes;
}
function extent(pts:number[][]):Box{
  const box:Box=[Infinity,Infinity,-Infinity,-Infinity];
  for(const [x,y] of pts){
    box[0]=Math.min(x,box[0]);box[1]=Math.min(y,box[1]);
    box[2]=Math.max(x,box[2]);box[3]=Math.max(y,box[3]);
  }
  return box;
}

// Between aligned titles, look for a gap in the geometry instead of cutting
// through a plan whose title happens to be left- or right-aligned.
function seam(boxes:Box[],a:number,b:number,axis:0|1){
  const lo=Math.min(a,b),hi=Math.max(a,b),span=hi-lo;
  const list=boxes.filter(v=>v[axis]<hi+span&&v[axis+2]>lo-span&&v[axis+2]-v[axis]<span)
    .sort((p,q)=>p[axis]-q[axis]);
  let best=0,cut=(lo+hi)/2,tail=-Infinity;
  for(const v of list){
    const gap=v[axis]-tail,mid=tail+gap/2;
    if(gap>best&&mid>lo&&mid<hi){best=gap;cut=mid;}
    tail=Math.max(tail,v[axis+2]);
  }
  return cut;
}

function frames(s:CadScan,warn:(s:string)=>void):Frame[]{
  const labels=labelsOf(s);
  const {plans,facts}=architectural(s,labels);
  const out:Frame[]=[];
  // Bubble series identify a physical drawing even when a sheet also carries
  // duplicate captions, schedules, elevations, or review annotations.
  if(plans.length){
    const seen=new Set<string>();
    const bubbles=new Map(s.shapes.flatMap(t=>t.type==='circle'&&t.bounds?[[t.handle,t.bounds] as const]:[]));
    for(const {sheet,floor,ox:x,oy:y} of plans){
      if(seen.has(sheet.label.handle))continue;
      seen.add(sheet.label.handle);
      const spans=facts.filter(f=>f.floor===floor&&f.view==='평면'&&f.sheet===sheet.code&&f.category==='축선');
      // Repeated sheet numbers can occur in different parts of model space.
      // Follow each chain of physical bubbles from this plan's own grid.
      const chain=(axis:string)=>{
        const first=spans.flatMap(f=>{
          if(f.member!==axis+'1-'+axis+'2')return [];
          const q=bubbles.get(f.handle.split(' / ')[0]);
          if(!q)return [];
          const u=(q[0]+q[2])/2,v=(q[1]+q[3])/2;
          if(Math.abs(axis==='X'?u-x:v-y)>.01||u>=sheet.label.x||v<=sheet.label.y)return [];
          return [{f,d:Math.hypot(u-sheet.label.x,v-sheet.label.y)}];
        }).sort((a,b)=>a.d-b.d)[0];
        if(!first)return [];
        const links=new Map(spans.filter(f=>f.member.startsWith(axis)).map(f=>[f.handle.split(' / ')[0],f]));
        const lengths=[first.f.mm];
        let tail=first.f.handle.split(' / ')[1];
        for(let n=2;n<=links.size;n++){
          const next=links.get(tail);
          if(!next||next.member!==axis+n+'-'+axis+(n+1))break;
          lengths.push(next.mm);tail=next.handle.split(' / ')[1];
        }
        return lengths;
      };
      const gx=chain('X'),gy=chain('Y');
      const w=gx.reduce((n,v)=>n+v,0),h=gy.reduce((n,v)=>n+v,0),pad=Math.min(1500,Math.min(w,h)*.3);
      if(w<=0||h<=0)continue;
      out.push({floor:sheet.floors.join('+'),box:[x-pad,y-pad,x+w+pad,y+h+pad],title:sheet.title,
        grid:{x,y,steps:[...gx,0,...gy],sheet:sheet.code,code:sheet.label}});
    }
    const missing=new Set(labels.flatMap(t=>/평면도?$/.test(t.text)?planTag(t)?.split('+')??[]:[]));
    for(const f of out)for(const n of f.floor.split('+'))missing.delete(n);
    if(missing.size)warn('축 기준을 확인하지 못한 평면 제외 · '+[...missing].join(', '));
    return out;
  }
  const boxes=geoBoxes(s);
  const positions=labels.map(t=>[t.x,t.y]);
  for(const [x,y,u,v] of boxes)positions.push([x,y],[u,v]);
  if(!positions.length)return [];
  const [x,y,u,v]=extent(positions),bounds:Box=[x-1,y-1,u+1,v+1];
  const tagged=labels.flatMap(t=>{const floor=planTag(t);return floor?[{t,floor}]:[];});
  const explicit=tagged.filter(a=>/평면|PLAN/i.test(a.t.text));
  const extras=labels.filter(t=>/^(?:.{0,12}(?:단면도|상세도|입면도)|(?:.*층\s+)?원도 대조|SECTION|DETAIL)/i.test(t.text));
  const titles=explicit.length||extras.length?explicit:tagged;
  if(!titles.length){
    const fs=floorNames(s.name);
    if(fs.length===1&&!extras.length&&!/단면|상세|입면/.test(s.name))return [{floor:fs[0],box:bounds}];
    warn('평면의 층과 범위를 판별할 수 없습니다.');
    return [];
  }
  if(titles.length+extras.length>64){warn('평면 제목이 너무 많아 자동 분할을 보류했습니다.');return [];}
  const cells=[...titles.map(a=>a.t),...extras];
  const cuts=new Map<string,number>();
  for(const {t,floor} of titles){
    const box:Box=[...bounds];
    for(const other of cells){
      if(t===other)continue;
      const horizontal=Math.abs(t.x-other.x)>=Math.abs(t.y-other.y);
      const i=horizontal?0:1,a=horizontal?t.x:t.y,b=horizontal?other.x:other.y;
      if(b<box[i]||b>box[i+2])continue;
      const key=[i,Math.min(a,b),Math.max(a,b)].join('/');
      const cut=cuts.get(key)??seam(boxes,a,b,i);
      cuts.set(key,cut);
      if(a<b)box[i+2]=Math.min(box[i+2],cut-.001);
      else box[i]=Math.max(box[i],cut+.001);
    }
    out.push({floor,box,title:t});
  }
  if(titles.length>1||extras.length)warn('제목과 도형 분포로 나눈 평면 경계를 확인하세요.');
  return out;
}

function matchingSteps(g:Grid,h:Grid){
  return g.steps.length===h.steps.length&&g.steps.every((v,i)=>Math.abs(v-h.steps[i])<=1);
}
const location=(g:Grid)=>g.sheet+' ('+round(g.x)+', '+round(g.y)+')';
function align(a:Frame,b:Frame,sa:CadScan,sb:CadScan){
  if(a.grid&&b.grid){
    const g=a.grid,h=b.grid;
    if(!matchingSteps(g,h))return;
    return {dx:round(h.x-g.x),dy:round(h.y-g.y),basis:'X1/Y1 교점 · '+location(g)+' → '+location(h)};
  }
  if(a.grid||b.grid)return;
  if(!a.title||!b.title)return {dx:0,dy:0,basis:'파일명 층 표기 · 동일 WCS 가정'};
  const dx=round(b.title.x-a.title.x),dy=round(b.title.y-a.title.y);
  if(Math.hypot(dx,dy)<.01)return {dx:0,dy:0,basis:'평면 제목 · 동일 WCS 가정'};
  // Moving one caption alone is not evidence of a moved plan. Require
  // independently matched geometry anchors to corroborate the translation.
  function anchors(s:CadScan,f:Frame){
    const m=new Map<string,number[]>();
    for(const o of [...s.shapes,...(s.openPaths??[])]){
      const pt='points' in o?o.points[0]:o.bounds??o.ring?.[0];
      if(pt&&inside(f.box,pt[0],pt[1]))m.set(o.handle+'|'+o.layer,pt);
    }
    return m;
  }
  const old=anchors(sa,a),newer=anchors(sb,b);
  const same=new Set<string>(),translated=new Set<string>();
  for(const [key,[x,y]] of old){
    const ref=newer.get(key);if(!ref)continue;
    const u=ref[0]-x,v=ref[1]-y;
    if(Math.hypot(u,v)<.01)same.add(x+','+y);
    if(Math.hypot(u-dx,v-dy)<.01)translated.add(x+','+y);
  }
  if(translated.size>=2&&translated.size>same.size)return {dx,dy,basis:'평면 제목과 동일 객체 좌표 이동량 대조'};
  if(same.size>=2&&same.size>translated.size)return {dx:0,dy:0,basis:'동일 객체 좌표 · WCS 유지'};
}

function order(f:string){
  if(f==='RF')return 2000;
  const n=Number(f.match(/\d+/)?.[0]??0);
  return f.startsWith('B')?-n:f.startsWith('PH')?1000+n:n;
}

// Require a unique set of physical sheets in a single translation of title
// blocks. A letter change is eligible only as an explicitly selected alternate.
type Choice={key:string;label:string;selected:Frame[];warnings:string[];side:'기준'|'수정';exact:boolean};
function rows(single:Frame[],many:Frame[],side:Choice['side']):Choice[]{
  const common=single.filter(a=>many.some(b=>b.floor===a.floor));
  if(common.length<2||common.length>64||new Set(common.map(v=>v.floor)).size!==common.length||
     new Set(common.map(v=>v.grid?.sheet)).size!==common.length||!common.some(f=>many.filter(v=>v.floor===f.floor).length>1))return [];
  const root=(sheet:string)=>sheet.toUpperCase().replace(/(\d)[A-Z]$/,'$1');
  const options=common.map(a=>many.flatMap(b=>{
    const g=a.grid,h=b.grid;
    if(a.floor!==b.floor||!a.title||!b.title||!g||!h||root(g.sheet)!==root(h.sheet)||!matchingSteps(g,h))return [];
    const dx=b.title.x-a.title.x,dy=b.title.y-a.title.y;
    if(Math.hypot(h.code.x-g.code.x-dx,h.code.y-g.code.y-dy)>1)return [];
    const ox=h.x-g.x-dx,oy=h.y-g.y-dy;
    const offset=Math.hypot(ox,oy),exact=g.sheet===h.sheet;
    // A relocated drawing within a revised title block is not a moved
    // building. Limit the exception to an identified revision of that sheet.
    if(offset>1&&(exact||offset>Math.min(1000,Math.min(...g.steps.filter(n=>n>0))*.25)))return [];
    return [{b,g,h,dx,dy,ox,oy,offset,exact}];
  })).sort((x,y)=>x.length-y.length);
  return options[0].flatMap(seed=>{
    const groups=options.map(choices=>choices.filter(c=>Math.hypot(c.dx-seed.dx,c.dy-seed.dy)<=1));
    if(groups.some(g=>g.length!==1))return [];
    const matched=groups.map(g=>g[0]).sort((p,q)=>order(p.b.floor)-order(q.b.floor));
    if(!matched.some(c=>c.exact)||new Set(matched.map(c=>c.h.code.handle)).size!==matched.length)return [];
    const chosen=matched.map(c=>c.b),exact=matched.every(c=>c.exact);
    const others=many.filter(b=>!chosen.includes(b)&&common.some(a=>a.floor===b.floor));
    if(!others.length)return [];
    const warnings:string[]=[];
    const label=side+'본 '+matched.map(c=>c.h.sheet).join(' · ')+' / X1·Y1 ('+round(matched[0].h.x)+', '+round(matched[0].h.y)+')';
    if(exact)warnings.push(side+' · 중복 평면 중 도면번호·제목 위치·축간격과 공통 이동량이 일치한 '+chosen.length+
      '장을 연결했습니다. X1/Y1 위치는 층별 근거에서 확인하세요.');
    else warnings.push('선택한 대체 평면 '+label+' · 개정 방향과 발행 이력을 확인하세요.');
    const sign=side==='수정'?1:-1;
    for(const c of matched)if(c.offset>1)warnings.push(c.b.floor+' · 표제란 이동량과 축 교점 이동량의 차이 '+
      'X '+round(c.ox*sign)+' mm, Y '+round(c.oy*sign)+' mm. 이 층은 X1/Y1 교점에 맞췄습니다.');
    warnings.push(side+' · 다른 평면 후보 보류 · '+others.slice(0,8).map(v=>v.grid?location(v.grid):v.floor).join(' · '));
    const key=(side==='수정'?'after-':'before-')+matched.map(c=>c.h.code.handle).join('-');
    return [{key,label,side,exact,warnings,selected:many.filter(b=>!others.includes(b))}];
  });
}

function choices(a:Frame[],b:Frame[]){
  return [...rows(b,a,'기준'),...rows(a,b,'수정')];
}

export function revisionAlternatives(base:CadScan,current:CadScan):{key:string;label:string}[]{
  return choices(frames(base,()=>{}),frames(current,()=>{})).filter(c=>!c.exact).map(({key,label})=>({key,label}));
}

export function revisionFloors(base:CadScan,current:CadScan,key?:string):{pairs:FloorPair[];warnings:string[]}{
  const warnings:string[]=[],pairs:FloorPair[]=[];
  const rawA=frames(base,w=>warnings.push('기준 · '+w)),rawB=frames(current,w=>warnings.push('수정 · '+w));
  const options=choices(rawA,rawB).filter(c=>key?!c.exact&&c.key===key:c.exact);
  if(key&&options.length!==1)return {pairs,warnings:[...warnings,'선택한 대체 평면을 확인할 수 없습니다. 도면을 다시 읽으세요.']};
  const row=options.length===1?options[0]:undefined;
  if(row)warnings.push(...row.warnings);
  const a=row?.side==='기준'?row.selected:rawA,b=row?.side==='수정'?row.selected:rawB;
  const keySet=new Set([...a,...b].map(p=>p.floor));
  for(const floor of [...keySet].sort((x,y)=>order(x)-order(y))){
    const find=(arr:Frame[])=>arr.filter(p=>p.floor.split('+').some(n=>floor.split('+').includes(n)));
    const left=find(a),right=find(b);
    if(left.length!==1||right.length!==1||left[0].floor!==right[0].floor){
      warnings.push(floor+' · '+(!left.length||!right.length?'한쪽 평면 누락':'층 중복 또는 공통층 구성 차이')+' · 비교 보류');
      continue;
    }
    const x=left[0],y=right[0],shift=align(x,y,base,current);
    if(!shift){warnings.push(floor+' · 기준점·축척 일치가 불확실해 비교 보류');continue;}
    if(floor.includes('+'))warnings.push(floor+' 공통 평면은 한 번만 집계합니다.');
    pairs.push({floor,before:x.box,after:y.box,...shift});
  }
  if(pairs.some(v=>v.basis.includes('가정')))warnings.push('동일 WCS 기준 평면은 원점과 축 방향을 확인하세요.');
  return {pairs,warnings};
}
