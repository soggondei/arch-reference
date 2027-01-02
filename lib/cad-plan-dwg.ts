import {ask} from './pc-client';
import {checkedLink,columnLink,type ColumnLinkPayload} from './cad-column-link';
import type {Layout} from './cad-coordinate';
import type {Volume} from './cad-volume';
import type {Support} from './cad-support';
import type {EvidencePayload} from './cad-evidence';
import type {Box,Gap,InteriorPlan,PlanSource} from './cad-plan-types';

export type DwgFile={plan:'A'|'B';name:string;verified:true};
type Result={kind:'dwg';files:DwgFile[]};
export const updateDwg='PC의 LV LAB DWG 연결 앱을 06-3 지원 버전으로 업데이트하고 기본평면도를 다시 대조하세요.';
const messages:Record<string,string>={
  write:'DWG 사본을 저장하지 못했습니다. PC 저장 폴더의 쓰기 권한과 ZYXCAD 상태를 확인하세요.',
  busy:'ZYXCAD의 명령 또는 대화상자를 마치고 진행 중인 작업의 완료를 확인하세요.',
  offline:'같은 Windows 계정에서 ZYXCAD와 DWG 연결 앱을 실행하세요.',
  missing:'원본 기본평면도의 이름과 열린 상태를 확인하고 다시 대조하세요.',
  stale:'기준 도면이 달라졌습니다. ZYXCAD에서 원본 상태를 확인하고 상세도를 다시 대조하세요.',
  invalid:'평면과 원본 DWG의 치수·단위를 확인한 뒤 다시 대조하세요.',
  verify:'저장한 DWG의 검증을 완료하지 못했습니다. 사본을 사용하기 전에 확인하세요.',
  timeout:'ZYXCAD의 응답이 지연되고 있습니다. 작업이 진행 중일 수 있습니다.',
  partial:'일부 사본만 생성됐을 수 있습니다. 확인되지 않은 안을 다시 검토하세요.'
};
const unverified='DWG 생성 결과를 확인할 수 없습니다.';
const invalid=():never=>{throw new Error(messages.invalid);};
const position=(x:number)=>Number.isFinite(x)?x:invalid();
const positive=(x:number)=>x>0?position(x):invalid();
function box(b:Box){
  if(!b||b.x0>=b.x1||b.y0>=b.y1)invalid();
  return {x0:position(b.x0),y0:position(b.y0),x1:position(b.x1),y1:position(b.y1)};
}
function gap(g:Gap){
  if(!g)invalid();
  return {x:position(g.x),width:positive(g.width)};
}
function ring(points:InteriorPlan['outer']){
  if(!Array.isArray(points)||(points.length!==4&&points.length!==6))invalid();
  return points.map(p=>{
    if(!Array.isArray(p)||p.length!==2)invalid();
    return [position(p[0]),position(p[1])];
  });
}

