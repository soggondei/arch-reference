import type {CadScan} from './cad-client';
import {cadTableCsv} from './cad-general';
import {ask} from './pc-client';
import {openingChanges} from './cad-revision-openings';
import {revisionFloors,revisionAlternatives,type FloorPair} from './cad-revision-floors';
import {revisionRooms,type RevisionRoom} from './cad-revision-rooms';
import {extractParts,matchGeometry,sameShape,geometry,distance,type Part,type Point,type Kind,type Box} from './cad-revision-geometry';

type Action='이동'|'변경'|'추가'|'삭제'|'증가'|'감소'|'동일'|'보류';
export type RevisionRow={id:number;floor:string;kind:Kind;label:string;action:Action;
  before:string;after:string;delta:string;oldHandle:string;newHandle:string;markable:boolean;location?:string};
type FloorSummary=Pick<FloorPair,'floor'|'basis'|'dx'|'dy'>&{matchedRooms:number;changes:number};
export type RevisionReport={alternatives:{key:string;label:string}[];choice:string;base:string;current:string;tolerance:number;warnings:string[];floors:FloorSummary[];rows:RevisionRow[]};
type Mark=[number,string,Kind,Action,string,number[],number,number,string];
type Source={name:string;stamp:string;total:number;bounds:Box};
type Job={layouts:{floor:string;bounds:Box;context:number[][]}[];sources:Source[];marks:Map<number,Mark[]>};
const sources=new WeakMap<RevisionReport,Job>();
const clean=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/\s+/gu,'');
const round=(v:number,k=3)=>+v.toFixed(k);
const sign=(n:number)=>(n>0?'+':'')+n;
const point=([x,y]:Point)=>round(x,2)+' / '+round(y,2);
const only=(p:Part)=>p.closed&&p.pts.length>2?[...p.pts,p.pts[0]]:p.pts;
const guid=(s:CadScan)=>s.scope==='model'&&!!s.stamp&&/^[a-f\d]{64}$/.test(s.stamp)&&!/^LV-LAB_Diff_/i.test(s.name);
const changed=(a:Action)=>a!=='동일'&&a!=='보류';

function source(s:CadScan):Source{
  const bounds:Box=[Infinity,Infinity,-Infinity,-Infinity];
  function add(x:number,y:number){
    bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
    bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
  }
  for(const e of s.shapes){
    if(e.bounds){add(e.bounds[0],e.bounds[1]);add(e.bounds[2],e.bounds[3]);}
    else if(e.ring)for(const p of e.ring)add(...p);
    else if(e.circle)add(e.circle[0],e.circle[1]);
  }
  for(const p of s.openPaths??[])for(const q of p.points)add(...q);
  for(const t of s.texts)if(t.position)add(...t.position);
  return {name:s.name,stamp:s.stamp??'',total:s.total,bounds};
}
function roomPart(r:RevisionRoom):Part{
  const pts=r.ring.length?r.ring:[r.position];
  return {...geometry(pts),key:'room',kind:'실',label:r.name,closed:pts.length>2,pts,handle:r.handle,
    area:r.area===null?undefined:r.area*1e6};
}
function roomPairs(left:RevisionRoom[],right:RevisionRoom[],f:FloorPair){
  const pairs:{a?:RevisionRoom;b?:RevisionRoom;ambiguous?:boolean}[]=[];
  const byName=(rooms:RevisionRoom[])=>{
    const map=new Map<string,RevisionRoom[]>();
    for(const r of rooms){const k=clean(r.name);if(!map.has(k))map.set(k,[]);map.get(k)!.push(r);}
    return map;
  };
  const before=byName(left),after=byName(right);
  for(const k of new Set([...before.keys(),...after.keys()])){
    const a=before.get(k)??[],b=after.get(k)??[];
    if(a.length<=1&&b.length<=1){pairs.push({a:a[0],b:b[0]});continue;}
    // Repeated room names require reciprocal spatial agreement after registration.
    const rest=new Set(b);
    const near=(r:RevisionRoom,s:RevisionRoom)=>distance(r.position,s.position,f.dx,f.dy)<=500;
    for(const v of a){
      const match=b.filter(w=>near(v,w));
      if(match.length===1&&a.filter(u=>near(u,match[0])).length===1){
        pairs.push({a:v,b:match[0]});rest.delete(match[0]);
      }else pairs.push({a:v,ambiguous:true});
    }
    for(const v of rest)pairs.push({b:v,ambiguous:true});
  }
  return pairs;
}
const display=(p?:Part)=>p?round(p.width,2)+' × '+round(p.height,2)+' mm':'—';
function vector(a:Part,b:Part,f:FloorPair){
  const x=round(b.center[0]-a.center[0]-f.dx),y=round(b.center[1]-a.center[1]-f.dy);
  return 'X '+sign(x)+' Y '+sign(y)+' mm';
}

