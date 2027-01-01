import type {EvidenceCheck,EvidencePdf} from './cad-evidence-text';
import type {Register} from './cad-evidence';

export const reserveFields=['현장','개정','안','A2이동mm','부재','층','패널','조합','검토항목','단위','변경전요구','변경전내력','변경후요구','변경후내력','PDF','쪽','검토자','확인'];
export type Margin={plan:string;key:string;file:string;page:number;reviewer:string;unit:string;before:number;after:number;
  beforeLeft:number;afterLeft:number;values:number[]};
export function reserveRows(text:string,r:Register,docs:EvidencePdf[],check:EvidenceCheck,shifts:Record<string,number>):Margin[]{
  if(!check.matched||check.incomplete||check.barMismatch||check.revisionMismatch||check.siteMismatch||!check.pages||!r.revision)
    throw new Error('현장·개정·배근 또는 원문 대조가 끝나지 않아 잔여내력 계산을 보류합니다.');
  if(text.length>2000000)throw new Error('검토표를 2MB 이내로 나눠 주세요.');
  const [first,...data]=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const cells=(s:string)=>s.split(',').map(t=>t.trim().replace(/^"([^"]*)"$/,'$1').trim());
  if(cells(first).join(',')!==reserveFields.join(',')||!data.length||data.length>5000)
    throw new Error('검토표 양식과 UTF-8 인코딩을 확인하세요. 1~5,000행을 읽을 수 있습니다.');
  const keys=new Set<string>();
  return data.map((line,i)=>{
    const v=cells(line);
    function fail(reason:string):never{throw new Error('검토표 '+(i+2)+'행 · '+reason);}
    if(v.length!==reserveFields.length||v.some(a=>!a||a.length>255||/^[=+@-]|["\t]/.test(a)))fail('미입력 값 또는 지원하지 않는 문자가 있습니다.');
    const [address,revision,plan,delta,member,floor,panel,combo,kind,unit,,,,,file,page,reviewer,verified]=v;
    if(address!==r.address||r.revision!==revision||!['A','B'].includes(plan)||!/^\d+$/.test(delta)||+delta!==shifts[plan])fail('현장·개정·안·이동량이 다릅니다.');
    if(!/^\d+$/.test(page)||verified!=='확인'||!/^[가-힣a-zA-Z .]{2,40}$/.test(reviewer))fail('검토자와 원문 확인 표시가 필요합니다.');
    const matches=docs.filter(q=>q.name===file);
    const src=matches.length===1?matches[0].pages.find(v=>v.page===+page):undefined;
    const tokens=src?.text.normalize('NFKC').toUpperCase().split(/[^A-Z가-힣0-9_.-]+/)??[];
    if(!src||src.issue||![member,panel,combo,floor].every(s=>tokens.includes(s.normalize('NFKC').toUpperCase())))fail('지정 PDF 쪽에서 부재·층·패널·조합을 함께 확인할 수 없습니다.');
    if(!Object.hasOwn({전단:1,정착:1,지압:1,지지력:1,상관비:1},kind)||
       !(kind==='상관비'?unit==='비':kind==='전단'||kind==='정착'?unit==='kN':unit==='MPa'||unit==='kPa'))fail('검토항목과 단위가 다릅니다.');
    const key=[member,floor,panel,combo,kind].join(' · ').normalize('NFKC').toUpperCase();
    if(keys.has(plan+key))fail('같은 안의 같은 부재 검토가 중복됩니다.');
    keys.add(plan+key);
    const numbers=v.slice(10,14),values=numbers.map(Number);
    const [d,c,f,g]=values;
    if(numbers.some(n=>!/^\d+(\.\d+)?$/.test(n))||values.some(a=>!Number.isFinite(a)||a>1e9)||
      c<=0||g<=0||d/c>100000||f/g>100000||(kind==='상관비'&&(c!==1||g!==1)))fail('절댓값·양수 내력 또는 상관비 한계 1을 확인하세요.');
    if(numbers.some(n=>!tokens.includes(n)))fail('지정 쪽의 수치 표기를 그대로 입력하세요.');
    return {plan,key,file,page:+page,reviewer,unit,before:d/c,after:f/g,beforeLeft:c-d,afterLeft:g-f,values};
  });
}
export function reserveSummary(rows:Margin[],plan:string){
  const a=rows.filter(r=>r.plan===plan);
  return a.length?[a.length,Math.max(...a.map(r=>r.before)),Math.max(...a.map(r=>r.after))]:[];
}
