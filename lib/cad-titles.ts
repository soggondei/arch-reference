import type {CadScan} from './cad-client';
import {titleFields,type TitleFields} from './cad-title-fields';
import {ask} from './pc-client';

export type {TitleFields};
export type TitleSet={base:string;template:string;sheets:TitleFields[];warnings:string[]};
type Box=TitleFields['bounds'];
type Source={name:string;stamp:string;total:number;bounds:Box};
type Anchor=Pick<TitleFields,'handle'|'x'|'y'|'bounds'>;
type Label=Omit<Anchor,'bounds'>;
type Job={source:Source;template:Source;anchors:Map<string,Anchor>;labels:Label[];captions:Label[];notes:Label[]};
const jobs=new WeakMap<TitleSet,Job>();
const coord=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=1e8;
const validBox=(b:Box)=>b.every(coord)&&b[0]<b[2]&&b[1]<b[3];
const refresh='원본과 표준 도곽을 저장하고 표제란을 다시 인식하세요.';
const sheetNumbers=new Intl.Collator('ko',{numeric:true,sensitivity:'base'});
export const sheetOrder=(a:TitleFields,b:TitleFields)=>sheetNumbers.compare(a.number,b.number);

// Match TitleDrawing.Draw's A3 viewport. SVG coordinates use the top left of the page.
export function plotWindow({bounds:[x0,y0,x1,y1],scale}:TitleFields){
  const modelWidth=x1-x0,modelHeight=y1-y0;
  const minimum=Math.max(modelWidth/392,modelHeight/241);
  const denominator=scale==='NTS'?minimum:typeof scale==='string'&&/^1:[1-9]\d{0,3}(?:\.\d{1,3})?$/.test(scale)?Number(scale.slice(2)):0;
  const valid=denominator>0&&(scale==='NTS'||denominator<=2000);
  const width=valid?modelWidth/denominator:0,height=valid?modelHeight/denominator:0;
  return {modelWidth,modelHeight,minimum,valid,width,height,x:213.5-width/2,y:297-158-height/2,
    fits:valid&&width<=392+1e-6&&height<=241+1e-6};
}