export function compareRevisions(base:CadScan,current:CadScan,tolerance=3,choice=''):RevisionReport{
  if(clean(base.name)===clean(current.name))throw new Error('원본과 수정본을 서로 다르게 선택하세요.');
  if(!Number.isFinite(tolerance)||tolerance<0||tolerance>100)throw new Error('허용차는 0~100 mm 범위입니다.');
  if([base,current].some(s=>s.units!==4||s.scope!=='model'))
    throw new Error('모형 전체를 mm 단위로 저장한 두 DWG가 필요합니다. 단위와 축척을 확인하세요.');
  const t=Math.max(.00001,tolerance);
  const {pairs,warnings}=revisionFloors(base,current,choice);
  const result:RevisionReport={alternatives:revisionAlternatives(base,current),choice,base:base.name,current:current.name,tolerance,rows:[],floors:[],warnings};
  const job:Job={layouts:[],sources:[source(base),source(current)],marks:new Map()};
  const writable=guid(base)&&guid(current)&&job.sources.every(s=>s.bounds.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e8));
  if(!writable)warnings.unshift('저장 상태 또는 좌표를 확인하지 못해 검토 사본 생성을 보류합니다. 원본과 수정본을 저장하고 다시 비교하세요.');
  for(const [i,s] of [base,current].entries()){
    if(s.omitted||s.failed)warnings.unshift((i?'수정':'원본')+' · 읽기 실패 '+s.failed+'개, 제외 '+s.omitted+'개. 누락에 따른 추가·삭제 후보는 원도에서 확인하세요.');
  }
  if(!pairs.length){warnings.push('대응되는 평면이 없습니다. 층 표기와 기준 축을 확인하세요.');return result;}
  let boxes=false,missing=false,unplaced=false,ambiguous=false;
  const rows=result.rows;
  for(const f of pairs){
    const {floor,basis,dx,dy}=f;
    const summary={floor,basis,dx,dy,matchedRooms:0,changes:0};
    result.floors.push(summary);
    const ra=revisionRooms(base,f.before),rb=revisionRooms(current,f.after);
    function add(a:Part|undefined,b:Part|undefined,action:Action,before:string,after:string,delta:string,note:string){
      const p=(b??a)!;
      const xy:Point=b?p.center:[p.center[0]+dx,p.center[1]+dy];
      const row:RevisionRow={id:rows.length+1,floor,kind:p.kind,label:p.label,action,before,after,delta,
        oldHandle:a?.handle??'',newHandle:b?.handle??'',markable:false,location:point(xy)};
      rows.push(row);
      if(!changed(action))return;
      summary.changes++;
      if(!writable)return;
      const text=note.replace(/[^0-9a-zA-Z가-힣 /+().>㎡-]/g,' ').trim().slice(0,42);
      const marks=[a,b].map((v):Mark=>[row.id,floor,p.kind,action,v?.handle??'',v?only(v).flat():[],dx,dy,text]);
      if(row.id>99999||floor.length>64||marks.some(m=>m[5].length>130||m[5].some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))){unplaced=true;return;}
      row.markable=true;job.marks.set(row.id,marks);
    }
    for(const r of new Set([...ra.warnings,...rb.warnings]))warnings.push(floor+' · '+r);
    for(const {a,b,ambiguous:duplicate} of roomPairs(ra.rooms,rb.rooms,f)){
      const old=a&&roomPart(a),next=b&&roomPart(b);
      if(a&&b)summary.matchedRooms++;
      const area=(r?:RevisionRoom)=>r?r.area===null?'경계 미확정':round(r.area,6)+' ㎡ · '+r.method:'—';
      let action:Action='보류',delta=duplicate?'실명 중복':!a||!b?'한쪽 실명만 확인':'실 경계 확인',note='';
      if(a&&b&&old&&next&&a.area!==null&&b.area!==null){
        const d=round(b.area-a.area,6);
        const same=sameShape(old,next,t);
        action=same?(distance(old.center,next.center,dx,dy)<=t?'동일':'이동'):d>0?'증가':d<0?'감소':'변경';
        delta=sign(d)+' ㎡'+(action==='이동'?' · '+vector(old,next,f):'');
        note=b.name.slice(0,10)+' '+round(a.area,5)+' > '+round(b.area,5)+' ㎡'+
          (/추정/.test(a.method+b.method)?' 추정':'');
      }
      add(old,next,action,area(a),area(b),delta,note);
    }
    const extract=(s:CadScan,box:Box,list:RevisionRoom[])=>extractParts(s,box,new Set(list.map(r=>r.handle)));
    const l=extract(base,f.before,ra.rooms),r=extract(current,f.after,rb.rooms);
    job.layouts.push({floor,bounds:f.after,context:r.parts.map(p=>only(p).flat())});
    for(const v of openingChanges(base,current,f,t)){
      const resized=Math.abs(v.a.width-v.b.width)>t||Math.abs(v.a.height-v.b.height)>t;
      add(v.a,v.b,resized?'변경':'이동',v.before,v.after,v.delta,v.note);
    }
    missing||=!!(l.missing||r.missing);
    boxes||=l.parts.some(p=>p.boxOnly)||r.parts.some(p=>p.boxOnly);
    if(!l.parts.length||!r.parts.length){
      warnings.push(floor+' · 한쪽에 대조 가능한 도형이 없어 추가·삭제 판정을 보류했습니다.');continue;
    }
    const diffs=matchGeometry(l.parts,r.parts,f,t);
    const priority=(p:Part)=>p.kind==='도형'?2:p.kind==='벽체'?0:1;
    diffs.sort((u,v)=>priority((u.b??u.a)!)-priority((v.b??v.a)!));
    for(const {a,b,held} of diffs){
      const action:Action=held?'보류':!a?'추가':!b?'삭제':sameShape(a,b,t)?'이동':'변경';
      ambiguous||=!!held;
      const delta=held?'대응 후보 중복':a&&b?vector(a,b,f):'—';
      const note=action==='이동'?delta:a&&b?
        round(a.width,1)+'x'+round(a.height,1)+' > '+round(b.width,1)+'x'+round(b.height,1)+' mm':
        (a??b)!.label;
      add(a,b,action,display(a),display(b),delta,note);
    }
  }
  if(boxes)warnings.push('외접 범위 표시는 경계 상자와 면적 기준입니다. 내부 형상이 달라도 같은 값이 나올 수 있습니다.');
  if(missing)warnings.push('위치와 범위가 없는 객체는 제외했습니다.');
  if(ambiguous)warnings.push('같은 형태의 이동 후보가 여러 개면 연결을 보류합니다.');
  if(unplaced)warnings.push('꼭짓점 수 또는 좌표 한도를 넘은 변경은 표에서만 확인하세요.');
  warnings.push('개구 추정과 개별 도형 변화는 별도 행으로 표시합니다. 창·문 도형은 선 단위입니다. 여러 선으로 그린 한 창이 여러 건일 수 있습니다. 치수는 도형의 X·Y 범위이고 위치는 수정본 기준 WCS입니다.');
  warnings.push('비교 대상은 판독한 모형 공간의 선·폴리선·폐합 도형과 실명입니다. 블록 내부, 외부참조, 주석 및 지원하지 않는 곡선은 별도로 확인하세요.');
  // Interleave change types across floors so that the first sheet includes
  // more than one plan. IDs agree in the UI, CSV, overview and detail copies.
  const priority=(r:RevisionRow)=>{
    if(r.kind==='실')return 0;
    if(r.kind==='창'&&r.label.includes('개구'))return 1;
    if(r.kind==='벽체'&&r.action==='이동')return 2;
    if(r.kind==='창'&&r.action==='변경')return 3;
    if(r.kind==='도형'&&r.action==='이동')return 4;
    if(r.kind==='도형'&&r.action==='추가')return 5;
    if(r.kind==='도형'&&r.action==='삭제')return 6;
    return 7;
  };
  const buckets=new Map<string,RevisionRow[]>();
  for(const row of rows.filter(r=>r.markable)){
    const key=row.floor+'|'+priority(row);
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key)!.push(row);
  }
  const order=new Map<RevisionRow,number>();
  const queue=Array.from(buckets.values()).sort((a,b)=>priority(a[0])-priority(b[0]));
  for(let i=0;queue.length;i++){
    for(let j=0;j<queue.length;){
      const group=queue[j];order.set(group[i],order.size);
      if(i+1===group.length)queue.splice(j,1);else j++;
    }
  }
  rows.sort((a,b)=>(order.get(a)??Infinity)-(order.get(b)??Infinity));
  const renumber=new Map<number,Mark[]>();
  for(const [i,r] of rows.entries()){
    const pair=job.marks.get(r.id);
    r.id=i+1;
    if(pair){for(const mark of pair)mark[0]=r.id;renumber.set(r.id,pair);}
  }
  job.marks=renumber;
  sources.set(result,job);
  return result;
}

