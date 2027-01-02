import type {cadScan} from './cad-client';
import {cadTableCsv,readGeneral,type GeneralSummary} from './cad-general';
import {readLispModel} from './cad-lisp-sync';

type Room=GeneralSummary['rooms'][number];
type Point=Room['ring'][number];
type Cell=string|number;
const round=(n:number)=>Math.round(n*1e6)/1e6;
const normalize=(name:string)=>name.normalize('NFKC').trim().toUpperCase();

// A filename is a hint only. Reject a clear mismatch, never infer an
// individual room's floor from its coordinates or from a nearby label.
function floorHints(name:string){
  const hints=new Set<string>();
  for(const m of normalize(name).matchAll(/(?:^|[^A-Z0-9])(?:(B|지하|지상)\s*)?(\d{1,3})\s*(층|F)(?=$|[^A-Z0-9])/gu)){
    hints.add((m[1]==='B'||m[1]==='지하'?'지하':'')+Number(m[2])+'층');
  }
  return [...hints];
}
function group(rooms:Room[]){
  const map=new Map<string,Room[]>();
  for(const room of rooms){
    const k=normalize(room.name).replace(/\s+/gu,' ');
    const existing=map.get(k);
    if(existing)existing.push(room);
    else map.set(k,[room]);
  }
  return map;
}

// Shift vertices near zero before computing area centroids in WCS mm.
function centroid(ring:Point[]):Point{
  const [u,v]=ring[0];
  let x=0,y=0,a=0;
  for(let i=0;i<ring.length;i++){
    const p=ring[i],q=ring[(i+1)%ring.length];
    const cross=(p[0]-u)*(q[1]-v)-(q[0]-u)*(p[1]-v);
    x+=((p[0]-u)+(q[0]-u))*cross;
    y+=((p[1]-v)+(q[1]-v))*cross;
    a+=cross;
  }
  if(!Number.isFinite(a)||!a)throw new Error('경계가 불명확해 중심 좌표를 계산할 수 없습니다.');
  return [u+x/(3*a),v+y/(3*a)];
}
function movement(before:Room,after:Room){
  const [x,y]=centroid(before.ring),[u,v]=centroid(after.ring);
  const dx=round(u-x),dy=round(v-y),a=before.ring,b=after.ring,n=a.length;
  const near=(p:Point,q:Point)=>Math.abs(p[0]+dx-q[0])<=0.001&&Math.abs(p[1]+dy-q[1])<=0.001;
  const start=b.findIndex(q=>near(a[0],q));
  const same=n===b.length&&start!==-1&&[1,-1].some(sign=>a.every((p,i)=>near(p,b[(start+n+sign*i)%n])));
  return [dx,dy,same?(Math.hypot(dx,dy)<=0.001?'동일':'평행 이동'):'경계 변경'];
}
function quantity(row:GeneralSummary,kind:'window'|'door'){
  const widths=row.openings.filter(o=>o.kind===kind).map(o=>o.width).sort((a,b)=>a-b);
  const total=widths.length&&widths.every(w=>w>0)?round(widths.reduce((a,b)=>a+b,0)):null;
  return {count:widths.length,total,widths:widths.map(w=>w||'미상').join(' / ')||'미검출'};
}

