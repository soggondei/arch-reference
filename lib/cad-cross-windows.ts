import {labelsOf,nearest,type Layout} from './cad-cross-multilevel';
import type {Source,Fact,OpeningAnchor} from './cad-cross-types';

type Labels=ReturnType<typeof labelsOf>;
type Segment={a:number;b:number;y:number};
const clean=(v:number)=>Number(v.toFixed(3));
const num=(s:string)=>Number(s.replaceAll(',',''));
// A break in wall lines alone does not identify a window. Require an
// annotated interval on a calibrated reference, and both jambs around it.
function jambs(s:Source,ox:number,oy:number,at:number,margin:number){
  const sides:{x:number;lo:number;hi:number;handle:string}[]=[],walls:Segment[]=[];
  for(const path of s.openPaths??[]){
    if(!/(?:^|[-_])(?:WAL{1,2}|벽체|외벽|기존RC)(?:$|[-_])/i.test(path.layer))continue;
    for(let i=1;i<path.points.length;i++){
      const [x,y]=path.points[i-1],[u,v]=path.points[i];
      const lo=Math.min(y,v)-oy,hi=Math.max(y,v)-oy;
      if(Math.abs(x-u)<.1&&hi-lo>=60&&hi-lo<=800&&Math.abs(hi+lo)<2*margin&&lo<0&&hi>0)
        sides.push({x:x-ox,lo,hi,handle:path.handle});
      if(Math.abs(y-v)<.1&&Math.abs(y-oy)<850)
        walls.push({a:Math.min(x,u)-ox,b:Math.max(x,u)-ox,y:y-oy});
    }
  }
  const left=nearest(sides.filter(z=>z.x<at),z=>at-z.x,12500);
  const right=nearest(sides.filter(z=>z.x>at),z=>z.x-at,12500);
  if(!left||!right||Math.abs(left.lo-right.lo)>1||Math.abs(left.hi-right.hi)>1||right.x-left.x<200)return;
  if(![left.lo,left.hi].every(y=>walls.some(w=>Math.abs(w.y-y)<1&&Math.abs(w.b-left.x)<1&&w.a<left.x-10)&&
    walls.some(w=>Math.abs(w.y-y)<1&&Math.abs(w.a-right.x)<1&&w.b>right.x+10)))return;
  if(walls.some(w=>w.a<right.x-1&&w.b>left.x+1&&Math.abs(w.y)<1+Math.max(left.hi,-left.lo)))return;
  return {a:clean(left.x),b:clean(right.x),handle:left.handle+' / '+right.handle,
    baseline:oy+(left.lo+left.hi+right.lo+right.hi)/4};
}

