import { ask } from './pc-client';
import { extractDrawingLabels } from './drawing-labels';

type CadEntity = {handle:string;layer:string};
type Point = [number, number];
type CadShape = CadEntity & { type:'polyline'|'circle'|'region'|'hatch'|'ellipse';area:number; bounds?:[number,number,number,number];ring?:Point[];circle?:[number,number,number];flat?:boolean };
type CadText = CadEntity & { text:string;position?:Point };
type CadPath = CadEntity & { points:Point[] };
const coord=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e18;
const point=(v:unknown):v is Point=>Array.isArray(v)&&v.length===2&&v.every(coord);
export type CadScan = {
  name:string;scope:'selection'|'model';total:number;units:number|null;shapes:CadShape[];texts:CadText[];
  openPaths?:CadPath[];openPathSkipped?:number;
  stamp?:string;revalidated?:boolean;
  skippedOpen:number;failed:number;omitted:number;readAt:string;
};
export type CadChoice = {value:string;source:string;text:string;details:string[]};
export type CadListing = {active:string;documents:{name:string}[]};
type Job = {op:'list'} | {op:'scan';name:string;scope:CadScan['scope']} | {op:'revisionScan';name:string;scope:'model'};
type Progress = (count:number,total:number)=>void;

const messages: Record<string,string> = {
  offline:'같은 Windows 계정에서 ZYXCAD를 열어 주세요. 연결 프로그램과 CAD를 같은 권한으로 실행하세요.',
  busy:'진행 중인 명령이나 대화상자를 닫고 다시 읽어 주세요.',
  missing:'도면이 닫혔거나 이름이 겹칩니다. 열린 DWG 목록을 다시 불러오세요.',
  empty:'읽을 객체가 없습니다. 모형 공간에 도형이 있는지 확인하세요.',
  selection:'ZYXCAD에서 해당 도면의 모형 탭을 열고 검토할 객체를 미리 선택하세요. 선택을 유지한 채 다시 읽어 주세요.',
  changed:'읽는 동안 도면 또는 선택이 바뀌었습니다. 작업을 잠시 멈추고 다시 읽어 주세요.',
  limit:'한 번에 읽을 수 있는 범위를 넘었습니다. 필요한 객체만 ZYXCAD에서 선택해 주세요.',
  timeout:'CAD 응답이 지연되어 중단했습니다. 진행 중인 명령을 마치고 필요한 객체만 선택해 주세요.',
  read:'도면을 온전히 읽지 못했습니다. ZYXCAD에서 명령을 마치고 다시 시도하세요.',
};
const validName = (s:unknown):s is string => typeof s==='string' && s.length<=260 && !/[/\\:]/.test(s) && /^.+\.dwg$/i.test(s);
const count = (n:unknown,upper=100000):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=upper;
const dict = (o:unknown):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o);
function invalid():never {throw new Error(messages.read);}

function listing(data: Record<string,unknown>):CadListing {
  if(data.kind!=='list'||!Array.isArray(data.documents)||data.documents.length>1000||typeof data.active!=='string')invalid();
  const docs = data.documents.map(d=>dict(d)&&validName(d.name)?{name:d.name}:invalid());
  return {documents:docs,active:docs.some(d=>d.name===data.active)?data.active:''};
}

