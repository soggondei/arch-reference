import type { SubmissionPlan, SubmissionRule } from './submission-check';

export type Page = {page:number;text:string;image?:string};
export type Finding = {
  page:number; quote:string; title:string; formats:string; filename:string;
  maxPages:string; manual:string; visual?:boolean;
};
export type Findings = {items:Finding[];warnings:string[]};
const joined=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const clean=(s:unknown,max:number)=>typeof s==='string' && s.length<=max ? s.replace(/\s+/g,' ').trim() : '';
const key=(s:string)=>joined(s).replace(/[_().-]+/g,'');
const pageQualifier=/제외|별도|미포함|불포함|본문|양면|산입하지|포함하지|표지외|파일당|각각|빼고|초과시/;
function hasFilename(line:string,name:string){
  const start=line.indexOf(name),end=start+name.length;
  return start>=0 && !/[\w가-힣.-]/.test(line[start-1]??'') && !/[\w.-]/.test(line[end]??'');
}

export function validPages(pages:unknown):pages is Page[]{
  if(!Array.isArray(pages)||!pages.length||pages.length>24)return false;
  let count=0,images=0,last=0;
  for(const p of pages){
    if(!p||!Number.isInteger(p.page)||p.page<=last||p.page>120||typeof p.text!=='string')return false;
    if(!p.text.trim() && !p.image)return false;
    last=p.page; count+=p.text.length;
    if(p.image!==undefined){
      if(typeof p.image!=='string'||p.image.length>400000||!/^\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(p.image))return false;
      images++;
    }
  }
  return count<=40000 && images<=6;
}
export function pageBatches(pages:Page[]) {
  const result:Page[][]=[];
  let group:Page[]=[],chars=0,n=0;
  for(const page of pages){
    if(group.length===24||chars+page.text.length>40000||(page.image&&n===6)){
      result.push(group); group=[];chars=n=0;
    }
    group.push(page);chars+=page.text.length;
    if(page.image)n++;
  }
  if(group.length)result.push(group);
  return result;
}

// Keep only cited evidence from the same PDF page. OCR evidence is always opt-in.
export function validateFindings(raw:unknown,pages:Page[]):Findings {
  const obj=raw as {items?:unknown;warnings?:unknown}|null;
  if(!Array.isArray(obj?.items)||!Array.isArray(obj?.warnings))throw new Error('분석 응답을 확인할 수 없습니다.');
  const warnings=new Set<string>(obj.warnings.slice(0,10).map(s=>clean(s,350)).filter(Boolean));
  const items:Finding[]=[];
  if(obj.items.length>80)warnings.add('후보가 많아 처음 80개만 검사했습니다. 지침서를 나눠 주세요.');
  for(const item of obj.items.slice(0,80)){
    const source=pages.find(p=>p.page===item?.page);
    const title=clean(item?.title,160),quote=clean(item?.quote,350);
    const evidence=joined(quote);
    const matched=source&&joined(source.text).includes(evidence);
    const visual=!!source?.image&&!matched;
    if(!source||!title||evidence.length<3||(!matched&&!visual)){
      warnings.add('쪽수나 인용 문구를 대조할 수 없는 후보는 제외했습니다. 원문도 확인하세요.'); continue;
    }
    const formats=[...new Set(clean(item.formats,80).toUpperCase().split(/[,/\s]+/).filter(f=>/^[A-Z0-9]{1,12}$/.test(f) && new RegExp('(?:^|[^a-z0-9])'+f+'(?![a-z0-9])','i').test(quote.normalize('NFKC'))))].join(', ');
    let manual=clean(item.manual,500);
    let filename=clean(item.filename,240);
    if(filename && (/[\\/:*?"<>|{}[\]]/.test(filename)||!hasFilename(quote,filename)||
        (!visual&&!hasFilename(source.text,filename))||
        !formats.split(', ').some(f=>filename.toUpperCase().endsWith('.'+f)))){
      warnings.add(title+' · 지정 파일명을 원문에서 다시 확인하세요.');filename='';
    }
    let maxPages=clean(item.maxPages,5);
    if(maxPages && (formats!=='PDF'||!/^[1-9]\d{0,4}$/.test(maxPages)||pageQualifier.test(evidence)||
        !new RegExp('(?:최대'+maxPages+'(?:쪽|페이지|면|p)|(?<![0-9])(?<![0-9][.,])'+maxPages+'(?:쪽|페이지|면|p)(?:이내|이하|까지|초과금지))').test(evidence))){
      warnings.add(title+' · PDF 쪽수 산정 조건을 직접 확인하세요.');
      manual=[manual,'쪽수와 산정 범위 직접 확인'].filter(Boolean).join(' / ').slice(0,500); maxPages='';
    }
    if(!formats)warnings.add(title+' · 허용 형식을 직접 입력하세요.');
    items.push({page:source.page,title,quote,formats,filename,maxPages,manual,visual});
  }
  return {items,warnings:[...warnings]};
}
export function consolidate(rows:Finding[]) {
  const unique=new Map<string,Finding>();
  for(const row of rows){
    const k=JSON.stringify([key(row.title),row.formats,row.filename,row.maxPages,row.manual]);
    const old=unique.get(k);
    if(!old||old.visual&&!row.visual)unique.set(k,row);
  }
  return [...unique.values()];
}
export function sameFile(a:Pick<SubmissionRule,'title'|'filename'|'formats'>,b:Finding){
  if(a.filename&&b.filename)return joined(a.filename)===joined(b.filename);
  const name=(s:string)=>key(s.replace(/\s*(?:pdf|dwg|dxf|jpg|png|zip|hwp|hwpx)\s*$/i,''));
  return name(a.title)===name(b.title)&&(!a.formats||!b.formats||a.formats.toLowerCase().split(/[,\s/]+/).some(f=>b.formats.toLowerCase().split(/[,\s/]+/).includes(f)));
}
export function conflicts(item:Finding,plan:SubmissionPlan,selected:Finding[]){
  return [...plan.rules,...selected].some(a=>sameFile(a,item));
}
export function addFindings(plan:SubmissionPlan,items:Finding[],basis:string):SubmissionPlan {
  if(!items.length||plan.rules.length+items.length>80)throw new Error('필수 제출물은 전체 1~80개여야 합니다.');
  const rules=[...plan.rules];
  for(const item of items){
    if(rules.some(rule=>sameFile(rule,item)))throw new Error('기존 기준과 겹칩니다. 같은 파일의 기준은 하나만 선택하세요.');
    const {title,formats,filename,maxPages,manual}=item;
    rules.push({id:crypto.randomUUID(),title,formats,filename,maxPages,manual,
      source:basis.trim().slice(0,200)+' · PDF '+item.page+'쪽',drawing:'',revision:''});
  }
  return {...plan,rules,confirmed:false,basis:plan.basis.trim()||basis.trim().slice(0,300)};
}
