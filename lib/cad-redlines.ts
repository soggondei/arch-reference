import type {CadScan} from './cad-client';
import type {Fact,Report} from './cad-cross-types';
import {ask} from './pc-client';

export type RedlineIssue={id:number;floor:string;category:string;member:string;metric:string;before:Fact;after:Fact;
  beforeRange?:[number,number];afterRange?:[number,number]};
export type RedlineSet={issues:RedlineIssue[];skipped:string[];files:{name:string;ids:number[]}[];reverse:boolean};
export type RedlineResult={source:string;name:string;count:number;verified:true};
type Plan={name:string;total:number;stamp:string;bounds:number[];marks:(string|number|boolean)[][]};
type Job={op:'redlineDwg';source:string;plans:Plan[]};
const jobs=new WeakMap<RedlineSet,Job>();
const nameOk=(s:string)=>/^[^<>:"/\\|?*\u0000-\u001f]{1,240}\.dwg$/i.test(s)&&!/^LV-LAB_Redline_/i.test(s);
const tag=(s:string,n:number)=>s.length>0&&s.length<=n&&/^[0-9A-Za-z가-힣′· _+().-]+$/u.test(s);
const valid=(n:number)=>Number.isFinite(n)&&Math.abs(n)<=1e8;
const midpoint=([a,b]:[number,number])=>(a+b)/2;
const width=([a,b]:[number,number])=>b-a;
function sourcePlan(s:CadScan):Plan|undefined{
  if(!nameOk(s.name)||s.scope!=='model'||s.units!==4||!s.stamp||!/^[a-f\d]{64}$/.test(s.stamp)||s.failed)return;
  let l=Infinity,b=Infinity,r=-Infinity,t=-Infinity;
  function add(x:number,y:number){l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);}
  for(const v of s.shapes)if(v.bounds){add(v.bounds[0],v.bounds[1]);add(v.bounds[2],v.bounds[3]);}
  for(const v of s.texts)if(v.position)add(...v.position);
  for(const v of s.openPaths??[])for(const p of v.points)add(...p);
  const bounds=[l,b,r,t];
  if(!bounds.every(valid))return;
  return {name:s.name,stamp:s.stamp,total:s.total,bounds,marks:[]};
}
function anchor(f:Fact,s:CadScan){
  if(f.hold||f.note.startsWith('보조 CSV ')||f.note.includes(' · 보조 CSV ')||!tag(f.sheet,20))return;
  const ids=(f.opening?.jambs??f.handle).split(/\s*\/\s*/).map(v=>v.replace(/^#/,''));
  if(!ids.length||!ids.every(v=>/^[0-9a-f]{1,32}$/i.test(v)))return;
  if(f.opening){
    const {origin,baseline,ends}=f.opening;
    if(ids.length!==2||!ends.every(valid)||width(ends)<200||width(ends)>25000||!valid(origin)||!valid(baseline))return;
    if(!ids.every((id,i)=>s.openPaths?.some(p=>p.handle===id&&p.points.slice(1).some(([x,y],j)=>{
      const [u,v]=p.points[j];
      return Math.abs(x-u)<.1&&Math.abs(x-origin-ends[i])<=1.1&&Math.abs((y+v)/2-baseline)<=1.1&&Math.abs(y-v)>=60;
    }))))return;
    if(Math.abs((f.metric==='폭'?width(ends):midpoint(ends))-f.mm)>.001)return;
    return {a:ids[0],b:ids[1],x:origin,y:baseline};
  }
  // Point markers refer to the actual label/shape, not an inferred transformed WCS.
  const a=ids[0],text=s.texts.find(v=>v.handle===a)?.position,box=s.shapes.find(v=>v.handle===a)?.bounds;
  const pos=text??(box?[(box[0]+box[2])/2,(box[1]+box[3])/2]:s.openPaths?.find(v=>v.handle===a)?.points[0]);
  if(pos?.every(valid))return {a,b:'',x:pos[0],y:pos[1]};
}
export function prepareRedlines(scans:CadScan[],report:Report,reverse=false):RedlineSet{
  const issues:RedlineIssue[]=[],skipped:string[]=[];
  const byName=new Map(scans.map(s=>[s.name,s])),plans=new Map<string,Plan>();
  if(scans.length>8||scans.length!==new Set(scans.map(s=>s.name.toUpperCase())).size)throw new Error('도면 이름과 선택 수를 확인하세요.');
  for(const s of scans){const p=sourcePlan(s);if(p)plans.set(s.name,p);}
  const rows=report.rows.filter(r=>r.status==='불일치').sort((a,b)=>a.floor.localeCompare(b.floor,'ko',{numeric:true})||
    a.member.localeCompare(b.member,'ko',{numeric:true})||Number(b.metric==='폭')-Number(a.metric==='폭')||a.metric.localeCompare(b.metric));
  for(const row of rows){
    const label=row.floor+' '+row.member+' '+row.metric;
    const skip=(why:string)=>skipped.push(label+' · '+why);
    const facts=row.facts;
    if(issues.length>=24){skip('사본 한 번에 최대 24건');continue;}
    const distinct=[...new Set(facts.map(f=>f.mm))];
    if(distinct.length!==2||!distinct.every(valid)||facts.length>16||!tag(row.member,32)||!tag(row.floor,8)){
      skip('두 수치와 부재 식별을 확인하세요.');continue;
    }
    const points=facts.map(f=>{
      const p=plans.get(f.file),s=byName.get(f.file);
      const loc=s&&anchor(f,s);
      return p&&loc?{p,f,loc}:null;
    });
    if(!points.every(p=>p!==null)){
      skip('저장된 원본 모형과 두 위치의 CAD 근거가 필요합니다.');continue;
    }
    let before=facts.find(f=>f.opening?.reference)??facts[0];
    let after=facts.find(f=>f.mm!==before.mm)!;
    if(reverse)[before,after]=[after,before];
    const beforeRange=before.opening?.ends,afterRange=after.opening?.ends;
    if(facts.some(f=>f.opening)&&(!beforeRange||!afterRange||facts.some(f=>{
      const target=f.mm===before.mm?beforeRange:afterRange;
      return !f.opening||f.opening.ends.some((v,i)=>v!==target[i]);
    }))){skip('개구 양끝 좌표의 공통 기준을 확인하세요.');continue;}
    const id=issues.length+1;
    const marks=points.filter((z,i,all)=>all.findIndex(v=>v.p===z.p&&v.loc.a===z.loc.a&&v.loc.b===z.loc.b&&v.f.mm===z.f.mm)===i);
    if(marks.some(z=>z.p.marks.length+marks.filter(y=>y.p===z.p).length>24)){
      skip('파일당 표시 24건을 초과합니다.');continue;
    }
    for(const {p,f,loc} of marks){
      p.marks.push([id,row.floor,row.category,row.member,row.metric,f.sheet,before.mm,after.mm,f.mm===before.mm,
        beforeRange?width(beforeRange):0,beforeRange?midpoint(beforeRange):0,afterRange?width(afterRange):0,afterRange?midpoint(afterRange):0,
        loc.a,loc.b,loc.x,loc.y]);
    }
    issues.push({id,floor:row.floor,category:row.category,member:row.member,metric:row.metric,before,after,beforeRange,afterRange});
  }
  const active=[...plans.values()].filter(p=>p.marks.length);
  const files=active.map(p=>({name:p.name,ids:p.marks.map(m=>Number(m[0]))}));
  const set={issues,skipped,files,reverse};
  if(active.length){
    const job:Job={op:'redlineDwg',source:active[0].name,plans:active};
    if(new TextEncoder().encode(JSON.stringify(job)).length>16384)throw new Error('사본 요청이 큽니다. 도면 선택 범위를 줄여 주세요.');
    jobs.set(set,job);
  }
  return set;
}
const errors:Record<string,string>={
  stale:'조회 이후 도면이 바뀌었거나 저장 상태가 달라졌습니다. 원본을 확인하고 다시 대조하세요.',
  invalid:'위치 근거와 변경 수치를 확인하세요. 06-15 연결 앱이 필요합니다.',
  missing:'선택한 원본을 다시 열고 교차 대조를 실행하세요.',
  anchor:'원본 객체와 위치가 일치하지 않습니다. 최신 도면으로 다시 대조하세요.',
  busy:'진행 중인 CAD 명령을 마친 후 다시 시도하세요.',
  write:'사본 작성이 중단됐습니다. 원본과 CAD 상태를 확인하세요.',
  offline:'ZYXCAD와 PC 연결 앱을 확인하세요.',
  partial:'일부 파일이 생성됐을 수 있습니다. 재시도 전 LV-LAB-DWG 폴더를 확인하세요.',
  verify:'사본 재개방 검증을 완료하지 못했습니다. 기존 사본을 확인하세요.',
  timeout:'저장 응답이 지연됐습니다. 재시도 전 LV-LAB-DWG 폴더를 확인하세요.'
};
const bad='저장 결과를 확인할 수 없습니다. 재시도 전 LV-LAB-DWG 폴더를 확인하세요.';
export function checkRedlineReply(data:unknown,files:RedlineSet['files']):RedlineResult[]{
  if(!data||typeof data!=='object')throw new Error(bad);
  const obj=data as Record<string,unknown>;
  if(obj.kind==='error'&&typeof obj.code==='string'&&Object.hasOwn(errors,obj.code))throw new Error(errors[obj.code]);
  if(obj.kind!=='redlines'||!Array.isArray(obj.files)||!files.length||obj.files.length!==files.length)throw new Error(bad);
  let prefix='';
  return obj.files.map((v,i)=>{
    const expected=files[i];
    if(!v||v.verified!==true||v.source!==expected.name||v.count!==expected.ids.length||typeof v.name!=='string'||
      !/^LV-LAB_Redline_\d{8}_\d{6}_[a-f\d]{8}_0[1-8]\.dwg$/.test(v.name)||!v.name.endsWith('_0'+(i+1)+'.dwg')||
      (prefix&&prefix!==v.name.slice(0,-7)))throw new Error(bad);
    prefix=v.name.slice(0,-7);
    return {source:expected.name,name:v.name,count:v.count,verified:true};
  });
}
let writing=false;
export async function writeRedlines(set:RedlineSet){
  if(writing)throw new Error(errors.busy);
  const job=jobs.get(set);
  if(!job)throw new Error(errors.invalid);
  writing=true;
  try{
    const r=await ask('cad',job,new AbortController().signal);
    if(!r.body||r.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-ndjson')throw new Error(bad);
    const reply=await r.text();
    if(reply.length>8192||!reply.endsWith('\n'))throw new Error(bad);
    let data:unknown;
    try{data=JSON.parse(reply);}catch{throw new Error(bad);}
    const files=checkRedlineReply(data,set.files);
    jobs.delete(set);
    return files;
  }catch(e){
    if(e instanceof Error&&['열린 도면과 범위를 확인하세요.','요청 형식을 확인하세요.'].includes(e.message))
      throw new Error('PC 연결 앱을 06-15 버전으로 업데이트하세요.');
    throw e;
  }finally{writing=false;}
}
