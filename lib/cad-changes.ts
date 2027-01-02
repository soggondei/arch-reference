import type {CadScan} from './cad-client';
import type {Box,Gap,InteriorPlan,PlanSource} from './cad-plan-types';
import type {ChangesPayload} from './cad-plan-dwg';
import {readChangeSource,type ChangeSource} from './cad-change-source';
import {readChangeRevision,type ChangeRevision} from './cad-change-revision';

export type ChangePlan={p:InteriorPlan;windows:Box[]};
type Scan=(name:string,scope:'model',signal:AbortSignal,progress:(n:number,total:number)=>void)=>Promise<CadScan>;
const round=(n:number)=>Number(n.toFixed(6));
const mm=(n:number)=>Number((n*1000).toFixed(3));
const close=(a:number,b:number)=>Math.abs(a-b)<.0000011;
const sameBox=(a:Box,b:Box)=>close(a.x0,b.x0)&&close(a.x1,b.x1)&&close(a.y0,b.y0)&&close(a.y1,b.y1);
const sameGap=(a:Gap,b:Gap)=>close(a.x,b.x)&&close(a.width,b.width);
const dimensions=(b:Box)=>[b.x1-b.x0,b.y1-b.y0].map(round);
const length=(b:Box)=>Math.max(...dimensions(b));
const centre=(b:Box)=>[(b.x0+b.x1)/2,(b.y0+b.y1)/2];
const byBox=(a:Box,b:Box)=>a.x0-b.x0||a.y0-b.y0||a.x1-b.x1||a.y1-b.y1;
const tuple=(v:Box)=>[v.x0,v.y0,v.x1,v.y1].map(mm);
const windowWidth=(boxes:Box[])=>mm(boxes.reduce((s,v)=>s+length(v),0));
export const windowLimit='외창은 식별한 창틀 윤곽 기준입니다. 원본 미검출은 실제 0개를 뜻하지 않습니다. 신설·철거 수량과 발주 규격은 창호도에서 확인하세요.';
export const areaBasis='외벽 내면에서 계단실 RC 외곽의 겹친 부분을 뺍니다. 창고는 남은 면적에서 화장실·칸막이·문턱을 제외한 값입니다. 법정 면적은 별도입니다.';
function matches(v:ChangeRevision,{p,windows}:ChangePlan){
  const ring=(a:number[][],b:number[][])=>a.length===b.length&&a.every(([x,y],i)=>close(x,b[i][0])&&close(y,b[i][1]));
  const ordered=[...windows].sort(byBox);
  return p.plan===v.plan&&p.floor===v.floor&&ring(p.inner,v.inner)&&ring(p.outer,v.outer)&&
    sameBox(p.room,v.room)&&sameBox(p.stair,v.stair)&&sameGap(p.door,v.door)&&sameGap(p.entry,v.entry)&&
    close(v.t,p.t)&&close(v.shell,p.shell)&&close(v.storageArea,p.storageArea)&&close(v.roomArea,p.roomArea)&&
    ordered.length===v.windows.length&&v.windows.every((w,i)=>sameBox(ordered[i],w));
}
type WindowDelta={before?:Box;after?:Box;oldId:string;newId:string;status:string;dx?:number;dy?:number};
// Preserve exact matches first. Do not invent a mapping between repeated
// equal-width windows. Without an unambiguous pair list each side separately.
export function windowChanges(a:Pick<ChangeSource,'windows'|'windowHandles'>,b:Pick<ChangeRevision,'windows'|'windowHandles'>){
  const rows:WindowDelta[]=[];
  const from=new Set(a.windows.keys()),to=new Set(b.windows.keys());
  for(const mode of ['유지','폭 변경','위치 이동']){
    const eligible=(i:number,j:number)=>{
      const l=a.windows[i],r=b.windows[j];
      if(mode==='유지')return sameBox(l,r);
      const [x,y]=centre(l),[u,v]=centre(r);
      const [w,h]=dimensions(l),[p,q]=dimensions(r);
      if((w>h)!==(p>q))return false;
      return mode==='폭 변경'?close(x,u)&&close(y,v)&&!close(length(l),length(r)):
        close(w,p)&&close(h,q)&&Math.hypot(x-u,y-v)<=2*Math.max(w,h);
    };
    for(const i of from){
      const candidates=[...to].filter(j=>eligible(i,j));
      const j=candidates[0];
      if(candidates.length!==1||[...from].filter(k=>eligible(k,j)).length!==1)continue;
      const before=a.windows[i],after=b.windows[j];
      const [x,y]=centre(before),[u,v]=centre(after);
      rows.push({before,after,status:mode,oldId:a.windowHandles[i],newId:b.windowHandles[j],dx:mm(u-x),dy:mm(v-y)});
      from.delete(i);to.delete(j);
    }
  }
  for(const i of from)rows.push({before:a.windows[i],status:'원본만 식별',oldId:a.windowHandles[i],newId:''});
  for(const j of to)rows.push({after:b.windows[j],status:'수정안만 식별',oldId:'',newId:b.windowHandles[j]});
  return rows;
}
export function compareChange(a:ChangeSource,b:ChangeRevision){
  const [[w,s],[e],[,n],[u],[,v]]=a.usable;
  const rc=(Math.min(e,a.stair.x1)-Math.max(w,a.stair.x0))*(Math.min(n,a.stair.y1)-Math.max(s,a.stair.y0));
  const usable=round((e-w)*(n-s)-rc);
  const storage=round(a.storageArea+usable-a.usableArea);
  const metric=(name:string,before:number,after:number)=>({name,before,after,delta:round(after-before)});
  const areas=[metric('창고',storage,b.storageArea),metric('화장실',a.roomArea,b.roomArea),
    metric('칸막이벽',a.wallArea,b.wallArea),metric('문턱',a.thresholdArea,b.thresholdArea),metric('실내 배분 합계',usable,b.usableArea)];
  if(!sameBox(a.stair,b.stair)||!sameGap(a.entry,b.entry))throw new Error('기존 계단실과 계단실 문이 일치하지 않습니다. 층과 기준 좌표를 확인하세요.');
  const features=[
    metric('외창 식별 수',a.windows.length,b.windows.length),metric('출입문 개구부',2,2),
    metric('외창 폭 합계',windowWidth(a.windows),windowWidth(b.windows)),
    metric('화장실 문 폭',mm(a.door.width),mm(b.door.width)),metric('계단실 문 폭',mm(a.entry.width),mm(b.entry.width))];
  const moves=[
    metric('화장실 문 X',mm(a.door.x),mm(b.door.x)),metric('화장실 문 Y',mm(a.room.y1),mm(b.room.y1)),
    metric('화장실 서측 벽 X',mm(a.room.x0),mm(b.room.x0)),metric('화장실 북측 벽 Y',mm(a.room.y1),mm(b.room.y1)),
    metric('남측 외벽 내면 Y',mm(s),mm(Math.min(...b.inner.map(q=>q[1])))),
    metric('화장실 너비',mm(dimensions(a.room)[0]),mm(dimensions(b.room)[0])),
    metric('화장실 깊이',mm(dimensions(a.room)[1]),mm(dimensions(b.room)[1]))];
  const payload:ChangesPayload={bounds:[w,s,e,n,u,v],windows:a.windows,duplicates:b.duplicates};
  return {areas,features,moves,openings:windowChanges(a,b),payload};
}
export type PairResult=Awaited<ReturnType<typeof readChanges>>;
export async function readChanges(source:string,stamp:string,src:PlanSource,files:string[],plans:ChangePlan[],
  scan:Scan,signal:AbortSignal,progress:(msg:string)=>void,previous?:string){
  if(!stamp||!source||!files.length||files.length!==plans.length||files.some(n=>!n)||
    new Set([source,...files].map(n=>n.toLowerCase())).size!==1+files.length)
    throw new Error('원본과 서로 다른 수정 DWG를 지정하세요.');
  const docs:CadScan[]=[];
  for(const name of [source,...files]){
    signal.throwIfAborted();
    progress(name+' 읽는 중');
    const d=await scan(name,'model',signal,(n,t)=>progress(name+' · '+n+' / '+t));
    signal.throwIfAborted();
    if(name!==d.name||d.failed||d.omitted||d.scope!=='model'||d.units!==4)throw new Error(name+'의 모형과 mm 단위를 확인하세요.');
    if(!docs.length&&d.stamp!==stamp)throw new Error('기본평면의 저장 상태가 바뀌었습니다. 원본을 다시 대조하세요.');
    docs.push(d);
  }
  const snapshot=JSON.stringify(docs.map(d=>[d.name,d.total,d.stamp,d.shapes,d.texts,d.openPaths]));
  if(previous&&snapshot!==previous)throw new Error('비교 후 도면이 변경됐습니다. 변경점을 다시 비교하세요.');
  const original=readChangeSource(docs[0],src);
  const identity=(d:CadScan)=>JSON.stringify([d.shapes,d.openPaths||[],d.texts].map(rows=>
    rows.filter(t=>!/^LV6[3-9]-/i.test(t.layer))));
  const originalKey=identity(docs[0]);
  const items=docs.slice(1).map((d,i)=>{
    const v=readChangeRevision(d);
    if(v.plan!==plans[i].p.plan||v.floor!==plans[i].p.floor)throw new Error(files[i]+'의 층 또는 A·B안 구분을 확인하세요.');
    if(identity(d)!==originalKey)throw new Error(files[i]+'에 보존된 원본 도형·문자가 다릅니다. 같은 기본평면에서 만든 사본을 선택하세요.');
    return {name:d.name,v,compatible:matches(v,plans[i]),...compareChange(original,v)};
  });
  return {source,original,items,snapshot};
}
export function changeReport(r:PairResult){
  const rows:(string|number)[][]=[
    ['LV LAB','06-9 원본·수정 도면 변경 비교',r.source], [areaBasis],[windowLimit],
    ['원본 창고 · 계단실 마감선 기준 ㎡',r.original.storageArea,'RC 기준 ㎡',r.items[0].areas[0].before],
    ['원본 객체',...r.original.handles]
  ];
  for(const row of r.items){
    const {v}=row;
    rows.push([],['수정 '+v.plan+'안',row.name,v.stage,v.floor+'층',row.compatible?'현재 평면과 일치':'평면 재대조 필요'],
      ['수정안 객체',...v.handles],['수정안 중복 창틀 제외',v.duplicates],['구분','원본','수정','증감','단위']);
    for(const m of row.areas)rows.push([m.name,m.before,m.after,m.delta,'㎡']);
    row.features.forEach((m,i)=>{
      const unknown=(i===0||i===2)&&!m.before;
      rows.push([m.name,unknown?'미검출':m.before,m.after,unknown?'보류':m.delta,i<2?'식별 개소':'mm']);
    });
    for(const m of row.moves)rows.push([m.name,m.before,m.after,m.delta,'mm']);
    rows.push(['외창 상태','원본 객체','수정 객체','원본 X0','Y0','X1','Y1','수정 X0','Y0','X1','Y1','중심 ΔX','ΔY','단위']);
    for(const o of row.openings)rows.push([o.status,o.oldId,o.newId,...(o.before?tuple(o.before):['','','','']),
      ...(o.after?tuple(o.after):['','','','']),o.dx??'',o.dy??'','mm']);
  }
  return rows;
}