export function generalRevision(base:GeneralSummary,current:GeneralSummary,sameWcs=false){
  if(normalize(base.name)===normalize(current.name))throw new Error('현재 도면과 다른 기준 DWG를 선택하세요.');
  const bf=floorHints(base.name),cf=floorHints(current.name);
  if(bf.length>1||cf.length>1||bf.length&&cf.length&&bf[0]!==cf[0])
    throw new Error('파일의 층 표기가 서로 다르거나 여러 개입니다. 같은 층의 단일 평면 두 개를 선택하세요.');
  const floor=bf[0]&&cf[0]?bf[0]+' (파일명 기준)':'층 미확인';
  const before=group(base.rooms),after=group(current.rooms);
  const rooms:Cell[][]=[];
  let held=0;
  for(const k of new Set([...before.keys(),...after.keys()])){
    const a=before.get(k)??[],b=after.get(k)??[];
    const ambiguous=a.length>1||b.length>1;
    const name=(b[0]??a[0]).name;
    if(ambiguous){
      held++;
      rooms.push([name,'중복 보류',a.length+'실',b.length+'실','보류',...(sameWcs?['','','']:[])]);
      continue;
    }
    const old=a[0],next=b[0],delta=round((next?.area??0)-(old?.area??0));
    const status=!old?'추가':!next?'삭제':delta>0?'면적 증가':delta<0?'면적 감소':'면적 동일';
    rooms.push([name,status,old?round(old.area):'',next?round(next.area):'',delta,
      ...(sameWcs?(old&&next?movement(old,next):['','','']):[])]);
  }
  const openings=(['window','door'] as const).map(kind=>{
    const a=quantity(base,kind),b=quantity(current,kind);
    return [kind==='window'?'창':'문',a.count,b.count,b.count-a.count,a.widths,b.widths,
      a.total!==null&&b.total!==null?round(b.total-a.total):'보류'];
  });
  const warnings=[
    '같은 프로젝트의 동일 층·범위인지 확인하세요. 실명 변경이나 인식 누락도 추가·삭제로 나타날 수 있습니다.',
    '창호 증감은 검출 수 기준입니다. 폭이 미상이거나 미검출인 경우 폭 합계 비교를 보류합니다.',
    ...held?['실명이 중복된 '+held+'개 항목은 개별 실 연결과 면적 차이 계산을 보류했습니다.']:[],
    ...sameWcs?['ΔX·ΔY는 면적 중심의 변화입니다. 경계 변경 시 중심이 달라져도 실 전체가 이동했다는 뜻은 아닙니다.']:[],
    ...base.warnings.map(w=>'기준 도면 · '+w),...current.warnings.map(w=>'현재 도면 · '+w)
  ];
  return {
    base,current,sameWcs,floor,held,warnings,rooms,openings,
    roomColumns:['실명','구분','기준(㎡)','현재(㎡)','증감(㎡)',...sameWcs?['ΔX(mm)','ΔY(mm)','경계 대조']:[]],
    openingColumns:['구분','기준(개소)','현재(개소)','증감(개소)','기준 폭(mm)','현재 폭(mm)','폭 합계 증감(mm)']
  };
}
export type GeneralRevisionReport=ReturnType<typeof generalRevision>;
export function generalRevisionCsv(r:GeneralRevisionReport){
  return cadTableCsv([
    ['구분','파일명','대조 시각','갱신 번호','LVSYNC 객체'],
    ...[r.base,r.current].map((s,i)=>[i?'현재':'기준',s.name,s.readAt,s.token,'#'+s.handle]),
    ['비교 층',r.floor],['WCS 대조',r.sameWcs?'동일 좌표계 확인':'미실행'],
    [],r.roomColumns,...r.rooms,[],r.openingColumns,...r.openings,
    [],['검토 사항'],...r.warnings.map(w=>[w])
  ]);
}

export class StaleGeneralReport extends Error {}

// Re-read both open models serially. Do not compare a new baseline against
// an older cached report, even if its filename did not change.
export async function readGeneralRevision(name:string,report:GeneralSummary,sameWcs:boolean,
  scan:typeof cadScan,signal:AbortSignal,progress:(message:string)=>void){
  if(!name||normalize(name)===normalize(report.name))throw new Error('현재 도면과 다른 기준 DWG를 선택하세요.');
  const base=readGeneral(await readLispModel(name,scan,signal,progress));
  const fresh=await readLispModel(report.name,scan,signal,progress);
  let current:GeneralSummary;
  try{current=readGeneral(fresh);}
  catch(err){throw new StaleGeneralReport(err instanceof Error?err.message:'현재 도면의 LVSYNC를 다시 실행하세요.');}
  const fingerprint=(v:GeneralSummary)=>JSON.stringify({...v,readAt:undefined});
  if(fingerprint(current)!==fingerprint(report))
    throw new StaleGeneralReport('현재 도면의 인식 결과가 바뀌었습니다. LVSYNC 결과 대조를 다시 실행하세요.');
  return generalRevision(base,current,sameWcs);
}