function result(data:Record<string,unknown>,job:Exclude<Job,{op:'list'}>,expected:number):CadScan {
  const {name,scope,total,units,shapes,texts,skippedOpen,failed,omitted,readAt}=data;
  if(data.kind!=='result'||name!==job.name||scope!==job.scope||!count(total)||total!==expected||
    !(units===null||count(units,65535))||!count(skippedOpen,total)||!count(failed,total)||!count(omitted)||
    !Array.isArray(shapes)||shapes.length>10000||!Array.isArray(texts)||texts.length>6000||
    shapes.length+texts.length>total||typeof readAt!=='string'||!Number.isFinite(Date.parse(readAt)))invalid();
  const handles = new Set<string>();
  function entity(o:Record<string,unknown>) {
    if(typeof o.handle!=='string'||!/^[a-f\d]{1,32}$/i.test(o.handle)||typeof o.layer!=='string'||o.layer.length>255)invalid();
    const handle=o.handle.toUpperCase();
    if(handles.has(handle)) throw new Error(messages.changed);
    handles.add(handle);
    return {handle,layer:o.layer};
  }
  const areas = shapes.map((s:unknown):CadShape=>{
    if(!dict(s)||typeof s.area!=='number'||!Number.isFinite(s.area)||s.area<=0||
      (s.type!=='polyline'&&s.type!=='circle'&&s.type!=='region'&&s.type!=='hatch'&&s.type!=='ellipse'))invalid();
    const shape:CadShape={...entity(s),type:s.type,area:s.area};
    const box=s.bounds;
    if(Array.isArray(box)&&box.length===4&&box.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e18)
      &&box[0]<box[2]&&box[1]<box[3]) shape.bounds=[box[0],box[1],box[2],box[3]];
    const {ring,circle}=s;
    if(shape.bounds && shape.type==='hatch' && s.flat===true)shape.flat=true;
    if(shape.bounds && shape.type==='polyline' && Array.isArray(ring) && ring.length>=3 && ring.length<=48 && ring.every(point))shape.ring=ring;
    if(shape.bounds && shape.type==='circle' && Array.isArray(circle) && circle.length===3 && circle.every(coord) && circle[2]>0)
      shape.circle=[circle[0],circle[1],circle[2]];
    return shape;
  });
  const labels=texts.map((t:unknown):CadText=>{
    if(!dict(t)||typeof t.text!=='string'||t.text.length>512)invalid();
    return {...entity(t),text:t.text,position:point(t.position)?t.position:undefined};
  });
  const scan:CadScan={name,scope:job.scope,total,units,shapes:areas,texts:labels,skippedOpen,failed,omitted,readAt};
  if(data.revalidated===true){
    if(job.scope!=='model'||!data.stamp||failed||omitted||(data.revalidationReason!=='seed'&&data.revalidationReason!=='dbmod'))invalid();
    scan.revalidated=true;
  }else if(data.revalidated!=null&&data.revalidated!==false)invalid();
  if(data.stamp!=null){
    if(typeof data.stamp!=='string'||!/^[a-f0-9]{64}$/.test(data.stamp))invalid();
    scan.stamp=data.stamp;
  }
  // Old connectors provide no evidence about open wall lines. An empty
  // array from a new connector means it found no supported linework.
  const {openPaths,openPathSkipped}=data;
  const revision=job.op==='revisionScan';
  if(revision&&(openPaths===undefined||openPathSkipped===undefined))invalid();
  if(openPaths!==undefined){
    if(!Array.isArray(openPaths)||openPaths.length>(revision?24000:3500)||shapes.length+texts.length+openPaths.length>total||
      (openPathSkipped!==undefined&&(!count(openPathSkipped,total)||openPathSkipped>omitted)))invalid();
    let vertices=0;
    scan.openPaths=openPaths.map((v:unknown):CadPath=>{
      if(!dict(v)||!Array.isArray(v.points)||v.points.length<2||v.points.length>96||!v.points.every(point))invalid();
      vertices+=v.points.length;
      const id=entity(v);
      if(vertices>(revision?120000:16000)||!id.layer.trim()||/[\x00-\x1f]/.test(id.layer))invalid();
      const points=v.points;
      if(points.some(([x,y],i)=>i>0&&x===points[i-1][0]&&y===points[i-1][1]))invalid();
      return {...id,points};
    });
    scan.openPathSkipped=openPathSkipped;
  }else if(openPathSkipped!==undefined)invalid();
  return scan;
}