// Only the name of the open detail and measured geometry cross into the local app.
// Never forward a path, a command, costs, drawing text or the complete study.
function coordinates(v:Layout){
  const point=(p:number[])=>{
    if(!Array.isArray(p)||p.length!==2)invalid();
    return [position(p[0]),position(p[1])];
  };
  if(!v||v.columns.length!==8||!v.windows.length||v.windows.length>12||
    v.fixtures.length!==2||v.risers.length!==4||v.pipes.length!==2)invalid();
  return {columns:v.columns.map(box),windows:v.windows.map(box),fixtures:v.fixtures.map(box),
    risers:v.risers.map(point),pipes:v.pipes.map(path=>{
      if(!Array.isArray(path)||path.length<2||path.length>12)invalid();
      return path.map(point);
    })};
}
function spatial(v:Volume){
  if(!v||!Array.isArray(v.beams)||!v.beams.length||v.beams.length>20)invalid();
  const vector=(a:number[],length:number)=>{
    if(!Array.isArray(a)||a.length!==length)invalid();
    return a.map(position);
  };
  if(!Array.isArray(v.lines)||v.lines.length!==2)invalid();
  return {slab:positive(v.slab),floor:positive(v.floor),height:positive(v.height),
    tops:vector(v.tops,8),rises:vector(v.rises,v.beams.length),beams:v.beams.map(b=>vector(b,6)),
    diameters:vector(v.diameters,2),grades:vector(v.grades,2),lines:v.lines.map(line=>{
      if(!Array.isArray(line)||line.length<2||line.length>10)invalid();
      return line.map(p=>vector(p,3));
    })};
}
function supportData(s:Support){
  const vector=(a:number[],length:number)=>{
    if(!Array.isArray(a)||a.length!==length)invalid();
    return a.map(position);
  };
  if(!s||!Array.isArray(s.walls)||s.walls.length!==5)invalid();
  return {walls:s.walls.map(w=>vector(w,6)),cap:vector(s.cap,6),plate:vector(s.plate,3),
    grid:vector(s.grid,3),reference:vector(s.reference,3),seat:vector(s.seat,2)};
}
function evidenceData(e:EvidencePayload){
  function vector(a:number[],len:number,empty=false){
    if(!Array.isArray(a)||(a.length!==len&&!(empty&&a.length===0)))invalid();
    return Array.from(a,position);
  }
  if(!e)invalid();
  const flags=vector(e.flags,6),reserve=vector(e.reserve,3,true);
  if(flags.some((v,i)=>!Number.isInteger(v)||v<0||v>(i===4?2000:1))||
    (flags[5]&&(!flags[4]||flags.slice(0,4).some(Boolean)))||(reserve.length&&(!flags[5]||!Number.isInteger(reserve[0])||
      reserve[0]<=0||reserve.some(q=>q<0||q>100000))))invalid();
  return {flags,reserve,axis:vector(e.axis,7),forces:vector(e.forces,4),prior:vector(e.prior,2,true)};
}
export type ChangesPayload={bounds:number[];windows:Box[];duplicates:number};
function changesData(v:ChangesPayload):ChangesPayload{
  if(!v||!Array.isArray(v.bounds)||v.bounds.length!==6||!Array.isArray(v.windows)||v.windows.length>64||
    !Number.isSafeInteger(v.duplicates)||v.duplicates<0||v.duplicates>10000)invalid();
  const [w,s,e,h,u,t]=Array.from(v.bounds,position);
  if(!(w<u&&u<e&&s<t&&t<h)||e-w>100||h-s>100)invalid();
  return {bounds:[w,s,e,h,u,t],windows:Array.from(v.windows,box),duplicates:v.duplicates};
}
export type SheetPayload={template:0|1;counts:number[];marks:number[]};
function sheetData(v:SheetPayload):SheetPayload{
  const vector=(a:number[],max:number)=>{
    if(!Array.isArray(a)||a.length!==10)invalid();
    return Array.from(a,x=>Number.isSafeInteger(x)&&x>=0&&x<=max?x:invalid());
  };
  if(!v||(v.template!==0&&v.template!==1))invalid();
  const counts=vector(v.counts,100000),marks=vector(v.marks,256);
  const [expected,found,missing,extra,duplicates]=counts;
  const distinct=expected-missing+extra;
  if(!expected||expected>500||missing>expected||distinct+duplicates>found||(!duplicates&&distinct!==found)||
    counts.slice(4).some(x=>x>distinct)||marks.some(m=>m!==1&&(m&1)))invalid();
  if(extra>counts[9]||counts[5]+counts[6]>distinct+duplicates||counts[8]+counts[9]>distinct+duplicates||
    marks.some(m=>(!(m&4)&&((m&24)===24||(m&192)===192))||((m&2)&&(m&192)!==128)))invalid();
  if(v.template&&(expected!==10||counts[8]!==0||counts[9]!==distinct||
    marks.some(m=>m!==1&&(m===256||(m&2)||!(m&128)))))invalid();
  const other=expected+extra-marks.filter(m=>m!==256).length;
  for(let j=0;j<8;j++){
    const n=marks.filter(m=>m&(1<<j)).length;
    if(n>counts[j+2]||counts[j+2]>n+other)invalid();
  }
  return {template:v.template,counts,marks};
}
function payload(source:string,stamp:string,reference:PlanSource,plans:InteriorPlan[],layouts?:Layout[],volumes?:Volume[],supports?:Support[],evidence?:EvidencePayload[],sheets?:SheetPayload,changes?:ChangesPayload[],links?:ColumnLinkPayload[]){
  if(typeof source!=='string'||source.length>255||!/^[^\\/:*?"<>|\x00-\x1f]+\.dwg$/i.test(source)||
    typeof stamp!=='string'||!/^[0-9a-f]{64}$/.test(stamp))throw new Error(updateDwg);
  if(!Array.isArray(plans)||plans.length<1||plans.length>2||!reference)invalid();
  if(layouts!==undefined&&(!Array.isArray(layouts)||plans.length!==layouts.length||!reference))invalid();
  if(volumes!==undefined&&(!layouts||!Array.isArray(volumes)||volumes.length!==plans.length))invalid();
  if(supports!==undefined&&(!volumes||!Array.isArray(supports)||supports.length!==plans.length))invalid();
  if(evidence!==undefined&&(!supports||!Array.isArray(evidence)||evidence.length!==plans.length))invalid();
  if(sheets!==undefined&&!evidence)invalid();
  const review=sheets===undefined?undefined:sheetData(sheets);
  if(changes!==undefined&&(!review||!Array.isArray(changes)||changes.length!==plans.length))invalid();
  if(links!==undefined&&(!evidence||sheets||changes||!Array.isArray(links)||links.length!==plans.length))invalid();
  const items=plans.map((p,i)=>{
    if(!p||(p.plan!=='A'&&p.plan!=='B')||(plans.length===2&&p.plan!==(i?'B':'A'))||
      !Number.isSafeInteger(p.floor)||p.floor<1||p.floor!==plans[0].floor)invalid();
    const link=links&&supports&&evidence&&layouts?
      checkedLink(columnLink(p.plan,supports[i],evidence[i],layouts[i]),links[i],plans.length===1):undefined;
    return {plan:p.plan,floor:p.floor,outer:ring(p.outer),inner:ring(p.inner),
      room:box(p.room),t:positive(p.t),shell:positive(p.shell),door:gap(p.door),
      stair:box(p.stair),entry:gap(p.entry),roomArea:positive(p.roomArea),
      storageArea:positive(p.storageArea),add:positive(p.add),reference:box(reference.room),
      originalDoor:gap(reference.door),stamp,...(layouts?{coordination:coordinates(layouts[i])}:{}),
      ...(volumes?{volume:spatial(volumes[i])}:{}),...(supports?{support:supportData(supports[i])}:{}),
      ...(evidence?{evidence:evidenceData(evidence[i])}:{}),...(review?{sheets:review}:{}),
      ...(changes?{changes:changesData(changes[i])}:{}),...(link?{link}:{})};
  });
  return {op:'planDwg',source,plans:items};
}

const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function check(x:unknown,requested:ReturnType<typeof payload>):Result{
  if(object(x)&&x.kind==='error'&&typeof x.code==='string'&&Object.hasOwn(messages,x.code))
    throw new Error(messages[x.code]);
  if(!object(x)||x.kind!=='dwg'||!Array.isArray(x.files)||x.files.length!==requested.plans.length)
    throw new Error(unverified);
  const files=x.files.map((f:unknown,i):DwgFile=>{
    const {plan}=requested.plans[i];
    if(!object(f)||f.plan!==plan||f.verified!==true||typeof f.name!=='string'||
      !/^LV-LAB_(?:Plan|Coord|Volume|Support|Evidence|Revision|Changes|Link)_\d{8}_\d{6}_[a-f0-9]{8}_[AB]\.dwg$/.test(f.name)||
      !f.name.startsWith(requested.plans[i].link?'LV-LAB_Link_':requested.plans[i].changes?'LV-LAB_Changes_':requested.plans[i].sheets?'LV-LAB_Revision_':requested.plans[i].evidence?'LV-LAB_Evidence_':requested.plans[i].support?'LV-LAB_Support_':requested.plans[i].volume?'LV-LAB_Volume_':requested.plans[i].coordination?'LV-LAB_Coord_':'LV-LAB_Plan_')||
      !f.name.endsWith('_'+plan+'.dwg')||f.name.toLowerCase()===requested.source.toLowerCase())
      throw new Error(unverified);
    return {plan,name:f.name,verified:true};
  });
  if(files.length===2&&files[0].name.slice(0,-5)!==files[1].name.slice(0,-5))throw new Error(unverified);
  return {kind:'dwg',files};
}

// A write returns exactly one terminal record. Wait for EOF so an interrupted
// transfer or an extra error record can never be shown as a verified save.
async function answer(r:Response){
  if(!r.body||!r.headers.get('Content-Type')?.startsWith('application/x-ndjson'))throw new Error(unverified);
  const reader=r.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader();
  let data='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      data+=value;
      if(data.length>8192)throw new Error(unverified);
    }
    if(!data.endsWith('\n'))throw new Error(unverified);
    return JSON.parse(data) as unknown;
  }catch{throw new Error(unverified);}
  finally{await reader.cancel().catch(()=>{});}
}

