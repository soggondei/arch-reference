export type EvidencePdf={name:string;pages:{page:number;text:string;issue?:string}[]};
export type EvidenceRow={file:string;page:number;kind:'site'|'revision'|'member'|'bars'|'forces'|'scan';value:string;warning:boolean};
export type EvidenceCheck={rows:EvidenceRow[];warnings:string[];siteMismatch:boolean;revisionMismatch:boolean;
  barMismatch:boolean;incomplete:boolean;matched:boolean;pages:number;members:string[]};

const normalize=(s:string)=>s.normalize('NFKC').replace(/[−‐‑‒–—]/g,'-').replace(/[\u200b-\u200f\ufeff]/g,'').trim();
const compact=(s:string)=>normalize(s).replace(/\s+/g,'');
const dwg='DWG A-207';
const short=(s:string)=>s.length>154?s.slice(0,153)+'…':s;

function sites(line:string){
  // Only Korean parcel references. A file name or a bare lot number is not a site match.
  const source=normalize(line).replace(/([가-힣])\s+(?=[가-힣](?:\s|$))/g,'$1')
    .replace(/번지\s*의\s*|번지\s*-\s*/g,'-');
  const matches=source.matchAll(/([가-힣]{1,20}?(?:동(?:\s*\d{1,2}\s*가)?|리|(?:동|로)?\s*\d{1,2}\s*가))\s*(산\s*)?(\d{1,5})(?:\s*-\s*(\d{1,5}))?(?!\s*-\s*\d|\d|[A-Za-z]|\.\d|\s*(?:mm|kN|층|호|개소))/gi);
  return Array.from(matches,m=>{
    const raw=compact(m[1]).replace(/^.*(?:표제에|현장명|공사명|소재지|대지위치|사업명)/,'');
    const district=(raw.match(/^.*?([가-힣]{1,6}구)(?=[가-힣]{2,})/)?.[1]||
      source.slice(0,m.index).trim().match(/([가-힣]{1,6}구)$/)?.[1])?.replace(/^.*시/,'');
    const dong=raw.replace(/^.*?구(?=[가-힣]{2,})/,'').replace(/([^동로\d])(\d+가)$/,'$1동$2');
    const label=dong+' '+(m[2]?'산':'')+Number(m[3])+(Number(m[4])?'-'+Number(m[4]):'');
    return {label,district};
  }).filter(s=>!/^이동 |^변동 |^거동 |^거리 |^처리 |^관리 |^분리 /.test(s.label));
}

