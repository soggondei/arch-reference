import type {Fact,Source} from './cad-cross-types';

type Label={x:number;y:number;text:string;handle:string;layer:string};
type Sheet={code:string;label:Label;title:Label;floors:string[]};
type Grid={x:number;y:number;axis:'X'|'Y';id:number;handle:string;radius:number};
type Stack={floor:string;y:number;h:string;gl?:{mm:number;handle:string}};
export type Layout={sheet:Sheet;floor:string;ox:number;oy:number;span:number;depth:number};

export function labelsOf(scan:Source):Label[]{
  return scan.texts.flatMap(t=>t.position?[{x:t.position[0],y:t.position[1],layer:t.layer,
    text:t.text.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/[’']/g,'′').replace(/[‐‑–−]/g,'-'),handle:t.handle}]:[]);
}
export function nearest<T>(items:T[],dist:(item:T)=>number,max=Infinity){
  let best:T|undefined,score=max;
  for(const v of items){const n=dist(v);if(n<score){best=v;score=n;}else if(n===score)best=undefined;}
  return best;
}
const distance=(a:Label,b:Label)=>Math.hypot(a.x-b.x,a.y-b.y);
const fround=(v:number)=>Number(v.toFixed(3));
const code=/^[A-Z]{1,3}-\d{3,4}[A-Z]?$/i;
function division(labels:Label[]) {
  const sheets:Sheet[]=[];
  const titles=labels.filter(v=>/^(?:(?:지상\s*)?\d+\s*층(?:\s*[~-]\s*\d+\s*층)?\s*평면도|(?:계단\s*|종|횡|주)?단면도(?:-?\d+)?)$/.test(v.text));
  for(const label of labels.filter(t=>code.test(t.text))){
    const title=nearest(titles,t=>distance(label,t),4500);
    if(!title)continue;
    const floors:string[]=[];
    if(title.text.includes('평면')){
      const pair=title.text.match(/\d+/g)!.map(Number);
      if(pair[0]<1||pair[0]>300||pair.length>1&&(pair[1]<pair[0]||pair[1]-pair[0]>40))continue;
      for(let i=pair[0];i<=(pair[1]??pair[0]);i++)floors.push(i+'F');
    }
    sheets.push({code:label.text,title,label,floors});
  }
  return sheets;
}
// Match split X + 1 bubble inscriptions by containment, never by handle order.
function bubbles(s:Source,labels:Label[]):Grid[]{
  const parts=labels.filter(t=>/^(?:[XY]\s*)?\d{1,2}$|^[XY]$/i.test(t.text));
  const grids:Grid[]=[];
  for(const {type,bounds:b,handle} of s.shapes){
    if(type!=='circle'||!b)continue;
    const x=(b[0]+b[2])/2,y=(b[1]+b[3])/2,radius=(b[2]-b[0])/2;
    if(radius<40||radius>1200)continue;
    const inner=parts.filter(p=>Math.hypot(p.x-x,p.y-y)<=radius*1.1);
    if(inner.length<1||inner.length>2)continue;
    const m=/^([XY])(\d{1,2})$/.exec(inner.sort((a,b)=>a.x-b.x).map(t=>t.text).join('').replace(/ /g,'').toUpperCase());
    if(m&&+m[2])grids.push({axis:m[1] as Grid['axis'],id:+m[2],x,y,radius,handle});
  }
  return grids;
}
function levels(labels:Label[],sheet:Sheet):Stack[]{
  const stack:Stack[]=[];
  const floorMarks=labels.filter(t=>/^(?:지상\s*\d+\s*층|옥탑층|옥탑지붕)$/.test(t.text)
    &&Math.abs(t.x-sheet.label.x)<3000&&t.y>sheet.label.y&&t.y-sheet.label.y<100000);
  if(!floorMarks.length||floorMarks.length>100)return [];
  const gls=labels.filter(t=>/^G\.?L\.?\s*[+±-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:MM|M)?$/i.test(t.text)&&(!t.text.includes('±')||!/[1-9]/.test(t.text)));
  for(const mark of floorMarks.sort((a,b)=>a.y-b.y)){
    const floor=mark.text==='옥탑층'?'PH1F':mark.text==='옥탑지붕'?'RF':Number(mark.text.match(/\d+/)![0])+'F';
    if(stack.some(s=>s.floor===floor))return [];
    const gl=nearest(gls,t=>distance(t,mark),1150);
    const pt:Stack={floor,y:mark.y,h:mark.handle};
    if(gl){
      const n=Number(gl.text.replace(/G\.?L\.?|[M,±\s]/gi,''));
      const mm=/MM$/i.test(gl.text)?n:/M$/i.test(gl.text)||/\d\.\d/.test(gl.text)&&Math.abs(n)<500?n*1000:n;
      if(Number.isFinite(mm))pt.gl={mm:fround(mm),handle:gl.handle};
    }
    stack.push(pt);
  }
  return stack;
}
const gridCoord=(g:Grid,axis:'X'|'Y',section:boolean)=>section||axis==='X'?g.x:g.y;
function gridSeries(all:Grid[],first:Grid,section:boolean){
  const sameRow=all.filter(g=>g.axis===first.axis&&Math.abs(g.radius-first.radius)<first.radius*.2&&
    Math.abs(section||g.axis==='X'?g.y-first.y:g.x-first.x)<first.radius);
  const ordered=sameRow.sort((a,b)=>gridCoord(a,first.axis,section)-gridCoord(b,first.axis,section));
  const series=[first];
  for(const next of ordered.slice(ordered.indexOf(first)+1)){
    if(next.id!==series.length+1)break;
    series.push(next);
  }
  return series;
}

export function architectural(s:Source,labels:Label[]){
  const facts:Fact[]=[],plans:Layout[]=[];
  const sheets=division(labels);
  if(!sheets.length)return {facts,plans};
  const grids=bubbles(s,labels);
  for(const sheet of sheets){
    const section=!sheet.floors.length;
    const stack=section?levels(labels,sheet):[];
    const floors=section?stack.map(p=>p.floor).filter(f=>/^\d+F$/.test(f)):sheet.floors;
    if(!floors.length)continue;
    const fixed={file:s.name,sheet:sheet.code,view:section?'단면' as const:'평면' as const};
    // Check level annotations against the vertical pitches independently.
    const anchors=stack.filter(v=>v.gl);
    let matched=0;
    for(let i=1;i<anchors.length;i++){
      const a=anchors[i-1],b=anchors[i];
      if(Math.abs((b.y-a.y)-(b.gl!.mm-a.gl!.mm))<3)matched++;
    }
    for(const [i,a] of stack.entries()){
      const floor=a.floor,b=stack[i+1];
      if(a.gl)facts.push({...fixed,category:'층고',floor,metric:'레벨',member:'바닥',datum:'GL',mm:a.gl.mm,
        handle:a.gl.handle,note:sheet.title.text+' · '+(a.floor==='RF'?'옥탑지붕':a.floor==='PH1F'?'옥탑층':'층 기준선')});
      if(!b||!(Number.parseInt(b.floor)===Number.parseInt(a.floor)+1||b.floor==='PH1F'&&/^\d+F$/.test(floor)||b.floor==='RF'&&floor==='PH1F'))continue;
      const pitch=fround(b.y-a.y);
      if(pitch<500||pitch>20000)continue;
      const glDiff=a.gl&&b.gl?fround(b.gl.mm-a.gl.mm):null;
      const validPitch=matched>=2;
      if(glDiff===null&&!validPitch)continue;
      const note=sheet.title.text+' · '+floor+' → '+b.floor;
      const f={...fixed,floor,category:'층고' as const,metric:'층고' as const,
        member:'층고',datum:'층간',mm:glDiff??pitch,handle:glDiff===null?a.h+' / '+b.h:a.gl!.handle+' / '+b.gl!.handle,
        note:note+(glDiff===null?' · 정렬된 층 표기 간격 추정, GL 차이로 축척 검산':' · GL 표기 차이')};
      facts.push(f);
      if(validPitch&&glDiff!==null&&Math.abs(glDiff-pitch)>.01)
        facts.push({...f,mm:pitch,handle:a.h+' / '+b.h,note:note+' · 층 표기 간격과 GL 차이 대조'});
    }
    const {x,y}=sheet.label;
    const groups:Grid[][]=[];
    for(const axis of ['X','Y'] as const){
      const candidates=grids.filter(g=>g.axis===axis&&g.id===1&&g.y>y&&g.y-y<100000&&
        (section?g.x>x&&g.x-x<25000:g.x<x&&x-g.x<60000));
      const first=nearest(candidates,g=>{
        if(section&&stack.length&&g.y<stack.at(-1)!.y)return Infinity;
        return Math.hypot(g.x-x,g.y-y);
      });
      if(!first)continue;
      const series=gridSeries(grids,first,section);
      if(series.length<2)continue;
      // A single projected axis family belongs to one section. Do not let
      // the next sheet's first bubble leak across a title block.
      if(section&&sheets.some(p=>!p.floors.length&&p.label.x>x&&p.label.x<first.x&&Math.abs(p.label.y-y)<3000))continue;
      if(!section&&sheets.some(p=>p.floors.length&&p.label.x<x&&p.label.x>first.x&&Math.abs(p.label.y-y)<3000))continue;
      groups.push(series);
      for(let i=1;i<series.length;i++){
        const a=series[i-1],b=series[i];
        const mm=fround(gridCoord(b,axis,section)-gridCoord(a,axis,section));
        for(const floor of floors)facts.push({...fixed,floor,category:'축선',metric:'간격',datum:'축간',member:axis+a.id+'-'+axis+b.id,
          mm,handle:a.handle+' / '+b.handle,note:sheet.title.text+' · 축 기호 중심 간격'+(section?' (단면 공통축 투영)':'')});
      }
    }
    const gx=groups.find(a=>a[0].axis==='X'),gy=groups.find(a=>a[0].axis==='Y');
    if(!section&&gx&&gy&&gy[0].x<gx[0].x&&gx[0].y>gy[0].y)
      for(const floor of floors)plans.push({sheet,floor,ox:gx[0].x,oy:gy[0].y,span:gx[1].x-gx[0].x,depth:gy[1].y-gy[0].y});
  }
  return {facts,plans};
}
