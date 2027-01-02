import type {CadListing,CadScan,cadScan} from './cad-client';
import {readChangeRevision} from './cad-change-revision';

const format='06-9 수정 DWG의 모형 탭에서 LVSYNC를 다시 실행하세요.';
function check(value:unknown,message:string):asserts value{
  if(!value)throw new Error(message+' '+format);
}
const key=(name:string)=>name.toUpperCase();
// File names only suggest which panel to open. The selected reader always
// checks the actual LVSYNC marker and model, including for renamed drawings.
export function isRevisionFile(name:string){
  return /^(?:LV-LAB_Changes_|LV610_TEST_).+_[AB]\.dwg$/i.test(name);
}
// Select an intact pair only. Never infer an alternative from WCS geometry
// or mix two partial sets when a drawing has been closed.
export function preferredLispFiles({active,documents}:CadListing):[string,string]{
  const names=new Map(documents.map(({name})=>[key(name),name]));
  const pairs=documents.flatMap(({name})=>{
    const m=/^(?:LV-LAB_Changes_(\d{8}_\d{6}_[0-9a-f]{8})|LV610_TEST_([\w-]+))_A\.dwg$/i.exec(name);
    const b=m&&names.get(key(name.slice(0,-5)+'B.dwg'));
    return m&&b?[{a:name,b,stamp:(m[1]||m[2]).replace(/[-_]/g,'')}]:[];
  });
  const latest=pairs.sort((a,b)=>b.stamp.localeCompare(a.stamp,'en',{numeric:true}));
  const pair=latest.find(p=>p.a===active||p.b===active)??latest[0];
  return pair?[pair.a,pair.b]:[names.get(key(active))??'',''];
}

// LVSYNC writes a compact versioned TEXT record. Geometry is still
// independently measured before accepting any quantity from the drawing.
export function readLispSync(scan:CadScan){
  check(scan.scope==='model'&&scan.units===4&&!scan.failed&&!scan.omitted&&!scan.openPathSkipped,'전체 모형과 mm 단위를 확인하세요.');
  const markers=scan.texts.filter(t=>key(t.layer)==='LV610-SYNC');
  if(!markers.length&&scan.texts.some(t=>key(t.layer)==='LV611-SYNC'))
    throw new Error('06-11 표식이 있습니다. 일반 설계 DWG 모드에서 이 도면을 대조하세요.');
  check(markers.length===1,markers.length?'LVSYNC 표식이 중복됐습니다.':'LVSYNC 표식이 없습니다.');
  const parts=markers[0].text.split('|');
  check(parts.length===8&&parts[0]==='LV610'&&parts[1]==='1','LVSYNC 형식 또는 버전이 다릅니다.');
  const values=parts.slice(2,7);
  check(values.every(s=>/^(?:\d{1,10}(?:\.\d{1,6})?|\.\d{1,6})$/.test(s))&&
    /^\d{1,20}(?:\.\d{1,16})?$/.test(parts[7]),'LVSYNC 숫자 형식이 올바르지 않습니다.');
  const [storage,room,windows,width,doors]=values.map(Number);
  const v=readChangeRevision(scan);
  check(v.stage==='06-9','06-10은 06-9 변경 표시 도면을 지원합니다.');
  const mm=v.windows.reduce((sum,w)=>sum+Math.round(Math.max(w.x1-w.x0,w.y1-w.y0)*1e6),0)/1000;
  // readChangeRevision has validated the two jamb gaps in the WC and stair walls.
  const gaps=[v.entry,v.door].filter(gap=>gap.width>0).length;
  check(Math.abs(v.storageArea-storage)<=.0000011&&Math.abs(v.roomArea-room)<=.0000011&&
    windows===v.windows.length&&Math.abs(width-mm)<=.00101&&doors===gaps,
    '리습 수량과 현재 DWG의 면적 또는 창호 수량이 일치하지 않습니다.');
  return {name:scan.name,readAt:scan.readAt,token:parts[7],handle:markers[0].handle,
    floor:v.floor,plan:v.plan,storageArea:v.storageArea,roomArea:v.roomArea,windows:v.windows.length,
    width:mm,doors:gaps,duplicates:v.duplicates};
}
export type LispSummary=ReturnType<typeof readLispSync>;

// Compare only the source entities carried over from the original DWG.
// Changes to the generated sheets and the LISP overlays are expected.
function background(scan:CadScan){
  return JSON.stringify([scan.shapes,scan.openPaths??[],scan.texts].map(rows=>
    rows.filter(r=>!/^LV6(?:[3-9]|10)-/i.test(r.layer))));
}
export async function readLispModel(name:string,scan:typeof cadScan,signal:AbortSignal,progress:(message:string)=>void){
  signal.throwIfAborted();
  progress(name+' · 모형을 읽는 중입니다.');
  const drawing=await scan(name,'model',signal,(n,total)=>progress(name+' · '+n+' / '+total));
  signal.throwIfAborted();
  if(drawing.name!==name)throw new Error('선택한 도면과 응답이 다릅니다. 목록을 다시 불러오세요.');
  return drawing;
}
export async function readLispFiles(names:string[],scan:typeof cadScan,signal:AbortSignal,progress:(message:string)=>void){
  if(!names.length||names.length>2||names.some(n=>!n)||new Set(names.map(key)).size!==names.length)
    throw new Error('서로 다른 DWG 한 개 또는 두 개를 선택하세요.');
  const items:LispSummary[]=[];
  let source='';
  for(const name of names){
    const drawing=await readLispModel(name,scan,signal,progress);
    const item=readLispSync(drawing);
    if(items.length){
      if(item.plan===items[0].plan||item.floor!==items[0].floor||background(drawing)!==source)
        throw new Error('같은 기본평면과 층에서 만든 A안과 B안을 선택하세요. 한 도면만 대조하려면 두 번째 선택을 비우세요.');
    }else if(names.length>1)source=background(drawing);
    items.push(item);
  }
  return items.sort((a,b)=>a.plan.localeCompare(b.plan));
}

export function lispCsv(items:LispSummary[]){
  const rows=[
    ['대조 시각','파일명','층','안','창고(㎡)','화장실(㎡)','외창(개소)','외창 폭 합계(mm)','출입문 개구부(개소)','중복 창틀 제외(개)','LVSYNC 객체','갱신 번호'],
    ...items.map(t=>[t.readAt,t.name,t.floor,t.plan,t.storageArea,t.roomArea,t.windows,t.width,t.doors,t.duplicates,'#'+t.handle,t.token])
  ];
  return '\uFEFF'+rows.map(row=>row.map(v=>{
    if(typeof v==='number')return String(v);
    const safe=/^[\s\u0000-\u001f]*[=+\-@]/.test(v)?"'"+v:v;
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