function revision(line:string){
  const rev=normalize(line).match(/(?:\brev(?:ision)?\b|개정\s*(?:번호|차수))\s*[.:\-#]?\s*([A-Z]?\d{1,4}|[A-Z])\b/i)?.[1];
  const day=line.match(/(20\d{2}|19\d{2})\s*[년./-]\s*(\d{1,2})\s*[월./-]\s*(\d{1,2})/);
  if(!rev)return;
  const no=rev.toUpperCase().replace(/^0+(?=\d)/,'');
  const date=day?day.slice(1).map(q=>q.padStart(2,'0')).join('-'):'';
  return {no,date,label:rev.toUpperCase()};
}
function parts(line:string){
  const labels=Array.from(line.toUpperCase().matchAll(/(?:^|[^A-Z0-9])(CW|WG|W|G)\s*-?\s*(\d{1,2})(?![A-Z0-9])/g),m=>m[1]+Number(m[2]));
  return [...new Set(labels.filter(id=>['CW3','W2','G1','WG1'].includes(id)))];
}
function floorRange(line:string){
  const s=normalize(line).toUpperCase(),range=s.match(/(?:^|[^0-9A-Z])(R|\d{1,2})\s*(?:F|층)?\s*[~-]\s*(\d{1,2})\s*(?:F|층)/);
  const a=range?(range[1]==='R'?100:Number(range[1])):Number(s.match(/(?:^|[^0-9A-Z])(\d{1,2})\s*(?:층|F)/)?.[1]);
  const b=range?Number(range[2]):a;
  return Number.isFinite(a)?[Math.min(a,b),Math.max(a,b)]:undefined;
}
type RecordBar={row:EvidenceRow;ids:string[];profile:string;floors:number[];source:'schedule'|'output'};

export function compareEvidence(pdfs:EvidencePdf[],address:string,notes:string[]=[]):EvidenceCheck{
  const wanted=sites(address).at(-1);
  const rows:EvidenceRow[]=[],warnings=new Set<string>(),members=new Set<string>();
  const expected=new Set<string>(),observed=new Set<string>();
  const revisions:{no:string;date:string;row:EvidenceRow}[]=[],bars:RecordBar[]=[];
  let siteMismatch=false,barMismatch=false,incomplete=!wanted||!pdfs.length,pages=0;
  if(!wanted)warnings.add('사업지의 동명과 지번을 확인하지 못했습니다.');
  if(!pdfs.length)warnings.add('PDF 원문 미대조 · DWG에 인용된 내용만 표시합니다.');
  const scan=(file:string,page:number,text:string,issue?:string)=>{
    const cited=page===0;
    let ref='',ids:string[]=[],source:RecordBar['source']|undefined,headerFloors:number[]|undefined;
    let found=false;
    const seen=new Set<string>();
    function append(kind:EvidenceRow['kind'],line:string,warning=false){
      const value=short((ref?ref+' · ':'')+line.trim().replace(/\s+/g,' '));
      const row={file,page,kind,value,warning};
      if(!seen.has(kind+value)){
        rows.push(row);
        seen.add(kind+value);
      }
      return row;
    }
    if(!cited&&(issue||!/[가-힣a-z]{2}/i.test(compact(text)))){
      append('scan',issue||'판독할 본문 부족 · 스캔 또는 빈 쪽 확인',true);
      incomplete=true;
    }
    const lines=normalize(text).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(!cited&&/DWG인용자료|구조계산서원본미확인/i.test(compact(text))){
      append('site','인용자료 · 원본 미확인',true);
      warnings.add(file+' 인용자료 · 원본 미확인. 현장 구조도와 구조계산서 원본이 필요합니다.');
      incomplete=true;
    }
    for(const line of lines){
      if(cited&&/^PDF\s*\d/i.test(line)){
        ref='인용 '+line.match(/^PDF\s*\d+(?:\s*[~-]\s*\d+)?/i)?.[0];
        ids=[];
        headerFloors=undefined;
        source=undefined;
      }
      if(cited&&/^(?:사용승인|[A-Z]-\d{3})/.test(line))ref='';
      for(const s of sites(line)){
        const ok=wanted&&wanted.label===s.label&&(!wanted.district||!s.district||wanted.district===s.district);
        if(ok)found=true;
        if(!ok&&wanted){
          siteMismatch=true;
          warnings.add(cited?'DWG 주기에 다른 현장 지번이 있습니다. 인용 도면의 표제를 확인하세요.':file+'에서 다른 지번을 찾았습니다. 해당 쪽의 표제와 대지 위치를 대조하세요.');
        }
        append('site',(s.district?s.district+' ':'')+s.label+(ok?' · 사업지 지번 포함':' · 대조 필요'),!ok);
      }
      if(cited&&/표제.*(?:불일치|적혀|다른\s*현장)/.test(line)){
        append('site',line,true);
        siteMismatch=true;
        warnings.add('DWG 주기에 다른 현장 지번이 있습니다. 인용 도면의 표제를 확인하세요.');
      }
      const rev=revision(line);
      if(rev){
        const row=append('revision','Rev.'+rev.label+(rev.date?' · '+rev.date:''));
        revisions.push({...rev,row});
      }
      const labels=parts(line);
      if(labels.length){
        ids=labels;
        headerFloors=floorRange(line);
        for(const id of labels){members.add(id);(cited?expected:observed).add(id);}
        append('member',ids.join(' · ')+' / '+line);
      }
      if(/midas|설계\s*출력|해석\s*결과|설계\s*결과|\d층\s*출력|design\s*result/i.test(line))source='output';
      else if(/일\s*람|배근도|schedule/i.test(line))source='schedule';
      if(!cited&&/midas|설계\s*출력/i.test(line)&&/일\s*람/.test(line)&&/불일치|다릅|다르|차이/.test(line)&&/배근|지름|간격/.test(line)){
        barMismatch=true;
        warnings.add(file+'의 일람·설계 출력 차이에 관한 주기를 확인하세요.');
        append('bars','원문 주기 · '+line,true);
      }
      const specs=Array.from(compact(line).toUpperCase().matchAll(/(?:H?D|Ø|Φ)(\d{1,2})[@-](\d{2,4})(?!\d)/g),m=>'D'+m[1]+'@'+m[2]);
      if(ids.length&&specs.length){
        const range=floorRange(line);
        const floors=range||headerFloors;
        const context=!range&&headerFloors&&headerFloors[0]===headerFloors[1]?headerFloors[0]+'층 ':'';
        const row=append('bars',(source==='schedule'?'일람':source==='output'?'출력':'배근 후보')+' · '+ids.join('/')+' · '+context+line);
        if(source&&floors&&specs.length===2&&/수직/.test(line)&&/수평/.test(line)){
          const profile=(line.indexOf('수직')<line.indexOf('수평')?specs:[...specs].reverse()).join('/');
          bars.push({row,ids,floors,profile,source});
        }
      }
      if(!labels.length||specs.length)headerFloors=undefined;
      if(/(?:\b(?:Pu|Vu|Mc|[RVN][xyz])\b|반력|인발|압축|reaction|조합)/i.test(line)&&/\d\s*kN\b/i.test(line))
        append('forces',line,/다른|후보|불가|미확정|구분|별도/.test(line));
    }
    return found;
  };
  if(notes.length)scan(dwg,0,notes.join('\n'));
  for(const pdf of pdfs){
    let found=false;
    pages+=pdf.pages.length;
    for(const p of pdf.pages){
      if(scan(pdf.name,p.page,p.text,p.issue))found=true;
    }
    if(!found){
      incomplete=true;
      warnings.add(pdf.name+' 본문에서 사업지 지번을 확인하지 못했습니다.');
    }
    if(!revisions.some(r=>r.row.file===pdf.name)){
      incomplete=true;
      warnings.add(pdf.name+'의 개정번호를 원문에서 확인하세요.');
    }
  }
  if(pdfs.length){
    const missing=[...expected].filter(id=>!observed.has(id));
    if(missing.length||!observed.size){
      incomplete=true;
      warnings.add(missing.length?missing.join('·')+' 부호를 PDF에서 확인하지 못했습니다.':'PDF에서 대조할 구조 부재 부호를 찾지 못했습니다.');
    }
  }
  const revMismatch=new Set(revisions.map(r=>r.no)).size>1||new Set(revisions.map(r=>r.date).filter(Boolean)).size>1;
  if(revMismatch){
    revisions.forEach(r=>r.row.warning=true);
    warnings.add('개정번호 또는 개정일 표기가 다릅니다. 개정 이력과 적용본을 확인하세요.');
  }
  for(const schedule of bars.filter(b=>b.source==='schedule')){
    const output=bars.find(b=>b.source==='output'&&b.profile!==schedule.profile&&b.ids.some(id=>schedule.ids.includes(id))&&
      b.floors[0]<=schedule.floors[1]&&b.floors[1]>=schedule.floors[0]);
    if(!output)continue;
    schedule.row.warning=true;
    output.row.warning=true;
    barMismatch=true;
    warnings.add((schedule.row.page===0&&output.row.page===0?'DWG 인용 · ':'')+'같은 층·부호의 일람 배근과 설계 출력 규격이 다릅니다. 패널과 적용 배근을 확인하세요.');
  }
  const gaps=rows.filter(r=>r.kind==='scan').length;
  if(gaps)warnings.add(gaps+'쪽의 본문이 없거나 불완전합니다. 표제와 스캔 도면을 직접 확인하세요.');
  if(rows.length>800){
    incomplete=true;
    warnings.add('표시 근거가 많아 주의 항목 우선으로 800건만 표시합니다.');
    rows.sort((a,b)=>Number(b.warning)-Number(a.warning));
    rows.length=800;
  }
  const matched=!incomplete&&!siteMismatch&&!revMismatch&&!barMismatch;
  return {rows,warnings:[...warnings],siteMismatch,revisionMismatch:revMismatch,barMismatch,incomplete,matched,pages,members:[...members]};
}
