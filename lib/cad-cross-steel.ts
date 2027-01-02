import {nearest,labelsOf} from './cad-cross-multilevel';
import type {Fact,Source,Measure,Category,View} from './cad-cross-types';

type Labels=ReturnType<typeof labelsOf>;
type Bubble={id:string;handle:string;x:number;y:number};
const num=(n:string)=>Number(n.replaceAll(',',''));
const round=(n:number)=>Number(n.toFixed(3));
const dist=(a:{x:number;y:number},b:{x:number;y:number})=>Math.hypot(a.x-b.x,a.y-b.y);
type Add=(category:Category,member:string,metric:Measure,mm:number,handle:string,note:string,datum?:string,hold?:string)=>void;
const idOf=(t:string)=>/^([A-Z]\d{1,2}′?)(?:$|\s*(?:이동|\/\s*[A-Z]-\d{3})$)/.exec(t)?.[1];
const coordinates=/^X\s*=?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*[/·]\s*Y\s*=?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?=\s|$)/;

function plates(s:Source){
  return s.shapes.flatMap(({ring,handle,layer,bounds:b,area,type})=>{
    if(!b||type!=='polyline'||ring?.length!==4||/기존기둥안|종전|철거|삭제|해체/.test(layer))return [];
    const width=b[2]-b[0],height=b[3]-b[1];
    if(width<40||height<40||!Number.isFinite(area))return [];
    return [{x:(b[2]+b[0])/2,y:(b[3]+b[1])/2,width,height,ring,b,handle,layer,area}];
  });
}
type Plates=ReturnType<typeof plates>;
function detail(title:string,labels:Labels,parts:Plates,add:Add,origin:boolean){
  const key=/^([A-Z]\d+′?)\s*주각/.exec(title)?.[1];
  if(!key)return;
  const xy=labels.filter(t=>coordinates.test(t.text));
  if(xy.length===1){
    const pair=coordinates.exec(xy[0].text)!;
    for(const m of ['X','Y'] as const)
      add('기둥',key,m,num(pair[m==='X'?1:2]),xy[0].handle,'주각 상세 중심 · '+xy[0].text.split('·')[0],
        'A1',origin?undefined:'주각의 좌표 원점이 같은지 확인하세요.');
  }
  const bases=parts.filter(o=>/베이스기둥|주각기둥/.test(o.layer)&&Math.abs(o.area-o.width*o.height)<1);
  // A plan symbol on a detail must be inside the plate outline.
  const columns=bases.filter(o=>parts.some(p=>/주각판|BASE-?PLATE/i.test(p.layer)&&p.width>o.width&&p.height>o.height&&dist(p,o)<1));
  if(columns.length===1){
    const b=columns[0];
    add('기둥',key,'폭',b.width,b.handle,'주각판 내부 기둥 X방향 외형');
    add('기둥',key,'두께',b.height,b.handle,'주각판 내부 기둥 Y방향 외형');
  }
}

