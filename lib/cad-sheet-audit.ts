import type {CadScan} from './cad-client';

export type SheetSource=Pick<CadScan,'name'|'texts'>;
export type SheetRef={id:string;title:string;revision:string};
export type SheetRow=SheetRef & {
  file:string;handle:string;address:string;expectedTitle:string;expectedRevision:string;flags:number;issues:string[];
};
export type SheetAudit={
  template:boolean;expected:number;found:number;missing:number;extra:number;duplicates:number;
  addressMismatch:number;addressUnknown:number;titleMismatch:number;revisionUnknown:number;revisionMismatch:number;
  rows:SheetRow[];
};
export const sheetFields=['도면번호','도면명','개정번호'];
// Workflow coverage only. The template supplies neither issued titles nor approved revisions.
export const defaultSheets:SheetRef[]=['101','102','103','104','105','203','204','205','206','207']
  .map(n=>({id:'A-'+n,title:'',revision:''}));

const clean=(s:string)=>s.normalize('NFKC').replace(/[−‐‑‒–—]/g,'-').replace(/\s+/g,' ').trim();
function number(s:string){
  const m=/^([A-Z]{1,3})\s*-?\s*(\d{3,4}[A-Z]?)$/i.exec(clean(s));
  return m&&!/^REV$/i.test(m[1])?(m[1]+'-'+m[2]).toUpperCase():'';
}
function revision(s:string,requiredPrefix=false){
  const t=clean(s).toUpperCase();
  const prefix=/^(?:REV(?:ISION)?|개정\s*(?:번호|차수)?|R(?=\s*[.-]?\s*\d))\s*[.:#-]?\s*/;
  if(requiredPrefix&&!prefix.test(t))return '';
  const value=t.replace(prefix,'');
  return /^(?:[A-Z]?\d{1,4}|[A-Z])$/.test(value)?value:'';
}
const key=(s:string)=>s.toUpperCase().replace(/^0+(?=\d)/,'');
function problem(row:number):never{
  throw new Error(row+'행의 도면번호·도면명·개정번호를 확인하세요. 도면번호는 중복 없이 A-101 형식으로 입력하세요.');
}
// One record per line. Do not infer a missing title or revision from another record.
function columns(line:string,row:number){
  if(line.length>1024)problem(row);
  const values:string[]=[];
  const cell=/(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  for(;;){
    const m=cell.exec(line);
    if(!m||values.length===3)problem(row);
    values.push((m[1]??m[2]).replaceAll('""','"').trim());
    if(!m[3])return values;
  }
}
export function parseSheetCsv(text:string):SheetRef[]{
  if(!text||text.length>1000000||text.includes('\ufffd')||text.includes('\0'))
    throw new Error('도면목록을 UTF-8 CSV로 저장해 주세요.');
  const lines=text.replace(/^\ufeff/,'').trimEnd().split(/\r\n?|\n/);
  if(lines.length<2||lines.length>501)throw new Error('도면목록은 머리글 아래 1~500행으로 작성하세요.');
  const header=columns(lines[0],1);
  if(header.length!==3||!sheetFields.every((v,i)=>header[i]===v))throw new Error('도면목록 머리글은 '+sheetFields.join(',')+' 순서로 입력하세요.');
  const ids=new Set<string>();
  return lines.slice(1).map((line,i)=>{
    const fields=columns(line,i+2);
    if(fields.length!==3)problem(i+2);
    const id=number(fields[0]),title=clean(fields[1]),rev=revision(fields[2]);
    if(!id||ids.has(id)||!title||title.length>256||/^[=+@-]/.test(title)||(fields[2]&&!rev))problem(i+2);
    ids.add(id);
    return {id,title,revision:rev};
  });
}

type Cell=SheetSource['texts'][number];
type Located=Cell & {position:[number,number]};
type Found=SheetRef & {file:string;handle:string;address:string};
const located=(c:Cell):c is Located=>!!c.position&&c.position.every(Number.isFinite);
function lot(s:string){
  const parts=Array.from(clean(s).matchAll(/([가-힣]{1,22}(?:동(?:\s*\d{1,2}\s*가)?|리|가))\s*(산\s*)?(\d{1,5})(?:\s*-\s*(\d{1,5}))?(?!\d|\s*-\s*\d)/g));
  if(parts.length!==1)return '';
  const [,name,mountain,main,sub]=parts[0];
  return name.replace(/\s/g,'')+' '+(mountain?'산':'')+Number(main)+(Number(sub)?'-'+Number(sub):'');
}
const header=/^(?:LV\s*LAB\s*ARCHITECTS\b|현장명\s*[:|]|대지위치\s*[:|])/i;
function extract(source:SheetSource):Found[]{
  const cells=source.texts.filter(located);
  const headers=cells.filter(t=>header.test(clean(t.text)));
  const ids=cells.filter(t=>number(t.text));
  if(headers.length>500||ids.length>2000)throw new Error('표제란 후보가 많습니다. 도면을 나누어 대조하세요.');
  const found=new Map<Located,Found>();
  for(const h of headers){
    // In the LV LAB sheet the title is vertically below the project, the ID
    // is on the right of the title. Normalize offsets to the individual frame
    // width so a detail at a different plot scale stays on its own sheet.
    const [x,y]=h.position;
    const candidates=ids.filter(({position:[u,v]})=>u>x&&y-v>(u-x)*.035&&y-v<(u-x)*.07);
    if(!candidates.length)continue;
    const marked=candidates.filter(t=>t.layer===h.layer);
    const right=Math.min(...(marked.length?marked:candidates).map(t=>t.position[0]));
    const w=right-x;
    if(headers.some(k=>k.position[0]>x&&k.position[0]<right&&Math.abs(y-k.position[1])<w*.018))continue;
    const corner=candidates.filter(t=>Math.abs(t.position[0]-right)<.004*w);
    const near=cells.filter(({position:[u,v]})=>u>=x-.015*w&&u<=right+.03*w&&v<=y+.012*w&&v>=y-.11*w);
    for(const cell of corner){
      const titles=near.filter(({position:[u,v]})=>Math.abs(u-x)<w*.01&&Math.abs(v-cell.position[1])<w*.004);
      const title=titles.length===1?clean(titles[0].text).replace(/^도면명\s*[:|]\s*/,''):'';
      // An isolated revision directly in the title band is required. Never
      // take a date, the file name or the cited report revision in the body.
      const revisions=near.filter(t=>t!==cell&&t.position[0]>x+w*.65&&t.position[1]>=cell.position[1]-.02*w)
        .map(t=>revision(t.text,true)).filter(Boolean);
      // Overlaid or conflicting headers cannot assert the site of one physical ID.
      const previous=found.get(cell),address=lot(h.text);
      found.set(cell,{id:number(cell.text),title,address:previous&&previous.address!==address?'':address,revision:revisions.length===1?revisions[0]:'',
        file:source.name,handle:cell.handle});
    }
  }
  return [...found.values()];
}

export function auditSheets(sources:SheetSource[],address:string,reference?:SheetRef[]):SheetAudit{
  const expected=reference??defaultSheets,site=lot(address);
  const refs=new Map(expected.map(v=>[v.id,v]));
  if(!refs.size||refs.size!==expected.length)throw new Error('대조 목록이 비어 있거나 도면번호가 중복됩니다.');
  const seen=new Map<string,Found[]>();
  const sheets=sources.flatMap(extract);
  for(const s of sheets){
    const list=seen.get(s.id)??[];
    list.push(s);
    seen.set(s.id,list);
  }
  const rows:SheetRow[]=[];
  // The DWG payload and the badges both count affected sheet IDs, while
  // every physical occurrence keeps its own source handle and row.
  const flags:number[]=[];
  for(const id of new Set([...refs.keys(),...seen.keys()])){
    const ref=refs.get(id);
    const matches=seen.get(id)??[];
    const expectedTitle=ref?.title??'',expectedRevision=ref?.revision??'';
    if(!matches.length){
      rows.push({id,expectedTitle,expectedRevision,file:'',handle:'',title:'',revision:'',address:'',flags:1,issues:['도면 누락']});
      flags.push(1);
      continue;
    }
    let combined=0;
    for(const m of matches){
      let bits=0;
      const issues:string[]=[];
      function warn(flag:number,label:string){bits|=flag;issues.push(label);}
      if(!ref)warn(2,'목록 외 도면');
      if(matches.length>1)warn(4,'도면번호 중복');
      if(!site||!m.address)warn(16,'현장명 미확인');
      else if(site!==m.address)warn(8,'현장명 불일치');
      if(!m.title)warn(32,'도면명 미확인');
      else if(expectedTitle&&clean(expectedTitle)!==m.title)warn(32,'도면명 불일치');
      if(!m.revision)warn(128,'표제란 개정번호 미확인');
      else if(!expectedRevision)warn(128,'기준 개정번호 미확인');
      else if(key(expectedRevision)!==key(m.revision))warn(64,'개정번호 불일치');
      combined|=bits;
      rows.push({...m,expectedTitle,expectedRevision,flags:bits,issues});
    }
    flags.push(combined);
  }
  const count=(mask:number)=>flags.filter(v=>v&mask).length;
  return {template:!reference,expected:refs.size,found:sheets.length,missing:count(1),extra:count(2),
    duplicates:count(4),addressMismatch:count(8),addressUnknown:count(16),titleMismatch:count(32),
    revisionMismatch:count(64),revisionUnknown:count(128),rows};
}