function modelBounds(scan:CadScan):Box{
  const bounds:Box=[Infinity,Infinity,-Infinity,-Infinity];
  function add(x:number,y:number){
    bounds[0]=Math.min(x,bounds[0]);bounds[1]=Math.min(y,bounds[1]);
    bounds[2]=Math.max(x,bounds[2]);bounds[3]=Math.max(y,bounds[3]);
  }
  for(const e of scan.shapes){
    if(e.bounds){add(e.bounds[0],e.bounds[1]);add(e.bounds[2],e.bounds[3]);}
    else if(e.ring)for(const p of e.ring)add(...p);
    else if(e.circle)add(e.circle[0],e.circle[1]);
  }
  for(const path of scan.openPaths??[])for(const p of path.points)add(...p);
  for(const t of scan.texts)if(t.position)add(...t.position);
  return bounds;
}
function file(scan:CadScan,bounds:Box):Source{
  const {name,stamp,total}=scan;
  if(scan.scope!=='model'||scan.units!==4)throw new Error('두 DWG의 모형 공간과 도면 단위(mm)를 확인하세요.');
  if(!/^.+\.dwg$/i.test(name)||name.length>255||/[<>:"/\\|?*]/.test(name)||Array.from(name).some(c=>c.charCodeAt(0)<32)||
    /^LV-LAB_Sheet_/i.test(name))throw new Error('도곽 적용 사본을 제외하고 이름이 서로 다른 DWG를 선택하세요.');
  if(!stamp||!/^[0-9a-f]{64}$/.test(stamp))throw new Error(refresh);
  if(!Number.isInteger(total)||total<1||total>100000||!validBox(bounds))throw new Error('모형 공간의 객체 수와 도면 범위를 확인하세요.');
  return {name,stamp,total,bounds};
}

export function prepareTitles(base:CadScan,template:CadScan):TitleSet{
  if(base.name.toUpperCase()===template.name.toUpperCase())throw new Error('서로 다른 원본과 표준 도곽을 선택하세요.');
  if(template.total!==1||template.shapes.length||template.texts.length||template.openPaths?.length||template.failed||template.omitted)
    throw new Error('단일 블록으로 구성된 LV LAB A3 표준 도곽 DWG를 선택하세요.');
  const source=file(base,modelBounds(base)),frame=file(template,[0,0,420,297]);
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const {sheets,warnings}=titleFields(base,today);
  if(base.omitted||base.failed||base.openPathSkipped)
    warnings.unshift('원본에서 읽기 실패 '+base.failed+'개, 제외 '+base.omitted+'개, 생략된 경로 '+(base.openPathSkipped??0)+'개가 있습니다. 도면별 범위와 표기를 확인하세요.');
  const report={base:source.name,template:frame.name,sheets:[...sheets].sort(sheetOrder),warnings};
  // Store only the original anchors. An edited table must never set crop geometry or a file path.
  const anchors=new Map<string,Anchor>();
  for(const {handle,x,y,bounds} of sheets){
    if(anchors.has(handle.toUpperCase()))throw new Error('원본 객체 번호가 중복됩니다. '+refresh);
    anchors.set(handle.toUpperCase(),{handle,x,y,bounds:[...bounds]});
  }
  const labels:Label[]=[],captions:Label[]=[],notes:Label[]=[];
  for(const {handle,text,position} of base.texts){
    if(!position||!position.every(coord)||typeof handle!=='string'||!/^[a-f\d]{1,16}$/i.test(handle))continue;
    const item={handle,x:position[0],y:position[1]};
    notes.push(item);
    if(/[가-힣]/.test(text))labels.push(item);
    if(/^SCALE\s*[:=]?\s*1\s*[:/]\s*\d{1,4}(?:\.\d{1,3})?$/i.test(text.trim()))captions.push(item);
  }
  jobs.set(report,{source,template:frame,anchors,labels,captions,notes});
  return report;
}

function handlesWithin(labels:Label[],selection:Anchor[],max:number){
  const handles=new Map<string,string>();
  for(const {handle,x,y} of labels){
    const key=handle.toUpperCase();
    if(!handles.has(key)&&selection.some(({bounds:b})=>x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3]))handles.set(key,handle);
    if(handles.size===max)break;
  }
  return [...handles.values()];
}
export function scaleCaptions(set:TitleSet,selection:TitleFields[]){
  const job=jobs.get(set);
  return job?handlesWithin(job.captions,selection,24):[];
}
function noteError(count:number){
  if(!count)return '선택한 출력 영역에서 검토할 문자를 찾지 못했습니다.';
  return count>1400?'한 번에 검토할 수 있는 문자 1,400개를 넘었습니다. 도면을 나눠 선택하세요.':'';
}
export function preflightInfo(set:TitleSet,selection:TitleFields[]){
  const job=jobs.get(set);
  const count=job?handlesWithin(job.notes,selection,Infinity).length:0;
  return {count,issue:noteError(count)};
}