function plan(labels:Labels,parts:Plates,grids:Bubble[],add:Add,origin:boolean){
  const xs=grids.filter(g=>/^\d+$/.test(g.id)).sort((a,b)=>a.x-b.x);
  if(xs.length<2||xs[0].id!=='1'||xs.some((x,i)=>Math.abs(x.y-xs[0].y)>1||Number(x.id)!==i+1))return;
  for(let i=1;i<xs.length;i++){
    const a=xs[i-1],b=xs[i];
    add('축선',a.id+'-'+b.id,'간격',b.x-a.x,a.handle+' / '+b.handle,'철골 평면 축 기호 중심 간격','철골 축간');
  }
  const ys=grids.filter(g=>/^[A-Z]$/.test(g.id)).sort((a,b)=>a.y-b.y);
  const cols=parts.filter(o=>/기둥|(?:^|-)COL(?:-|$)/i.test(o.layer)&&o.width>=80&&o.height>=80&&
    o.height<=1600&&o.width<=1600&&Math.abs(o.area-o.width*o.height)<1);
  const ids=labels.filter(t=>idOf(t.text));
  const named=cols.flatMap(c=>{
    const id=nearest(ids,t=>dist(c,t),1350);
    if(!id||nearest(cols,o=>dist(o,id),1350)!==c)return [];
    return [{c,id,key:idOf(id.text)!}];
  });
  if(ys.filter(g=>g.id==='A').length>1||ys.filter(g=>g.id==='B').length>1)return;
  const start=ys.find(g=>g.id==='A'),end=ys.find(g=>g.id==='B');
  const anchor=named.find(v=>v.key==='A1'&&Math.abs(v.c.x-xs[0].x)<1)?.c;
  const oy=start?.y??anchor?.y;
  if(oy===undefined||(!origin&&!anchor))return;
  const ox=xs[0].x;
  for(const {c,id,key} of named){
    const handle=c.handle+' / '+id.handle;
    const note='평면 기둥 중심 · '+id.text+' · '+c.layer;
    add('기둥',key,'X',c.x-ox,handle,note,'A1');
    add('기둥',key,'Y',c.y-oy,handle,note,'A1');
    add('기둥',key,'폭',c.width,c.handle,'기둥 X방향 외형 · '+c.layer);
    add('기둥',key,'두께',c.height,c.handle,'기둥 Y방향 외형 · '+c.layer);
  }
  if(start&&end&&Math.abs(start.x-end.x)<1)
    add('축선','A-B','간격',end.y-start.y,start.handle+' / '+end.handle,'평면 철골 축 기호 중심 간격','철골 축간');
  for(const t of labels){
    const call=/^([A-Z]\d+′?)\s*\|\s*(X.*)$/.exec(t.text);
    const pair=call&&coordinates.exec(call[2]);
    if(call&&pair&&origin){
      add('기둥',call[1],'X',num(pair[1]),t.handle,'평면 주기 · '+t.text,'A1');
      add('기둥',call[1],'Y',num(pair[2]),t.handle,'평면 주기 · '+t.text,'A1');
    }
    const beam=/^(\d+)축\s+([A-Z]+\d+)\s+□(\d+)×(\d+)×\d+\s*\/\s*H(\d+)×(\d+)×/.exec(t.text);
    if(beam&&origin){
      const axis=xs.find(g=>g.id===beam[1]);
      if(axis)add('보',beam[2],'X',axis.x-ox,t.handle+' / '+axis.handle,'평면 지붕보 배치축 '+beam[1]+'축','A1');
      if(beam[3]===beam[5])add('보',beam[2],'높이',+beam[3],t.handle,'각관·H형강 대안의 공통 보 춤');
      if(beam[4]===beam[6])add('보',beam[2],'폭',+beam[4],t.handle,'각관·H형강 대안의 공통 폭');
    }
  }
}

function section(labels:Labels,parts:Plates,grids:Bubble[],add:Add,origin:boolean){
  const a=grids.filter(g=>g.id==='A'),b=grids.filter(g=>g.id==='B');
  const cuts=labels.filter(t=>/^\d+축\s+X\s*=\s*[\d,]+\s*·\s*시선\s*[-+]X/.test(t.text));
  if(a.length!==1||b.length!==1||cuts.length!==1||!origin||Math.abs(a[0].y-b[0].y)>1)return;
  const start=a[0],end=b[0],direction=Math.sign(end.x-start.x);
  if(!direction)return;
  const cut=cuts[0];
  const x=num(/X\s*=\s*([\d,]+)/.exec(cut.text)![1]);
  const beam=/(\d+)축\s+([A-Z]+\d+)\s/.exec(cut.text);
  const span=Math.abs(end.x-start.x);
  add('축선','A-B','간격',span,start.handle+' / '+end.handle,'단면 투영 철골 축 기호 중심 간격','철골 축간');
  const columns=parts.filter(o=>/기둥/.test(o.layer)&&o.height>o.width*2&&o.width>=80&&o.width<=1500&&
    o.b[0]>=Math.min(start.x,end.x)-o.width&&o.b[2]<=Math.max(start.x,end.x)+o.width);
  const tags=labels.filter(t=>idOf(t.text));
  for(const c of columns){
    const t=nearest(tags,l=>dist(l,c),1250);
    const id=t&&idOf(t.text);
    if(!t||!id||t.y<c.b[1]||t.y>c.b[3]||Math.abs(c.x-t.x)>c.width*2.5||nearest(columns,o=>dist(o,t))!==c)continue;
    const h=c.handle+' / '+t.handle;
    add('기둥',id,'X',x,h+' / '+cut.handle,'절단선 X좌표 · '+cut.text.split('·')[0],'A1');
    add('기둥',id,'Y',direction*(c.x-start.x),h,'단면 A축에서 기둥 중심까지 수평 투영','A1');
    add('기둥',id,'두께',c.width,h,'단면 Y방향 기둥 외형');
  }
  if(!beam||!cut.text.startsWith(beam[1]+'축'))return;
  const id=beam[2];
  add('보',id,'X',x,cut.handle,'단면의 지붕보 축 위치','A1');
  const spans=parts.filter(o=>/경사보|지붕보/.test(o.layer)&&Math.abs(o.width-span)<1&&Math.abs(o.x-(start.x+end.x)/2)<1);
  if(spans.length===1){
    const p=spans[0];
    const sides=[0,2].map(k=>p.ring.filter(q=>Math.abs(q[0]-p.b[k])<.1));
    if(sides.every(v=>v.length===2)){
      const h=sides.map(v=>Math.abs(v[0][1]-v[1][1]));
      if(Math.abs(h[0]-h[1])<.1)add('보',id,'높이',h[0],p.handle,'단면 양 끝 수직 보 춤');
    }
  }
  for(const t of labels){
    const m=/^\d+축\s+([A-Z]+\d+)\s*\|\s*보\s*춤\s*(\d+)\s*mm/.exec(t.text);
    if(m&&m[1]===id)add('보',id,'높이',+m[2],t.handle,'단면 보 춤 표기');
  }
}