let writing=false;
export async function cadPlanDwg(source:string,stamp:string,reference:PlanSource,plans:InteriorPlan[],signal:AbortSignal,layouts?:Layout[],volumes?:Volume[],supports?:Support[],evidence?:EvidencePayload[],sheets?:SheetPayload,changes?:ChangesPayload[],links?:ColumnLinkPayload[]):Promise<Result>{
  signal.throwIfAborted();
  if(writing)throw new Error(messages.busy);
  const job=payload(source,stamp,reference,plans,layouts,volumes,supports,evidence,sheets,changes,links);
  writing=true;
  try{
    const response=await ask('cad',job,signal);
    const result=await answer(response);
    signal.throwIfAborted();
    if(layouts&&object(result)&&result.kind==='error'&&result.code==='invalid')
      throw new Error((links?'06-20':changes?'06-9':sheets?'06-8':evidence?'06-7':supports?'06-6':volumes?'06-5':'06-4')+'를 지원하는 PC 연결 앱과 조정안의 치수·위치를 확인하세요.');
    return check(result,job);
  }catch(e){
    if(e instanceof Error&&['열린 도면과 범위를 확인하세요.','요청 형식을 확인하세요.'].includes(e.message))
      throw new Error(links?'PC 연결 앱을 06-20 지원 버전으로 업데이트하세요.':changes?'PC 연결 앱을 06-9 지원 버전으로 업데이트하세요.':sheets?'PC의 DWG 연결 앱을 06-8 지원 버전으로 업데이트하고 도면을 다시 대조하세요.':updateDwg);
    throw e;
  }finally{writing=false;}
}