function matches(row:TitleFields,a:Anchor|undefined,bounds:Box):a is Anchor{
  return !!a&&a.handle===row.handle&&/^[A-Fa-f0-9]{1,16}$/.test(a.handle)&&
    coord(a.x)&&coord(a.y)&&a.x===row.x&&a.y===row.y&&
    a.x>=bounds[0]-1&&a.x<=bounds[2]+1&&a.y>=bounds[1]-1&&a.y<=bounds[3]+1&&
    validBox(a.bounds)&&Array.isArray(row.bounds)&&row.bounds.length===4&&a.bounds.every((v,i)=>row.bounds[i]===v)&&
    [0,1].every(i=>a.bounds[i]>=bounds[i]-15000&&a.bounds[i+2]<=bounds[i+2]+15000&&
      a.bounds[i]<bounds[i+2]&&a.bounds[i+2]>bounds[i]);
}
const label=(s:string,max:number)=>typeof s==='string'&&s.length<=max&&s.trim()===s&&/[A-Za-z0-9가-힣]/.test(s)&&
  /^[A-Za-z0-9가-힣ㄱ-ㅎㅏ-ㅣ .,_()[\]+&/#'·ㆍ–—~-]+$/.test(s);
function dateValid(s:string){
  if(typeof s!=='string'||!/^(\d{4})-\d{2}-\d{2}$/.test(s)||s.startsWith('0000'))return false;
  const value=Date.parse(s);
  return Number.isFinite(value)&&new Date(value).toISOString().slice(0,10)===s;
}
export function checkTitles(set:TitleSet,selection:TitleFields[]):string[]{
  const job=jobs.get(set);
  if(!job||set.base!==job.source.name||set.template!==job.template.name)return [refresh];
  if(!Array.isArray(selection)||!selection.length||selection.length>12)return ['도곽을 적용할 도면을 1~12장 선택하세요.'];
  const problems=new Set<string>(),numbers=new Set<string>(),anchors:Anchor[]=[];
  for(const [i,row] of selection.entries()){
    if(!row||typeof row.handle!=='string')return [refresh];
    const a=job.anchors.get(row.handle.toUpperCase());
    if(!matches(row,a,job.source.bounds))return ['도면 위치가 인식한 원본과 다릅니다. '+refresh];
    const b=a.bounds;
    if(anchors.some(p=>p.handle===a.handle||p.bounds[0]<b[2]&&p.bounds[2]>b[0]&&p.bounds[1]<b[3]&&p.bounds[3]>b[1]))
      problems.add('중복되거나 영역이 겹치는 도면은 함께 적용할 수 없습니다.');
    anchors.push(a);
    if(typeof row.number!=='string'||!/^[A-Za-z0-9가-힣._-]{1,24}$/.test(row.number)){
      problems.add('선택한 '+(i+1)+'번째 도면번호는 한글, 영문, 숫자, 점, 밑줄, 붙임표로 1~24자까지 입력하세요.');
    }else{
      const key=row.number.toUpperCase();
      if(numbers.has(key))problems.add('중복 도면번호 '+row.number+'을 확인하세요.');
      numbers.add(key);
    }
    if(!label(row.project,80))problems.add('프로젝트명은 앞뒤 공백과 특수문자를 확인하고 1~80자로 입력하세요.');
    if(!label(row.title,60))problems.add('선택한 '+(i+1)+'번째 도면명의 앞뒤 공백과 특수문자를 확인하고 1~60자로 입력하세요.');
    if(!dateValid(row.date))problems.add('작성일을 연도 4자리와 월·일 2자리로 정확히 입력하세요.');
    if(typeof row.revision!=='string'||!/^[A-Za-z0-9._-]{1,12}$/.test(row.revision))
      problems.add('개정번호는 영문, 숫자, 점, 밑줄, 붙임표로 1~12자까지 입력하세요.');
    const {minimum,valid,fits}=plotWindow(row);
    if(!valid){
      problems.add('축척은 1:1~1:2000 범위 또는 NTS로 입력하세요.');continue;
    }
    if(!fits)
      problems.add('선택한 '+(i+1)+'번째 도면이 A3 도곽을 벗어납니다. '+
        (minimum<=2000?'축척 분모를 '+Math.ceil(minimum)+' 이상으로 조정하거나 NTS를 선택하세요.':'NTS를 선택하거나 원본 범위를 확인하세요.'));
  }
  return [...problems];
}

const errors:Record<string,string>={
  invalid:'표제란과 06-19 PC 연결 프로그램 버전을 확인하세요.',
  review:'주석 검토와 재배치를 마치지 못했습니다. 원본의 문자와 지시선 위치를 확인하세요.',
  stale:'파일 또는 저장 상태가 변경됐습니다. '+refresh,
  offline:'ZYXCAD와 PC 연결 프로그램을 확인하세요.',
  missing:'원본과 표준 도곽을 모두 열고 다시 인식하세요.',
  busy:'진행 중인 ZYXCAD 명령을 마친 뒤 다시 시도하세요.',
  anchor:'원본 도면번호 객체와 위치가 다릅니다. '+refresh,
  template:'LV LAB A3 표준 도곽 블록과 삽입 위치를 확인하세요.',
  fit:'도곽 안에 배치할 수 없습니다. 축척과 표제란 글자 길이를 확인하세요.',
  write:'DWG 사본을 만들지 못했습니다. ZYXCAD 명령 상태와 저장 폴더를 확인하세요.',
  media:'A3 가로 용지를 사용할 수 없습니다. ZYXCAD의 PDF 플로터와 용지 설정을 확인하세요.',
  plot:'ZYXCAD에서 도면을 PDF로 출력하지 못했습니다. PDF 플로터와 배치 탭을 확인하세요.',
  merge:'출력한 도면을 한 PDF로 합치지 못했습니다. 저장 폴더와 페이지 수를 확인하세요.',
  partial:'작업 중 도면 상태가 바뀌었습니다. 다시 실행하기 전에 저장 폴더에서 사본을 확인하세요.',
  verify:'사본을 다시 열어 표제란을 검증하지 못했습니다. ZYXCAD에서 사본을 확인하세요.',
  timeout:'ZYXCAD 응답이 지연됐습니다. 다시 실행하기 전에 사본 저장 폴더를 확인하세요.',
};
const invalid='도곽 적용 결과와 선택한 도면이 일치하지 않습니다. ZYXCAD에서 사본을 확인하세요.';
const measures=['checked','before','after','moved','keys','text','dimension','leader','clip'] as const;
export type AnnotationReview={number:string}&Record<typeof measures[number],number>;
type TitleResult={name:string;verified:true;count:number;pdf?:string;pages?:number;review?:AnnotationReview[]};
function readReview(data:unknown,numbers:string[]):AnnotationReview[]{
  if(!Array.isArray(data)||data.length!==numbers.length||data.some((row,i)=>
    !row||row.number!==numbers[i]||measures.some(k=>!Number.isSafeInteger(row[k])||row[k]<0)||
    row.before>row.checked||row.after>row.before||row.moved>row.before||row.keys>row.moved||
    Math.max(row.text,row.dimension,row.leader,row.clip)>row.before))
    throw new Error('주석 검토 결과의 도면 순서나 집계가 맞지 않습니다. 저장한 사본을 확인하세요.');
  return data.map(({number,checked,before,after,moved,keys,text,dimension,leader,clip})=>
    ({number,checked,before,after,moved,keys,text,dimension,leader,clip}));
}
let writing=false;
export async function writeTitles(set:TitleSet,selection:TitleFields[],useKorean=false,pdf=false,preflight=false):Promise<TitleResult>{
  if(preflight&&!pdf)throw new Error('자동 검토와 재배치는 A3 PDF 출력과 함께 실행하세요.');
  const issues=checkTitles(set,selection);
  if(issues.length)throw new Error(issues.join(' '));
  if(writing)throw new Error('다른 도곽 사본을 저장하고 있습니다.');
  const {source,template,anchors,labels,captions,notes}=jobs.get(set)!;
  const numbers=selection.map(row=>row.number);
  const selected=selection.map(row=>anchors.get(row.handle.toUpperCase())!);
  const sheets=selection.map((row,i)=>{
    const a=selected[i];
    return [row.number,row.title,row.project,row.scale,row.date,row.revision,a.handle,a.x,a.y,...a.bounds];
  });
  const plan:Source&{sheets:typeof sheets;korean?:string[];captions?:string[];notes?:string[]}={...source,sheets};
  if(useKorean===true)plan.korean=handlesWithin(labels,selected,512);
  const scales=handlesWithin(captions,selected,24);
  if(scales.length)plan.captions=scales;
  if(preflight){
    plan.notes=handlesWithin(notes,selected,1401);
    const issue=noteError(plan.notes.length);
    if(issue)throw new Error(issue);
  }
  const command={op:preflight?'preflightDwg':pdf?'plotDwg':'titleDwg',source:source.name,plans:[plan,template]};
  if(new TextEncoder().encode(JSON.stringify(command)).length>(preflight?64:32)*1024)throw new Error('적용할 도면을 나눠 선택하세요.');
  writing=true;
  try{
    const r=await ask('cad',command,new AbortController().signal);
    if(!r.body||r.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-ndjson')throw new Error(invalid);
    const text=await r.text();
    if(new TextEncoder().encode(text).length>(preflight?12:4)*1024||!/^[^\r\n]+\r?\n$/.test(text))throw new Error(invalid);
    let v;
    try{v=JSON.parse(text);}catch{throw new Error(invalid);}
    if(v?.kind==='error'&&typeof v.code==='string'&&Object.hasOwn(errors,v.code))throw new Error(errors[v.code]);
    if(v?.kind!==(preflight?'preflight':pdf?'plot':'titles')||v.source!==source.name||v.template!==template.name||v.verified!==true||v.count!==sheets.length||
      typeof v.name!=='string'||!/^LV-LAB_Sheet_\d{8}_\d{6}_[a-f\d]{8}\.dwg$/.test(v.name))throw new Error(invalid);
    if(pdf){
      if(v.pdf!==v.name.slice(0,-4)+'.pdf'||v.pages!==sheets.length)
        throw new Error('PDF 파일명이나 쪽수가 DWG 사본과 일치하지 않습니다. 출력 폴더를 확인하세요.');
      const result:TitleResult={name:v.name,count:v.count,verified:true,pdf:v.pdf,pages:v.pages};
      if(preflight)result.review=readReview(v.review,numbers);
      return result;
    }
    return {name:v.name,count:v.count,verified:true};
  }finally{writing=false;}
}