// Recognize drawings with a top row title and number. Partition every
// measurement in its own frame; table values are never member coordinates.
export function crossSteel(s:Source,labels:Labels){
  const facts:Fact[]=[];
  const shapes=plates(s);
  const origins=labels.filter(t=>/[A-Z]축\s*·\s*\d+축\s*교점/.test(t.text));
  const headers=labels.filter(t=>/^(?:지상\s*)?\d+층.*(?:증축|창고)/.test(t.text));
  const titles=labels.filter(t=>/^[^|]*?(?:평면|원도 대조|단면|주각|기본평면)\s*\||^\d+층.*\|.*기본평면/.test(t.text));
  const circles=s.shapes.filter(o=>o.type==='circle'&&/축|GRID/i.test(o.layer)&&o.bounds);
  for(const sheet of labels.filter(t=>/^[A-Z]+-\d{3,4}$/.test(t.text))){
    const top=nearest(headers.filter(t=>t.y>sheet.y&&Math.abs(t.x-sheet.x)<100),t=>t.y-sheet.y,2400);
    const title=nearest(titles.filter(t=>t.x<sheet.x&&Math.abs(t.y-sheet.y)<80),t=>sheet.x-t.x,52000);
    if(!top||!title)continue;
    const floor=top.text.match(/(\d+)층/)![1]+'F';
    const w=sheet.x-title.x;
    if(w<2000||w>50000||top.y-sheet.y>w*.14)continue;
    const inside=(t:{x:number;y:number})=>t.x>title.x-w*.04&&t.x<sheet.x+w*.04&&t.y<=sheet.y+80&&t.y>sheet.y-w*.68;
    const local=labels.filter(inside),parts=shapes.filter(inside);
    const origin=origins.length>0&&origins.every(z=>/A축\s*·\s*1축\s*교점/.test(z.text))&&
      origins.some(z=>inside(z)||nearest(headers.filter(h=>h.x>=z.x&&h.y>z.y),h=>dist(z,h),44000)?.text===top.text);
    const view:View=title.text.includes('주각')&&!title.text.includes('평면')?'상세':
      title.text.split('|')[0].includes('단면')?'단면':'평면';
    const add:Add=(category,member,metric,mm,handle,note,datum='단면치수',hold)=>{
      if(Number.isFinite(mm))facts.push({file:s.name,sheet:sheet.text,floor,view,category,member,metric,datum,mm:round(mm),handle,note,hold});
    };
    if(view==='상세'){detail(title.text,local,parts,add,origin);continue;}
    const grids:Bubble[]=[];
    for(const c of circles){
      const b=c.bounds!,p={x:(b[0]+b[2])/2,y:(b[1]+b[3])/2};
      if(!inside(p))continue;
      const t=local.filter(z=>/^(?:\d{1,2}|[A-Z])$/.test(z.text)&&dist(p,z)<(b[2]-b[0])*.55);
      if(t.length===1)grids.push({...p,id:t[0].text,handle:c.handle});
    }
    if(view==='단면')section(local,parts,grids,add,origin);
    else plan(local,parts,grids,add,origin);
  }
  return facts;
}