async function request(job:Job,signal:AbortSignal,progress?:Progress) {
  const response=await ask('cad',job,signal);
  if(!response.body||!response.headers.get('Content-Type')?.startsWith('application/x-ndjson'))invalid();
  const reader=response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader();
  let pending='',size=0,total=-1,done=0;
  let final:Record<string,unknown>|undefined;
  try{
    while(true){
      const part=await reader.read();
      if(part.done) break;
      size+=part.value.length;
      if(size>24*1024*1024) invalid();
      pending+=part.value;
      const lines=pending.split('\n');
      pending=lines.pop()??'';
      for(const line of lines){
        let d:unknown;
        try {d=JSON.parse(line);} catch {invalid();}
        if(final||!dict(d))invalid();
        if(d.kind==='error'&&d.code==='changed'&&typeof d.reason==='string'){
          const hints:Record<string,string>={
            count:'도면의 객체 수가 달라졌습니다.',units:'도면 단위가 바뀌었습니다.',name:'대상 도면이 바뀌었습니다.',
            selection:'선택 객체가 바뀌었습니다.',saved:'저장 상태가 바뀌었습니다.',source:'파일 또는 활성 도면이 바뀌었습니다.',
            identity:'객체 순서나 고유번호가 달라졌습니다.',data:'두 번 읽은 도형·문자 정보가 다릅니다.',
            incomplete:'재대조에 필요한 객체를 모두 읽지 못했습니다.',seed:'객체 번호가 변경됐습니다.',dbmod:'CAD 수정 상태가 달라졌습니다.'
          };
          if(Object.hasOwn(hints,d.reason))throw new Error(hints[d.reason]+' 명령을 마친 뒤 대상 도면을 다시 대조하세요.');
        }
        if(d.kind==='error')throw new Error(typeof d.code==='string'&&Object.hasOwn(messages,d.code)?messages[d.code]:messages.read);
        if(d.kind==='begin'&&job.op!=='list'&&total<0&&d.name===job.name&&count(d.total)){
          total=d.total;progress?.(0,total);
        }else if(d.kind==='progress'&&total>=0&&count(d.processed,total)&&d.processed>=done){
          done=d.processed;progress?.(done,total);
        }else if(d.kind==='result'||d.kind==='list')final=d;
        else invalid();
      }
    }
    signal.throwIfAborted();
    if(!final||pending.trim())invalid();
    return job.op==='list'?listing(final):result(final,job,total);
  } finally {await reader.cancel().catch(()=>{});}
}

export async function cadDocuments(signal:AbortSignal):Promise<CadListing> {
  return await request({op:'list'},signal) as CadListing;
}
export async function cadScan(name:string,scope:CadScan['scope'],signal:AbortSignal,progress:Progress):Promise<CadScan> {
  if(!validName(name))invalid();
  return await request({op:'scan',name,scope},signal,progress) as CadScan;
}
export async function cadRevisionScan(name:string,signal:AbortSignal,progress?:Progress):Promise<CadScan> {
  if(!validName(name))invalid();
  return await request({op:'revisionScan',name,scope:'model'},signal,progress) as CadScan;
}

export function cadLabels(scan:CadScan) {
  const labels=extractDrawingLabels(scan.texts.map(t=>({
    source:'레이어 '+t.layer+' · #'+t.handle,
    text:t.text.replace(/\\U\+([\da-f]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
      .replace(/\\S2\^\s*;/g,'²').replace(/\\[AaCcFfHhQqTtWwp][^;\\]{0,255};/g,'')
      .replace(/\\[PX~]/g,' ').replace(/[{}]/g,''),
  })));
  const time=new Date(scan.readAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
  labels.notes.push('ZYXCAD · '+time+' KST · '+(scan.scope==='model'?'모형 공간':'선택 객체')+' '+scan.total.toLocaleString('ko-KR')+'개 기준. 도면을 수정한 뒤에는 다시 읽으세요.');
  if(scan.failed||scan.omitted)labels.notes.push('읽기 실패 '+scan.failed+'건 · 한도 등으로 제외 '+scan.omitted+'건. 원문에서 확인하세요.');
  return labels;
}
