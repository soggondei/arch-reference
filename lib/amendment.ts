import { newRule, planError, type SubmissionPlan, type AmendmentRecord } from './submission-check';
import { isPrivateOrUnsafe } from './pc-guideline';

type Page={page:number;text:string};
export const kindName={qa:'질의회신',correction:'정정공고'};
const fields={
  maxPages:'최대 쪽수',maxMB:'최대 용량',a3Landscape:'A3 가로',pinName:'PIN 파일명',
  formats:'허용 형식',filename:'지정 파일명',manual:'직접 확인',add:'필수 추가',remove:'필수 해제',review:'원문 확인',
};
type Change={target:string;field:keyof typeof fields;before:string;after:string;page:number;quote:string};
type Result={projectTitle:string;kind:keyof typeof kindName;issued:string;identity:string;disposition:'changes'|'unchanged'|'review';changes:Change[]};
export type Comparison={
  record:AmendmentRecord; quotes:string[]; draft:SubmissionPlan; warnings:string[]; review:boolean; sample:boolean;
  legacy?:boolean; corroborated?:boolean;
};
const compact=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const key=(s:string)=>compact(s).replace(/건립|신축|설계공모|건축설계|공사|[·()\-]/gu,'');
const dateRe=/(20\d\d)\s*[.년/-]\s*(\d{1,2})\s*[.월/-]\s*(\d{1,2})(?!\d)/gu;
function dates(s:string){
  return Array.from(s.normalize('NFKC').matchAll(dateRe),m=>m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'));
}
const human=(v:string,field:Change['field'])=>{
  if(!v)return '없음';
  if(field==='a3Landscape'||field==='pinName')return v==='true'?'필수':'미지정';
  return v+(field==='maxPages'?'쪽':field==='maxMB'?'MB':'');
};
function safe(v:unknown,max:number){
  if(typeof v!=='string'||v.length>max||isPrivateOrUnsafe(v))throw new Error('근거 형식이나 공개할 수 없는 문구를 확인하세요. 변경을 중단했습니다.');
  return v.trim();
}
function exactCount(quote:string, field:'maxMB'|'maxPages', before:string, after:string){
  const re=field==='maxMB'?/(\d+)(?:mb|메가바이트)/gu:/(\d+)(?:쪽|페이지|매|면)/gu;
  const matches=[...quote.matchAll(re)];
  const values=matches.map(m=>m[1]);
  const i=matches.findIndex(m=>m[1]===after);
  if(i<0||!/(변경|정정|조정|수정|상향|하향|축소|확대|이내|최대|이하|제한|상한)/u.test(quote))return false;
  if(field==='maxPages' && /본문|내지/.test(quote) && !/(전체|총|표지포함)/.test(quote))return false;
  const at=matches[i].index!;
  const from=quote.slice(0,at);
  const tail=quote.slice(at+matches[i][0].length);
  if(/[0-9][.,]$/.test(from) || /^(에서|→|->|이상|초과|미만|보다)/.test(tail))return false;
  if(/(?:에서|→|->)$/.test(from) && (i===0||values[i-1]!==before))return false;
  if(values.length>1 && (i!==1 || values[0]!==before))return false;
  if(matches.slice(i+1).some(m=>!/(표지|목차|본문|내지)/.test(quote.slice(Math.max(0,m.index!-7),m.index))))return false;
  return !/(\?|불가|불허|허용하지|변경하지|변경없|문의|검토중|요청|가능한|가능할|가능합|가능여부|여부|바랍니다|인가요|되나요|합니까|예정|취소|철회|미적용|변경안함|변경사항없|유지한다)/.test(quote);
}

// Send only the public constraints needed for comparison, never the project notes,
// official contacts, inspection files or other project metadata.
export function amendmentBase(plan:SubmissionPlan){
  const error=planError(plan);
  if(!plan.version||error)throw new Error(error||'기존 지침서 점검 기준을 먼저 저장하세요.');
  const base={
    basis:plan.basis,archive:plan.archive?{maxMB:plan.archive.maxMB,pinName:plan.archive.pinName}:null,
    rules:plan.rules.map(({id,title,formats,filename,maxPages,a3Landscape,source,manual})=>({
      id,title,formats,filename,maxPages,a3Landscape:!!a3Landscape,source,manual,
    })),
  };
  if(isPrivateOrUnsafe(base.basis)||base.rules.some(r=>[r.title,r.formats,r.filename,r.manual,r.source].some(isPrivateOrUnsafe)))
    throw new Error('기존 기준에 연락처 또는 비공개 정보가 있어 전송을 멈췄습니다. 공개 가능한 기준만 남겨 주세요.');
  if(JSON.stringify(base).length>90000)throw new Error('비교할 기준이 너무 깁니다. 근거와 직접 확인 내용을 정리하세요.');
  return base;
}

export function compareAmendment(input:unknown,pages:Page[],title:string,plan:SubmissionPlan,digest:string,
  comparedOriginal:boolean,now=new Date()):Comparison{
  const result=input as Result;
  const history=plan.amendments??[];
  const full=pages.map(p=>p.text).join('\n');
  if(!/^[a-f0-9]{64}$/.test(digest)||!pages.length||pages.length>120||pages.some((p,i)=>p.page!==i+1)||
    history.some(r=>r.digest===digest)||plan.codex?.pc?.digest===digest)
    throw new Error('이미 대조한 문서이거나 PDF 식별 정보가 잘못되었습니다.');
  if(!title.trim()||result?.projectTitle!==title||typeof result.identity!=='string'||key(result.identity).length<4||
    !compact(full).includes(compact(result.identity)) ||
    !(key(result.identity).includes(key(title))||key(title).endsWith(key(result.identity))&&key(result.identity).length>=key(title).length*.8))
    throw new Error('PDF에서 같은 공모명을 확인하지 못해 기존 기준을 유지했습니다.');
  if(!Object.hasOwn(kindName,result.kind)||!Array.isArray(result.changes)||result.changes.length>80||
    !['changes','unchanged','review'].includes(result.disposition))
    throw new Error('질의회신 또는 정정공고의 종류와 변경 항목을 확인하지 못했습니다.');
  const sample=/시험용|테스트용|공식자료아님|가상(질의|정정|공고|회신)|연습용|모의(자료|공고)/.test(compact(full));
  const {kind,issued}=result;
  const warnings=new Set<string>();
  let review=!!plan.confirmed||!plan.codex?.pc;
  const today=new Date(now.getTime()+9*3600_000).toISOString().slice(0,10);
  const latest=history.map(h=>h.issued).sort().at(-1);
  const dateOk=typeof issued==='string'&&/^\d{4}-\d\d-\d\d$/.test(issued)&&dates(full).includes(issued)&&
    Number.isFinite(Date.parse(issued))&&new Date(issued).toISOString().slice(0,10)===issued;
  if(!dateOk)warnings.add('문서 발행일을 원문에서 확인하세요.');
  else if((!sample&&issued>today)||(latest&&latest>issued)||dates(plan.basis).some(d=>d>issued))
    warnings.add('발행일이 미래이거나 기존 판본보다 이전입니다.');
  if(pages.some(p=>compact(p.text).length<20||/[\uFFFD\uE000-\uF8FF]{3,}/u.test(p.text)))warnings.add('문자가 적거나 깨진 쪽을 확인하세요.');
  if(!(kind==='qa'?/(질의|질문|회신|답변|q&a)/:/(정정|변경|수정|추가공고)/).test(compact(full)))
    warnings.add('문서 종류를 원문에서 확인하세요.');
  if(result.disposition==='review'||(result.disposition==='unchanged')!==!result.changes.length)
    warnings.add('모호하거나 자동 검사로 표현할 수 없는 항목이 있습니다.');
  const record:AmendmentRecord={kind,issued:dateOk?issued:'',digest,baseVersion:plan.version,comparedOriginal,
    pages:pages.length,checkedAt:now.toISOString(),changes:[]};
  const draft=structuredClone(plan);
  if(sample)draft.trialOnly=true;
  draft.confirmed=false;
  const quotes:string[]=[],seen=new Set<string>();
  for(const item of result.changes){
    if(!item||!Object.hasOwn(fields,item.field)||typeof item.target!=='string'||!Number.isInteger(item.page))
      throw new Error('변경 항목 형식이 올바르지 않습니다.');
    const {target,field,page}=item;
    const before=safe(item.before,500),after=safe(item.after,500),quote=safe(item.quote,180);
    const q=compact(quote);
    const pageText=compact(pages[page-1]?.text??'');
    const position=pageText.indexOf(q);
    if(q.length<6||position<0)
      throw new Error('해당 PDF 쪽에서 변경 근거가 확인되지 않아 전체 반영을 중단했습니다.');
    const context=pageText.slice(Math.max(0,position-120),position);
    const tail=pageText.slice(position+q.length,position+q.length+100);
    const heading=q.match(/^(답변내용|답변|회신|질문|질의|정정전|정정후|변경전|변경후|[qa][:.)])/)?.[0]??
      [...context.matchAll(/질의회신|질의응답|질문|질의|답변내용|답변|회신|정정전|정정후|변경전|변경후|[qa][:.)]/g)].at(-1)?.[0];
    if(heading&&/^(질의|질문|정정전|변경전|q[:.)])$/.test(heading)||/^(이?가능한지|으로변경가능|으로변경할수|가능여부|인가요|\?|입니까|불가|불허)/.test(tail))
      warnings.add('질문이나 변경 전 문장에 있는 항목입니다. 최종 답변을 대조하세요.');
    if(kind==='qa'&&(!heading||!/^(답변|회신|답변내용|a[:.)])$/.test(heading)))review=true;
    const token=target+':'+field+(field==='add'?after:'');
    if(seen.has(token))warnings.add('같은 항목에 여러 변경이 있습니다.');
    seen.add(token);
    const old=plan.rules.find(r=>r.id===target);
    const rule=draft.rules.find(r=>r.id===target);
    const label=(old?.title??(target==='archive'?'제출 ZIP':'제출물'))+' · '+fields[field];
    const entry={label,before:human(before,field),after:human(after,field),page};
    record.changes.push(entry);
    quotes.push(quote);
    if(history.some(h=>h.issued===issued&&h.changes.some(x=>x.label===label)))
      warnings.add('같은 발행일의 기존 변경과 겹치는 항목이 있습니다.');
    if(field==='review'||field==='remove'||!after){
      warnings.add('삭제·예외·일정 변경은 자동 반영하지 않습니다. 원문 확인 후 직접 편집하세요.');continue;
    }
    if(field==='add'){
      const parts=after.split('|').map(s=>s.trim());
      if(target!=='new'||before||parts.length!==2||parts[0].length>160||parts[1].length>80||
        !q.includes(compact(parts[0]))||draft.rules.some(r=>key(r.title)===key(parts[0])))warnings.add('신규 파일의 명칭과 형식을 확인하세요.');
      else draft.rules.push({...newRule(...parts),source:kindName[kind]+' '+issued+' · PDF '+page+'쪽'});
      review=true;continue;
    }
    const archiveField=field==='maxMB'||field==='pinName';
    if(archiveField ? target!=='archive'||!draft.archive : !old||!rule)
      throw new Error('기존 제출물과 변경 항목을 연결할 수 없습니다.');
    const original=archiveField?String(plan.archive![field]):field==='manual'?'':String(old![field]??false);
    if(before!==original||before===after)warnings.add('현재 기준과 변경 전 값이 일치하지 않거나 변경 값이 같습니다.');
    if(archiveField?!/(zip|압축파일)/.test(q):!q.includes(compact(old!.title)))review=true;
    if(field==='maxPages'||field==='maxMB'){
      if(!/^[1-9]\d{0,4}$/.test(after)||!exactCount(q,field,before,after)){
        warnings.add('변경 전후 수치와 단위를 인용문에서 명확히 확인할 수 없습니다.');continue;
      }
      if(field==='maxMB')draft.archive!.maxMB=Number(after);
      else {
        rule!.maxPages=after;
        const body=(q+tail).match(/표지1쪽[,·+와과]?목차1쪽[,·+와과]?본문(?:은|을|최대|은최대|은총)?(\d{1,4})(?:쪽|페이지|매)/);
        if(/본문\s*\d+\s*(쪽|매|페이지)/.test(rule!.manual)){
          // Supersede only the identified numeric token. Never rewrite the rest of a user's memo.
          if(body&&Number(body[1])===Number(after)-2){
            const oldBody=new RegExp('(본문\\s*)'+(Number(before)-2)+'(?=\\s*(쪽|매|페이지))');
            if(oldBody.test(rule!.manual)){
              const originalText=rule!.manual;
              rule!.manual=originalText.replace(oldBody,(_,prefix)=>prefix+body[1]);
              entry.before+=' (본문 '+(Number(before)-2)+'쪽)';
              entry.after+=' (본문 '+body[1]+'쪽)';
            }else review=true;
          }else review=true;
        }
      }
    }else if(field==='manual'){
      if(before||rule!.manual.includes(after))warnings.add('직접 확인 항목이 기존 메모와 중복됩니다.');
      rule!.manual=[rule!.manual,kindName[kind]+' '+page+'쪽 · '+after].filter(Boolean).join('\n');
      if(rule!.manual.length>500)warnings.add('직접 확인 항목을 500자 이내로 정리하세요.');
      review=true;
    }else if(field==='a3Landscape'||field==='pinName'){
      if(!['true','false'].includes(after))warnings.add('검사 여부가 명확하지 않습니다.');
      if(field==='pinName')draft.archive!.pinName=after==='true';
      else rule!.a3Landscape=after==='true';
      review=true;
    }else{
      if(after.length>(field==='formats'?80:240))warnings.add('변경 문구가 너무 깁니다.');
      rule![field]=after;
      if(field==='formats'&&after.split(/[,/\s]+/).every(v=>v&&q.includes(compact(v)))&&/(변경|정정|추가허용)/.test(q)&&!/[?]|불허|불가|삭제/.test(q)){
        if(before.split(/[,/\s]+/).some(v=>!q.includes(compact(v))))review=true;
      }else review=true;
    }
  }
  const issue=planError(draft);
  if(issue)warnings.add(issue);
  draft.amendments=[...history,record];
  if(new TextEncoder().encode(JSON.stringify(draft)).length>180000)warnings.add('공유 기준과 변경 이력이 저장 범위를 초과했습니다.');
  if(warnings.size)review=true;
  return {record,quotes,draft,warnings:[...warnings],review,sample};
}