export async function revisionDxf(report:RevisionReport){
  const job=sources.get(report);
  if(!job?.marks.size)throw new Error('표시할 변경 위치가 없습니다.');
  const {revisionDxfGeometry}=await import('./cad-revision-dxf');
  return revisionDxfGeometry(job.layouts,Array.from(job.marks.values(),([a,b])=>({
    id:a[0],floor:a[1],kind:a[2],action:a[3],before:a[5].map((n,i)=>n+(i%2?a[7]:a[6])),after:b[5]
  })));
}

export function revisionCsv(report:RevisionReport){
  return cadTableCsv([
    ['원본',report.base],['수정',report.current],['허용차(mm)',report.tolerance],
    [],['층','연결 근거','원본 이동 X(mm)','원본 이동 Y(mm)','실 연결','변경 건수'],
    ...report.floors.map(f=>[f.floor,f.basis,f.dx,f.dy,f.matchedRooms,f.changes]),
    [],['표시','층','구분','항목','판정','원본','수정','증감 또는 이동','수정본 WCS X / Y','원본 객체','수정 객체'],
    ...report.rows.map(r=>[r.markable?'D'+String(r.id).padStart(2,'0'):'',r.floor,r.kind,r.label,r.action,r.before,r.after,r.delta,
      r.location??'',r.oldHandle?'#'+r.oldHandle:'',r.newHandle?'#'+r.newHandle:'']),
    [],['확인 사항'],...report.warnings.map(w=>[w])
  ]);
}
const errors:Record<string,string>={
  stale:'파일 또는 저장 상태가 달라졌습니다. 두 도면을 다시 비교하세요.',
  invalid:'표시 항목이 유효하지 않습니다. 06-16 PC 연결 앱과 변경 위치를 확인하세요.',
  missing:'대상 도면이 닫혔습니다. 원본과 수정본을 열고 다시 비교하세요.',
  offline:'ZYXCAD와 PC 연결 프로그램을 확인하세요.',busy:'진행 중인 ZYXCAD 명령을 마친 뒤 다시 실행하세요.',
  anchor:'원도 객체 위치를 확인할 수 없습니다. 다시 비교하세요.',
  write:'검토 사본을 작성할 수 없습니다. 활성 명령, 기존 LV616 도면층 또는 저장 상태를 확인하세요.',
  verify:'사본 재열기 검증에 실패했습니다. 저장 폴더를 확인하세요.',
  partial:'도면 생성 중 원본 상태가 달라졌습니다. 생성된 파일을 확인하고 다시 비교하세요.',
  timeout:'저장 응답이 지연됐습니다. 재시도 전 검토 사본 폴더를 확인하세요.'
};
const invalid='생성 결과와 선택한 변경이 다릅니다. ZYXCAD 저장 폴더를 확인하세요.';
let writing=false;
export async function writeRevision(report:RevisionReport,ids:number[]):Promise<{name:string;count:number;verified:true}>{
  const job=sources.get(report);
  if(!job||!ids.length||ids.length>24||new Set(ids).size!==ids.length||ids.some(id=>!job.marks.has(id)))
    throw new Error('검토할 변경 1~24건을 선택하세요. 층과 객체를 다시 확인하세요.');
  if(writing)throw new Error('다른 검토 사본을 저장하고 있습니다.');
  const sorted=[...ids].sort((a,b)=>a-b);
  const plans=job.sources.map((s,i)=>({...s,marks:sorted.map(id=>job.marks.get(id)![i])}));
  const command={op:'revisionDwg',source:plans[0].name,plans};
  if(new TextEncoder().encode(JSON.stringify(command)).length>192*1024)throw new Error('표시할 항목을 나눠 선택하세요.');
  writing=true;
  try{
    const r=await ask('cad',command,new AbortController().signal);
    if(!r.body||r.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-ndjson')throw new Error(invalid);
    const s=await r.text();
    if(s.length>4096||!s.endsWith('\n'))throw new Error(invalid);
    let v;
    try{v=JSON.parse(s);}catch{throw new Error(invalid);}
    if(v?.kind==='error'&&Object.hasOwn(errors,v.code))throw new Error(errors[v.code]);
    if(v?.kind!=='revision'||v.source!==plans[0].name||v.current!==plans[1].name||v.verified!==true||v.count!==ids.length||
      typeof v.name!=='string'||!/^LV-LAB_Diff_\d{8}_\d{6}_[a-f\d]{8}\.dwg$/.test(v.name))throw new Error(invalid);
    return {name:v.name,count:v.count,verified:true};
  }finally{writing=false;}
}
