import type {CadScan} from './cad-client';
import type {SheetPayload} from './cad-plan-dwg';
import {auditSheets,defaultSheets,type SheetAudit,type SheetRef} from './cad-sheet-audit';

export function encodeSheets(a:SheetAudit):SheetPayload{
  const flags=new Map<string,number>();
  for(const row of a.rows)flags.set(row.id,(flags.get(row.id)??0)|row.flags);
  return {
    template:a.template?1:0,
    counts:[a.expected,a.found,a.missing,a.extra,a.duplicates,a.addressMismatch,a.addressUnknown,
      a.titleMismatch,a.revisionMismatch,a.revisionUnknown],
    marks:defaultSheets.map(({id})=>flags.get(id)??256)
  };
}
export type SheetBasis={source:string;stamp:string;address:string;
  frame:{name:string;notes?:CadScan['texts']};lower:{name:string;notes:CadScan['texts']}};
type Scan=(name:string,scope:'model',signal:AbortSignal,progress:(n:number,total:number)=>void)=>Promise<CadScan>;
export type SheetCheck={audit:SheetAudit;snapshot:string};
function textKey(notes:CadScan['texts']){
  return JSON.stringify(notes.map(t=>[t.handle,t.layer,t.text,t.position]));
}
// Re-read the same three open drawings before saving. The saved fingerprint
// is required on the file we copy. For the other two, also compare scanned
// entities, since a background document may have no disk fingerprint.
export async function reviewSheets(b:SheetBasis,reference:SheetRef[]|undefined,scan:Scan,signal:AbortSignal,
  progress:(msg:string)=>void,previous?:SheetCheck):Promise<SheetCheck>{
  const names=[b.source,b.frame.name,b.lower.name];
  if(new Set(names.map(s=>s.toLowerCase())).size!==3||!b.frame.notes?.length||!b.lower.notes.length||!b.stamp)
    throw new Error('기본평면·이설 검토도·하부벽 상세도 세 파일을 각각 대조하세요.');
  const scans:CadScan[]=[];
  for(const [i,name] of names.entries()){
    signal.throwIfAborted();
    const label=(i+1)+' / 3  '+name;
    progress(label);
    const d=await scan(name,'model',signal,(n,total)=>progress(label+' · '+n+' / '+total));
    signal.throwIfAborted();
    if(d.name!==name||d.scope!=='model'||d.failed||d.omitted||!d.texts.length)
      throw new Error(name+'의 도면 정보를 온전히 읽지 못했습니다. 다시 대조하세요.');
    if(i===0&&d.stamp!==b.stamp)throw new Error('기본평면의 저장 상태가 바뀌었습니다. 원본을 다시 대조하세요.');
    if(i>0&&textKey(d.texts)!==textKey(i===1?b.frame.notes:b.lower.notes))
      throw new Error(name+'의 문자 또는 위치가 변경됐습니다. '+(i===1?'06-5':'06-6')+'에서 다시 대조하세요.');
    scans.push(d);
  }
  const snapshot=JSON.stringify(scans.map(d=>[d.name,d.stamp,d.units,d.total,d.shapes,d.openPaths,textKey(d.texts)]));
  if(previous&&snapshot!==previous.snapshot)throw new Error('대조 이후 도면의 저장 상태나 형상이 달라졌습니다. 도면목록을 다시 대조하세요.');
  const audit=auditSheets(scans,b.address,reference);
  if(!audit.found)throw new Error('연계 도면의 LV LAB 표제란을 찾지 못했습니다. 문자 위치와 도면번호 형식을 확인하세요.');
  return {audit,snapshot};
}
export function sheetReport(a:SheetAudit,name:string,address:string){
  return [
    ['LV LAB','06-8 도면목록 대조',address,'구조 협의용 · 시공용 사용 금지'],
    ['목록',name,a.template?'기본 목록 · 승인 목록 미연결':'사용자 제공 · 승인 여부 별도 확인'],
    ['기준','표제란','누락','목록 외','중복','현장 상이','현장 미확인','도명 확인','개정 상이','개정 미확인'],
    encodeSheets(a).counts,
    ['도면번호','기준 도면명','추출 도면명','기준 개정','추출 개정','현장','상태','파일','표제란 객체'],
    ...a.rows.map(r=>[r.id,r.expectedTitle,r.title,r.expectedRevision,r.revision,r.address,r.issues.join(' · ')||'입력 목록과 일치',r.file,r.handle])
  ];
}
