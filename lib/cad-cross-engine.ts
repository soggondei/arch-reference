import {categories,measures,views,type Check,type Fact,type Report} from './cad-cross-types';

// Keep identifiers such as B2, B2′ and B-2 distinct. A different reference
// surface or axis origin must never be absorbed by a numeric tolerance.
const clean=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ');
const key=(s:string)=>clean(s).toUpperCase().replace(/[’'′]/g,'′').replace(/[‐‑‒–−]/g,'-');
function floorKey(s:string){
  const name=key(s).replaceAll(' ','');
  if(/^(?:RF|ROOF|옥상|옥상층|지붕|지붕층)$/.test(name))return 'RF';
  const m=/^(지하|B|지상|F|PH|옥탑)?0*([1-9]\d{0,2})(?:층|F)?$/.exec(name);
  if(!m)return '';
  const prefix=m[1]==='지하'||m[1]==='B'?'B':m[1]==='옥탑'||m[1]==='PH'?'PH':'';
  return prefix+m[2]+'F';
}
const unknown=(s:string)=>/^(?:[-?–—]*|N\/?A|UNKNOWN|(?:기준\s*)?(?:없음|미정|미상|불명|미확인|미지정|확인 필요))$/i.test(clean(s));
function problem(f:Fact){
  if(!views.includes(f.view)||!categories.includes(f.category)||!measures.includes(f.metric))
    return '도면종류·유형·항목을 확인하세요.';
  if(!floorKey(f.floor))return '해당 층을 특정할 수 없습니다.';
  if(unknown(f.member)||unknown(f.datum))return '부재명과 치수 기준을 확인하세요.';
  if(!Number.isFinite(f.mm)||Math.abs(f.mm)>1e9)return '유효한 mm 수치를 확인하세요.';
  if(!['X','Y','Z','레벨'].includes(f.metric)&&f.mm<=0)return '치수·간격은 0보다 커야 합니다.';
  return '';
}

function spread(facts:Fact[]){
  let lo=Infinity,hi=-Infinity;
  for(const f of facts){lo=Math.min(lo,f.mm);hi=Math.max(hi,f.mm);}
  return Number((hi-lo).toFixed(6));
}
function group<T>(items:T[],id:(item:T)=>string){
  const map=new Map<string,T[]>();
  for(const item of items){
    const k=id(item),bucket=map.get(k);
    if(bucket)bucket.push(item);else map.set(k,[item]);
  }
  return map;
}
const source=(f:Fact)=>JSON.stringify([clean(f.file).toUpperCase(),key(f.sheet),f.view]);
const subject=(f:Fact)=>JSON.stringify([floorKey(f.floor)||key(f.floor),f.category,key(f.member),f.metric,key(f.datum)]);

// Floor height belongs to the lower floor. A roof label alone does not tell
// us which numbered storey it follows. Never bridge missing storeys.
function nextFloor(floor:string){
  const m=/^(B|PH)?(\d+)F$/.exec(floor);
  if(!m)return '';
  const n=Number(m[2]);
  if(m[1]==='B')return n===1?'1F':'B'+(n-1)+'F';
  return (m[1]??'')+(n+1)+'F';
}
export function deriveFloorHeights(facts:Fact[]):Fact[]{
  const result:Fact[]=[];
  const levels=facts.filter(f=>f.category==='층고'&&f.metric==='레벨'&&key(f.member)==='바닥'&&
    /^(?:GL|EL|FL)$/.test(key(f.datum))&&clean(f.file)&&clean(f.sheet));
  for(const section of group(levels,f=>source(f)+'|'+key(f.datum)).values()){
    const floors=group(section,f=>floorKey(f.floor));
    for(const [floor,lower] of floors){
      const above=nextFloor(floor),upper=floors.get(above);
      if(!above||!upper)continue;
      // Keep competing levels in the primary report. Selecting one here
      // would create a seemingly valid storey height for a split-level plan.
      if(lower.some(f=>f.hold||problem(f))||upper.some(f=>f.hold||problem(f))||spread(lower)||spread(upper))continue;
      const a=lower[0],b=upper[0];
      const mm=Number((b.mm-a.mm).toFixed(6));
      result.push({
        file:a.file,sheet:a.sheet,view:a.view,floor,category:'층고',member:'층고',metric:'층고',datum:'층간',mm,
        handle:[a.handle,b.handle].filter(Boolean).join(' / #'),
        note:key(a.datum)+' 바닥 레벨 차이 · '+floor+' ('+a.mm+' mm) → '+above+' ('+b.mm+' mm)'+
          [a,b].filter(f=>f.note.startsWith('보조 CSV ')).map(f=>' · '+f.note.split(' · ')[0]).join(''),
        ...(mm<=0?{hold:'위층의 바닥 레벨이 아래층보다 높지 않습니다. 층 표기와 수치를 확인하세요.'}:{})
      });
    }
  }
  return result;
}

export function compareFacts(facts:Fact[],tolerance:number):Check[]{
  if(!Number.isFinite(tolerance)||tolerance<0||tolerance>100)
    throw new Error('허용차는 0~100 mm 범위로 입력하세요.');
  const rows:Check[]=[];
  for(const bucket of group(facts,subject).values()){
    const {floor,category,member,metric,datum}=bucket[0];
    const row={floor:floorKey(floor)||floor,category,member,metric,datum};
    const eligible:Fact[]=[];
    const rejected=group(bucket,f=>f.hold?.trim()||problem(f)||(!clean(f.file)?'출처 파일을 확인하세요.':''));
    for(const [reason,items] of rejected){
      if(reason)rows.push({...row,status:'보류',reason,delta:null,facts:items});
      else eligible.push(...items);
    }
    // A single label can be found by more than one extractor. The same DWG
    // object cannot supply independent evidence in two different views.
    const reused=new Set<Fact>();
    for(const items of group(eligible.filter(f=>f.handle),f=>JSON.stringify([
      clean(f.file).toUpperCase(),key(f.handle).replace(/^#/,'')
    ])).values()){
      if(new Set(items.map(source)).size>1)for(const item of items)reused.add(item);
    }
    if(reused.size)rows.push({...row,status:'보류',delta:null,facts:[...reused],
      reason:'한 객체가 여러 도면으로 분류되었습니다. 도면 경계와 객체 번호를 확인하세요.'});
    const trusted:Fact[]=[];
    let count=0;
    for(const items of group(eligible.filter(f=>!reused.has(f)),source).values()){
      const delta=spread(items);
      if(delta>tolerance){
        rows.push({...row,status:'보류',delta,facts:items,
          reason:'같은 도면 안에 서로 다른 값이 있습니다. 부재 기호와 표기를 확인하세요.'});
      }else{
        for(const item of items)trusted.push(item);
        count++;
      }
    }
    if(!count)continue;
    if(count===1){
      rows.push({...row,status:'보류',delta:null,facts:trusted,
        reason:'동일 층·부재·항목·기준을 가진 다른 도면의 근거가 필요합니다.'});
      continue;
    }
    const names=[...new Set(trusted.map(f=>f.view))];
    const label=names.length===1?'동일 종류 도면 간 대조 ('+names[0]+')':names.join('·')+' 교차 대조';
    // Never average labels or rely on adjacent differences. Opposite ends of
    // a three-view sequence may disagree even when both neighbours agree.
    const delta=spread(trusted),mismatch=delta>tolerance;
    rows.push({...row,status:mismatch?'불일치':'일치',delta,facts:trusted,
      reason:label+' · 최대 차이 '+delta+' mm, 허용차 '+tolerance+' mm '+(mismatch?'초과':'이내')+
        (trusted.length<bucket.length?' (보류 근거 제외)':'')});
  }
  const rank={'불일치':0,'보류':1,'일치':2};
  return rows.sort((a,b)=>rank[a.status]-rank[b.status]||(b.delta??-1)-(a.delta??-1));
}

const header=['파일명','도면번호','도면종류','층','유형','부재','항목','기준','값(mm)','객체번호','비고'];
type Cell=string|number|null;
function cell(value:Cell){
  if(typeof value==='number')return Number.isFinite(value)?String(value):'';
  const s=(value??'').replace(/[\p{Cc}\p{Cf}]/gu,' ');
  const prefix=/^\s*[=+@-]/.test(s.normalize('NFKC'))?"'":'';
  return '"'+prefix+s.replaceAll('"','""')+'"';
}
const csv=(rows:Cell[][])=>'\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
export function crossTemplate():string{return csv([header]);}

function fail(row:number,reason:string):never{
  throw new Error('교차 대조 CSV '+row+'행 · '+reason);
}
function fields(line:string,row:number){
  if(line.length>2048||/[\p{Cc}\p{Cf}]/u.test(line))fail(row,'셀의 길이와 제어 문자를 확인하세요.');
  const cols:string[]=[];
  const expr=/(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  for(;;){
    const m=expr.exec(line);
    if(!m||cols.length>=header.length)fail(row,'열 개수와 따옴표를 확인하세요.');
    const value=(m[1]??m[2]).replaceAll('""','"').trim();
    if(value.length>512)fail(row,'셀은 512자 이내로 입력하세요.');
    cols.push(value);
    if(!m[3])return cols;
  }
}
export function parseCrossCsv(text:string):Fact[]{
  if(!text||text.length>1048576||new TextEncoder().encode(text).length>1048576||text.includes('\uFFFD'))
    throw new Error('보조 자료는 1 MB 이하 UTF-8 CSV로 저장하세요.');
  const lines=text.replace(/^\uFEFF/,'').trimEnd().split(/\r\n?|\n/,3002);
  if(lines.length<2||lines.length>3001)throw new Error('머리글 아래 1~3,000행의 근거를 입력하세요.');
  const top=fields(lines[0],1);
  if(header.some((h,i)=>h!==top[i]))fail(1,'양식의 머리글과 열 순서를 유지하세요.');
  return lines.slice(1).map((line,i)=>{
    const row=i+2,cols=fields(line,row);
    if(cols.length<9||cols.slice(0,9).some(v=>!v))fail(row,'파일명부터 값(mm)까지는 필수입니다.');
    const [file,sheet,kind,level,type,member,item,datum,raw,handle='',note='']=cols;
    const view=views.find(v=>v===kind),category=categories.find(c=>c===type),metric=measures.find(m=>m===key(item));
    if(!view)fail(row,'도면종류는 '+views.join('·')+' 중 하나를 입력하세요.');
    if(!category)fail(row,'유형은 '+categories.join('·')+' 중 하나를 입력하세요.');
    if(!metric)fail(row,'항목은 '+measures.join('·')+' 중 하나를 입력하세요.');
    if(unknown(file)||unknown(sheet)||/[\\/:]/.test(file))fail(row,'경로를 뺀 파일명과 도면번호를 입력하세요.');
    const n=clean(raw).replace(/^−/,'-');
    if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(n))
      fail(row,'값은 단위 기호 없이 mm 단위 숫자로 입력하세요.');
    const fact:Fact={file,sheet,view,floor:floorKey(level),category,member,metric,datum,
      mm:Number(n.replaceAll(',','')),handle:handle.replace(/^#/,''),note:'보조 CSV '+row+'행'+(note?' · '+note:'')};
    const issue=problem(fact);
    if(issue)fail(row,issue);
    return fact;
  });
}

export function crossCsv(report:Report):string{
  const rows:Cell[][]=[
    ['다층 도면 교차 대조','허용차(mm)',report.tolerance,'검토 항목',report.rows.length,'근거 수',report.facts.length],
    ...report.files.map(file=>['출처',file]),
    ...report.warnings.map(w=>['주의',w]),[],
    ['검토 번호','판정','최대 차이(mm)','판정 근거',...header]
  ];
  report.rows.forEach((r,i)=>{
    for(const f of r.facts)rows.push([i+1,r.status,r.delta,r.reason,f.file,f.sheet,f.view,
      f.floor,f.category,f.member,f.metric,f.datum,f.mm,f.handle?'#'+f.handle.replace(/^#/,''):'',f.note]);
  });
  return csv(rows);
}
