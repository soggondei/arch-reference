import { compareAmendment, type amendmentBase } from './amendment';
import { sameRequirements, type PcAnalysis } from './pc-guideline';
import type { SubmissionPlan } from './submission-check';

type Page={page:number;text:string};
type Base=ReturnType<typeof amendmentBase>;
const compact=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');

// A running first-generation program may remain until the next Windows sign-in.
// Only project the changes an older full-plan analysis can corroborate.
export function mergedPages(title:string,base:Base,pages:Page[],original?:Page[]){
  const contents=[...(original??[]).map(p=>p.text),
    [title,'기존 지침서 · 현재 작품 제출 기준',base.basis,
      base.archive?'제출 ZIP 1개 · 최대 '+base.archive.maxMB+'MB':'',
      ...base.rules.map(r=>[r.title,r.formats,r.filename,r.maxPages&&'전체 최대 '+r.maxPages+'쪽',r.a3Landscape&&'A3 가로',r.manual].filter(Boolean).join(' '))
    ].join('\n'),
    ...pages.map(p=>'이후 발행된 추가 문서 · '+p.page+'쪽\n'+p.text),
  ];
  if(contents.length>120 || contents.some(t=>t.length>40000)||contents.reduce((n,t)=>n+t.length,0)>125000)
    throw new Error('기존 연결 프로그램의 합산 한도입니다. 원본 연결을 해제하거나 Windows 로그인 후 다시 비교하세요.');
  return contents.map((text,i)=>({page:i+1,text}));
}

export function compatibleComparison(input:unknown,pages:Page[],title:string,plan:SubmissionPlan,digest:string,origin:boolean){
  const merged=input as PcAnalysis;
  const full=pages.map(p=>p.text).join('\n');
  if(merged?.projectTitle!==title||!Array.isArray(merged.rules)||!compact(full).includes(compact(title)))
    throw new Error('기존 연결 프로그램에서 동일 공모를 확인할 수 없습니다. 새 연결 프로그램으로 다시 비교하세요.');
  const dates=[...new Set(Array.from(full.matchAll(/(20\d\d)\s*[년./-]\s*(\d{1,2})\s*[월./-]\s*(\d{1,2})(?!\d)/g),
    m=>m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0')))];
  const kind=/질의회신|질의답변|질의응답/.test(compact(full))?'qa':/(정정|변경|수정)공고/.test(compact(full))?'correction':'unknown';
  const changes=[];
  let corroborated=true;
  for(const {text,page} of pages)for(const line of text.split('\n')){
    const s=compact(line);
    const match=s.match(/(?<![\d.,])([1-9]\d{0,4})(쪽|매|페이지|mb)(?:에서|→|->)([1-9]\d{0,4})\2(?:으로|로)?(?:변경|정정|조정)/);
    if(!match||line.length>180||/[?？]|불가|불허|변경하지|여부|신청|검토|가능|요청/.test(s))continue;
    const [,before,unit,after]=match;
    if(unit==='mb'&&s.includes('zip')&&plan.archive){
      changes.push({field:'maxMB',target:'archive',before,after,page,quote:line});
      if(!merged.zip||merged.maxMB!==Number(after))corroborated=false;
    }else if(unit!=='mb'&&/(전체|총|표지포함)/.test(s)){
      const hits=plan.rules.filter(r=>s.includes(compact(r.title)));
      if(hits.length!==1)continue;
      const target=hits[0];
      changes.push({field:'maxPages',target:target.id,before,after,page,quote:line});
      if(!merged.rules.some(r=>typeof r?.title==='string'&&compact(r.title)===compact(target.title)&&r.maxPages===after))corroborated=false;
    }
  }
  if(!changes.length||kind==='unknown')throw new Error('기존 연결 프로그램은 변경 전후 값이 명시된 쪽수·ZIP 용량만 처리합니다. Windows에 다시 로그인한 후 새 연결 프로그램으로 검토하세요.');
  const comparison=compareAmendment({projectTitle:title,identity:title,kind,issued:dates.length===1?dates[0]:'',
    disposition:'changes',changes},pages,title,plan,digest,origin);
  // Older helpers only return full plans. Require a match on every machine
  // condition, not just the field that changed. Complex supplements stay manual.
  const matches=merged.rules.length===plan.rules.length && merged.rules.every(r=>
    r && typeof r.title==='string' && typeof r.a3Landscape==='boolean' &&
    typeof r.formats==='string' && typeof r.maxPages==='string' && typeof r.filename==='string') &&
    merged.zip===!!plan.archive && sameRequirements(comparison.draft,{
      ...plan,archive:merged.zip?{maxMB:merged.maxMB,pinName:merged.pinName}:undefined,
      rules:merged.rules.map(r=>({id:'',title:r.title,formats:r.formats,filename:r.filename,maxPages:r.maxPages,
        a3Landscape:r.a3Landscape,source:'',manual:'',drawing:'',revision:''})),
    });
  const statements=full.split('\n').map(compact).filter(s=>/(정정|조정|변경|삭제|완화|허용|추가제출|필수|의무|수정|예외|제외)/.test(s))
    .filter(s=>!/(정정공고|변경공고|정정대상|변경대상|변경전변경후|변경하지않|변경없)/.test(s));
  const simple=pages.length===1 && changes.length===1 && statements.length===1 &&
    statements[0]===compact(changes[0].quote) && /(?:변경|정정|조정)(?:합니다|한다|함)\.?$/.test(statements[0]);
  if(!corroborated||!matches||!simple||!origin||comparison.sample)comparison.review=true;
  return {...comparison,legacy:true,corroborated};
}