function reference(s:Source,labels:Labels){
  const result:{member:string;floors:string[];x:number;span:number;depth:number;initial:Fact[];note:string}[]=[];
  const marks=labels.filter(t=>/^X0$/.test(t.text));
  if(marks.length>40)return result;
  for(const label of labels){
    const m=/^창호\s*구간\s*([\d,]+)\s*\|\s*X\s*([\d,]+)\s*[~-]\s*([\d,]+)/.exec(label.text);
    if(!m||m[0]!==label.text||m.slice(1).some(n=>!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(n)))continue;
    const [,w,a,b]=m.map(num);
    const origin=nearest(marks.filter(t=>t.x<label.x&&t.y>label.y),t=>Math.hypot(t.x-label.x,t.y-label.y),25000);
    if(!origin)continue;
    const axis=labels.filter(t=>/^X\d+$/.test(t.text)&&Math.abs(t.y-origin.y)<1&&t.x>origin.x&&
      Math.abs(t.x-origin.x-Number(t.text.slice(1)))<1).sort((u,v)=>v.x-u.x);
    const y0=nearest(labels.filter(t=>t.text==='Y0'&&t.x<origin.x&&t.y<origin.y),t=>origin.x-t.x+Math.abs(t.y-label.y),4000);
    if(!axis.length||!y0)continue;
    const span=Number(axis[0].text.slice(1)),depth=Math.max(0,...labels.filter(t=>/^Y\d+$/.test(t.text)&&Math.abs(t.x-y0.x)<1&&
      Math.abs(t.y-y0.y-Number(t.text.slice(1)))<1).map(t=>Number(t.text.slice(1))));
    const mark=nearest(labels.filter(t=>/^[A-Z]\d+′?\s*\|\s*X\d+\s*·\s*Y0$/.test(t.text)),t=>Math.hypot(t.x-label.x,t.y-label.y),7000);
    const sheet=nearest(labels.filter(t=>/^[A-Z]+-\d{3,4}$/.test(t.text)&&t.y>origin.y),t=>Math.hypot(t.x-origin.x,t.y-origin.y),15000);
    if(!mark||!sheet||!depth||b<=a||a<0||b>span)continue;
    const member=mark.text.split('|')[0].trim()+' 하부 개구',x=Number(mark.text.match(/X(\d+)/)![1]);
    if(!(x>a&&x<b)||!axis.some(z=>Math.abs(z.x-origin.x-x)<1))continue;
    const actual=jambs(s,origin.x,y0.y,x,150);
    const contexts=labels.filter(t=>t.x>=mark.x-100&&Math.abs(t.x-mark.x)<600&&t.y<mark.y&&mark.y-t.y<2700);
    for(const c of contexts){
      const pair=/^(\d+(?:·\d+)*)층.*?X\s*([\d,]+)\s*[~-]\s*([\d,]+)\s*창호/.exec(c.text);
      if(!pair||/아님|제외|철거|삭제|취소/.test(c.text)||pair.slice(2).some(n=>!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(n))||num(pair[2])!==a||num(pair[3])!==b)continue;
      const floors=pair[1].split('·').map(n=>n+'F');
      if(floors.some(f=>!/^[1-9]\d{0,2}F$/.test(f))||new Set(floors).size!==floors.length)continue;
      const note='창호 구간 X '+a+'~'+b+' · '+mark.text+' · '+c.text;
      const hold=Math.abs(w-b+a)>.01||!actual||Math.abs(actual.a-a)>1||Math.abs(actual.b-b)>1?
        '대조도 표기와 양쪽 벽선 끝을 함께 확인할 수 없습니다.':undefined;
      const initial:Fact[]=floors.flatMap(floor=>{
        const opening:OpeningAnchor|undefined=actual&&!hold?{origin:origin.x,baseline:actual.baseline,ends:[a,b],jambs:actual.handle,reference:true}:undefined;
        const z={file:s.name,view:'평면' as const,category:'창호' as const,floor,member,sheet:sheet.text,opening,
          handle:label.handle+' / '+c.handle,note,hold};
        return [{...z,metric:'폭' as const,mm:w,datum:'벽선 개구'},{...z,metric:'X' as const,mm:(a+b)/2,datum:'개구 중심 · 좌측축'}];
      });
      result.push({floors,x,member,span,depth,initial,note});
    }
  }
  return result;
}
export function crossWindows(inputs:{s:Source;labels:Labels;plans:Layout[]}[]){
  const facts:Fact[]=[];
  for(const input of inputs){
    for(const ref of reference(input.s,input.labels)){
      facts.push(...ref.initial);
      if(ref.initial.some(z=>z.hold))continue;
      for(const {s,plans} of inputs){
        for(const p of plans){
          if(!ref.floors.includes(p.floor)||Math.abs(p.span-ref.span)>1||Math.abs(p.depth-ref.depth)>1)continue;
          const measured=jambs(s,p.ox,p.oy,ref.x,2);
          if(!measured)continue;
          const {a,b,handle}=measured;
          if(a<0||b>p.span)continue;
          const opening:OpeningAnchor={origin:p.ox,baseline:measured.baseline,ends:[a,b],jambs:handle,reference:false};
          const z={file:s.name,view:'평면' as const,category:'창호' as const,floor:p.floor,member:ref.member,sheet:p.sheet.code,handle,opening,
            note:'X1·Y1 기준 X '+a+'~'+b+' · 양쪽 벽선 끝 추정. 축 간격 '+clean(p.span)+' × '+clean(p.depth)+' 일치. 원점 대응과 창호도 확인 필요'};
          facts.push({...z,metric:'폭',mm:clean(b-a),datum:'벽선 개구'},{...z,metric:'X',mm:clean((a+b)/2),datum:'개구 중심 · 좌측축'});
        }
      }
    }
  }
  return facts;
}
